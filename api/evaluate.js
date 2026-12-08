import { fetchSolanaTokenSnapshot, LIVE_PRESETS } from '../lib/coingecko.mjs';
import { evaluateFirewall } from '../lib/riskEngine.mjs';
import {
  isValidSolanaMint,
  checkRateLimit,
  applySecurityHeaders,
  readBoundedJsonBody,
  sanitizeErrorMessage
} from '../lib/security.mjs';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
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
    res.end(
      JSON.stringify({
        error: 'Rate limit exceeded. Please wait before retrying.',
        retryAfterSec: rate.retryAfterSec
      })
    );
    return;
  }

  try {
    let mint = LIVE_PRESETS[0].mint;
    let bankrollUsd = 25000;
    let timeframe = '72h';

    if (req.method === 'POST') {
      const body = await readBoundedJsonBody(req);
      if (body.mint !== undefined) mint = String(body.mint).trim();
      if (body.bankrollUsd !== undefined) bankrollUsd = Number(body.bankrollUsd);
      if (body.timeframe !== undefined) timeframe = String(body.timeframe).trim();
    } else if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.searchParams.has('mint')) mint = String(url.searchParams.get('mint')).trim();
      if (url.searchParams.has('bankroll')) bankrollUsd = Number(url.searchParams.get('bankroll'));
      if (url.searchParams.has('bankrollUsd')) bankrollUsd = Number(url.searchParams.get('bankrollUsd'));
      if (url.searchParams.has('timeframe')) timeframe = String(url.searchParams.get('timeframe')).trim();
    } else {
      res.statusCode = 405;
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    if (!isValidSolanaMint(mint)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Invalid Solana Base58 mint address' }));
      return;
    }
    if (!Number.isFinite(bankrollUsd) || bankrollUsd < 10 || bankrollUsd > 10_000_000) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'bankrollUsd must be between $10 and $10,000,000' }));
      return;
    }

    const snapshot = await fetchSolanaTokenSnapshot(mint, timeframe);
    const firewall = evaluateFirewall({
      tokenData: snapshot.tokenData,
      bankrollUsd,
      asOfTs: snapshot.fetchedAt
    });

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        ...firewall,
        token: snapshot.tokenData,
        dataSource: {
          source: snapshot.source,
          timeframe: snapshot.timeframe,
          cached: snapshot.cached,
          stale: snapshot.stale,
          cacheAgeSec: snapshot.cacheAgeSec,
          attribution: 'Data powered by CoinGecko API'
        },
        apiTrace: snapshot.trace
      })
    );
  } catch (err) {
    res.statusCode = err.statusCode || 400;
    res.end(JSON.stringify({ error: sanitizeErrorMessage(err) }));
  }
}
