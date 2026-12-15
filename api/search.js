import { searchSolanaTokens } from '../lib/coingecko.mjs';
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
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 64);
    const results = await searchSolanaTokens(q);
    res.statusCode = 200;
    res.end(JSON.stringify({ query: q, results }));
  } catch (err) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: sanitizeErrorMessage(err) }));
  }
}
