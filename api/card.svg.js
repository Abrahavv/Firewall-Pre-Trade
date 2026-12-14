import { fetchSolanaTokenSnapshot, LIVE_PRESETS } from '../lib/coingecko.mjs';
import { evaluateFirewall } from '../lib/riskEngine.mjs';
import { renderFirewallCardSvg } from '../lib/card.mjs';
import {
  isValidSolanaMint,
  checkRateLimit,
  applySecurityHeaders,
  sanitizeErrorMessage
} from '../lib/security.mjs';

export default async function handler(req, res) {
  const rate = checkRateLimit(req);
  applySecurityHeaders(res, rate);
  if (!rate.ok) {
    res.statusCode = 429;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: 'Rate limit exceeded. Please wait before retrying.',
        retryAfterSec: rate.retryAfterSec
      })
    );
    return;
  }

  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const mint = (url.searchParams.get('mint') || LIVE_PRESETS[0].mint).trim();
    const bankrollUsd = Number(url.searchParams.get('bankroll') || 25000);

    if (!isValidSolanaMint(mint)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Invalid Solana mint' }));
      return;
    }

    const snapshot = await fetchSolanaTokenSnapshot(mint);
    const firewall = evaluateFirewall({
      tokenData: snapshot.tokenData,
      bankrollUsd,
      asOfTs: snapshot.fetchedAt
    });

    const svg = renderFirewallCardSvg({ ...firewall, token: snapshot.tokenData });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=60');
    res.end(svg);
  } catch (err) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: sanitizeErrorMessage(err) }));
  }
}
