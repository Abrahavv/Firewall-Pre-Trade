import { fetchSolanaTokenSnapshot } from '../lib/coingecko.mjs';
import { evaluateFirewall, usdToCentsBigInt } from '../lib/riskEngine.mjs';
import { fetchJupiterQuote } from '../lib/jupiter.mjs';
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
    let mint = '';
    let bankrollUsd = 25000;
    let amountUsd = 0;
    let slippageBps = 50;

    if (req.method === 'POST') {
      const body = await readBoundedJsonBody(req);
      mint = String(body.mint || body.outputMint || '').trim();
      bankrollUsd = Number(body.bankrollUsd ?? 25000);
      amountUsd = Number(body.amountUsd ?? 0);
      slippageBps = Math.min(300, Math.max(10, Number(body.slippageBps ?? 50)));
    } else if (req.method === 'GET') {
      const url = new URL(req.url || '/', 'http://localhost');
      mint = String(url.searchParams.get('mint') || url.searchParams.get('outputMint') || '').trim();
      bankrollUsd = Number(url.searchParams.get('bankrollUsd') || 25000);
      amountUsd = Number(url.searchParams.get('amountUsd') || 0);
      slippageBps = Math.min(300, Math.max(10, Number(url.searchParams.get('slippageBps') || 50)));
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
    if (!Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > 10_000_000) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'amountUsd must be greater than $0' }));
      return;
    }

    // Fresh server-side re-verification of S_max before touching Jupiter
    const snapshot = await fetchSolanaTokenSnapshot(mint);
    const firewall = evaluateFirewall({
      tokenData: snapshot.tokenData,
      bankrollUsd,
      asOfTs: snapshot.fetchedAt
    });

    const requestedCents = usdToCentsBigInt(amountUsd);
    const sMaxCents = BigInt(firewall.sMaxCents);

    if (sMaxCents === 0n) {
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          error: 'FIREWALL VETO: Token failed anti-survivorship or security gates (S_max = $0.00).',
          sMaxUsd: 0,
          bindingBrake: firewall.bindingBrake
        })
      );
      return;
    }

    if (requestedCents > sMaxCents) {
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          error: `FIREWALL BLOCK: Requested $${amountUsd.toFixed(2)} exceeds formal S_max cap of $${firewall.sMaxUsd.toFixed(2)}.`,
          sMaxUsd: firewall.sMaxUsd,
          bindingBrake: firewall.bindingBrake
        })
      );
      return;
    }

    // 1 USDC = 1,000,000 atomic units -> 1 cent = 10,000 atomic units (exact BigInt)
    const amountAtomic = (requestedCents * 10_000n).toString();
    const quote = await fetchJupiterQuote(mint, amountAtomic, slippageBps);

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        approved: true,
        requestedUsd: amountUsd,
        sMaxUsd: firewall.sMaxUsd,
        bindingBrake: firewall.bindingBrake,
        proofHash: firewall.proof.hash,
        memoText: firewall.proof.memoText,
        tokenSymbol: snapshot.tokenData.symbol,
        tokenDecimals: snapshot.tokenData.decimals,
        solscanUrl: snapshot.tokenData.solscanUrl,
        quote
      })
    );
  } catch (err) {
    res.statusCode = err.statusCode || 502;
    res.end(JSON.stringify({ error: sanitizeErrorMessage(err) }));
  }
}
