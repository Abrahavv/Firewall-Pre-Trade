const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_BODY_BYTES = 16 * 1024; // 16 KB hard cap
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 40; // 40 req/min per IP

const ipBuckets = new Map();

export function isValidSolanaMint(mint) {
  return typeof mint === 'string' && BASE58_MINT_RE.test(mint.trim());
}

export function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

export function checkRateLimit(req, { max = RATE_LIMIT_MAX, windowMs = RATE_WINDOW_MS } = {}) {
  const ip = getClientIp(req);
  const now = Date.now();
  let stamps = ipBuckets.get(ip);
  if (!stamps) {
    if (ipBuckets.size >= 2048) {
      const oldestIp = ipBuckets.keys().next().value;
      if (oldestIp !== undefined) ipBuckets.delete(oldestIp);
    }
    stamps = [];
    ipBuckets.set(ip, stamps);
  }
  const cutoff = now - windowMs;
  while (stamps.length > 0 && stamps[0] <= cutoff) stamps.shift();

  if (stamps.length >= max) {
    const retryAfterSec = Math.max(1, Math.ceil((stamps[0] + windowMs - now) / 1000));
    return { ok: false, remaining: 0, limit: max, retryAfterSec };
  }
  stamps.push(now);
  return { ok: true, remaining: Math.max(0, max - stamps.length), limit: max, retryAfterSec: 0 };
}

export function applySecurityHeaders(res, rateInfo = null) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (rateInfo) {
    res.setHeader('X-RateLimit-Limit', String(rateInfo.limit));
    res.setHeader('X-RateLimit-Remaining', String(rateInfo.remaining));
    if (!rateInfo.ok && rateInfo.retryAfterSec) {
      res.setHeader('Retry-After', String(rateInfo.retryAfterSec));
    }
  }
}

export async function readBoundedJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      throw err;
    }
    return req.body.trim() ? JSON.parse(req.body) : {};
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large (max 16KB)');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

export function sanitizeErrorMessage(err) {
  const raw = String(err?.message || 'Request failed');
  // Strip any accidental key or header strings
  return raw
    .replace(/CG-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/x-cg-pro-api-key[^\s]*/gi, '[REDACTED]')
    .slice(0, 180);
}
