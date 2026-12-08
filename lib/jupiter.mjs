import { USDC_MINT } from './riskEngine.mjs';

const JUP_ENDPOINTS = [
  'https://lite-api.jup.ag/swap/v1/quote',
  'https://quote-api.jup.ag/v6/quote'
];

export async function fetchJupiterQuote(outputMint, amountAtomic, slippageBps = 50) {
  let lastError = 'Jupiter quote unavailable';
  for (const base of JUP_ENDPOINTS) {
    const qs = new URLSearchParams({
      inputMint: USDC_MINT,
      outputMint,
      amount: String(amountAtomic),
      slippageBps: String(slippageBps)
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${base}?${qs}`, {
        headers: { accept: 'application/json' },
        signal: controller.signal
      });
      if (!res.ok) {
        lastError = `Jupiter HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      return {
        endpoint: base,
        inputMint: USDC_MINT,
        outputMint,
        inAmount: data.inAmount,
        outAmount: data.outAmount,
        priceImpactPct: Number(data.priceImpactPct || 0),
        routePlan: (data.routePlan || []).map((r) => ({
          dex: r.swapInfo?.label || 'Solana DEX',
          percent: r.percent ?? 100
        })),
        jupiterSwapUrl: `https://jup.ag/swap/USDC-${outputMint}`
      };
    } catch (e) {
      lastError = e.message || 'Jupiter request failed';
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastError);
}
