import { USDC_MINT } from './riskEngine.mjs';

const JUP_BASES = [
  'https://lite-api.jup.ag/swap/v1',
  'https://quote-api.jup.ag/v6'
];

export async function fetchJupiterQuote(outputMint, amountAtomic, slippageBps = 50) {
  let lastError = 'Jupiter quote unavailable';
  for (const base of JUP_BASES) {
    const qs = new URLSearchParams({
      inputMint: USDC_MINT,
      outputMint,
      amount: String(amountAtomic),
      slippageBps: String(slippageBps)
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${base}/quote?${qs}`, {
        headers: { accept: 'application/json' },
        signal: controller.signal
      });
      if (!res.ok) {
        lastError = `Jupiter HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      return {
        base,
        endpoint: `${base}/quote`,
        inputMint: USDC_MINT,
        outputMint,
        inAmount: data.inAmount,
        outAmount: data.outAmount,
        priceImpactPct: Number(data.priceImpactPct || 0),
        routePlan: (data.routePlan || []).map((r) => ({
          dex: r.swapInfo?.label || 'Solana DEX',
          percent: r.percent ?? 100
        })),
        jupiterSwapUrl: `https://jup.ag/swap/USDC-${outputMint}`,
        rawQuote: data
      };
    } catch (e) {
      lastError = e.message || 'Jupiter request failed';
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastError);
}

/**
 * Build a server-capped Solana VersionedTransaction (base64) + Mainnet validator pre-flight simulation
 * directly from the verified Jupiter quoteResponse.
 */
export async function buildJupiterSwapTransaction(quoteResult, userPublicKey) {
  const pubkey = userPublicKey || '11111111111111111111111111111111';
  const bases = quoteResult?.base ? [quoteResult.base, ...JUP_BASES.filter((b) => b !== quoteResult.base)] : JUP_BASES;

  for (const base of bases) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetch(`${base}/swap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          quoteResponse: quoteResult.rawQuote,
          userPublicKey: pubkey,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true
        })
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (!data?.swapTransaction) continue;
      return {
        canSign: Boolean(userPublicKey),
        userPublicKey: userPublicKey || null,
        swapTransaction: userPublicKey ? data.swapTransaction : null,
        lastValidBlockHeight: data.lastValidBlockHeight || null,
        computeUnitLimit: data.computeUnitLimit || null,
        prioritizationFeeLamports: data.prioritizationFeeLamports ?? 0,
        simulationSlot: data.simulationSlot || null,
        simulationError: data.simulationError || null
      };
    } catch {
      // Fall through cleanly if swap tx assembly fails
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
