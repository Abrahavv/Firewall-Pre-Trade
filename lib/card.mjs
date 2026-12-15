function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtUsd(val) {
  const n = Number(val || 0);
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${Math.round(n).toLocaleString('en-US')}`;
  return `$${n.toFixed(2)}`;
}

export function renderFirewallCardSvg(verdict) {
  const isVeto = verdict.verdictStatus === 'VETO';
  const statusColor = isVeto ? '#EF4444' : '#22C55E';
  const statusLabel = isVeto ? 'VETOED · $0.00 CAP' : `APPROVED · ${verdict.bindingBrake}`;
  const sym = esc(verdict.token?.symbol || 'TOKEN');
  const mintShort = esc(`${(verdict.token?.mint || '').slice(0, 6)}...${(verdict.token?.mint || '').slice(-4)}`);
  const sMaxStr = esc(fmtUsd(verdict.sMaxUsd));
  const bankrollStr = esc(fmtUsd(verdict.bankrollUsd));
  const survStr = esc(`${verdict.survival.survivalPct.toFixed(1)}%`);
  const liqStr = esc(fmtUsd(verdict.token?.activePoolReserveUsd || 0));
  const kellyStr = esc(fmtUsd(verdict.brakes.kellyCapUsd));
  const ammStr = esc(fmtUsd(verdict.brakes.ammCapUsd));
  const hashShort = esc((verdict.proof?.hash || '').slice(0, 16));
  const asOf = esc((verdict.asOfTs || '').replace('T', ' ').slice(0, 19) + ' UTC');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#07080A"/>
  <rect x="28" y="28" width="1144" height="574" rx="14" fill="#0D0F13" stroke="#1C2028" stroke-width="2"/>

  <text x="64" y="84" fill="#8B929E" font-family="ui-monospace, SFMono-Regular, monospace" font-size="16" letter-spacing="2">TARGETSFI · FIREWALL PRE-TRADE ANTI-SURVIVORSHIP</text>
  <rect x="860" y="56" width="276" height="36" rx="18" fill="#13161C" stroke="${statusColor}" stroke-width="1.5"/>
  <circle cx="884" cy="74" r="5" fill="${statusColor}"/>
  <text x="900" y="79" fill="#FFFFFF" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" font-weight="700">${esc(statusLabel)}</text>

  <text x="64" y="152" fill="#FFFFFF" font-family="Inter, system-ui, sans-serif" font-size="46" font-weight="700">${sym} · Mandatory S_max Cap</text>
  <text x="64" y="188" fill="#8B929E" font-family="ui-monospace, SFMono-Regular, monospace" font-size="18">Solana Mint: ${mintShort} · Bankroll B: ${bankrollStr} · Exact BigInt Engine</text>

  <rect x="64" y="226" width="520" height="220" rx="12" fill="#13161C" stroke="#2C323E"/>
  <text x="94" y="268" fill="#8B929E" font-family="ui-monospace, SFMono-Regular, monospace" font-size="15" letter-spacing="1.5">MANDATORY SAFE EXECUTION CAP (S_MAX)</text>
  <text x="94" y="366" fill="${statusColor}" font-family="ui-monospace, SFMono-Regular, monospace" font-size="78" font-weight="700">${sMaxStr}</text>
  <text x="94" y="416" fill="#8B929E" font-family="ui-monospace, SFMono-Regular, monospace" font-size="16">Binding Brake: ${esc(verdict.bindingBrake)} · Exact BigInt Cents/Bps</text>

  <rect x="612" y="226" width="250" height="102" rx="10" fill="#13161C" stroke="#1C2028"/>
  <text x="634" y="260" fill="#8B929E" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13">EMPIRICAL SURVIVAL (p)</text>
  <text x="634" y="304" fill="#FFFFFF" font-family="ui-monospace, SFMono-Regular, monospace" font-size="34" font-weight="700">${survStr}</text>

  <rect x="884" y="226" width="252" height="102" rx="10" fill="#13161C" stroke="#1C2028"/>
  <text x="906" y="260" fill="#8B929E" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13">ACTIVE POOL LIQUIDITY</text>
  <text x="906" y="304" fill="#FFFFFF" font-family="ui-monospace, SFMono-Regular, monospace" font-size="34" font-weight="700">${liqStr}</text>

  <rect x="612" y="344" width="250" height="102" rx="10" fill="#13161C" stroke="#1C2028"/>
  <text x="634" y="378" fill="#8B929E" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13">SURVIVAL RISK BUDGET</text>
  <text x="634" y="422" fill="#FFFFFF" font-family="ui-monospace, SFMono-Regular, monospace" font-size="32" font-weight="700">${kellyStr}</text>

  <rect x="884" y="344" width="252" height="102" rx="10" fill="#13161C" stroke="#1C2028"/>
  <text x="906" y="378" fill="#8B929E" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13">AMM 1% RESERVE CAP</text>
  <text x="906" y="422" fill="#FFFFFF" font-family="ui-monospace, SFMono-Regular, monospace" font-size="32" font-weight="700">${ammStr}</text>

  <line x1="64" y1="504" x2="1136" y2="504" stroke="#1C2028" stroke-width="1"/>
  <text x="64" y="544" fill="#FFFFFF" font-family="ui-monospace, SFMono-Regular, monospace" font-size="15">SHA-256 Proof: ${hashShort}... · Invariants: no_ruin_cap · amm_slippage_bound · security_veto</text>
  <text x="64" y="574" fill="#8B929E" font-family="Inter, system-ui, sans-serif" font-size="14">Data powered by CoinGecko API · Solana Memo &amp; Jupiter Execution · ${asOf}</text>
</svg>`;
}
