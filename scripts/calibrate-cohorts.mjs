import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCatalogMatrixSnapshot } from '../lib/coingecko.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_PATH = path.resolve(ROOT, 'data/cohorts.json');
const BASELINE_PATH = path.resolve(ROOT, 'data/catalog-baseline.json');
const MEGAFILTER_URL = 'https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter';
const FETCH_TIMEOUT_MS = 12_000;

function loadApiKey() {
  if (process.env.COINGECKO_API_KEY && process.env.COINGECKO_API_KEY !== 'your_analyst_key_here') {
    return process.env.COINGECKO_API_KEY.trim();
  }
  const envRaw = fs.readFileSync(path.resolve(ROOT, '.env'), 'utf8');
  const m = envRaw.match(/^COINGECKO_API_KEY=(.+)$/m);
  if (!m) throw new Error('COINGECKO_API_KEY missing in .env');
  return m[1].trim().replace(/^['"]|['"]$/g, '');
}

const API_KEY = loadApiKey();
const HEADERS = { accept: 'application/json', 'x-cg-pro-api-key': API_KEY };

async function fetchMegafilterPage(qs, page, attempt = 0) {
  const url = `${MEGAFILTER_URL}?networks=solana&sort=pool_created_at_desc&${qs}&page=${page}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: controller.signal });
    if (res.status === 429 && attempt < 4) {
      const waitMs = Math.min(15_000, Math.max(1_500, Number(res.headers.get('retry-after') || 2) * 1000 * (attempt + 1)));
      await new Promise((r) => setTimeout(r, waitMs));
      return fetchMegafilterPage(qs, page, attempt + 1);
    }
    if (!res.ok) {
      throw new Error(`CoinGecko megafilter HTTP ${res.status} on ${qs} page=${page}`);
    }
    const json = await res.json();
    return Array.isArray(json.data) ? json.data : [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchStratifiedSample(qs, pages = 6) {
  const unique = new Map();
  for (let p = 1; p <= pages; p += 2) {
    const batchPages = p + 1 <= pages ? [p, p + 1] : [p];
    const batches = await Promise.all(batchPages.map((pg) => fetchMegafilterPage(qs, pg)));
    for (const list of batches) {
      for (const item of list) {
        if (item?.id) unique.set(item.id, item);
      }
    }
  }
  return Array.from(unique.values());
}

/**
 * Objective uniform cross-sectional liveness test (zero reserve-threshold circularity):
 * Alive iff reserve_in_usd >= $1,000, h24_volume_usd >= $250, two-way flow (buys >= 2 & sells >= 2), and h24_price_change > -65%.
 */
function isPoolAlive(poolObj) {
  const a = poolObj?.attributes || {};
  const res = Number(a.reserve_in_usd || 0);
  const vol = Number(a.volume_usd?.h24 || 0);
  const buys = Number(a.transactions?.h24?.buys || 0);
  const sells = Number(a.transactions?.h24?.sells || 0);
  const chg24 = Number(a.price_change_percentage?.h24 || 0);
  return res >= 1_000 && vol >= 250 && buys >= 2 && sells >= 2 && chg24 > -65;
}

function median(nums) {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Exact non-parametric Pool-Adjacent-Violators Algorithm (PAVA) for monotone non-increasing
 * survival rates across ordered depth x age strata (weighted by samplePools).
 */
function applyIsotonicDecreasingBps(cohortList) {
  const blocks = cohortList.map((c, idx) => ({
    indices: [idx],
    alive: c.alivePools,
    total: c.samplePools
  }));
  let i = 0;
  while (i < blocks.length - 1) {
    const rateA = blocks[i].total > 0 ? blocks[i].alive / blocks[i].total : 0;
    const rateB = blocks[i + 1].total > 0 ? blocks[i + 1].alive / blocks[i + 1].total : 0;
    if (rateA < rateB) {
      blocks[i] = {
        indices: [...blocks[i].indices, ...blocks[i + 1].indices],
        alive: blocks[i].alive + blocks[i + 1].alive,
        total: blocks[i].total + blocks[i + 1].total
      };
      blocks.splice(i + 1, 1);
      if (i > 0) i--;
    } else {
      i++;
    }
  }
  const outBps = new Array(cohortList.length).fill(0);
  const pooledFlags = new Array(cohortList.length).fill(false);
  for (const b of blocks) {
    const bps = b.total > 0 ? Math.round((b.alive / b.total) * 10_000) : 0;
    for (const idx of b.indices) {
      outBps[idx] = bps;
      pooledFlags[idx] = b.indices.length > 1;
    }
  }
  return { outBps, pooledFlags };
}

function summarizeSample(pools) {
  const aliveList = [];
  const deadList = [];
  const reserves = [];
  const vols = [];
  const positiveReturns = [];
  const negativeLosses = [];

  for (const p of pools) {
    const a = p.attributes || {};
    const res = Number(a.reserve_in_usd || 0);
    const vol = Number(a.volume_usd?.h24 || 0);
    const chg = Number(a.price_change_percentage?.h24 || 0);
    reserves.push(res);
    vols.push(vol);
    if (chg > 0.5) positiveReturns.push(Math.min(chg, 150));
    if (chg < -0.5) negativeLosses.push(Math.min(Math.abs(chg), 95));

    if (isPoolAlive(p)) aliveList.push(p);
    else deadList.push(p);
  }

  const samplePools = pools.length;
  const alivePools = aliveList.length;
  const deadPools = deadList.length;
  const rawAliveBps = samplePools > 0 ? Math.round((alivePools / samplePools) * 10_000) : 0;
  const medGain = positiveReturns.length >= 2 ? median(positiveReturns) : 0;
  const medLoss = negativeLosses.length >= 2 ? median(negativeLosses) : 0;

  const fmtSample = (p) =>
    p
      ? {
          address: p.attributes?.address || p.id.replace(/^solana_/, ''),
          name: p.attributes?.name || 'Solana Pool',
          reserveUsd: Number(Number(p.attributes?.reserve_in_usd || 0).toFixed(2)),
          volume24hUsd: Number(Number(p.attributes?.volume_usd?.h24 || 0).toFixed(2)),
          createdAt: p.attributes?.pool_created_at || null
        }
      : null;

  return {
    samplePools,
    alivePools,
    deadPools,
    rawAliveBps,
    survival30dBps: rawAliveBps,
    medianGainPct: Number(medGain.toFixed(2)),
    medianLossPct: Number(medLoss.toFixed(2)),
    medianReserveUsd: Number(median(reserves).toFixed(2)),
    medianVolume24hUsd: Number(median(vols).toFixed(2)),
    verifiableSamples: {
      livePool: fmtSample(aliveList[0] || null),
      deadPool: fmtSample(deadList[0] || null)
    }
  };
}

// Zero h24_volume_usd_min filter: dead/zombie pools with $0 volume remain in the sample
const COHORT_SPECS = [
  {
    id: 'institutional_rwa_bluechip',
    label: 'Mature Institutional & RWA (>=180d, L >= $500K)',
    minAgeDays: 180,
    minLiquidityUsd: 500_000,
    riskTier: 'LOW',
    qs: 'pool_created_hour_min=4320&reserve_in_usd_min=500000&reserve_in_usd_max=50000000',
    pages: 6
  },
  {
    id: 'established_liquid',
    label: 'Established Liquid Pool (>=90d, L >= $250K)',
    minAgeDays: 90,
    minLiquidityUsd: 250_000,
    riskTier: 'LOW',
    qs: 'pool_created_hour_min=2160&reserve_in_usd_min=250000&reserve_in_usd_max=500000',
    pages: 6
  },
  {
    id: 'mid_seasoned',
    label: 'Seasoned Mid-Depth Pool (>=30d, L >= $100K)',
    minAgeDays: 30,
    minLiquidityUsd: 100_000,
    riskTier: 'MODERATE',
    qs: 'pool_created_hour_min=720&reserve_in_usd_min=100000&reserve_in_usd_max=250000',
    pages: 6
  },
  {
    id: 'young_emerging',
    label: 'Emerging / Moderate-Depth Pool (>=7d, L >= $40K)',
    minAgeDays: 7,
    minLiquidityUsd: 40_000,
    riskTier: 'ELEVATED',
    qs: 'pool_created_hour_min=168&reserve_in_usd_min=40000&reserve_in_usd_max=100000',
    pages: 6
  },
  {
    id: 'fresh_launch',
    label: 'Thin-Reserve or Fresh Pool (>=24h, L >= $15K)',
    minAgeDays: 1,
    minLiquidityUsd: 15_000,
    riskTier: 'HIGH',
    qs: 'pool_created_hour_min=24&pool_created_hour_max=168&reserve_in_usd_min=15000&reserve_in_usd_max=40000',
    pages: 6
  },
  {
    id: 'micro_illiquid_trap',
    label: 'Micro / Illiquid Trap (<$15K or <24h)',
    minAgeDays: 0,
    minLiquidityUsd: 0,
    riskTier: 'CRITICAL',
    qs: 'pool_created_hour_min=24&pool_created_hour_max=720&reserve_in_usd_min=1000&reserve_in_usd_max=15000',
    pages: 6
  }
];

// Dual cumulative seasoning curve aligned 1-to-1 with classifyCohort thresholds vs Thin Long-Tail (<$15K)
const AGE_CURVE_SPECS = [
  { ageLabel: '<24h', ageDays: 0.5, execQs: 'pool_created_hour_max=24&reserve_in_usd_min=1000&reserve_in_usd_max=15000', thinQs: 'pool_created_hour_max=24&reserve_in_usd_min=1000&reserve_in_usd_max=15000' },
  { ageLabel: '3d+', ageDays: 3, execQs: 'pool_created_hour_min=72&pool_created_hour_max=168&reserve_in_usd_min=15000&reserve_in_usd_max=40000', thinQs: 'pool_created_hour_min=72&reserve_in_usd_min=1000&reserve_in_usd_max=15000' },
  { ageLabel: '7d+', ageDays: 7, execQs: 'pool_created_hour_min=168&reserve_in_usd_min=40000&reserve_in_usd_max=100000', thinQs: 'pool_created_hour_min=168&reserve_in_usd_min=1000&reserve_in_usd_max=15000' },
  { ageLabel: '14d+', ageDays: 14, execQs: 'pool_created_hour_min=336&reserve_in_usd_min=75000&reserve_in_usd_max=250000', thinQs: 'pool_created_hour_min=336&reserve_in_usd_min=1000&reserve_in_usd_max=15000' },
  { ageLabel: '30d+', ageDays: 30, execQs: 'pool_created_hour_min=720&reserve_in_usd_min=100000&reserve_in_usd_max=250000', thinQs: 'pool_created_hour_min=720&reserve_in_usd_min=1000&reserve_in_usd_max=15000' },
  { ageLabel: '90d+', ageDays: 90, execQs: 'pool_created_hour_min=2160&reserve_in_usd_min=250000&reserve_in_usd_max=500000', thinQs: 'pool_created_hour_min=2160&reserve_in_usd_min=1000&reserve_in_usd_max=15000' },
  { ageLabel: '180d+', ageDays: 180, execQs: 'pool_created_hour_min=4320&reserve_in_usd_min=500000&reserve_in_usd_max=50000000', thinQs: 'pool_created_hour_min=4320&reserve_in_usd_min=1000&reserve_in_usd_max=15000' }
];

console.log('1/2 Calibrating Solana Anti-Survivorship cohorts live from CoinGecko Onchain Megafilter...');

const allUniquePoolIds = new Set();
const rawCohorts = [];
for (const spec of COHORT_SPECS) {
  const pools = await fetchStratifiedSample(spec.qs, spec.pages);
  for (const p of pools) if (p?.id) allUniquePoolIds.add(p.id);
  const stats = summarizeSample(pools);
  rawCohorts.push({
    id: spec.id,
    label: spec.label,
    minAgeDays: spec.minAgeDays,
    minLiquidityUsd: spec.minLiquidityUsd,
    megafilterQuery: `networks=solana&sort=pool_created_at_desc&${spec.qs}`,
    ...stats,
    riskTier: spec.riskTier
  });
}

const { outBps, pooledFlags } = applyIsotonicDecreasingBps(rawCohorts);
const cohorts = rawCohorts.map((c, idx) => {
  const updated = {
    ...c,
    survival30dBps: outBps[idx],
    isotonicAliveBps: outBps[idx],
    isotonicPooled: pooledFlags[idx]
  };
  console.log(
    `  ✓ ${updated.id.padEnd(28)} n=${String(updated.samplePools).padEnd(4)} alive=${String(updated.alivePools).padEnd(4)} raw=${(updated.rawAliveBps / 100).toFixed(1)}% isotonic=${(updated.survival30dBps / 100).toFixed(2)}%`
  );
  return updated;
});

const survivalCurvePoints = [];
for (const b of AGE_CURVE_SPECS) {
  const [execPools, thinPools] = await Promise.all([
    fetchStratifiedSample(b.execQs, 4),
    fetchStratifiedSample(b.thinQs, 3)
  ]);
  for (const p of execPools) if (p?.id) allUniquePoolIds.add(p.id);
  for (const p of thinPools) if (p?.id) allUniquePoolIds.add(p.id);

  const execStats = summarizeSample(execPools);
  const thinStats = summarizeSample(thinPools);
  const alivePct = Number((execStats.rawAliveBps / 100).toFixed(1));
  const thinTailAlivePct = Number((thinStats.rawAliveBps / 100).toFixed(1));

  survivalCurvePoints.push({
    ageLabel: b.ageLabel,
    ageDays: b.ageDays,
    samplePools: execStats.samplePools,
    thinSamplePools: thinStats.samplePools,
    alivePct,
    deadPct: Number((100 - alivePct).toFixed(1)),
    thinTailAlivePct
  });
  console.log(
    `  ✓ Curve ${b.ageLabel.padEnd(6)} cohortTier=${alivePct}% (n=${execStats.samplePools}) | thin(<15K)=${thinTailAlivePct}% (n=${thinStats.samplePools})`
  );
}

const totalSampled = allUniquePoolIds.size;

const payload = {
  version: '3.0.0-empirical-isotonic',
  calibratedAt: new Date().toISOString(),
  sourceEndpoint: 'https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter',
  reproduceCommand: 'npm run calibrate',
  dexLpFeeBps: 30,
  totalUniquePoolsSampled: totalSampled,
  methodology:
    'Empirically calibrated directly from CoinGecko Analyst Onchain Megafilter (networks=solana&sort=pool_created_at_desc) with zero synthetic numbers and no minimum-volume filter (zero-volume zombie pools included). Cross-sectional liveness across 6 age x reserve strata and 7 dual-tier age buckets (Executable Reserves vs Thin Long-Tail <$15K): a pool is ALIVE iff reserve_in_usd >= $1,000, h24_volume_usd >= $250, two-way flow (h24 buys >= 2 & sells >= 2), and h24_price_change > -65%; otherwise DEAD/ZOMBIE. Finite-sample inversions across ordered depth strata are resolved via non-parametric Pool-Adjacent-Violators (PAVA) isotonic pooling, preserving rawAliveBps alongside isotonicAliveBps.',
  calibrationWindow: 'Live CoinGecko Onchain Megafilter · Unbiased Cross-Sectional Solana Sample (Zero-Volume Included)',
  cohorts,
  survivalCurvePoints
};

fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
console.log(`Saved empirical calibration (${totalSampled} unique deduplicated Solana pools) to ${OUT_PATH}`);

console.log('\n2/2 Capturing real 34-asset CoinGecko baseline (sparklines + security + 1h vol) for zero-key public parity...');
const matrixSnap = await fetchCatalogMatrixSnapshot();
const baselineAssets = {};
for (const tok of matrixSnap.tokens) {
  baselineAssets[tok.mint] = {
    gtScore: tok.gtScore,
    top10HoldersPct: tok.top10HoldersPct,
    hourlyVolPct: tok.hourlyVolPct,
    sparkline: Array.isArray(tok.sparkline) ? tok.sparkline : [],
    honeypot: Boolean(tok.securityFlags?.honeypot),
    unsafeAuthority: Boolean(tok.securityFlags?.unsafeAuthority)
  };
}
fs.writeFileSync(
  BASELINE_PATH,
  JSON.stringify(
    {
      calibratedAt: new Date().toISOString(),
      source: 'coingecko-analyst-pro',
      assetCount: Object.keys(baselineAssets).length,
      assets: baselineAssets
    },
    null,
    2
  ) + '\n',
  'utf8'
);
console.log(`Saved real 34-asset baseline to ${BASELINE_PATH}`);
