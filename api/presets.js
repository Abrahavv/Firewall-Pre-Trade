import { fetchCatalogMatrixSnapshot, LIVE_PRESETS } from '../lib/coingecko.mjs';
import { selectAgentRiskProfiles } from '../lib/riskEngine.mjs';
import { applySecurityHeaders } from '../lib/security.mjs';

export default async function handler(req, res) {
  applySecurityHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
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
