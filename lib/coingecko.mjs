import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let CATALOG_BASELINE = {};
try {
  const rawBase = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../data/catalog-baseline.json'), 'utf8')
  );
  CATALOG_BASELINE = rawBase?.assets || {};
} catch {}

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const PUBLIC_GECKO_BASE = 'https://api.geckoterminal.com/api/v2';
const BACKPACK_MARK_URL = 'https://api.backpack.exchange/api/v1/markPrices';
const TOKEN_TTL_MS = 45_000;
const OHLCV_TTL_MS = 300_000;
const INFO_TTL_MS = 600_000;
const MAX_CACHE_ENTRIES = 512;
const FETCH_TIMEOUT_MS = 10_000;

const tokenCache = new Map();
const ohlcvCache = new Map();
const infoCache = new Map();
const searchCache = new Map();
const matrixCache = { ts: 0, data: null };
const backpackCache = { ts: 0, map: new Map() };
const inflight = new Map();
let upstreamBackoffUntil = 0;

const TIMEFRAME_MAP = {
  '24h': { unit: 'minute', aggregate: 15, limit: 96, candleHours: 0.25 },
  '72h': { unit: 'hour', aggregate: 1, limit: 72, candleHours: 1 },
  '7d': { unit: 'hour', aggregate: 4, limit: 42, candleHours: 4 }
};

const COMMON_QUOTE_MINTS = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  'So11111111111111111111111111111111111111112'   // WSOL
]);

