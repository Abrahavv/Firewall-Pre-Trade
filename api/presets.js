import { fetchCatalogMatrixSnapshot, LIVE_PRESETS } from '../lib/coingecko.mjs';
import { selectAgentRiskProfiles } from '../lib/riskEngine.mjs';
import { checkRateLimit, applySecurityHeaders } from '../lib/security.mjs';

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
    const snap = await fetchCatalogMatrixSnapshot();
    const agentProfiles = selectAgentRiskProfiles(snap.tokens, snap.fetchedAt);
    res.statusCode = 200;
    res.end(
      JSON.stringify({
        agentMode: 'LIVE_AUTO',
        asOfTs: snap.fetchedAt,
        presets: agentProfiles.length > 0 ? agentProfiles : LIVE_PRESETS
      })
    );
  } catch {
    res.statusCode = 200;
    res.end(JSON.stringify({ agentMode: 'FALLBACK', presets: LIVE_PRESETS }));
  }
}
