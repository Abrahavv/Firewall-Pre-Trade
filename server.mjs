import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import evaluateHandler from './api/evaluate.js';
import swapHandler from './api/swap.js';
import presetsHandler from './api/presets.js';
import matrixHandler from './api/matrix.js';
import searchHandler from './api/search.js';
import cardSvgHandler from './api/card.svg.js';
import walletHandler from './api/wallet.js';
import { applySecurityHeaders, sanitizeErrorMessage } from './lib/security.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

async function serveStatic(reqPath, res) {
  applySecurityHeaders(res);
  let decoded;
  try {
    decoded = decodeURIComponent(reqPath === '/' ? '/index.html' : reqPath);
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }

  const fullPath = path.resolve(PUBLIC_DIR, `.${decoded}`);
  const insidePublic =
    fullPath === PUBLIC_DIR || fullPath.startsWith(PUBLIC_DIR + path.sep);
  if (!insidePublic) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  try {
    const data = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    if (ext === '.html' || ext === '.js' || ext === '.css') {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end('Not Found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      applySecurityHeaders(res);
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }
    const p = url.pathname;

    if (p === '/api/evaluate' || p === '/api/evaluate.js') {
      await evaluateHandler(req, res);
      return;
    }
    if (p === '/api/swap' || p === '/api/swap.js') {
      await swapHandler(req, res);
      return;
    }
    if (p === '/api/presets' || p === '/api/presets.js') {
      await presetsHandler(req, res);
      return;
    }
    if (p === '/api/matrix' || p === '/api/matrix.js') {
      await matrixHandler(req, res);
      return;
    }
    if (p === '/api/search' || p === '/api/search.js') {
      await searchHandler(req, res);
      return;
    }
    if (p === '/api/card.svg' || p === '/api/card.svg.js') {
      await cardSvgHandler(req, res);
      return;
    }
    if (p === '/api/wallet' || p === '/api/wallet.js') {
      await walletHandler(req, res);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      applySecurityHeaders(res);
      res.statusCode = 405;
      res.end('Method Not Allowed');
      return;
    }
    await serveStatic(p, res);
  } catch (err) {
    if (!res.headersSent) {
      applySecurityHeaders(res);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: sanitizeErrorMessage(err) }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.listen(PORT, () => {
  console.log(`Firewall Pre-Trade running at http://localhost:${PORT}`);
});