export const CATALOG_ASSETS = [
  // xStocks · Token-2022 US Equities & ETFs (17)
  { mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', symbol: 'NVDAx', name: 'NVIDIA Corp.', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'NVDA.US_USDC_PERP' },
  { mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', symbol: 'SPYx', name: 'SPDR S&P 500 ETF', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'SPY.US_USDC_PERP' },
  { mint: 'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ', symbol: 'QQQx', name: 'Invesco QQQ Trust ETF', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'QQQ.US_USDC_PERP' },
  { mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', symbol: 'TSLAx', name: 'Tesla Inc.', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'TSLA.US_USDC_PERP' },
  { mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp', symbol: 'AAPLx', name: 'Apple Inc.', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'AAPL.US_USDC_PERP' },
  { mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN', symbol: 'GOOGLx', name: 'Alphabet Inc.', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'GOOGL.US_USDC_PERP' },
  { mint: 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg', symbol: 'AMZNx', name: 'Amazon.com Inc.', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'AMZN.US_USDC_PERP' },
  { mint: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX', symbol: 'MSFTx', name: 'Microsoft Corp.', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'MSFT.US_USDC_PERP' },
  { mint: 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu', symbol: 'METAx', name: 'Meta Platforms', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'META.US_USDC_PERP' },
  { mint: 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1', symbol: 'CRCLx', name: 'Circle Internet Group', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'CRCL.US_USDC_PERP' },
  { mint: 'XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg', symbol: 'HOODx', name: 'Robinhood Markets', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'HOOD.US_USDC_PERP' },
  { mint: 'Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj', symbol: 'SNDKx', name: 'SanDisk Corp.', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: 'SNDK.US_USDC_PERP' },
  { mint: 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2', symbol: 'MCDx', name: "McDonald's Corp.", category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: null },
  { mint: 'Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu', symbol: 'COINx', name: 'Coinbase Global', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: null },
  { mint: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ', symbol: 'MSTRx', name: 'Strategy Inc.', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: null },
  { mint: 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4', symbol: 'PLTRx', name: 'Palantir Technologies', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: null },
  { mint: 'Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH', symbol: 'STRCx', name: 'Strategy Pref A', category: 'xstocks', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: null },
  // Backpack Security · Native Solana Equities & Pre-IPO Securities (7)
  { mint: 'MUxEsUKSMACyw5fZf68wxf5FLnZVhtU9CwH8uNNGay1', symbol: 'MU', name: 'Micron Technology', category: 'backpack', isRwa: true, issuer: 'Backpack Security', backpackSymbol: 'MU.US_USDC_PERP' },
  { mint: 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe', symbol: 'ANT', name: 'Anthropic PBC (Pre-IPO)', category: 'backpack', isRwa: true, issuer: 'Backpack Security · Pre-IPO', backpackSymbol: 'ANT.US_USDC_PERP', fallbackIcon: 'https://coin-images.coingecko.com/coins/images/102180104/large/ANTx.png?1793861573' },
  { mint: 'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb', symbol: 'SPCX', name: 'SpaceX (Pre-IPO)', category: 'backpack', isRwa: true, issuer: 'Backpack Security · Pre-IPO', backpackSymbol: 'SPCX.US_USDC_PERP' },
  { mint: 'SKHYhSjuRWHgikq8eRKbtBbpABgJSkd7ytQV14i9EQ3', symbol: 'SKHY', name: 'SK Hynix Inc.', category: 'backpack', isRwa: true, issuer: 'Backpack Security', backpackSymbol: 'SKHY.US_USDC_PERP' },
  { mint: 'PreweJYECqtQwBtpxHL171nL2K6umo692gTm7Q3rpgF', symbol: 'OPENAI', name: 'OpenAI (Pre-IPO)', category: 'backpack', isRwa: true, issuer: 'Backpack Security · Pre-IPO', backpackSymbol: null },
  { mint: 'DRAMjSWR7HRfJKjRkvQWYL2bcaejaVhuxEcjf4pAY4Cw', symbol: 'DRAM', name: 'DRAM Memory Index', category: 'backpack', isRwa: true, issuer: 'Backpack Security', backpackSymbol: 'DRAM.US_USDC_PERP' },
  { mint: 'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES', symbol: 'AMD', name: 'Advanced Micro Devices', category: 'backpack', isRwa: true, issuer: 'Backpack Security', backpackSymbol: 'AMD.US_USDC_PERP' },
  // Stonks (StonkFun / Solana Equity-Culture Tokens) (6)
  { mint: '6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx', symbol: 'STONK', name: 'StonkFun Token', category: 'stonks', isRwa: false, issuer: 'StonkFun · Solana', backpackSymbol: null },
  { mint: 'HcRLc9VDgjLeK154xDawfb1dmVJ98DoSqcwTHGqiDeJR', symbol: 'ZCAT', name: 'ZCAT Stonk', category: 'stonks', isRwa: false, issuer: 'Stonks · Solana', backpackSymbol: null },
  { mint: 'CFNRDaxFcvRwRSNnA5cHrCCr6AHhk9dNkHWpRUjNupFL', symbol: 'RAYCAT', name: 'Raydium Cat', category: 'stonks', isRwa: false, issuer: 'Stonks · Solana', backpackSymbol: null },
  { mint: '8RNUw4N655VSrZKuhGdywhbSMDTrheguFPfxbpE2NZHQ', symbol: 'PURR', name: 'Hypurr', category: 'stonks', isRwa: false, issuer: 'Stonks · Solana', backpackSymbol: null },
  { mint: '8t5C4AWDg4CroMChxdo7rG2e8nJM31QG2GG7Czx9X7x2', symbol: 'SNDK', name: 'Sand Kitten', category: 'stonks', isRwa: false, issuer: 'Stonks · Solana', backpackSymbol: null },
  { mint: '4MMQY9bwkxxTtsK3W227Q5ABT6yFY8Pmn9Ze7wmAXKY8', symbol: 'ALLINU', name: 'ALLINU', category: 'stonks', isRwa: false, issuer: 'Stonks · Solana', backpackSymbol: null },
  // RWA Treasuries, Gold & Hard Money (4)
  { mint: 'A1KLoBrKBde8Ty9qtNQUtq3C2ortoC3u7twggz7sEto6', symbol: 'USDY', name: 'Ondo US Dollar Yield', category: 'rwa_yield_gold', isRwa: true, issuer: 'Ondo Finance', backpackSymbol: null },
  { mint: 'AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P', symbol: 'XAUt0', name: 'Tether Gold', category: 'rwa_yield_gold', isRwa: true, issuer: 'Tether · LayerZero', backpackSymbol: 'PAXG_USDC_PERP' },
  { mint: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re', symbol: 'GLDx', name: 'SPDR Gold Shares ETF', category: 'rwa_yield_gold', isRwa: true, issuer: 'xStocks · Token-2022', backpackSymbol: null },
  { mint: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', symbol: 'cbBTC', name: 'Coinbase Wrapped BTC', category: 'rwa_yield_gold', isRwa: false, issuer: 'Coinbase Custody', backpackSymbol: 'BTC_USDC_PERP' }
];

const RWA_MINTS = new Set(CATALOG_ASSETS.filter((a) => a.isRwa).map((a) => a.mint));
const CATALOG_BY_MINT = new Map(CATALOG_ASSETS.map((a) => [a.mint, a]));

export const LIVE_PRESETS = [
  {
    id: 'rwa_nvdax',
    tag: 'BACKPACK PERP',
    tone: 'pos',
    symbol: 'NVDAx',
    name: 'NVIDIA xStock · $25K',
    mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    defaultBankroll: 25000,
    caption: 'Live NVDAx vs Backpack NVDA.US_USDC_PERP basis & 10% No-Ruin Cap'
  },
  {
    id: 'rwa_aaplx',
    tag: 'AMM 1% + TWAP',
    tone: 'neutral',
    symbol: 'AAPLx',
    name: 'Apple xStock · $100K',
    mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',
    defaultBankroll: 100000,
    caption: 'Token-2022 RWA · AMM 1% reserve cap + Almgren-Chriss TWAP split'
  },
  {
    id: 'stonk_main',
    tag: 'STONKS',
    tone: 'warn',
    symbol: 'STONK',
    name: 'StonkFun ($STONK) · $25K',
    mint: '6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx',
    defaultBankroll: 25000,
    caption: 'High-volume Solana Stonk pool · Canonical 1h OHLCV & vol-damped Quarter-Kelly'
  },
  {
    id: 'rwa_sndkx',
    tag: 'THIN POOL VETO',
    tone: 'neg',
    symbol: 'SNDKx',
    name: 'SanDisk xStock · $10K',
    mint: 'Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj',
    defaultBankroll: 10000,
    caption: 'Thin RWA pool (<$15K TVL) · Fail-closed VETO to $0.00'
  }
];

export function solscanTokenUrl(mint) {
  return `https://solscan.io/token/${encodeURIComponent(mint)}`;
}

function getServerApiKey() {
  const fromEnv = process.env.COINGECKO_API_KEY;
  if (fromEnv && fromEnv !== 'your_analyst_key_here') return fromEnv.trim();
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    const raw = fs.readFileSync(envPath, 'utf8');
    const match = raw.match(/^COINGECKO_API_KEY=(.+)$/m);
    if (match) {
      const val = match[1].trim().replace(/^['"]|['"]$/g, '');
      if (val && val !== 'your_analyst_key_here') return val;
    }
  } catch {}
  return '';
}

function getBoundedCache(map, key) {
  if (!map.has(key)) return undefined;
  const val = map.get(key);
  // True LRU promotion on read
  map.delete(key);
  map.set(key, val);
  return val;
}

function setBoundedCache(map, key, value) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await worker(items[cur], cur);
    }
  });
  await Promise.all(runners);
  return results;
}

async function fetchJsonWithTimeout(url, headers = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    const latencyMs = Date.now() - t0;
    if (res.status === 429) {
      const retrySec = Math.min(60, Math.max(5, Number(res.headers.get('retry-after') || 15)));
      upstreamBackoffUntil = Date.now() + retrySec * 1000;
      return { ok: false, status: 429, latencyMs, data: null };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, latencyMs, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, latencyMs, data };
  } catch {
    return { ok: false, status: 0, latencyMs: Date.now() - t0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch live Backpack Securities & Crypto perp mark prices + funding rates (45s cache) */
async function fetchBackpackMarkMap() {
  const now = Date.now();
  if (backpackCache.map.size > 0 && now - backpackCache.ts < TOKEN_TTL_MS) {
    return backpackCache.map;
  }
  const res = await fetchJsonWithTimeout(BACKPACK_MARK_URL, { accept: 'application/json' });
  if (res.ok && Array.isArray(res.data)) {
    const nextMap = new Map();
    for (const item of res.data) {
      if (item?.symbol) {
        nextMap.set(item.symbol, {
          symbol: item.symbol,
          markPrice: Number(item.markPrice || 0),
          indexPrice: Number(item.indexPrice || 0),
          fundingRate: Number(item.fundingRate || 0)
        });
      }
    }
    backpackCache.ts = Date.now();
    backpackCache.map = nextMap;
  }
  return backpackCache.map;
}

function attachBackpackInfo(tokenData, bpMap) {
  const meta = CATALOG_BY_MINT.get(tokenData.mint);
  const bpSym = meta?.backpackSymbol || null;
  if (!bpSym) {
    return { ...tokenData, backpackSymbol: null, backpack: null };
  }
  const bp = bpMap.get(bpSym);
  if (!bp || !(bp.markPrice > 0)) {
    return {
      ...tokenData,
      backpackSymbol: bpSym,
      backpack: {
        symbol: bpSym,
        markPrice: null,
        basisBps: null,
        dislocated: false,
        fundingRate: null,
        fundingAprPct: null
      }
    };
  }
  const hasSpot = tokenData.priceUsd > 0;
  const basisBps = hasSpot
    ? Number((((bp.markPrice - tokenData.priceUsd) / tokenData.priceUsd) * 10_000).toFixed(1))
    : null;
  // Flag stale/split/illiquid DEX pool dislocation when spot vs perp diverges by >= 500 bps (5%)
  const dislocated = basisBps !== null && Math.abs(basisBps) >= 500;
  const fundingAprPct = Number((bp.fundingRate * 24 * 365 * 100).toFixed(2));
  return {
    ...tokenData,
    backpackSymbol: bpSym,
    backpack: {
      symbol: bp.symbol,
      markPrice: bp.markPrice,
      basisBps,
      dislocated,
      fundingRate: bp.fundingRate,
      fundingAprPct
    }
  };
}

/**
 * Fail-closed pool age in days: never rounds upward across cohort thresholds
 * (e.g. 0.99d -> 0.9d < 1.0d; 6.99d -> 6.9d < 7.0d).
 */
function parsePoolAgeDays(createdAtIso) {
  if (!createdAtIso) return 0;
  const ts = Date.parse(createdAtIso);
  if (!Number.isFinite(ts)) return 0;
  const rawDays = Math.max(0, (Date.now() - ts) / (1000 * 60 * 60 * 24));
  return Math.floor(rawDays * 10) / 10;
}

function parseCandles(ohlcvList) {
  return (Array.isArray(ohlcvList) ? ohlcvList : [])
    .filter((c) => Array.isArray(c) && c.length >= 6)
    .map((c) => ({
      ts: Number(c[0]),
      o: Number(c[1]),
      h: Number(c[2]),
      l: Number(c[3]),
      c: Number(c[4]),
      v: Number(c[5])
    }))
    .filter((c) => c.c > 0 && c.o > 0)
    .sort((a, b) => a.ts - b.ts);
}

/**
 * Compute realized 1-hour volatility (% per sqrt(hour)), normalizing per-candle log-return
 * standard deviation by 1 / sqrt(candleHours) so 15m, 1h, and 4h series remain dimensionally consistent.
 */
export function computeHourlyVolFromCandles(candles, candleHours = 1) {
  if (!Array.isArray(candles) || candles.length < 4 || candleHours <= 0) return 0;
  const returns = [];
  for (let i = 1; i < candles.length; i++) {
    if (candles[i - 1].c > 0 && candles[i].c > 0) {
      returns.push(Math.log(candles[i].c / candles[i - 1].c));
    }
  }
  if (returns.length < 3) return 0;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance =
    returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (returns.length - 1);
  const perCandlePct = Math.sqrt(variance) * 100;
  return Number((perCandlePct / Math.sqrt(candleHours)).toFixed(2));
}

/**
 * Resolve all included pools belonging to `mint`, select the deepest active execution pool,
 * detect base vs quote side, and compute seasoned survival age across active >=$15K pools.
 */
function selectTokenPoolContext(mint, tokenObj, includedPools) {
  const relIds = (tokenObj?.relationships?.top_pools?.data || [])
    .map((r) => r?.id)
    .filter(Boolean);
  const poolById = new Map();
  for (const p of Array.isArray(includedPools) ? includedPools : []) {
    if (p?.id && (!p.type || p.type === 'pool')) poolById.set(p.id, p);
  }

  let tokenPools = relIds.map((id) => poolById.get(id)).filter(Boolean);
  if (tokenPools.length === 0) {
    tokenPools = Array.from(poolById.values()).filter((p) => {
      const bId = p.relationships?.base_token?.data?.id;
      const qId = p.relationships?.quote_token?.data?.id;
      return bId === `solana_${mint}` || qId === `solana_${mint}`;
    });
  }
  if (tokenPools.length === 0 && poolById.size > 0) {
    tokenPools = [poolById.values().next().value];
  }

  // Use CoinGecko's #1 ranked pool when it is already liquid (>= $50K), seasoned (>= 7d),
  // and not reporting spoofed counterparty reserve (> 1.5x CoinGecko's verified token total_reserve_in_usd).
  const verifiedTotalRes = Number(tokenObj?.attributes?.total_reserve_in_usd || 0);
  const isSanePoolRes = (resUsd) =>
    verifiedTotalRes <= 0 || resUsd <= verifiedTotalRes * 1.5;

  const firstPool = tokenPools[0] || null;
  const firstReserve = Number(firstPool?.attributes?.reserve_in_usd || 0);
  const firstAge = firstPool ? parsePoolAgeDays(firstPool.attributes?.pool_created_at) : 0;

  let primaryPool = firstPool;
  if (!(firstReserve >= 50_000 && firstAge >= 7 && isSanePoolRes(firstReserve)) && tokenPools.length > 1) {
    let bestScore = -1;
    for (const p of tokenPools) {
      const resUsd = Number(p?.attributes?.reserve_in_usd || 0);
      const volUsd = Number(p?.attributes?.volume_usd?.h24 || 0);
      const age = parsePoolAgeDays(p.attributes?.pool_created_at);
      const bId = p.relationships?.base_token?.data?.id || '';
      const qId = p.relationships?.quote_token?.data?.id || '';
      const counterMint = bId === `solana_${mint}` ? qId.slice(7) : bId.slice(7);
      const trustedQuote = COMMON_QUOTE_MINTS.has(counterMint) ? 2.0 : 1.0;
      const saneFactor = isSanePoolRes(resUsd) ? 1.0 : 0.01;
      const cappedRes = verifiedTotalRes > 0 ? Math.min(resUsd, verifiedTotalRes) : resUsd;
      const score = (volUsd > 0 ? cappedRes : cappedRes * 0.1) * (age >= 7 ? 2.0 : 0.5) * trustedQuote * saneFactor;
      if (score > bestScore) {
        bestScore = score;
        primaryPool = p;
      }
    }
  }

  const targetId = `solana_${mint}`;
  const isQuoteToken = primaryPool?.relationships?.quote_token?.data?.id === targetId;

  const primaryAgeDays = primaryPool ? parsePoolAgeDays(primaryPool.attributes?.pool_created_at) : 0;
  const seasonedAgeDays = primaryAgeDays;

  // Prefer 24h price change from a pool where `mint` is explicitly the base_token
  const baseSidePool =
    tokenPools.find((p) => p.relationships?.base_token?.data?.id === targetId) || null;

  return {
    primaryPool,
    isQuoteToken,
    tokenSide: isQuoteToken ? 'quote' : 'base',
    primaryAgeDays,
    seasonedAgeDays,
    baseSidePool
  };
}

async function fetchCachedTokenInfo(mint, base, headers) {
  const now = Date.now();
  const hit = getBoundedCache(infoCache, mint);
  if (hit && now - hit.ts < INFO_TTL_MS) {
    return { data: hit.data, status: 200, latencyMs: 0, cached: true };
  }
  if (now < upstreamBackoffUntil) {
    return { data: hit?.data || null, status: 429, latencyMs: 0, cached: Boolean(hit) };
  }
  const infoUrl = `${base}/networks/solana/tokens/${encodeURIComponent(mint)}/info`;
  const res = await fetchJsonWithTimeout(infoUrl, headers, 7_000);
  if (res.ok && res.data) {
    setBoundedCache(infoCache, mint, { ts: Date.now(), data: res.data });
  }
  return { data: res.data, status: res.status, latencyMs: res.latencyMs, cached: false };
}

async function fetchCachedPoolOhlcv(poolAddr, tokenSide, tfKey, base, headers) {
  if (!poolAddr) return { list: [], status: 0, latencyMs: 0, cached: false };
  const tf = TIMEFRAME_MAP[tfKey] || TIMEFRAME_MAP['72h'];
  const ohlcvKey = `${poolAddr}|${tokenSide}|${tfKey}`;
  const now = Date.now();
  const hit = getBoundedCache(ohlcvCache, ohlcvKey);
  if (hit && now - hit.ts < OHLCV_TTL_MS) {
    return { list: hit.list, status: 200, latencyMs: 0, cached: true };
  }
  if (now < upstreamBackoffUntil) {
    return { list: hit?.list || [], status: 429, latencyMs: 0, cached: Boolean(hit) };
  }
  const ohlcvUrl = `${base}/networks/solana/pools/${encodeURIComponent(poolAddr)}/ohlcv/${tf.unit}?aggregate=${tf.aggregate}&limit=${tf.limit}&token=${tokenSide}`;
  const res = await fetchJsonWithTimeout(ohlcvUrl, headers, 7_000);
  const list = res.data?.data?.attributes?.ohlcv_list || [];
  if (res.ok) {
    setBoundedCache(ohlcvCache, ohlcvKey, { ts: Date.now(), list });
  }
  return { list, status: res.status, latencyMs: res.latencyMs, cached: false };
}

function normalizeTokenAndPool({
  mint,
  tokenObj,
  includedPools,
  infoPayload,
  displayOhlcvList,
  canonical72hList,
  displayTfKey = '72h'
}) {
  const tokenAttr = tokenObj?.attributes || {};
  const ctx = selectTokenPoolContext(mint, tokenObj, includedPools);
  const topPoolObj = ctx.primaryPool;
  const poolAttr = topPoolObj?.attributes || {};

  const fallbackPoolPx = ctx.isQuoteToken
    ? poolAttr.quote_token_price_usd
    : poolAttr.base_token_price_usd;
  const priceUsd = Number(tokenAttr.price_usd || fallbackPoolPx || 0);
  const decimalsRaw = Number(tokenAttr.decimals);
  const decimals = Number.isInteger(decimalsRaw) && decimalsRaw >= 0 && decimalsRaw <= 18 ? decimalsRaw : 6;

  const rawPoolReserveUsd = Number(
    poolAttr.reserve_in_usd || tokenAttr.total_reserve_in_usd || 0
  );
  const totalReserveUsd = Number(tokenAttr.total_reserve_in_usd || rawPoolReserveUsd || 0);
  // Fail-closed liquidity bound: a single pool's usable reserve cannot exceed CoinGecko's verified token total_reserve_in_usd
  const activePoolReserveUsd =
    totalReserveUsd > 0 ? Math.min(rawPoolReserveUsd, totalReserveUsd) : rawPoolReserveUsd;
  const volume24hUsd = Number(
    tokenAttr.volume_usd?.h24 || poolAttr.volume_usd?.h24 || 0
  );
  const fdvUsd = Number(tokenAttr.fdv_usd || poolAttr.fdv_usd || 0);
  const marketCapUsd = Number(tokenAttr.market_cap_usd || poolAttr.market_cap_usd || 0);

  const displayCandles = parseCandles(displayOhlcvList);
  const canonicalCandles = parseCandles(canonical72hList);

  // Accurate 24h % change: never report counterparty base_token change when `mint` is quote_token
  let priceChange24hPct = 0;
  if (ctx.baseSidePool?.attributes?.price_change_percentage?.h24 !== undefined) {
    priceChange24hPct = Number(ctx.baseSidePool.attributes.price_change_percentage.h24 || 0);
  } else if (!ctx.isQuoteToken && poolAttr.price_change_percentage?.h24 !== undefined) {
    priceChange24hPct = Number(poolAttr.price_change_percentage.h24 || 0);
  } else if (canonicalCandles.length >= 2) {
    const refIdx = Math.max(0, canonicalCandles.length - 25);
    const refPx = canonicalCandles[refIdx].o;
    const lastPx = canonicalCandles[canonicalCandles.length - 1].c;
    if (refPx > 0) {
      priceChange24hPct = Number((((lastPx - refPx) / refPx) * 100).toFixed(2));
    }
  } else if (ctx.isQuoteToken && poolAttr.price_change_percentage?.h24 !== undefined) {
    // Exact inverse return when only base-quoted pool change is available: r_quote = 1/(1+r_base) - 1
    const baseRet = Number(poolAttr.price_change_percentage.h24) / 100;
    if (Number.isFinite(baseRet) && baseRet > -0.99) {
      priceChange24hPct = Number((((1 / (1 + baseRet)) - 1) * 100).toFixed(2));
    }
  }

  const hasInfo = Boolean(infoPayload?.data?.attributes);
  const infoAttr = infoPayload?.data?.attributes || {};
  const baseline = CATALOG_BASELINE[mint] || null;
  const gtScore = hasInfo
    ? Number(infoAttr.gt_score || 0)
    : baseline?.gtScore !== undefined
    ? baseline.gtScore
    : null;
  const top10HoldersPct = hasInfo
    ? Number(infoAttr.holders?.distribution_percentage?.top_10 || 0)
    : Number(baseline?.top10HoldersPct || 0);
  const rawImg = String(tokenAttr.image_url || infoAttr.image_url || '').trim();
  const meta = CATALOG_BY_MINT.get(mint);
  const imageUrl =
    rawImg.startsWith('https://') && !rawImg.includes('missing')
      ? rawImg
      : meta?.fallbackIcon || null;

  // Real 24h hourly close series for Matrix sparklines (zero synthetic jitter; real baseline fallback when public key omits batch OHLCV)
  const sparkSource = canonicalCandles.length >= 2 ? canonicalCandles.slice(-24) : displayCandles.slice(-24);
  const sparkline =
    sparkSource.length >= 2
      ? sparkSource.map((c) => Number(c.c.toPrecision(6)))
      : Array.isArray(baseline?.sparkline)
      ? baseline.sparkline
      : [];

  const tx24h = poolAttr.transactions?.h24 || {};
  const buys24h = Number((ctx.isQuoteToken ? tx24h.sells : tx24h.buys) || 0);
  const sells24h = Number((ctx.isQuoteToken ? tx24h.buys : tx24h.sells) || 0);

  const isRwa = RWA_MINTS.has(mint);
  const honeypot = hasInfo ? Boolean(infoAttr.is_honeypot === true) : Boolean(baseline?.honeypot);
  const unsafeAuthority =
    !isRwa &&
    (hasInfo
      ? Boolean(
          infoAttr.mint_authority &&
            infoAttr.freeze_authority &&
            activePoolReserveUsd < 50_000
        )
      : Boolean(baseline?.unsafeAuthority));

  // Canonical 1h volatility is invariant across 24H / 72H / 7D chart zoom
  const tfCandleHours = TIMEFRAME_MAP[displayTfKey]?.candleHours || 1;
  const hourlyVolPct =
    canonicalCandles.length >= 4
      ? computeHourlyVolFromCandles(canonicalCandles, 1)
      : displayCandles.length >= 4
      ? computeHourlyVolFromCandles(displayCandles, tfCandleHours)
      : Number(baseline?.hourlyVolPct || 0);

  const poolAddr = poolAttr.address || null;

  return {
    mint,
    solscanUrl: solscanTokenUrl(mint),
    solscanPoolUrl: poolAddr ? `https://solscan.io/account/${encodeURIComponent(poolAddr)}` : null,
    symbol: meta?.symbol || String(tokenAttr.symbol || 'UNKNOWN').toUpperCase(),
    name: meta?.name || String(tokenAttr.name || 'Unknown Solana Token'),
    decimals,
    category: meta?.category || 'crypto',
    issuer: meta?.issuer || 'Solana SPL',
    imageUrl,
    isRwa,
    priceUsd,
    priceChange24hPct: Number.isFinite(priceChange24hPct) ? Number(priceChange24hPct.toFixed(2)) : 0,
    activePoolReserveUsd,
    totalReserveUsd,
    volume24hUsd,
    marketCapUsd,
    fdvUsd,
    poolAgeDays: ctx.primaryAgeDays,
    seasonedAgeDays: ctx.seasonedAgeDays,
    poolCreatedAt: poolAttr.pool_created_at || null,
    poolAddress: poolAddr,
    poolName: poolAttr.name || null,
    poolSide: ctx.tokenSide,
    dexId: topPoolObj?.relationships?.dex?.data?.id || 'solana-dex',
    buys24h,
    sells24h,
    gtScore: gtScore === null ? null : Number.isFinite(gtScore) ? Number(gtScore.toFixed(1)) : 0,
    top10HoldersPct: Number.isFinite(top10HoldersPct) ? Number(top10HoldersPct.toFixed(1)) : 0,
    hourlyVolPct,
    sparkline,
    ohlcv: displayCandles,
    securityFlags: {
      honeypot,
      unsafeAuthority,
      rwaPermanentDelegate: isRwa,
      reason: honeypot
        ? 'CoinGecko security flagged honeypot behavior'
        : unsafeAuthority
        ? 'Active mint + freeze authority on thin liquidity pool'
        : null
    }
  };
}

export function buildFailClosedEmptyToken(mint) {
  const meta = CATALOG_BY_MINT.get(mint);
  return {
    mint,
    solscanUrl: solscanTokenUrl(mint),
    solscanPoolUrl: null,
    symbol: meta?.symbol || 'UNVERIFIED',
    name: meta?.name || 'Unindexed / Dead Solana Pool',
    decimals: 6,
    category: meta?.category || 'veto',
    issuer: meta?.issuer || 'Unverified',
    imageUrl: null,
    isRwa: Boolean(meta?.isRwa),
    priceUsd: 0,
    priceChange24hPct: 0,
    activePoolReserveUsd: 0,
    totalReserveUsd: 0,
    volume24hUsd: 0,
    marketCapUsd: 0,
    fdvUsd: 0,
    poolAgeDays: 0,
    seasonedAgeDays: 0,
    poolCreatedAt: null,
    poolAddress: null,
    poolName: null,
    poolSide: 'base',
    dexId: 'none',
    buys24h: 0,
    sells24h: 0,
    gtScore: 0,
    top10HoldersPct: 0,
    hourlyVolPct: 0,
    sparkline: [],
    ohlcv: [],
    backpackSymbol: meta?.backpackSymbol || null,
    backpack: null,
    securityFlags: {
      honeypot: false,
      unsafeAuthority: true,
      rwaPermanentDelegate: false,
      reason: 'No active Solana liquidity pool indexed on CoinGecko — fail closed'
    }
  };
}

export async function fetchSolanaTokenSnapshot(mint, timeframe = '72h') {
  const tfKey = TIMEFRAME_MAP[timeframe] ? timeframe : '72h';
  const cacheKey = `${mint}|${tfKey}`;
  const now = Date.now();
  const cached = getBoundedCache(tokenCache, cacheKey);
  if (cached && now - cached.ts < TOKEN_TTL_MS) {
    return {
      ...cached.data,
      cached: true,
      stale: false,
      cacheAgeSec: Math.round((now - cached.ts) / 1000)
    };
  }

  if (now < upstreamBackoffUntil) {
    if (cached) {
      return {
        ...cached.data,
        cached: true,
        stale: true,
        cacheAgeSec: Math.round((now - cached.ts) / 1000)
      };
    }
    return {
      source: 'coingecko-backoff-failclosed',
      fetchedAt: new Date().toISOString(),
      timeframe: tfKey,
      cached: false,
      stale: true,
      cacheAgeSec: 0,
      trace: [{ step: 'upstream.backoff_guard', plan: 'circuit-breaker', status: 429, latencyMs: 0 }],
      tokenData: buildFailClosedEmptyToken(mint)
    };
  }

  if (inflight.has(cacheKey)) {
    return inflight.get(cacheKey);
  }

  const task = (async () => {
    const apiKey = getServerApiKey();
    const usePro = Boolean(apiKey);
    const base = usePro ? `${PRO_BASE}/onchain` : PUBLIC_GECKO_BASE;
    const headers = usePro
      ? { accept: 'application/json', 'x-cg-pro-api-key': apiKey }
      : { accept: 'application/json;version=20230302' };

    const trace = [];
    const tokenUrl = `${base}/networks/solana/tokens/${encodeURIComponent(mint)}?include=top_pools`;

    const [tokenRes, infoRes, bpMap] = await Promise.all([
      fetchJsonWithTimeout(tokenUrl, headers),
      fetchCachedTokenInfo(mint, base, headers),
      fetchBackpackMarkMap()
    ]);

    trace.push({
      step: 'onchain.token_top_pools',
      plan: usePro ? 'coingecko-analyst-pro' : 'coingecko-onchain-public',
      status: tokenRes.status,
      latencyMs: tokenRes.latencyMs
    });
    trace.push({
      step: 'onchain.token_security_info',
      plan: infoRes.cached ? 'cache-hit' : usePro ? 'coingecko-analyst-pro' : 'coingecko-onchain-public',
      status: infoRes.status,
      latencyMs: infoRes.latencyMs
    });

    if (!tokenRes.ok || !tokenRes.data?.data) {
      if (cached) {
        return {
          ...cached.data,
          cached: true,
          stale: true,
          cacheAgeSec: Math.round((Date.now() - cached.ts) / 1000)
        };
      }
      const emptyToken = buildFailClosedEmptyToken(mint);
      const snapshot = {
        source: usePro ? 'coingecko-analyst-pro' : 'coingecko-onchain-public',
        fetchedAt: new Date().toISOString(),
        timeframe: tfKey,
        cached: false,
        stale: false,
        cacheAgeSec: 0,
        trace,
        tokenData: emptyToken
      };
      // Only short-cache definitive 404s; never cache transient 429/timeout/5xx as dead tokens for 45s
      if (tokenRes.status === 404) {
        setBoundedCache(tokenCache, cacheKey, { ts: Date.now() - (TOKEN_TTL_MS - 10_000), data: snapshot });
      }
      return snapshot;
    }

    const included = Array.isArray(tokenRes.data.included) ? tokenRes.data.included : [];
    const ctx = selectTokenPoolContext(mint, tokenRes.data.data, included);
    const poolAddr = ctx.primaryPool?.attributes?.address || null;

    let displayOhlcvList = [];
    let canonical72hList = [];

    if (poolAddr) {
      if (tfKey === '72h') {
        const canon = await fetchCachedPoolOhlcv(poolAddr, ctx.tokenSide, '72h', base, headers);
        canonical72hList = canon.list;
        displayOhlcvList = canon.list;
        trace.push({
          step: `onchain.pool_ohlcv_72h (${ctx.tokenSide})`,
          plan: canon.cached ? 'cache-hit' : usePro ? 'coingecko-analyst-pro' : 'coingecko-onchain-public',
          status: canon.status,
          latencyMs: canon.latencyMs
        });
      } else {
        const [disp, canon] = await Promise.all([
          fetchCachedPoolOhlcv(poolAddr, ctx.tokenSide, tfKey, base, headers),
          fetchCachedPoolOhlcv(poolAddr, ctx.tokenSide, '72h', base, headers)
        ]);
        displayOhlcvList = disp.list;
        canonical72hList = canon.list;
        trace.push({
          step: `onchain.pool_ohlcv_${tfKey} (${ctx.tokenSide})`,
          plan: disp.cached ? 'cache-hit' : usePro ? 'coingecko-analyst-pro' : 'coingecko-onchain-public',
          status: disp.status,
          latencyMs: disp.latencyMs
        });
      }
    }

    const normalized = normalizeTokenAndPool({
      mint,
      tokenObj: tokenRes.data.data,
      includedPools: included,
      infoPayload: infoRes.data,
      displayOhlcvList,
      canonical72hList,
      displayTfKey: tfKey
    });
    const tokenData = attachBackpackInfo(normalized, bpMap);

    // Keep matrixCache row strictly synchronized if this mint belongs to the 30-asset catalog
    if (matrixCache.data && CATALOG_BY_MINT.has(mint)) {
      matrixCache.data = {
        ...matrixCache.data,
        tokens: matrixCache.data.tokens.map((t) =>
          t.mint === mint ? { ...tokenData, ohlcv: [] } : t
        )
      };
    }

    const snapshot = {
      source: usePro ? 'coingecko-analyst-pro' : 'coingecko-onchain-public',
      fetchedAt: new Date().toISOString(),
      timeframe: tfKey,
      cached: false,
      stale: false,
      cacheAgeSec: 0,
      trace,
      tokenData
    };

    setBoundedCache(tokenCache, cacheKey, { ts: Date.now(), data: snapshot });
    return snapshot;
  })();

  inflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflight.delete(cacheKey);
  }
}

/**
 * Universal Solana SPL & Token-2022 Live Search (by symbol, name, or mint)
 * Matches local 30-asset catalog first + live CoinGecko Onchain Search (base & quote token aware).
 */
export async function searchSolanaTokens(rawQuery) {
  const q = String(rawQuery || '').trim();
  if (!q || q.length < 2) return [];
  const lower = q.toLowerCase();

  const localMatches = CATALOG_ASSETS.filter(
    (a) =>
      a.symbol.toLowerCase().includes(lower) ||
      a.name.toLowerCase().includes(lower) ||
      a.mint.toLowerCase().includes(lower)
  ).map((a) => ({
    mint: a.mint,
    solscanUrl: solscanTokenUrl(a.mint),
    symbol: a.symbol,
    name: a.name,
    standard: a.isRwa ? 'Token-2022 RWA' : 'SPL',
    poolReserveUsd: null,
    priceUsd: null,
    source: 'catalog'
  }));

  const cacheHit = getBoundedCache(searchCache, lower);
  if (cacheHit && Date.now() - cacheHit.ts < 30_000) {
    return cacheHit.results;
  }

  if (Date.now() < upstreamBackoffUntil) {
    return localMatches;
  }

  const inflightKey = `search:${lower}`;
  if (inflight.has(inflightKey)) {
    return inflight.get(inflightKey);
  }

  const runSearch = (async () => {
    const apiKey = getServerApiKey();
    const usePro = Boolean(apiKey);
    const base = usePro ? `${PRO_BASE}/onchain` : PUBLIC_GECKO_BASE;
    const headers = usePro
      ? { accept: 'application/json', 'x-cg-pro-api-key': apiKey }
      : { accept: 'application/json;version=20230302' };

    // Direct Solana CA (Base58 mint) lookup: resolves ANY of CoinGecko's 51M+ onchain Solana tokens directly
    const isBase58Mint = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q);
    if (isBase58Mint) {
      const directUrl = `${base}/networks/solana/tokens/${encodeURIComponent(q)}?include=top_pools`;
      const directRes = await fetchJsonWithTimeout(directUrl, headers, 7_000);
      if (directRes.ok && directRes.data?.data) {
        const tObj = directRes.data.data;
        const attr = tObj.attributes || {};
        const included = Array.isArray(directRes.data.included) ? directRes.data.included : [];
        const ctx = selectTokenPoolContext(q, tObj, included);
        const poolAttr = ctx.primaryPool?.attributes || {};
        const rawImg = String(attr.image_url || '').trim();
        const meta = CATALOG_BY_MINT.get(q);
        const imageUrl =
          rawImg.startsWith('https://') && !rawImg.includes('missing')
            ? rawImg
            : meta?.fallbackIcon || null;
        const rawPoolRes = Number(poolAttr.reserve_in_usd || attr.total_reserve_in_usd || 0);
        const totalRes = Number(attr.total_reserve_in_usd || rawPoolRes || 0);
        const tvlUsd = totalRes > 0 ? Math.min(rawPoolRes, totalRes) : rawPoolRes;
        const px = Number(
          attr.price_usd ||
            (ctx.isQuoteToken ? poolAttr.quote_token_price_usd : poolAttr.base_token_price_usd) ||
            0
        );
        const hit = {
          mint: q,
          solscanUrl: solscanTokenUrl(q),
          symbol: meta?.symbol || String(attr.symbol || q.slice(0, 6)).toUpperCase(),
          name: meta?.name || String(attr.name || 'Solana Token'),
          imageUrl,
          standard: meta?.isRwa ? 'Token-2022 RWA' : 'SPL / Token-2022',
          poolReserveUsd: tvlUsd,
          marketCapUsd: Number(attr.market_cap_usd || poolAttr.market_cap_usd || 0),
          fdvUsd: Number(attr.fdv_usd || poolAttr.fdv_usd || 0),
          priceUsd: px,
          source: 'coingecko-direct-ca'
        };
        const results = [hit];
        setBoundedCache(searchCache, lower, { ts: Date.now(), results });
        return results;
      }

      // Even if unindexed on CoinGecko, still allow 1-click Fail-Closed VETO audit
      return [
        {
          mint: q,
          solscanUrl: solscanTokenUrl(q),
          symbol: localMatches[0]?.symbol || 'UNINDEXED CA',
          name: localMatches[0]?.name || 'Unindexed Solana CA — Click to Run Fail-Closed VETO Audit',
          imageUrl: null,
          standard: 'Solana CA',
          poolReserveUsd: 0,
          priceUsd: 0,
          source: 'direct-ca'
        }
      ];
    }

    const url = `${base}/search/pools?query=${encodeURIComponent(q)}&network=solana&page=1`;
    const res = await fetchJsonWithTimeout(url, headers);

    const seen = new Set(localMatches.map((m) => m.mint));
    const remoteMatches = [];
    for (const p of res.data?.data || []) {
      const attr = p.attributes || {};
      const poolName = String(attr.name || '');
      const parts = poolName.split('/').map((s) => s.trim());
      const baseId = p.relationships?.base_token?.data?.id || '';
      const quoteId = p.relationships?.quote_token?.data?.id || '';

      const candidates = [
        { id: baseId, sym: parts[0] || '', px: Number(attr.base_token_price_usd || 0), isQuote: false },
        { id: quoteId, sym: parts[1] || '', px: Number(attr.quote_token_price_usd || 0), isQuote: true }
      ];

      for (const cand of candidates) {
        if (!cand.id.startsWith('solana_')) continue;
        const mint = cand.id.slice(7);
        if (!mint || seen.has(mint)) continue;
        if (cand.isQuote && COMMON_QUOTE_MINTS.has(mint) && !cand.sym.toLowerCase().includes(lower)) {
          continue;
        }
        if (
          cand.isQuote &&
          !cand.sym.toLowerCase().includes(lower) &&
          !mint.toLowerCase().includes(lower)
        ) {
          continue;
        }
        seen.add(mint);
        const sym = cand.sym || mint.slice(0, 6);
        const isRwa = RWA_MINTS.has(mint);
        remoteMatches.push({
          mint,
          solscanUrl: solscanTokenUrl(mint),
          symbol: sym,
          name: poolName,
          standard: isRwa ? 'Token-2022 RWA' : 'SPL',
          poolReserveUsd: Number(attr.reserve_in_usd || 0),
          priceUsd: cand.px,
          source: 'coingecko-onchain'
        });
        if (remoteMatches.length >= 10) break;
      }
      if (remoteMatches.length >= 10) break;
    }

    const results = [...localMatches, ...remoteMatches].slice(0, 12);
    if (res.ok) setBoundedCache(searchCache, lower, { ts: Date.now(), results });
    return results;
  })();

  inflight.set(inflightKey, runSearch);
  try {
    return await runSearch;
  } finally {
    inflight.delete(inflightKey);
  }
}

/**
 * Single batched CoinGecko Onchain `tokens/multi` call + cached `/info` & canonical 72h volatility
 * + Backpack Securities Perps for all 30 catalog assets (100% identical S_max to `/api/evaluate`).
 */
export async function fetchCatalogMatrixSnapshot() {
  const now = Date.now();
  if (matrixCache.data && now - matrixCache.ts < TOKEN_TTL_MS) {
    return {
      ...matrixCache.data,
      cached: true,
      stale: false,
      cacheAgeSec: Math.round((now - matrixCache.ts) / 1000)
    };
  }
  if (now < upstreamBackoffUntil && matrixCache.data) {
    return {
      ...matrixCache.data,
      cached: true,
      stale: true,
      cacheAgeSec: Math.round((now - matrixCache.ts) / 1000)
    };
  }
  if (inflight.has('__matrix__')) {
    return inflight.get('__matrix__');
  }

  const task = (async () => {
    const apiKey = getServerApiKey();
    const usePro = Boolean(apiKey);
    const base = usePro ? `${PRO_BASE}/onchain` : PUBLIC_GECKO_BASE;
    const headers = usePro
      ? { accept: 'application/json', 'x-cg-pro-api-key': apiKey }
      : { accept: 'application/json;version=20230302' };

    const liveMints = CATALOG_ASSETS.filter((a) => a.category !== 'veto').map((a) => a.mint);
    // CoinGecko Onchain `tokens/multi` accepts max 30 addresses per request
    const chunks = [];
    for (let i = 0; i < liveMints.length; i += 30) {
      chunks.push(liveMints.slice(i, i + 30));
    }

    const [chunkResponses, bpMap] = await Promise.all([
      Promise.all(
        chunks.map((batch) =>
          fetchJsonWithTimeout(
            `${base}/networks/solana/tokens/multi/${encodeURIComponent(batch.join(','))}?include=top_pools`,
            headers
          )
        )
      ),
      fetchBackpackMarkMap()
    ]);

    const poolMap = new Map();
    const rawTokens = [];
    let totalLatencyMs = 0;
    for (const res of chunkResponses) {
      totalLatencyMs = Math.max(totalLatencyMs, res.latencyMs || 0);
      for (const p of Array.isArray(res.data?.included) ? res.data.included : []) {
        if (p?.id) poolMap.set(p.id, p);
      }
      for (const t of Array.isArray(res.data?.data) ? res.data.data : []) {
        rawTokens.push(t);
      }
    }
    const res = { latencyMs: totalLatencyMs };
    const byMint = new Map();

    await mapWithConcurrency(rawTokens, usePro ? 10 : 3, async (t) => {
      const addr = t.attributes?.address;
      if (!addr) return;
      let tokenObj = t;
      const relIds = (t.relationships?.top_pools?.data || []).map((r) => r?.id).filter(Boolean);
      let tokenPools = relIds.map((id) => poolMap.get(id)).filter(Boolean);
      let ctx = selectTokenPoolContext(addr, tokenObj, tokenPools);

      // `tokens/multi` only embeds top_pools[0]; if top_pools[0] looks thin (<$50K) or brand-new (<7d),
      // expand full top_pools once so multi-pool assets (like XAUt0) match `/tokens/{mint}` identically.
      const topRes = Number(ctx.primaryPool?.attributes?.reserve_in_usd || 0);
      const tokTotalRes = Number(tokenObj?.attributes?.total_reserve_in_usd || 0);
      const saneTopRes = tokTotalRes <= 0 || topRes <= tokTotalRes * 1.5;
      if (usePro && Date.now() >= upstreamBackoffUntil && (!(topRes >= 50_000 && ctx.primaryAgeDays >= 7 && saneTopRes))) {
        const fullUrl = `${base}/networks/solana/tokens/${encodeURIComponent(addr)}?include=top_pools`;
        const fullRes = await fetchJsonWithTimeout(fullUrl, headers, 7_000);
        if (fullRes.ok && fullRes.data?.data) {
          tokenObj = fullRes.data.data;
          tokenPools = Array.isArray(fullRes.data.included) ? fullRes.data.included : tokenPools;
          ctx = selectTokenPoolContext(addr, tokenObj, tokenPools);
        }
      }

      const poolAddr = ctx.primaryPool?.attributes?.address || null;

      let infoPayload = getBoundedCache(infoCache, addr)?.data || null;
      let canonical72hList = poolAddr
        ? getBoundedCache(ohlcvCache, `${poolAddr}|${ctx.tokenSide}|72h`)?.list || []
        : [];

      // On Pro API (500 req/min), warm/populate cached info + canonical 72h OHLCV so Matrix === Evaluate 100%
      if (usePro && Date.now() >= upstreamBackoffUntil) {
        const [infoOut, ohlcvOut] = await Promise.all([
          fetchCachedTokenInfo(addr, base, headers),
          poolAddr
            ? fetchCachedPoolOhlcv(poolAddr, ctx.tokenSide, '72h', base, headers)
            : Promise.resolve({ list: [] })
        ]);
        if (infoOut.data) infoPayload = infoOut.data;
        if (ohlcvOut.list) canonical72hList = ohlcvOut.list;
      }

      const norm = normalizeTokenAndPool({
        mint: addr,
        tokenObj,
        includedPools: tokenPools,
        infoPayload,
        displayOhlcvList: [],
        canonical72hList,
        displayTfKey: '72h'
      });
      byMint.set(addr, attachBackpackInfo(norm, bpMap));
    });

    if (rawTokens.length === 0 && matrixCache.data) {
      return {
        ...matrixCache.data,
        cached: true,
        stale: true,
        cacheAgeSec: Math.round((Date.now() - matrixCache.ts) / 1000)
      };
    }

    const tokens = CATALOG_ASSETS.map((meta) => {
      const found = byMint.get(meta.mint);
      if (found) return found;
      return buildFailClosedEmptyToken(meta.mint);
    });

    const out = {
      source: usePro ? 'coingecko-analyst-pro' : 'coingecko-onchain-public',
      fetchedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      cacheAgeSec: 0,
      latencyMs: res.latencyMs,
      tokens
    };
    if (rawTokens.length > 0) {
      matrixCache.ts = Date.now();
      matrixCache.data = out;
    }
    return out;
  })();

  inflight.set('__matrix__', task);
  try {
    return await task;
  } finally {
    inflight.delete('__matrix__');
  }
}
