import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  COHORTS_DATA,
  F_MAX_BPS,
  ALPHA_AMM_BPS,
  P_MIN_BPS,
  usdToCentsBigInt,
  mulBps,
  ammCapCents,
  computeSMaxExact,
  computeSurvivalBudgetBps,
  computeQuarterKellyBps,
  buildAmmSlippageLadder,
  buildTwapSchedule,
  evaluateFirewall,
  selectAgentRiskProfiles
} from '../lib/riskEngine.mjs';
import { LIVE_PRESETS, fetchSolanaTokenSnapshot, solscanTokenUrl } from '../lib/coingecko.mjs';
import { isValidSolanaMint, decodeBase58, readBoundedJsonBody, CSP_HEADER } from '../lib/security.mjs';

const PORT = 3498;

console.log('=== Firewall Pre-Trade Anti-Survivorship · Automated Verification Suite ===\n');

// 1. Cohorts, True 32-Byte Base58 Validation & Exact Decimal-to-BigInt Cents Conversion (Zero IEEE-754 Drift)
assert.ok(COHORTS_DATA.cohorts.length >= 6, 'Must define at least 6 empirical survival cohorts');
assert.equal(COHORTS_DATA.version, '3.0.0-empirical-isotonic', 'Cohorts must use PAVA isotonic empirical calibration');
assert.ok(COHORTS_DATA.totalUniquePoolsSampled >= 500, 'Empirical calibration must sample >= 500 unique Solana pools');
assert.ok(
  COHORTS_DATA.cohorts.every((c) => Number.isFinite(c.rawAliveBps) && Number.isFinite(c.isotonicAliveBps)),
  'Every cohort must disclose both rawAliveBps and isotonicAliveBps'
);
for (let i = 1; i < COHORTS_DATA.cohorts.length; i++) {
  assert.ok(
    COHORTS_DATA.cohorts[i - 1].survival30dBps >= COHORTS_DATA.cohorts[i].survival30dBps,
    'PAVA isotonic survival rates must be monotonically non-increasing across depth tiers'
  );
}
assert.ok(
  COHORTS_DATA.survivalCurvePoints.every((pt) => Number.isFinite(pt.thinTailAlivePct)),
  'Dual survival curve must include Thin Long-Tail (<$15K) attrition points'
);
assert.equal(computeSurvivalBudgetBps(5499n, 0), 0n, 'Survival < 55% must allocate 0 bps risk budget');
assert.equal(computeSurvivalBudgetBps(5500n, 0), 200n, 'Survival = 55% must allocate 200 bps floor');
assert.equal(computeSurvivalBudgetBps(8500n, 0), 1000n, 'Survival >= 85% must allocate 1000 bps cap');
for (const p of LIVE_PRESETS) {
  assert.ok(isValidSolanaMint(p.mint), `Preset ${p.id} must have valid 32-byte Base58 Solana mint`);
}
assert.equal(isValidSolanaMint('not-a-valid-mint!'), false, 'Invalid mint must be rejected');
assert.equal(isValidSolanaMint('1'.repeat(44)), false, '44-byte all-1 Base58 string must fail 32-byte PublicKey check');
assert.equal(isValidSolanaMint('z'.repeat(44)), false, 'Overflow >32-byte Base58 string must fail PublicKey check');

