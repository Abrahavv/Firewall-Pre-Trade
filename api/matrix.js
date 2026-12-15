import { fetchCatalogMatrixSnapshot } from '../lib/coingecko.mjs';
import { evaluateFirewall, selectAgentRiskProfiles } from '../lib/riskEngine.mjs';
import { checkRateLimit, applySecurityHeaders, sanitizeErrorMessage } from '../lib/security.mjs';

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
    const rawBankroll = url.searchParams.get('bankroll');
    const bankrollUsd = rawBankroll === null || rawBankroll === '' ? 25000 : Number(rawBankroll);
    if (!Number.isFinite(bankrollUsd) || bankrollUsd < 10 || bankrollUsd > 10_000_000) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'bankroll must be a number between $10 and $10,000,000' }));
      return;
    }
    const snap = await fetchCatalogMatrixSnapshot();

    const rows = snap.tokens.map((tok) => {
      const fw = evaluateFirewall({
        tokenData: tok,
        bankrollUsd,
        asOfTs: snap.fetchedAt
      });
      return {
        mint: tok.mint,
        solscanUrl: tok.solscanUrl,
        symbol: tok.symbol,
        name: tok.name,
        category: tok.category,
        issuer: tok.issuer,
        isRwa: tok.isRwa,
        imageUrl: tok.imageUrl,
        priceUsd: tok.priceUsd,
        priceChange24hPct: tok.priceChange24hPct,
        sparkline: Array.isArray(tok.sparkline) ? tok.sparkline : [],
        marketCapUsd: tok.marketCapUsd || 0,
        fdvUsd: tok.fdvUsd || 0,
        activePoolReserveUsd: tok.activePoolReserveUsd,
        volume24hUsd: tok.volume24hUsd,
        poolAgeDays: tok.seasonedAgeDays ?? tok.poolAgeDays,
        backpackSymbol: tok.backpackSymbol || null,
        backpack: tok.backpack || null,
        survivalPct: fw.survival.survivalPct,
        sMaxUsd: fw.sMaxUsd,
        sMaxPctOfBankroll: fw.sMaxPctOfBankroll,
        bindingBrake: fw.bindingBrake,
        verdictStatus: fw.verdictStatus
      };
    });

    const agentProfiles = selectAgentRiskProfiles(snap.tokens, snap.fetchedAt);

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        asOfTs: snap.fetchedAt,
        source: snap.source,
        cached: snap.cached,
        cacheAgeSec: snap.cacheAgeSec,
        bankrollUsd,
        agentProfiles,
        rows
      })
    );
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: sanitizeErrorMessage(err) }));
  }
}
