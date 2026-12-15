import { fetchSolanaTokenSnapshot } from '../lib/coingecko.mjs';
import { USDC_MINT } from '../lib/riskEngine.mjs';
import {
  isValidSolanaMint,
  checkRateLimit,
  applySecurityHeaders,
  sanitizeErrorMessage
} from '../lib/security.mjs';

const WSOL_MINT = 'So11111111111111111111111111111111111111112';
const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const WALLET_TTL_MS = 15_000;
const MAX_WALLET_CACHE = 256;

const walletCache = new Map();
const walletInflight = new Map();

const MAINNET_RPCS = [
  process.env.SOLANA_MAINNET_RPC_URL,
  'https://api.mainnet-beta.solana.com'
].filter(Boolean);

function getLru(key) {
  if (!walletCache.has(key)) return null;
  const entry = walletCache.get(key);
  walletCache.delete(key);
  walletCache.set(key, entry);
  return entry;
}

function setLru(key, val) {
  if (walletCache.has(key)) walletCache.delete(key);
  else if (walletCache.size >= MAX_WALLET_CACHE) {
    const oldest = walletCache.keys().next().value;
    if (oldest !== undefined) walletCache.delete(oldest);
  }
  walletCache.set(key, val);
}

async function rpcCall(method, params) {
  let lastErr = 'Solana Mainnet RPC unavailable';
  for (const rpcUrl of MAINNET_RPCS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      if (!res.ok) {
        lastErr = `Solana RPC HTTP ${res.status}`;
        continue;
      }
      const json = await res.json();
      if (json.error) {
        lastErr = json.error.message || 'Solana RPC error';
        continue;
      }
      return json.result;
    } catch (e) {
      lastErr = e.message || 'Solana RPC timeout';
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastErr);
}

/** Exact BigInt dynamic-decimal summation across SPL & Token-2022 parsed accounts */
function sumParsedTokenAccounts(rpcAccounts) {
  let scaledMicro = 0n; // scaled to 1e6 for exact USD/token accounting
  let decimalsFound = null;
  let rawTotal = 0n;

  for (const acc of rpcAccounts?.value || []) {
    const tokAmt = acc?.account?.data?.parsed?.info?.tokenAmount;
    if (!tokAmt?.amount) continue;
    const rawAmt = BigInt(tokAmt.amount);
    const dec = Number(tokAmt.decimals ?? 6);
    if (decimalsFound === null) decimalsFound = dec;
    rawTotal += rawAmt;

    if (dec === 6) scaledMicro += rawAmt;
    else if (dec > 6) scaledMicro += rawAmt / 10n ** BigInt(dec - 6);
    else if (dec >= 0) scaledMicro += rawAmt * 10n ** BigInt(6 - dec);
  }

  return {
    uiAmount: Number(scaledMicro) / 1e6,
    rawAtomic: rawTotal.toString(),
    decimals: decimalsFound
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const rate = checkRateLimit(req);
  applySecurityHeaders(res, rate);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (!rate.ok) {
    res.statusCode = 429;
    res.end(JSON.stringify({ error: 'Rate limit exceeded', retryAfterSec: rate.retryAfterSec }));
    return;
  }

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const address = String(url.searchParams.get('address') || '').trim();
    const targetMint = String(url.searchParams.get('mint') || '').trim();

    if (!isValidSolanaMint(address)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Invalid 32-byte Solana Base58 wallet address' }));
      return;
    }
    if (targetMint && !isValidSolanaMint(targetMint)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Invalid 32-byte Solana target mint address' }));
      return;
    }

    const cacheKey = `${address}|${targetMint}`;
    const hit = getLru(cacheKey);
    if (hit && Date.now() - hit.ts < WALLET_TTL_MS) {
      res.statusCode = 200;
      res.end(JSON.stringify({ ...hit.payload, cached: true }));
      return;
    }

    let task = walletInflight.get(cacheKey);
    if (!task) {
      task = (async () => {
        const checkTarget =
          targetMint &&
          targetMint !== USDC_MINT &&
          targetMint !== USDT_MINT &&
          targetMint !== WSOL_MINT;

        const [balResult, usdcAccs, usdtAccs, targetAccs, solSnap] = await Promise.all([
          rpcCall('getBalance', [address, { commitment: 'confirmed' }]),
          rpcCall('getTokenAccountsByOwner', [
            address,
            { mint: USDC_MINT },
            { encoding: 'jsonParsed', commitment: 'confirmed' }
          ]),
          rpcCall('getTokenAccountsByOwner', [
            address,
            { mint: USDT_MINT },
            { encoding: 'jsonParsed', commitment: 'confirmed' }
          ]),
          checkTarget
            ? rpcCall('getTokenAccountsByOwner', [
                address,
                { mint: targetMint },
                { encoding: 'jsonParsed', commitment: 'confirmed' }
              ]).catch(() => ({ value: [] }))
            : Promise.resolve({ value: [] }),
          fetchSolanaTokenSnapshot(WSOL_MINT, '72h')
        ]);

        const lamports = BigInt(balResult?.value ?? 0);
        const solBalance = Number(lamports) / 1e9;
        const solPriceUsd = Number(solSnap?.tokenData?.priceUsd || 0);
        const solValueUsd = solBalance * solPriceUsd;

        const usdc = sumParsedTokenAccounts(usdcAccs);
        const usdt = sumParsedTokenAccounts(usdtAccs);
        const target = checkTarget ? sumParsedTokenAccounts(targetAccs) : null;

        const stableBalanceUsd = usdc.uiAmount + usdt.uiAmount;
        const totalLiquidUsd = Math.floor((stableBalanceUsd + solValueUsd) * 100) / 100;

        const payload = {
          address,
          cluster: 'mainnet-beta',
          cached: false,
          solscanAccountUrl: `https://solscan.io/account/${encodeURIComponent(address)}`,
          solBalance: Number(solBalance.toFixed(6)),
          solPriceUsd: Number(solPriceUsd.toFixed(2)),
          solValueUsd: Number(solValueUsd.toFixed(2)),
          usdcBalance: Number(usdc.uiAmount.toFixed(2)),
          usdtBalance: Number(usdt.uiAmount.toFixed(2)),
          stableBalanceUsd: Number(stableBalanceUsd.toFixed(2)),
          targetToken: target
            ? {
                mint: targetMint,
                balance: Number(target.uiAmount.toFixed(6)),
                rawAtomic: target.rawAtomic,
                decimals: target.decimals
              }
            : null,
          totalLiquidUsd,
          canApplyAsBankroll: totalLiquidUsd >= 10,
          suggestedBankrollUsd: totalLiquidUsd >= 10 ? Math.min(10_000_000, totalLiquidUsd) : null,
          attribution: 'Data powered by CoinGecko API + Solana Mainnet RPC'
        };
        setLru(cacheKey, { ts: Date.now(), payload });
        return payload;
      })();
      walletInflight.set(cacheKey, task);
    }

    let out;
    try {
      out = await task;
    } finally {
      walletInflight.delete(cacheKey);
    }

    res.statusCode = 200;
    res.end(JSON.stringify(out));
  } catch (err) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: sanitizeErrorMessage(err) }));
  }
}