// Fail-closed bankroll guard & Vercel object-body 16KB cap
const invalidBankrollFw = evaluateFirewall({
  tokenData: { mint: LIVE_PRESETS[0].mint, symbol: 'NVDAx', priceUsd: 100, activePoolReserveUsd: 1_000_000, volume24hUsd: 500_000, poolAgeDays: 200 },
  bankrollUsd: Number.NaN,
  asOfTs: '2026-12-15T00:00:00Z'
});
assert.equal(invalidBankrollFw.sMaxCents, '0', 'NaN bankrollUsd must fail closed to 0 cents');
await assert.rejects(
  () => readBoundedJsonBody({ body: { pad: 'A'.repeat(20_000) } }),
  (err) => err.statusCode === 413,
  'Pre-parsed object body > 16KB (Vercel) must throw 413'
);
await assert.rejects(
  () => readBoundedJsonBody({ body: '{bad json' }),
  (err) => err.statusCode === 400,
  'Malformed JSON body must throw 400'
);
assert.equal(usdToCentsBigInt(19.99), 1999n, '19.99 must convert to exact 1999n cents without float drift');
assert.equal(usdToCentsBigInt(114.99), 11499n, '114.99 must convert to exact 11499n cents');
assert.equal(usdToCentsBigInt(259.85), 25985n, '259.85 must convert to exact 25985n cents');
assert.equal(usdToCentsBigInt(19.999), 1999n, 'Sub-cent fraction 19.999 must floor fail-closed to 1999n');
assert.equal(usdToCentsBigInt(1e25), 100_000_000_000_000_000n, 'Astronomical spoofed floats (>=1e21) must clamp cleanly without BigInt scientific-notation crash');

// True Quarter-Kelly (1/4) verification
assert.equal(
  computeQuarterKellyBps(6000n, 15000n, 0),
  833n,
  'Quarter-Kelly at p=60%, b=1.50:1 must equal floor(3333 / 4) = 833 bps'
);

// Exact BigInt slippage ladder, cent-conserving Almgren-Chriss TWAP & real Ed25519 Solana cryptographic signature verification
const ladder = buildAmmSlippageLadder(97947, 25000, 97947n);
const capRow = ladder.find((r) => r.isCap);
assert.ok(capRow && capRow.sizeUsd === 979.47 && capRow.status === 'ALLOWED', 'Exact S_max cent row must be ALLOWED');
const twap = buildTwapSchedule(1505.37, 500000, 2.5);
assert.equal(twap.length, 5, 'TWAP schedule must generate 5 tranches');
assert.ok(
  twap.every((r) => r.totalScheduledCents === '150537'),
  'Every TWAP schedule row must conserve 100% of targetCents (zero lost remainder cents)'
);

