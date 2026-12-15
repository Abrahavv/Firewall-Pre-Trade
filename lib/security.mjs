const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map(Array.from(BASE58_ALPHABET).map((ch, idx) => [ch, idx]));
const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_BODY_BYTES = 16 * 1024; // 16 KB hard cap
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 40; // 40 req/min per IP

export const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' https://esm.sh",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' https: data:",
  "connect-src 'self' https://api.devnet.solana.com https://api.mainnet-beta.solana.com https://esm.sh",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'"
].join('; ');

const ipBuckets = new Map();

/** Decode Base58 string to exact bytes (returns null on invalid character or overflow) */
export function decodeBase58(str) {
  if (typeof str !== 'string' || str.length === 0) return null;
  let zeros = 0;
  while (zeros < str.length && str[zeros] === '1') zeros++;
  const bytes = [0];
  for (let i = zeros; i < str.length; i++) {
    const val = BASE58_MAP.get(str[i]);
    if (val === undefined) return null;
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const trimmed = bytes.length === 1 && bytes[0] === 0 && zeros === str.length ? [] : bytes.reverse();
  const out = new Uint8Array(zeros + trimmed.length);
  for (let i = 0; i < trimmed.length; i++) out[zeros + i] = trimmed[i];
  return out;
}

/** True Solana 32-byte Ed25519 PublicKey validation (not just regex length) */
export function isValidSolanaMint(mint) {
  if (typeof mint !== 'string') return false;
  const trimmed = mint.trim();
  if (!BASE58_MINT_RE.test(trimmed)) return false;
  const bytes = decodeBase58(trimmed);
  return bytes !== null && bytes.length === 32;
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
  res.setHeader('Content-Security-Policy', CSP_HEADER);
  if (rateInfo) {
    res.setHeader('X-RateLimit-Limit', String(rateInfo.limit));
    res.setHeader('X-RateLimit-Remaining', String(rateInfo.remaining));
    if (!rateInfo.ok && rateInfo.retryAfterSec) {
      res.setHeader('Retry-After', String(rateInfo.retryAfterSec));
    }
  }
}

function parseJsonStrict(raw) {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    const err = new Error('Invalid JSON payload');
    err.statusCode = 400;
    throw err;
  }
}

export async function readBoundedJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  if (req.body && typeof req.body === 'object') {
    const serializedBytes = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
    if (serializedBytes > maxBytes) {
      const err = new Error('Payload too large (max 16KB)');
      err.statusCode = 413;
      throw err;
    }
    return req.body;
  }
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
      const err = new Error('Payload too large (max 16KB)');
      err.statusCode = 413;
      throw err;
    }
    return parseJsonStrict(req.body.trim());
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
  return parseJsonStrict(raw);
}

export function sanitizeErrorMessage(err) {
  const raw = String(err?.message || 'Request failed');
  // Strip any accidental key or header strings
  return raw
    .replace(/CG-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/x-cg-pro-api-key[^\s]*/gi, '[REDACTED]')
    .slice(0, 180);
}
