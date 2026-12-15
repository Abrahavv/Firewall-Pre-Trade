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

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const mint = (url.searchParams.get('mint') || LIVE_PRESETS[0].mint).trim();
    const rawBankroll = url.searchParams.get('bankroll');
    const bankrollUsd = rawBankroll === null || rawBankroll === '' ? 25000 : Number(rawBankroll);

    if (!isValidSolanaMint(mint)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Invalid Solana mint' }));
      return;
    }
    if (!Number.isFinite(bankrollUsd) || bankrollUsd < 10 || bankrollUsd > 10_000_000) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'bankroll must be between $10 and $10,000,000' }));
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