// Real Ed25519 Solana keypair + Base58 32-byte encode/decode + Memo SHA-256 cryptographic signature check
const BASE58_ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function encodeBase58(buf) {
  let zeros = 0;
  while (zeros < buf.length && buf[zeros] === 0) zeros++;
  const digits = [0];
  for (let i = zeros; i < buf.length; i++) {
    let carry = buf[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  return '1'.repeat(zeros) + digits.reverse().map((d) => BASE58_ALPHA[d]).join('');
}
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const rawPub32 = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
const solPubBase58 = encodeBase58(rawPub32);
assert.equal(rawPub32.length, 32);
assert.ok(isValidSolanaMint(solPubBase58), 'Generated Ed25519 32-byte Solana public key must pass Base58 validation');
assert.deepEqual(Buffer.from(decodeBase58(solPubBase58)), rawPub32, 'Base58 decode must round-trip exact 32 Ed25519 bytes');
const memoPayloadBuf = Buffer.from('FW1|NVDAx|Xsc9qvGR|B=25000|SMAX=1822.50|a1b2c3d4e5f6', 'utf8');
const edSig = crypto.sign(null, memoPayloadBuf, privateKey);
assert.equal(edSig.length, 64, 'Solana Ed25519 signature must be 64 bytes');
assert.ok(crypto.verify(null, memoPayloadBuf, publicKey, edSig), 'Ed25519 Memo signature verification must pass');

// Deterministic Agent Risk Profile liquidity rotation tests
const mkTok = (overrides) => ({
  mint: '11111111111111111111111111111111',
  solscanUrl: 'https://solscan.io/token/11111111111111111111111111111111',
  symbol: 'TEST',
  name: 'Test Token',
  category: 'xstocks',
  isRwa: true,
  imageUrl: 'https://example.com/icon.png',
  priceUsd: 100,
  activePoolReserveUsd: 1_000_000,
  volume24hUsd: 500_000,
  poolAgeDays: 200,
  seasonedAgeDays: 200,
  gtScore: 85,
  top10HoldersPct: 20,
  hourlyVolPct: 0.8,
  backpack: null,
  securityFlags: { honeypot: false, unsafeAuthority: false, rwaPermanentDelegate: true },
  ...overrides
});

const baseUniverse = [
  mkTok({
    mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    symbol: 'NVDAx',
    activePoolReserveUsd: 2_400_000,
    backpack: { symbol: 'NVDA.US_USDC_PERP', markPrice: 130, basisBps: -12, dislocated: false, fundingAprPct: 8 }
  }),
  mkTok({
    mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',
    symbol: 'AAPLx',
    activePoolReserveUsd: 300_000,
    volume24hUsd: 400_000
  }),
  mkTok({
    mint: '6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx',
    symbol: 'STONK',
    category: 'stonks',
    isRwa: false,
    activePoolReserveUsd: 900_000,
    volume24hUsd: 600_000
  }),
  mkTok({
    mint: 'Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj',
    symbol: 'SNDKx',
    activePoolReserveUsd: 7_100,
    volume24hUsd: 5_000
  }),
  mkTok({
    mint: '8t5C4AWDg4CroMChxdo7rG2e8nJM31QG2GG7Czx9X7x2',
    symbol: 'SNDK',
    category: 'stonks',
    isRwa: false,
    activePoolReserveUsd: 11_000,
    volume24hUsd: 4_000
  })
];

// A: SNDKx is thinnest (<$15K) -> occupies THIN POOL VETO
const profA = selectAgentRiskProfiles(baseUniverse, '2026-12-08T12:00:00Z');
assert.equal(profA.length, 4);
assert.equal(new Set(profA.map((p) => p.mint)).size, 4, 'Agent profiles must have 4 unique mints');
assert.equal(profA[3].symbol, 'SNDKx');
assert.equal(profA[3].tag, 'THIN POOL VETO');

// B: SNDKx gains liquidity ($280K) -> Agent automatically rotates SNDKx out and promotes SNDK ($11K)
const upgradedUniverse = baseUniverse.map((t) =>
  t.symbol === 'SNDKx' ? { ...t, activePoolReserveUsd: 280_000, volume24hUsd: 50_000 } : t
);
const profB = selectAgentRiskProfiles(upgradedUniverse, '2026-12-08T12:00:00Z');
assert.equal(profB[3].symbol, 'SNDK', 'When SNDKx gains liquidity, Agent must rotate to next thin/veto pool');
assert.equal(profB[3].tag, 'THIN POOL VETO');

// C: All pools become deeply liquid -> Agent switches Slot 4 to THINNEST POOL WATCH
const allLiquidUniverse = upgradedUniverse.map((t) =>
  t.symbol === 'SNDK' ? { ...t, activePoolReserveUsd: 45_000, volume24hUsd: 12_000, poolAgeDays: 40, seasonedAgeDays: 40 } : t
);
const profC = selectAgentRiskProfiles(allLiquidUniverse, '2026-12-08T12:00:00Z');
assert.equal(profC[3].tag, 'THINNEST POOL WATCH', 'With 0 vetoed pools, Agent must watch thinnest live pool');
assert.equal(profC[3].symbol, 'SNDK');

console.log('✓ [1/8] Cohorts, BigInt cents, Quarter-Kelly (1/4), TWAP & Agent liquidity rotation verified');

// 2. 2,000-Case Randomized Fuzzing of all 3 Risk Invariants (BigInt exact math)
let seed = 0x5eed1234;
function nextRand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed;
}

for (let i = 0; i < 2000; i++) {
  const B = BigInt((nextRand() % 500_000_000) + 100); // $1 to $5M in cents
  const L = BigInt(nextRand() % 2_000_000_000);       // $0 to $20M in cents
  const L2 = L > 0n ? BigInt(nextRand() % Number(L + 1n)) : 0n; // L' <= L
  const p = BigInt(nextRand() % 10_001);              // 0..10000 bps
  const b = BigInt((nextRand() % 25_000) + 10_000);   // 1.0x..3.5x net odds ratio
  const k = computeQuarterKellyBps(p, b);
  const veto = (nextRand() & 7) === 0;

  const sMax = computeSMaxExact({
    bankrollCents: B,
    liquidityCents: L,
    survivalBps: p,
    kellyBps: k,
    securityVeto: veto
  });

  // Theorem 1: no_ruin_cap
  assert.ok(sMax >= 0n && sMax <= mulBps(B, F_MAX_BPS), 'Theorem 1 violated: S_max > f_max * B');
  if (p < P_MIN_BPS) {
    assert.equal(sMax, 0n, 'Theorem 1 violated: p < P_MIN_BPS must yield S_max = 0');
  }

  // Theorem 2: amm_slippage_bound
  assert.ok(sMax <= ammCapCents(L), 'Theorem 2 violated: S_max > alpha * L');
  assert.equal(ammCapCents(L), mulBps(L, ALPHA_AMM_BPS));

  // Theorem 3: security_veto_and_monotonicity
  const sMaxVeto = computeSMaxExact({
    bankrollCents: B,
    liquidityCents: L,
    survivalBps: p,
    kellyBps: k,
    securityVeto: true
  });
  assert.equal(sMaxVeto, 0n, 'Theorem 3a violated: securityVeto must force S_max = 0');

  const sMaxSmallerL = computeSMaxExact({
    bankrollCents: B,
    liquidityCents: L2,
    survivalBps: p,
    kellyBps: k,
    securityVeto: veto
  });
  assert.ok(sMaxSmallerL <= sMax, 'Theorem 3b violated: monotonicity in liquidity L');
}
console.log('✓ [2/8] 2,000 randomized fuzz cases passed all 3 risk invariants (100% exact BigInt)');

// 3. Live CoinGecko Snapshot, Singleflight, Quote-Token OHLCV (ZCAT) & Timeframe S_max Invariance
const nvdaxMint = LIVE_PRESETS[0].mint;
const stonkMint = LIVE_PRESETS[2].mint;
const zcatMint = 'HcRLc9VDgjLeK154xDawfb1dmVJ98DoSqcwTHGqiDeJR';

const [s1, s2] = await Promise.all([
  fetchSolanaTokenSnapshot(nvdaxMint),
  fetchSolanaTokenSnapshot(nvdaxMint)
]);
const f1 = evaluateFirewall({ tokenData: s1.tokenData, bankrollUsd: 25000, asOfTs: s1.fetchedAt });
const f2 = evaluateFirewall({ tokenData: s2.tokenData, bankrollUsd: 25000, asOfTs: s2.fetchedAt });
assert.equal(f1.proof.hash, f2.proof.hash, 'Singleflight evaluations must yield identical SHA-256');
assert.ok(f1.invariants.verified, 'Evaluated invariants flag must be true');
assert.equal(s1.tokenData.solscanUrl, solscanTokenUrl(nvdaxMint), 'Must attach direct Solscan token URL');

// Verify ZCAT quote-token OHLCV fix (candles must match ZCAT ~$0.01-$1, never ZEC ~$700+)
const zcatSnap = await fetchSolanaTokenSnapshot(zcatMint, '72h');
if (zcatSnap.tokenData.ohlcv.length > 0 && zcatSnap.tokenData.priceUsd > 0) {
  const lastClose = zcatSnap.tokenData.ohlcv.at(-1).c;
  const ratio = lastClose / zcatSnap.tokenData.priceUsd;
  assert.ok(
    ratio > 0.25 && ratio < 4.0,
    `Quote-token OHLCV mismatch on ZCAT: spot=${zcatSnap.tokenData.priceUsd} vs candle=${lastClose}`
  );
}

// Verify timeframe zoom invariance (24h vs 72h vs 7d must yield identical S_max and survivalPct)
const [st24, st72, st7d] = await Promise.all([
  fetchSolanaTokenSnapshot(stonkMint, '24h'),
  fetchSolanaTokenSnapshot(stonkMint, '72h'),
  fetchSolanaTokenSnapshot(stonkMint, '7d')
]);
const fw24 = evaluateFirewall({ tokenData: st24.tokenData, bankrollUsd: 25000, asOfTs: st72.fetchedAt });
const fw72 = evaluateFirewall({ tokenData: st72.tokenData, bankrollUsd: 25000, asOfTs: st72.fetchedAt });
const fw7d = evaluateFirewall({ tokenData: st7d.tokenData, bankrollUsd: 25000, asOfTs: st72.fetchedAt });
assert.equal(fw24.sMaxCents, fw72.sMaxCents, '24H and 72H chart zoom must produce identical S_max');
assert.equal(fw7d.sMaxCents, fw72.sMaxCents, '7D and 72H chart zoom must produce identical S_max');
console.log(`✓ [3/8] Singleflight, ZCAT quote-token OHLCV & 24H/72H/7D S_max invariance verified ($STONK S_max=$${fw72.sMaxUsd.toFixed(2)})`);

// 4. HTTP Server, Static Assets, Favicon, SEO & Security Headers
const srv = spawn('node', ['server.mjs'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe']
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Server startup timeout')), 5000);
  srv.stdout.on('data', (d) => {
    if (d.toString().includes(String(PORT))) {
      clearTimeout(timer);
      resolve();
    }
  });
});

try {
  for (const p of ['/', '/style.css', '/app.js', '/favicon.svg', '/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/Solana.svg', '/coingeko.svg', '/TargesFi%20Logo.png', '/xcom.svg']) {
    const r = await fetch(`http://localhost:${PORT}${p}`);
    assert.equal(r.status, 200, `Expected 200 OK for ${p}, got ${r.status}`);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', `Missing nosniff header on ${p}`);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', `Missing X-Frame-Options on ${p}`);
    assert.ok(r.headers.get('content-security-policy')?.includes("default-src 'self'"), `Missing CSP header on ${p}`);
  }
  console.log('✓ [4/8] Static assets, SEO files & security headers verified (200 OK)');

  // 5. Server-side S_max enforcement, 30-asset Matrix === Evaluate exact parity & Solscan URLs
  const trapMint = LIVE_PRESETS[3].mint;
  const vetoSwap = await fetch(`http://localhost:${PORT}/api/swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mint: trapMint, bankrollUsd: 5000, amountUsd: 100 })
  });
  assert.equal(vetoSwap.status, 403, 'Vetoed trap pool must be blocked with 403 Forbidden on /api/swap');

  const overCapSwap = await fetch(`http://localhost:${PORT}/api/swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mint: nvdaxMint, bankrollUsd: 1000, amountUsd: 900 })
  });
  assert.equal(overCapSwap.status, 403, 'Order exceeding 10% bankroll S_max cap must return 403 Forbidden');

  const matrixRes = await fetch(`http://localhost:${PORT}/api/matrix?bankroll=25000`);
  assert.equal(matrixRes.status, 200, 'Expected 200 OK for /api/matrix');
  const matrixJson = await matrixRes.json();
  assert.equal(matrixJson.rows.length, 34, 'Matrix must return all 34 xStocks, Backpack Securities & Stonks assets');
  const stonkRows = matrixJson.rows.filter((r) => r.category === 'stonks');
  assert.equal(stonkRows.length, 6, 'Matrix must include all 6 Stonks ($STONK, $ZCAT, $RAYCAT, $PURR, $SNDK, $ALLINU)');
  assert.ok(stonkRows.every((r) => r.priceUsd > 0), 'All 6 Stonks must have live USD prices');
  assert.ok(
    matrixJson.rows.every((r) => r.solscanUrl === `https://solscan.io/token/${r.mint}`),
    'Every Matrix row must expose direct https://solscan.io/token/<mint> URL'
  );
  assert.equal(matrixJson.agentProfiles.length, 4, 'Matrix must include 4 dynamic Agent Risk Profiles');
  assert.equal(
    new Set(matrixJson.agentProfiles.map((p) => p.mint)).size,
    4,
    'Live Agent Risk Profiles must be 4 unique assets'
  );
  assert.ok(
    matrixJson.agentProfiles.every((p) => p.solscanUrl === `https://solscan.io/token/${p.mint}`),
    'Every Agent Risk Profile must expose direct Solscan token link'
  );

  // Verify Matrix === Evaluate exact parity on STONK & XAUt0
  for (const checkMint of [stonkMint, 'AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P']) {
    const mRow = matrixJson.rows.find((r) => r.mint === checkMint);
    const evRes = await fetch(`http://localhost:${PORT}/api/evaluate?mint=${checkMint}&bankroll=25000&timeframe=24h`);
    const evJson = await evRes.json();
    assert.equal(
      mRow.sMaxUsd,
      evJson.sMaxUsd,
      `Matrix vs Evaluate S_max mismatch for ${mRow.symbol}: matrix=${mRow.sMaxUsd} vs eval=${evJson.sMaxUsd}`
    );
    assert.equal(
      mRow.survivalPct,
      evJson.survival.survivalPct,
      `Matrix vs Evaluate survivalPct mismatch for ${mRow.symbol}`
    );
  }

  assert.ok(
    matrixJson.rows.some((r) => Array.isArray(r.sparkline) && r.sparkline.length >= 10),
    'Matrix rows must include real 24h OHLCV sparkline arrays'
  );

  // Live approved /api/swap test (Jupiter Swap v1 quote + Mainnet VersionedTransaction pre-flight)
  const approvedSwapRes = await fetch(`http://localhost:${PORT}/api/swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      mint: stonkMint,
      bankrollUsd: 25000,
      amountUsd: 50,
      slippageBps: 50,
      userPublicKey: '11111111111111111111111111111111'
    })
  });
  assert.equal(approvedSwapRes.status, 200, 'Approved swap within S_max must return 200 OK');
  const approvedSwapJson = await approvedSwapRes.json();
  assert.equal(approvedSwapJson.approved, true);
  assert.ok(BigInt(approvedSwapJson.quote.outAmount) > 0n, 'Jupiter Swap v1 must return positive atomic outAmount');
  assert.ok(
    approvedSwapJson.solanaTx && approvedSwapJson.solanaTx.swapTransaction && approvedSwapJson.solanaTx.simulationSlot > 0,
    'Approved /api/swap must assemble base64 VersionedTransaction and report live Mainnet simulationSlot'
  );

  // Live /api/wallet Mainnet RPC balance + USDT + target Token-2022 mint + LRU cache test
  const walletRes = await fetch(`http://localhost:${PORT}/api/wallet?address=11111111111111111111111111111111&mint=${nvdaxMint}`);
  assert.equal(walletRes.status, 200, 'Expected 200 OK for /api/wallet Mainnet RPC lookup');
  const walletJson = await walletRes.json();
  assert.equal(walletJson.cluster, 'mainnet-beta');
  assert.ok(walletJson.solPriceUsd > 0, '/api/wallet must value SOL with live CoinGecko spot price');
  assert.equal(walletJson.targetToken?.mint, nvdaxMint, '/api/wallet must inspect audited SPL/Token-2022 mint');
  const walletCachedRes = await fetch(`http://localhost:${PORT}/api/wallet?address=11111111111111111111111111111111&mint=${nvdaxMint}`);
  const walletCachedJson = await walletCachedRes.json();
  assert.equal(walletCachedJson.cached, true, '/api/wallet must serve 15s LRU cache on repeated lookups');
  const xautRow = matrixJson.rows.find((r) => r.symbol === 'XAUt0');
  assert.ok(xautRow && xautRow.sMaxUsd > 0, 'Seasoned Tether Gold (XAUt0) multi-pool must not be falsely vetoed');

  const bpCount = matrixJson.rows.filter((r) => Boolean(r.backpack)).length;
  assert.ok(bpCount >= 10, `Expected >= 10 live Backpack Securities/Perp links, got ${bpCount}`);

  const searchRes = await fetch(`http://localhost:${PORT}/api/search?q=BONK`);
  assert.equal(searchRes.status, 200, 'Expected 200 OK for /api/search');
  const searchJson = await searchRes.json();
  assert.ok(searchJson.results.length > 0, 'Universal SPL/Token-2022 search must return live Solana results');
  assert.ok(
    searchJson.results.every((r) => r.solscanUrl.startsWith('https://solscan.io/token/')),
    'Every search result must include direct Solscan token link'
  );

  // Direct external Solana CA lookup (JUP - not in the 34-asset catalog)
  const jupCa = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
  const caRes = await fetch(`http://localhost:${PORT}/api/search?q=${jupCa}`);
  assert.equal(caRes.status, 200, 'Expected 200 OK for direct CA search');
  const caJson = await caRes.json();
  assert.equal(caJson.results[0]?.mint, jupCa, 'Direct CA search must resolve arbitrary Solana mint');
  assert.equal(caJson.results[0]?.symbol, 'JUP', 'Direct CA search must return exact onchain symbol (JUP)');
  assert.ok(caJson.results[0]?.priceUsd > 0, 'Direct CA search must return live USD price');

  const svgRes = await fetch(`http://localhost:${PORT}/api/card.svg?mint=${nvdaxMint}&bankroll=25000`);
  assert.equal(svgRes.status, 200);
  assert.ok(svgRes.headers.get('x-ratelimit-limit'), 'SVG card endpoint must enforce IP rate-limit headers');
  const svgTxt = await svgRes.text();
  assert.ok(svgTxt.includes('<svg') && svgTxt.includes('AMM 1% RESERVE CAP'), 'SVG card must include updated AMM 1% label');
  console.log(`✓ [5/8] Matrix === Evaluate exact parity, 34 Solscan links, direct CA lookup, XAUt0 & /api/card.svg verified`);

  // 6. Security Guards: Path Traversal, Malformed URI, 405 Method Not Allowed, NaN 400 & Oversized Body (413)
  const malformedRes = await fetch(`http://localhost:${PORT}/%E0%A4%A`);
  assert.equal(malformedRes.status, 400, 'Malformed URI must return 400');

  for (const route of ['/api/matrix', '/api/search?q=SOL', '/api/presets', '/api/wallet?address=11111111111111111111111111111111', `/api/card.svg?mint=${nvdaxMint}`]) {
    const m405 = await fetch(`http://localhost:${PORT}${route}`, { method: 'POST' });
    assert.equal(m405.status, 405, `POST ${route} must return 405 Method Not Allowed`);
  }

  for (const badRoute of ['/api/matrix?bankroll=abc', `/api/card.svg?mint=${nvdaxMint}&bankroll=abc`, '/api/wallet?address=invalid']) {
    const b400 = await fetch(`http://localhost:${PORT}${badRoute}`);
    assert.equal(b400.status, 400, `Invalid bankroll on ${badRoute} must return 400`);
  }

  const badSwapRes = await fetch(`http://localhost:${PORT}/api/swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mint: nvdaxMint, bankrollUsd: 'abc', amountUsd: 50, slippageBps: 'xyz' })
  });
  assert.equal(badSwapRes.status, 400, 'Invalid bankrollUsd/slippageBps on /api/swap must return 400');

  const badJsonRes = await fetch(`http://localhost:${PORT}/api/swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{invalid-json'
  });
  assert.equal(badJsonRes.status, 400, 'Malformed JSON on /api/swap must return 400 (not 502)');

  const bigBody = JSON.stringify({ mint: nvdaxMint, pad: 'A'.repeat(20_000) });
  const oversizeRes = await fetch(`http://localhost:${PORT}/api/evaluate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: bigBody
  });
  assert.equal(oversizeRes.status, 413, 'Payload > 16KB must return 413 Payload Too Large');
  console.log('✓ [6/8] Malformed URI (400), 405 guards, NaN input validation (400) & 16KB body cap (413) verified');
} finally {
  srv.kill();
}

// 7. UI Integrity & Aevo Monochromatic Design Compliance Scan
const htmlTxt = fs.readFileSync('public/index.html', 'utf8');
const cssTxt = fs.readFileSync('public/style.css', 'utf8');
const appTxt = fs.readFileSync('public/app.js', 'utf8');
assert.ok(
  htmlTxt.includes('id="survivalSvg" viewBox="0 0 640 230"') &&
    htmlTxt.includes('id="waterfallSvg" viewBox="0 0 640 230"'),
  'SVG viewBoxes must match 640x230 render height without clipping'
);
assert.ok(!CSP_HEADER.includes('unsafe-inline'), 'CSP must be 100% strict with zero unsafe-inline');
assert.ok(!htmlTxt.includes('style="') && !appTxt.includes('style="'), 'Zero inline style attributes allowed under strict CSP');
assert.ok(appTxt.includes('unsignedVtx.message.recentBlockhash'), 'Mainnet swap confirmation must use VersionedTransaction recentBlockhash');
assert.ok(!appTxt.includes('hash = (hash * 31 + mint.charCodeAt(i))'), 'Matrix sparklines must use real OHLCV closes (zero synthetic hash jitter)');
assert.ok(appTxt.includes('confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }'), 'Solana Devnet Memo must confirm tx with blockhash + lastValidBlockHeight');
assert.ok(!cssTxt.includes('#38bdf8') && !cssTxt.includes('#14f195'), 'Monochromatic Aevo skill forbids neon cyan/mint accents');
assert.ok(appTxt.includes('https://solscan.io/token/'), 'Frontend must wire direct Solscan token links');
assert.ok(htmlTxt.includes('id="btnTestBreach"') && htmlTxt.includes('id="equitySvg"') && htmlTxt.includes('id="sankeySvg"') && htmlTxt.includes('class="sortable-th"'), 'UI must include Test 403 Breach, Capital Sankey, Equity Curve Simulator & Sortable Matrix headers');
assert.ok(htmlTxt.includes('https://www.coingecko.com/en/api'), 'UI must include official clickable CoinGecko API attribution link');
console.log('✓ [7/8] UI viewBox geometry, Solscan links, CoinGecko attribution, Capital Sankey, 403 Breach & Equity Curve verified');

// 8. Strict Anti-Leak Secret Scan
let envKey = '';
try {
  const rawEnv = fs.readFileSync('.env', 'utf8');
  const m = rawEnv.match(/^COINGECKO_API_KEY=(.+)$/m);
  if (m) envKey = m[1].trim().replace(/^['"]|['"]$/g, '');
} catch {}

const filesToScan = [
  'server.mjs',
  'vercel.json',
  'README.md',
  'package.json',
  'data/cohorts.json',
  'data/catalog-baseline.json',
  'scripts/calibrate-cohorts.mjs',
  'lib/coingecko.mjs',
  'lib/riskEngine.mjs',
  'lib/jupiter.mjs',
  'lib/card.mjs',
  'lib/security.mjs',
  'api/evaluate.js',
  'api/swap.js',
  'api/wallet.js',
  'api/presets.js',
  'api/matrix.js',
  'api/search.js',
  'api/card.svg.js',
  'public/index.html',
  'public/style.css',
  'public/app.js'
];

for (const rel of filesToScan) {
  const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
  if (envKey && envKey.length > 8 && envKey !== 'your_analyst_key_here') {
    assert.ok(!content.includes(envKey), `CRITICAL: Secret leaked in ${rel}`);
  }
  assert.ok(!/CG-[A-Za-z0-9]{16,}/.test(content), `CRITICAL: CG-* API key pattern found in ${rel}`);
}
assert.ok(!appTxt.includes('COINGECKO_API_KEY'), 'Client JS must never reference COINGECKO_API_KEY');
console.log('✓ [8/8] Anti-leak security scan passed (0 exposed keys across all repository & client files)\n');
console.log('ALL VERIFICATION CHECKS PASSED.');
