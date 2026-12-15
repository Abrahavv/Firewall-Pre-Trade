const $ = (id) => document.getElementById(id);

const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EMBEDDED_MINT_RE = /(?:solscan\.io\/token\/|jup\.ag\/swap\/[A-Za-z0-9]+-|dexscreener\.com\/solana\/|birdeye\.so\/token\/)([1-9A-HJ-NP-Za-km-z]{32,44})/i;

function extractMintCandidate(rawInput) {
  const s = String(rawInput || '').trim();
  if (BASE58_MINT_RE.test(s)) return s;
  const urlMatch = s.match(EMBEDDED_MINT_RE);
  if (urlMatch && BASE58_MINT_RE.test(urlMatch[1])) return urlMatch[1];
  return null;
}

const state = {
  presets: [],
  matrixRows: [],
  matrixFilter: 'all',
  matrixQuery: '',
  matrixSortKey: null,
  matrixSortDir: 'desc',
  equityScenario: 'current',
  mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
  bankrollUsd: 25000,
  timeframe: '72h',
  chartMode: 'area',
  verdict: null,
  wallet: null,
  walletPubkey: null,
  walletCleanup: null,
  pendingWalletSync: false,
  pendingSwapTx: null,
  pendingSwapBlockHeight: null,
  standardWallets: [],
  evalSeq: 0,
  matrixSeq: 0,
  searchSeq: 0,
  swapSeq: 0,
  lastRenderedMint: null,
  searchKbdIdx: -1
};

let evalAbort = null;
let matrixAbort = null;
let searchAbort = null;
let swapAbort = null;
let searchTimer = null;
let bankrollTimer = null;

/* ---------- Strict HTML Escaping (Zero XSS from Onchain Metadata) ---------- */
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function solscanTokenHref(mint) {
  return `https://solscan.io/token/${encodeURIComponent(String(mint || '').trim())}`;
}

function shortMint(mint) {
  const m = String(mint || '').trim();
  return m.length > 12 ? `${m.slice(0, 6)}...${m.slice(-4)}` : m;
}

function fmtUsd(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) {
    return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `$${v.toFixed(2)}`;
}

function fmtCompactUsd(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function fmtMcapLabel(marketCapUsd, fdvUsd) {
  const mc = Number(marketCapUsd || 0);
  const fdv = Number(fdvUsd || 0);
  if (mc > 0) return `MCap ${fmtCompactUsd(mc)}`;
  if (fdv > 0) return `FDV ${fmtCompactUsd(fdv)}`;
  return '';
}

function fmtPrice(n) {
  const v = Number(n || 0);
  if (v <= 0) return '$0.00';
  if (v < 0.001) return `$${v.toFixed(6)}`;
  if (v < 1) return `$${v.toFixed(4)}`;
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Exact BigInt atomic-to-decimal formatter for Jupiter output amounts */
function formatAtomicTokenAmount(atomicStr, decimals = 6) {
  try {
    const raw = BigInt(String(atomicStr || '0'));
    const dec = Math.max(0, Math.min(18, Number(decimals ?? 6)));
    if (dec === 0) return raw.toLocaleString('en-US');
    const base = 10n ** BigInt(dec);
    const whole = raw / base;
    const frac = (raw % base).toString().padStart(dec, '0').slice(0, 4).replace(/0+$/, '');
    const wholeFmt = whole.toLocaleString('en-US');
    return frac ? `${wholeFmt}.${frac}` : wholeFmt;
  } catch {
    return String(atomicStr || '0');
  }
}

function clampBankroll(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return state.bankrollUsd || 25000;
  return Math.min(10_000_000, Math.max(10, Math.round(n * 100) / 100));
}

function readAndSyncBankrollInput() {
  const next = clampBankroll($('bankrollInput').value);
  state.bankrollUsd = next;
  $('bankrollInput').value = String(next);
  highlightBankrollPill(next);
  return next;
}

function syncUrlState() {
  const url = new URL(window.location.href);
  url.searchParams.set('mint', state.mint);
  url.searchParams.set('bankroll', String(state.bankrollUsd));
  window.history.replaceState({}, '', url);
  $('btn-open-svg').href = `/api/card.svg?mint=${encodeURIComponent(state.mint)}&bankroll=${state.bankrollUsd}`;
  const solHref = solscanTokenHref(state.mint);
  $('searchSolscanLink').href = solHref;
  $('heroSolscanLink').href = solHref;
  $('btnExecSolscan').href = solHref;
}

function showError(msg) {
  const el = $('errorBanner');
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
  } else {
    el.hidden = false;
    el.textContent = msg;
  }
}

function highlightBankrollPill(val) {
  document.querySelectorAll('[data-bankroll]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.bankroll) === Number(val));
  });
}

function bindExternalLinkStop(root) {
  root.querySelectorAll('a[data-stop-prop]').forEach((a) => {
    a.addEventListener('click', (e) => e.stopPropagation());
    a.addEventListener('keydown', (e) => e.stopPropagation());
  });
}

function updateSelectorChip(meta) {
  const sym = meta?.symbol || shortMint(state.mint);
  const img = meta?.imageUrl || null;
  $('selectorTokenSym').textContent = sym;
  if (img) {
    $('selectorTokenIcon').src = img;
    $('selectorTokenIcon').hidden = false;
    $('selectorTokenFallback').hidden = true;
  } else {
    $('selectorTokenIcon').hidden = true;
    $('selectorTokenFallback').hidden = false;
    $('selectorTokenFallback').textContent = sym.slice(0, 2).toUpperCase();
  }
}

function renderPresets() {
  const grid = $('presetsGrid');
  if (!state.presets || state.presets.length === 0) return;
  grid.innerHTML = '';
  for (const p of state.presets) {
    const card = document.createElement('div');
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.className = `preset-card ${p.mint === state.mint ? 'active' : ''}`;
    const solUrl = p.solscanUrl || solscanTokenHref(p.mint);
    const iconHtml = p.imageUrl
      ? `<img src="${esc(p.imageUrl)}" alt="${esc(p.symbol)}" class="preset-icon" loading="lazy" />`
      : `<span class="preset-icon-fallback mono">${esc(String(p.symbol || '?').slice(0, 2))}</span>`;
    const tvlBadge = Number.isFinite(p.tvlUsd) ? `TVL ${fmtCompactUsd(p.tvlUsd)}` : shortMint(p.mint);

    card.innerHTML = `
      <div>
        <div class="preset-top">
          <div class="preset-identity">
            ${iconHtml}
            <span class="preset-sym">${esc(p.symbol)}</span>
          </div>
          <span class="preset-tag ${esc(p.tone)}">${esc(p.tag)}</span>
        </div>
        <div class="tiny preset-name">${esc(p.name)}</div>
        <div class="preset-cap">${esc(p.caption)}</div>
      </div>
      <div class="preset-foot">
        <span class="tiny mono muted">${esc(tvlBadge)}</span>
        <a class="solscan-link mono" data-stop-prop href="${esc(solUrl)}" target="_blank" rel="noopener noreferrer" title="View ${esc(p.symbol)} (${esc(p.mint)}) on Solscan">Solscan ↗</a>
      </div>
    `;
    const activate = () => {
      state.mint = p.mint;
      state.bankrollUsd = p.defaultBankroll;
      $('mintInput').value = '';
      $('clearMintBtn').hidden = true;
      $('bankrollInput').value = String(p.defaultBankroll);
      highlightBankrollPill(p.defaultBankroll);
      updateSelectorChip({ symbol: p.symbol, imageUrl: p.imageUrl });
      renderPresets();
      loadMatrix();
      evaluate();
      scrollToVerdictHero();
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });
    bindExternalLinkStop(card);
    grid.appendChild(card);
  }
}

/* ---------- Real 24h OHLCV Sparkline for Matrix Rows (Zero Synthetic Points) ---------- */
function renderMiniSparkline(sparkline, change24hPct) {
  const series = Array.isArray(sparkline)
    ? sparkline.map(Number).filter((v) => Number.isFinite(v) && v > 0)
    : [];
  if (series.length < 2) {
    return `<span class="tiny muted mono" title="24h hourly candles pending">—</span>`;
  }
  const chg = Number(change24hPct || 0);
  const color = chg >= 0 ? '#22c55e' : '#ef4444';
  let minV = Infinity;
  let maxV = -Infinity;
  for (const v of series) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const span = Math.max(maxV - minV, minV * 0.001, 1e-12);
  const pts = series.map((v, i) => {
    const x = 2 + (i / (series.length - 1)) * 72;
    const y = 21 - ((v - minV) / span) * 18;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `<svg class="spark-svg" viewBox="0 0 76 24" aria-hidden="true"><polyline fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(' ')}"/></svg>`;
}

function updateFilterCounts() {
  const rows = state.matrixRows;
  const counts = {
    all: rows.length,
    xstocks: rows.filter((r) => r.category === 'xstocks').length,
    backpack: rows.filter((r) => r.category === 'backpack').length,
    stonks: rows.filter((r) => r.category === 'stonks').length,
    rwa_yield_gold: rows.filter((r) => r.category === 'rwa_yield_gold').length
  };
  const labels = {
    all: 'All',
    xstocks: 'xStocks',
    backpack: 'Backpack',
    stonks: 'Stonks',
    rwa_yield_gold: 'Yield & Gold'
  };
  document.querySelectorAll('#matrixFilters [data-cat]').forEach((btn) => {
    const cat = btn.dataset.cat;
    if (labels[cat] !== undefined) {
      btn.textContent = rows.length > 0 ? `${labels[cat]} (${counts[cat]})` : labels[cat];
    }
  });
  const sel = $('matrixNicheSelect');
  if (sel && rows.length > 0) {
    Array.from(sel.options).forEach((opt) => {
      if (labels[opt.value] !== undefined) {
        opt.textContent = `${labels[opt.value]} (${counts[opt.value]})`;
      }
    });
  }
}

/* ---------- Live 30-Asset Solana xStocks, Backpack Securities & Stonks Matrix ---------- */
function renderMatrix() {
  const tbody = $('matrixTableBody');
  updateFilterCounts();

  if (state.matrixRows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted">Loading live 34-asset Solana xStocks, Backpack Securities &amp; Stonks...</td></tr>`;
    return;
  }

  const q = state.matrixQuery.trim().toLowerCase();
  const filtered = state.matrixRows.filter((r) => {
    if (state.matrixFilter !== 'all' && r.category !== state.matrixFilter) {
      return false;
    }
    if (q) {
      return (
        r.symbol.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.mint.toLowerCase().includes(q) ||
        (r.backpack?.symbol || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted">No assets match your current filter.</td></tr>`;
    return;
  }

  // Optional deterministic column sort
  if (state.matrixSortKey) {
    const dir = state.matrixSortDir === 'asc' ? 1 : -1;
    const key = state.matrixSortKey;
    filtered.sort((a, b) => {
      if (key === 'symbol') return a.symbol.localeCompare(b.symbol) * dir;
      if (key === 'change24h') return (Number(a.priceChange24hPct || 0) - Number(b.priceChange24hPct || 0)) * dir;
      if (key === 'tvl') return (Number(a.activePoolReserveUsd || 0) - Number(b.activePoolReserveUsd || 0)) * dir;
      if (key === 'basis') {
        const av = a.backpack?.basisBps ?? -999999;
        const bv = b.backpack?.basisBps ?? -999999;
        return (av - bv) * dir;
      }
      if (key === 'survival') return (Number(a.survivalPct || 0) - Number(b.survivalPct || 0)) * dir;
      if (key === 'smax') return (Number(a.sMaxUsd || 0) - Number(b.sMaxUsd || 0)) * dir;
      return 0;
    });
  }

  document.querySelectorAll('.sortable-th').forEach((th) => {
    const active = th.dataset.sort === state.matrixSortKey;
    th.classList.toggle('sort-active', active);
    const ind = th.querySelector('.sort-ind');
    if (ind) ind.textContent = active ? (state.matrixSortDir === 'asc' ? '↑' : '↓') : '';
  });

  tbody.innerHTML = filtered
    .map((r) => {
      const chg = Number(r.priceChange24hPct || 0);
      const isVeto = r.verdictStatus === 'VETO';
      const brakeCls = isVeto ? 'neg' : r.bindingBrake === 'AMM_SLIPPAGE_CAP' ? 'warn' : 'pos';
      const iconHtml = r.imageUrl
        ? `<img src="${esc(r.imageUrl)}" alt="" class="asset-cell-icon" loading="lazy" />`
        : `<span class="asset-cell-fallback mono">${esc(r.symbol.slice(0, 2))}</span>`;
      const solUrl = r.solscanUrl || solscanTokenHref(r.mint);
      const bp = r.backpack;
      let bpCell = `<span class="tiny muted">Spot Only</span>`;
      if (bp) {
        if (bp.basisBps !== null && bp.fundingAprPct !== null) {
          const dislocTag = bp.dislocated ? `<span class="badge-warn" title="Thin or split-dislocated DEX pool vs Perp Mark">DISLOCATED</span>` : '';
          const basisCls = bp.dislocated ? 'warn' : bp.basisBps >= 0 ? 'pos' : 'neg';
          bpCell = `<div class="${basisCls}">${bp.basisBps >= 0 ? '+' : ''}${bp.basisBps.toFixed(0)} bps${dislocTag}</div>
                    <div class="tiny muted">${esc(bp.symbol.replace('_USDC_PERP', ''))} · ${bp.fundingAprPct >= 0 ? '+' : ''}${bp.fundingAprPct.toFixed(1)}% APR</div>`;
        } else {
          bpCell = `<div>${esc(bp.symbol.replace('_USDC_PERP', ''))}</div>
                    <div class="tiny muted">Backpack Perp Listed</div>`;
        }
      }

      return `
      <tr class="${r.mint === state.mint ? 'active-row' : ''}" data-mint="${esc(r.mint)}" tabindex="0" role="button" aria-label="Audit ${esc(r.symbol)}">
        <td>
          <div class="asset-cell">
            ${iconHtml}
            <div>
              <div class="asset-sym-row">
                <strong>${esc(r.symbol)}</strong>
                <a class="solscan-link mono" data-stop-prop href="${esc(solUrl)}" target="_blank" rel="noopener noreferrer" title="Verify ${esc(r.symbol)} (${esc(r.mint)}) on Solscan">Solscan ↗</a>
              </div>
              <div class="tiny muted">${esc(r.name)} · ${esc(r.issuer)}</div>
            </div>
          </div>
        </td>
        <td>
          <div>${fmtPrice(r.priceUsd)}</div>
          <div class="tiny"><span class="${chg >= 0 ? 'pos' : 'neg'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>${fmtMcapLabel(r.marketCapUsd, r.fdvUsd) ? ` <span class="muted">· ${esc(fmtMcapLabel(r.marketCapUsd, r.fdvUsd))}</span>` : ''}</div>
        </td>
        <td>${renderMiniSparkline(r.sparkline, chg)}</td>
        <td>
          <div>${fmtCompactUsd(r.activePoolReserveUsd)}</div>
          <div class="tiny muted">Vol ${fmtCompactUsd(r.volume24hUsd)} · ${r.poolAgeDays > 0 ? `${Math.floor(r.poolAgeDays)}d` : '<1d'}</div>
        </td>
        <td>${bpCell}</td>
        <td class="${r.survivalPct >= 55 ? 'pos' : 'neg'}">${r.survivalPct.toFixed(1)}%</td>
        <td>
          <div class="${isVeto ? 'neg' : 'pos'}"><strong>${fmtUsd(r.sMaxUsd)}</strong></div>
          <div class="tiny ${brakeCls}">${esc(r.bindingBrake)}</div>
        </td>
      </tr>`;
    })
    .join('');

  bindExternalLinkStop(tbody);

  tbody.querySelectorAll('tr[data-mint]').forEach((tr) => {
    const selectRow = () => {
      readAndSyncBankrollInput();
      state.mint = tr.dataset.mint;
      $('mintInput').value = '';
      $('clearMintBtn').hidden = true;
      const rowMeta = state.matrixRows.find((x) => x.mint === state.mint);
      if (rowMeta) updateSelectorChip(rowMeta);
      renderPresets();
      renderMatrix();
      evaluate();
      $('firewall-main').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    tr.addEventListener('click', selectRow);
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectRow();
      }
    });
  });
}

async function loadMatrix() {
  const tbody = $('matrixTableBody');
  const seq = ++state.matrixSeq;
  if (matrixAbort) matrixAbort.abort();
  matrixAbort = new AbortController();

  try {
    const res = await fetch(`/api/matrix?bankroll=${encodeURIComponent(state.bankrollUsd)}`, {
      signal: matrixAbort.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (seq !== state.matrixSeq) return;
    state.matrixRows = data.rows || [];
    if (Array.isArray(data.agentProfiles) && data.agentProfiles.length > 0) {
      state.presets = data.agentProfiles;
      renderPresets();
    }
    const activeMeta = state.matrixRows.find((r) => r.mint === state.mint);
    if (activeMeta) updateSelectorChip(activeMeta);
    $('matrixMetaFoot').textContent = `Bankroll: $${Number(state.bankrollUsd).toLocaleString('en-US')} · ${data.cached ? `Cache ${data.cacheAgeSec}s` : 'Live Fetch'}`;
    renderMatrix();
  } catch (err) {
    if (err.name === 'AbortError' || seq !== state.matrixSeq) return;
    tbody.innerHTML = `<tr><td colspan="7" class="warn">Matrix unavailable (${esc(err.message)}). <button type="button" class="btn btn-xs" id="retryMatrixBtn">Retry</button></td></tr>`;
    $('retryMatrixBtn')?.addEventListener('click', loadMatrix);
  }
}

function scrollToVerdictHero() {
  const mainEl = $('firewall-main');
  const heroEl = document.querySelector('.hero');
  if (mainEl) mainEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (heroEl) {
    heroEl.classList.remove('audit-flash');
    void heroEl.offsetWidth;
    heroEl.classList.add('audit-flash');
  }
}

/* ---------- Universal SPL & Token-2022 Command Picker (Instant 34-Asset + Onchain Search) ---------- */
function selectSearchedMint(mint, meta = null, shouldScroll = false) {
  if (!mint) return;
  clearTimeout(searchTimer);
  readAndSyncBankrollInput();
  state.mint = mint;
  $('mintInput').value = '';
  $('clearMintBtn').hidden = true;
  $('searchDropdown').hidden = true;
  state.searchKbdIdx = -1;
  const known = meta || state.matrixRows.find((r) => r.mint === mint);
  if (known) updateSelectorChip(known);
  renderPresets();
  renderMatrix();
  evaluate();
  if (shouldScroll) scrollToVerdictHero();
}

function renderDropdownItems(list, emptyLabel) {
  const dd = $('searchDropdown');
  state.searchKbdIdx = -1;
  if (!list || list.length === 0) {
    dd.innerHTML = `<div class="tiny muted dd-notice">${esc(emptyLabel)}</div>`;
    dd.hidden = false;
    return;
  }

  dd.innerHTML = list
    .map((item, idx) => {
      const solUrl = item.solscanUrl || solscanTokenHref(item.mint);
      const localMatch = state.matrixRows.find((r) => r.mint === item.mint);
      const img = item.imageUrl || localMatch?.imageUrl || null;
      const iconHtml = img
        ? `<img src="${esc(img)}" alt="" class="asset-cell-icon" loading="lazy" />`
        : `<span class="asset-cell-fallback mono">${esc(String(item.symbol || '?').slice(0, 2))}</span>`;
      const px = item.priceUsd ?? localMatch?.priceUsd ?? null;
      const tvl = item.poolReserveUsd ?? localMatch?.activePoolReserveUsd ?? null;
      const mcapStr = fmtMcapLabel(
        item.marketCapUsd ?? localMatch?.marketCapUsd,
        item.fdvUsd ?? localMatch?.fdvUsd
      );
      return `
      <div class="search-item" role="option" tabindex="0" data-idx="${idx}" data-mint="${esc(item.mint)}" data-sym="${esc(item.symbol || '')}" data-img="${esc(img || '')}">
        <div class="search-item-left">
          ${iconHtml}
          <div>
            <strong class="mono">${esc(item.symbol)}</strong>
            <span class="std-tag">${esc(item.standard || (localMatch?.isRwa ? 'Token-2022 RWA' : 'SPL'))}</span>
            <div class="tiny muted">${esc(item.name)} · ${esc(shortMint(item.mint))}</div>
          </div>
        </div>
        <div class="search-item-right">
          <div class="mono tiny text-right">
            ${px ? `<div>${esc(fmtPrice(px))}</div>` : ''}
            ${tvl ? `<div class="muted">TVL ${esc(fmtCompactUsd(tvl))}${mcapStr ? ` · ${esc(mcapStr)}` : ''}</div>` : '<div class="pos">Catalog</div>'}
          </div>
          <a class="solscan-link mono" data-stop-prop href="${esc(solUrl)}" target="_blank" rel="noopener noreferrer" title="View ${esc(item.symbol)} on Solscan">Solscan ↗</a>
        </div>
      </div>`;
    })
    .join('');
  dd.hidden = false;
  bindExternalLinkStop(dd);

  dd.querySelectorAll('.search-item').forEach((el) => {
    const pick = () =>
      selectSearchedMint(
        el.dataset.mint,
        {
          symbol: el.dataset.sym,
          imageUrl: el.dataset.img || null
        },
        true
      );
    el.addEventListener('click', pick);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick();
      }
    });
  });
}

function openCatalogPicker() {
  if (state.matrixRows.length === 0) return;
  const items = state.matrixRows.map((r) => ({
    mint: r.mint,
    solscanUrl: r.solscanUrl,
    symbol: r.symbol,
    name: r.name,
    imageUrl: r.imageUrl,
    standard: r.isRwa ? 'Token-2022 RWA' : 'SPL',
    priceUsd: r.priceUsd,
    poolReserveUsd: r.activePoolReserveUsd
  }));
  renderDropdownItems(items, 'Loading 34-asset catalog...');
}

async function runTokenSearch(query) {
  const dd = $('searchDropdown');
  const q = String(query || '').trim();
  if (!q) {
    openCatalogPicker();
    return;
  }

  // Extract raw Solana CA even if user pasted a Solscan/Jupiter/DexScreener/Birdeye URL
  const directCa = extractMintCandidate(q);
  const effectiveQuery = directCa || q;

  // Instant local catalog filter while remote CoinGecko search runs
  const lower = effectiveQuery.toLowerCase();
  const localHits = state.matrixRows
    .filter(
      (r) =>
        r.symbol.toLowerCase().includes(lower) ||
        r.name.toLowerCase().includes(lower) ||
        r.mint.toLowerCase().includes(lower)
    )
    .slice(0, 12)
    .map((r) => ({
      mint: r.mint,
      solscanUrl: r.solscanUrl,
      symbol: r.symbol,
      name: r.name,
      imageUrl: r.imageUrl,
      standard: r.isRwa ? 'Token-2022 RWA' : 'SPL',
      priceUsd: r.priceUsd,
      poolReserveUsd: r.activePoolReserveUsd
    }));
  if (localHits.length > 0) {
    renderDropdownItems(localHits, '');
    if (directCa) return;
  } else if (directCa) {
    dd.innerHTML = `<div class="tiny muted dd-notice">Resolving Solana CA <span class="mono">${esc(shortMint(directCa))}</span> live on CoinGecko...</div>`;
    dd.hidden = false;
  }
  if (effectiveQuery.length < 2) return;

  const seq = ++state.searchSeq;
  if (searchAbort) searchAbort.abort();
  searchAbort = new AbortController();

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(effectiveQuery)}`, {
      signal: searchAbort.signal
    });
    if (!res.ok || seq !== state.searchSeq) return;
    const data = await res.json();
    if (seq !== state.searchSeq) return;
    renderDropdownItems(
      data.results || [],
      `No Solana SPL / Token-2022 pools found for "${effectiveQuery}". Paste any Solana CA directly.`
    );
  } catch {}
}

/* ---------- CoinGecko / Aevo Monochromatic Interactive Chart (Area + Candles, Zero Gradients) ---------- */
function renderAssetChart(candles, token) {
  const svg = $('ohlcvSvg');
  const tooltip = $('ohlcvTooltip');
  tooltip.hidden = true;

  const W = 560, H = 205;
  if (!candles || candles.length < 2) {
    svg.innerHTML = `
      <rect width="${W}" height="${H}" fill="#07080a" rx="6"/>
      <text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#8b929e" font-family="JetBrains Mono, monospace" font-size="11.5">
        NO LIVE POOL CANDLES INDEXED — FAIL-CLOSED VETO ACTIVE
      </text>
    `;
    return;
  }

  const padL = 68, padR = 12, padT = 14, padB = 22;
  const priceH = 122;
  const volTop = padT + priceH + 8;
  const volH = H - padB - volTop;
  const plotW = W - padL - padR;

  let minP = Infinity, maxP = -Infinity, maxV = 0;
  for (const c of candles) {
    if (c.l < minP) minP = c.l;
    if (c.h > maxP) maxP = c.h;
    if (c.v > maxV) maxV = c.v;
  }
  const rangeP = Math.max(maxP - minP, minP * 0.002, 1e-9);
  const yPrice = (p) => padT + priceH - ((p - minP) / rangeP) * priceH;
  const stepX = plotW / candles.length;
  const barW = Math.max(2.5, Math.min(9, stepX * 0.62));

  const firstOpen = candles[0].o;
  const lastClose = candles[candles.length - 1].c;
  const periodPct = firstOpen > 0 ? ((lastClose - firstOpen) / firstOpen) * 100 : 0;
  const trendColor = periodPct >= 0 ? '#22c55e' : '#ef4444';

  $('chartTitleEyebrow').textContent = `${token.symbol} · ${state.timeframe.toUpperCase()} SOLANA POOL CHART (${periodPct >= 0 ? '+' : ''}${periodPct.toFixed(2)}%)`;

  let gridLines = '';
  for (let i = 0; i <= 4; i++) {
    const val = minP + (rangeP * i) / 4;
    const y = yPrice(val);
    gridLines += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1c2028" stroke-dasharray="3,3"/>`;
    gridLines += `<text x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#565d6a" font-family="JetBrains Mono, monospace" font-size="10">${esc(fmtPrice(val))}</text>`;
  }

  const yRef = yPrice(firstOpen);
  const refLine = `<line x1="${padL}" y1="${yRef.toFixed(1)}" x2="${W - padR}" y2="${yRef.toFixed(1)}" stroke="#565d6a" stroke-dasharray="4,4" stroke-width="1"/>`;

  let mainSeries = '';
  let volEls = '';
  let hitEls = '';

  if (state.chartMode === 'area') {
    const coords = candles.map((c, idx) => {
      const cx = padL + idx * stepX + stepX / 2;
      return `${cx.toFixed(1)},${yPrice(c.c).toFixed(1)}`;
    });
    const firstX = (padL + stepX / 2).toFixed(1);
    const lastX = (padL + (candles.length - 1) * stepX + stepX / 2).toFixed(1);
    const baseY = (padT + priceH).toFixed(1);
    const areaD = `M ${firstX},${baseY} L ${coords.join(' L ')} L ${lastX},${baseY} Z`;
    mainSeries = `
      <path d="${areaD}" fill="${trendColor}" fill-opacity="0.08"/>
      <polyline fill="none" stroke="${trendColor}" stroke-width="1.8" stroke-linejoin="round" points="${coords.join(' ')}"/>
    `;
  }

  candles.forEach((c, idx) => {
    const cx = padL + idx * stepX + stepX / 2;
    const isUp = c.c >= c.o;
    const color = isUp ? '#22c55e' : '#ef4444';

    if (state.chartMode === 'candles') {
      const yH = yPrice(c.h);
      const yL = yPrice(c.l);
      const yO = yPrice(c.o);
      const yC = yPrice(c.c);
      const bodyTop = Math.min(yO, yC);
      const bodyH = Math.max(1.5, Math.abs(yC - yO));
      mainSeries += `<line x1="${cx.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${color}" stroke-width="1.1"/>`;
      mainSeries += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${bodyH.toFixed(1)}" fill="${color}"/>`;
    }

    const vh = maxV > 0 ? (c.v / maxV) * volH : 0;
    volEls += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(volTop + volH - vh).toFixed(1)}" width="${barW.toFixed(1)}" height="${vh.toFixed(1)}" fill="${color}" opacity="0.32"/>`;
    hitEls += `<rect data-idx="${idx}" x="${(padL + idx * stepX).toFixed(1)}" y="${padT}" width="${stepX.toFixed(1)}" height="${H - padT - padB}" fill="transparent"/>`;
  });

  const firstTime = new Date(candles[0].ts * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const midTime = new Date(candles[Math.floor(candles.length / 2)].ts * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const lastTime = new Date(candles[candles.length - 1].ts * 1000).toISOString().slice(5, 16).replace('T', ' ');

  svg.innerHTML = `
    <rect width="${W}" height="${H}" fill="#07080a" rx="6"/>
    ${gridLines}
    ${refLine}
    <line x1="${padL}" y1="${volTop}" x2="${W - padR}" y2="${volTop}" stroke="#1c2028"/>
    ${volEls}
    ${mainSeries}
    <line id="cgCrosshair" x1="0" y1="${padT}" x2="0" y2="${H - padB}" stroke="#ffffff" stroke-opacity="0.35" stroke-dasharray="3,3" visibility="hidden"/>
    <circle id="cgCrossDot" cx="0" cy="0" r="4" fill="${trendColor}" stroke="#ffffff" stroke-width="1.5" visibility="hidden"/>
    <text x="${padL}" y="${H - 8}" fill="#565d6a" font-family="JetBrains Mono, monospace" font-size="10">${esc(firstTime)} UTC</text>
    <text x="${(padL + plotW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#565d6a" font-family="JetBrains Mono, monospace" font-size="10">${esc(midTime)} UTC</text>
    <text x="${W - padR}" y="${H - 8}" text-anchor="end" fill="#565d6a" font-family="JetBrains Mono, monospace" font-size="10">${esc(lastTime)} UTC</text>
    <g id="ohlcvHitLayer">${hitEls}</g>
  `;

  const cross = svg.querySelector('#cgCrosshair');
  const dot = svg.querySelector('#cgCrossDot');

  const showCandle = (idx) => {
    const c = candles[idx];
    if (!c) return;
    const cx = padL + idx * stepX + stepX / 2;
    const cy = yPrice(c.c);
    cross.setAttribute('x1', cx.toFixed(1));
    cross.setAttribute('x2', cx.toFixed(1));
    cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', cx.toFixed(1));
    dot.setAttribute('cy', cy.toFixed(1));
    dot.setAttribute('visibility', 'visible');

    const dt = new Date(c.ts * 1000).toISOString().slice(5, 16).replace('T', ' ');
    const delta = firstOpen > 0 ? ((c.c - firstOpen) / firstOpen) * 100 : 0;
    tooltip.hidden = false;
    tooltip.innerHTML = `<strong>${esc(token.symbol)}</strong> · ${esc(dt)} UTC (${delta >= 0 ? '+' : ''}${delta.toFixed(2)}%)<br/>O ${esc(fmtPrice(c.o))} · H ${esc(fmtPrice(c.h))} · L ${esc(fmtPrice(c.l))} · C <strong>${esc(fmtPrice(c.c))}</strong> · Vol $${Math.round(c.v).toLocaleString('en-US')}`;
  };

  svg.querySelectorAll('#ohlcvHitLayer rect').forEach((r) => {
    const idx = Number(r.dataset.idx);
    r.addEventListener('mouseenter', () => showCandle(idx));
    r.addEventListener('click', () => showCandle(idx));
    r.addEventListener('touchstart', () => showCandle(idx), { passive: true });
  });
  svg.addEventListener('mouseleave', () => {
    tooltip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
  });
}

/* ---------- Pure SVG Chart 2: Anti-Survivorship Cohort Curve (viewBox 640x230 matched) ---------- */
function renderSurvivalCurve(survival, poolAgeDays) {
  const svg = $('survivalSvg');
  const pts = survival.curvePoints || [];
  const W = 640, H = 230;
  if (pts.length < 2) {
    svg.innerHTML = `<rect width="${W}" height="${H}" fill="#07080a" rx="6"/><text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#8b929e" font-family="JetBrains Mono, monospace" font-size="11">Cohort curve unavailable</text>`;
    return;
  }
  const padL = 46, padR = 20, padT = 18, padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yPct = (pct) => padT + plotH - (pct / 100) * plotH;
  const xIdx = (i) => padL + (i / Math.max(1, pts.length - 1)) * plotW;

  let grid = '';
  for (const pct of [0, 25, 50, 75, 100]) {
    const y = yPct(pct);
    grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#1c2028" stroke-dasharray="3,3"/>`;
    grid += `<text x="${padL - 8}" y="${y + 3}" text-anchor="end" fill="#565d6a" font-family="JetBrains Mono, monospace" font-size="9.5">${pct}%</text>`;
  }

  const yVeto = yPct(survival.pMinPct);
  const vetoLine = `
    <rect x="${padL}" y="${yVeto}" width="${plotW}" height="${yPct(0) - yVeto}" fill="#ef4444" fill-opacity="0.06"/>
    <line x1="${padL}" y1="${yVeto}" x2="${W - padR}" y2="${yVeto}" stroke="#ef4444" stroke-dasharray="5,4" stroke-width="1.2"/>
    <text x="${W - padR - 4}" y="${(yVeto + 13).toFixed(1)}" text-anchor="end" fill="#ef4444" font-family="JetBrains Mono, monospace" font-size="9.5">VETO FLOOR p_min = ${survival.pMinPct}%</text>
  `;

  const lineCoords = pts.map((p, i) => `${xIdx(i).toFixed(1)},${yPct(p.alivePct).toFixed(1)}`);
  const areaPath = `M ${padL},${yPct(0)} L ${lineCoords.join(' L ')} L ${xIdx(pts.length - 1).toFixed(1)},${yPct(0)} Z`;
  const hasThinCurve = pts.some((p) => Number.isFinite(p.thinTailAlivePct));
  const thinCoords = hasThinCurve
    ? pts.map((p, i) => `${xIdx(i).toFixed(1)},${yPct(Number(p.thinTailAlivePct || 0)).toFixed(1)}`)
    : [];

  let xLabels = '';
  pts.forEach((p, i) => {
    xLabels += `<text x="${xIdx(i).toFixed(1)}" y="${H - 9}" text-anchor="middle" fill="#8b929e" font-family="JetBrains Mono, monospace" font-size="9.5">${esc(p.ageLabel)}</text>`;
  });

  let activeIdx = 0;
  for (let i = 0; i < pts.length; i++) {
    if (poolAgeDays >= pts[i].ageDays) activeIdx = i;
  }
  const mx = xIdx(activeIdx);
  const curveBaseY = yPct(pts[activeIdx]?.alivePct ?? survival.baseSurvivalPct);
  const my = yPct(survival.survivalPct);
  const mColor = survival.survivalPct >= survival.pMinPct ? '#22c55e' : '#ef4444';
  const deltaConnector =
    Math.abs(my - curveBaseY) > 6
      ? `<line x1="${mx.toFixed(1)}" y1="${curveBaseY.toFixed(1)}" x2="${mx.toFixed(1)}" y2="${my.toFixed(1)}" stroke="${mColor}" stroke-dasharray="3,3" stroke-width="1.2"/>`
      : '';
  const thinCurveSvg = hasThinCurve
    ? `<polyline fill="none" stroke="#ef4444" stroke-opacity="0.72" stroke-width="1.5" stroke-dasharray="4,3" points="${thinCoords.join(' ')}"/>
       ${pts.map((p, i) => `<circle cx="${xIdx(i).toFixed(1)}" cy="${yPct(Number(p.thinTailAlivePct || 0)).toFixed(1)}" r="2.3" fill="#ef4444" fill-opacity="0.8"/>`).join('')}`
    : '';

  svg.innerHTML = `
    <rect width="${W}" height="${H}" fill="#07080a" rx="6"/>
    ${grid}
    ${vetoLine}
    <path d="${areaPath}" fill="#ffffff" fill-opacity="0.05"/>
    ${thinCurveSvg}
    <polyline fill="none" stroke="#ffffff" stroke-width="2" points="${lineCoords.join(' ')}"/>
    ${pts.map((p, i) => `<circle cx="${xIdx(i).toFixed(1)}" cy="${yPct(p.alivePct).toFixed(1)}" r="3" fill="#0d0f13" stroke="#ffffff" stroke-width="1.5"/>`).join('')}
    ${deltaConnector}
    <circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="6" fill="${mColor}" stroke="#07080a" stroke-width="2"/>
    <text x="${padL + 6}" y="${padT + 10}" fill="#ffffff" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="600">— EXECUTABLE TIERS (≥$15K)</text>
    ${hasThinCurve ? `<text x="${padL + 178}" y="${padT + 10}" fill="#ef4444" font-family="JetBrains Mono, monospace" font-size="9.5">--- THIN LONG-TAIL (&lt;$15K)</text>` : ''}
    <text x="${Math.min(W - 148, Math.max(padL + 8, mx - 55)).toFixed(1)}" y="${Math.max(30, my - 10).toFixed(1)}" fill="${mColor}" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">THIS POOL: ${survival.survivalPct.toFixed(1)}%</text>
    ${xLabels}
  `;
}

/* ---------- Pure SVG Chart 3: S_max Brake Waterfall (Monochromatic + Semantic Final Bar) ---------- */
function renderBrakeWaterfall(verdict) {
  const svg = $('waterfallSvg');
  const W = 640, H = 230;
  const rows = [
    { label: '10% No-Ruin Cap (f_max·B)', val: verdict.brakes.maxBankrollCapUsd, color: '#565d6a' },
    { label: `Survival Budget (${(verdict.brakes.kellyBps / 100).toFixed(2)}% B)`, val: verdict.brakes.kellyCapUsd, color: '#ffffff' },
    { label: 'AMM 1% Reserve Cap (α·L)', val: verdict.brakes.ammCapUsd, color: '#8b929e' },
    { label: 'MANDATORY S_MAX CAP', val: verdict.sMaxUsd, color: verdict.sMaxUsd > 0 ? '#22c55e' : '#ef4444' }
  ];

  const maxVal = Math.max(1, ...rows.map((r) => r.val));
  const labelW = 212;
  const barMaxW = W - labelW - 115;

  let body = '';
  rows.forEach((r, i) => {
    const y = 22 + i * 48;
    const bw = r.val <= 0 ? 3 : Math.max(3, (r.val / maxVal) * barMaxW);
    body += `
      <text x="14" y="${y + 18}" fill="${i === 3 ? '#ffffff' : '#8b929e'}" font-family="JetBrains Mono, monospace" font-size="11" font-weight="${i === 3 ? '700' : '500'}">${esc(r.label)}</text>
      <rect x="${labelW}" y="${y + 4}" width="${barMaxW}" height="24" rx="4" fill="#13161c"/>
      <rect x="${labelW}" y="${y + 4}" width="${bw.toFixed(1)}" height="24" rx="4" fill="${r.color}"/>
      <text x="${W - 14}" y="${y + 20}" text-anchor="end" fill="#ffffff" font-family="JetBrains Mono, monospace" font-size="11.5" font-weight="700">${esc(fmtUsd(r.val))}</text>
    `;
  });

  svg.innerHTML = `<rect width="${W}" height="${H}" fill="#07080a" rx="6"/>${body}`;
}

/* ---------- Pure SVG Chart 4: Pre-Trade Bankroll & Execution Friction Sankey ---------- */
function renderCapitalSankey(verdict) {
  const svg = $('sankeySvg');
  const tooltip = $('sankeyTooltip');
  if (!svg || !verdict) return;
  if (tooltip) tooltip.hidden = true;

  // Exact BigInt cent conservation: Left === Center (Bankroll B) === Right
  const bCents = BigInt(verdict.bankrollCents || '2500000');
  const sMaxCents = BigInt(verdict.sMaxCents || '0');
  const maxTenCents = (bCents * 1000n) / 10000n;
  const noRuinVaultCents = bCents - maxTenCents;
  const brakeTrimCents = maxTenCents > sMaxCents ? maxTenCents - sMaxCents : 0n;
  const protectedTotalCents = bCents - sMaxCents;

  const sMaxUsd = Number(sMaxCents) / 100;
  const liqUsd = Math.max(0, Number(verdict.token?.activePoolReserveUsd || 0));
  const ammImpactRate =
    verdict.friction?.ammImpactPct !== undefined
      ? Number(verdict.friction.ammImpactPct) / 100
      : sMaxUsd > 0 && liqUsd > 0
      ? sMaxUsd / (liqUsd / 2 + sMaxUsd)
      : 0;
  const lpFeeRate = Number(verdict.friction?.lpFeeBps ?? verdict.survival?.dexLpFeeBps ?? 30) / 10_000;
  const rawFrictionCents =
    verdict.friction?.frictionCents !== undefined
      ? BigInt(verdict.friction.frictionCents)
      : sMaxCents > 0n
      ? BigInt(Math.min(Number(sMaxCents), Math.round(Number(sMaxCents) * (ammImpactRate + lpFeeRate))))
      : 0n;
  const netSpotCents =
    verdict.friction?.netSpotCents !== undefined
      ? BigInt(verdict.friction.netSpotCents)
      : sMaxCents - rawFrictionCents;

  const toUsd = (c) => Number(c) / 100;
  const toPct = (c) => {
    if (bCents <= 0n || c <= 0n) return '0.0';
    const pct = (Number(c) / Number(bCents)) * 100;
    if (pct < 0.01) return '<0.01';
    if (pct < 0.1) return pct.toFixed(2);
    return pct.toFixed(1);
  };

  const isVeto = verdict.verdictStatus === 'VETO';
  const conserved =
    noRuinVaultCents + brakeTrimCents + sMaxCents === bCents &&
    rawFrictionCents + netSpotCents + protectedTotalCents === bCents;

  $('sankeyConservationChip').textContent = conserved
    ? `CONSERVATION: ${fmtUsd(toUsd(bCents))} (100%)`
    : 'CHECK';
  $('sankeyKpiAllocated').textContent = fmtUsd(toUsd(sMaxCents));
  $('sankeyKpiAllocated').className = `sankey-kpi-val mono ${isVeto ? 'neg' : ''}`;
  $('sankeyKpiAllocatedSub').textContent = isVeto
    ? `VETOED (${verdict.bindingBrake}) · ${fmtUsd(toUsd(rawFrictionCents))} Friction`
    : `Approved S_max (${toPct(sMaxCents)}%) · Friction ${fmtUsd(toUsd(rawFrictionCents))}`;
  $('sankeyKpiProtected').textContent = fmtUsd(toUsd(protectedTotalCents));
  $('sankeyKpiRate').textContent = `${toPct(protectedTotalCents)}%`;

  const W = 980, H = 380;
  const topY = 48, totalH = 308;
  const centerTopY = 62, centerH = 280;
  const xL = 252, xC = 482, xR = 712, barW = 16;
  const gap = 22;
  const shortBrake = verdict.bindingBrake
    .replace('AMM_SLIPPAGE_CAP', 'AMM 1% Cap')
    .replace('MAX_BANKROLL_CAP', '10% Cap')
    .replace('SURVIVAL_CAP', 'Survival Cap')
    .replace('KELLY_CAP', 'Survival Cap')
    .replace('SECURITY_VETO', 'Security Veto')
    .replace('SURVIVAL_VETO', 'Survival Veto')
    .replace('EDGE_VETO', 'Edge Veto')
    .replace(/_/g, ' ');

  const rawLeft = [
    ...(sMaxCents > 0n
      ? [
          {
            id: 'smax_in',
            label: 'Approved S_max Cap',
            cents: sMaxCents,
            color: '#ffffff',
            ribbonOpacity: '0.20',
            desc: 'Cleared through all 5 fail-closed pre-trade gates'
          }
        ]
      : []),
    ...(brakeTrimCents > 0n
      ? [
          {
            id: 'brake_trim',
            label: isVeto ? `Veto Shield (${shortBrake})` : `Brake Saved (${shortBrake})`,
            cents: brakeTrimCents,
            color: isVeto ? '#ef4444' : '#eab308',
            ribbonOpacity: '0.22',
            desc: 'Excess risk blocked by Quarter-Kelly, AMM 1% Reserve Cap, or Veto Gate'
          }
        ]
      : []),
    {
      id: 'noruin_floor',
      label: '90% No-Ruin Shield',
      cents: noRuinVaultCents,
      color: '#22c55e',
      ribbonOpacity: '0.20',
      desc: 'Theorem 1 (no_ruin_cap): 90% of bankroll never exposed to a single trade'
    }
  ];

  const rawRight = [
    ...(rawFrictionCents > 0n
      ? [
          {
            id: 'friction_out',
            label: 'AMM Impact + 30bps Fee',
            cents: rawFrictionCents,
            color: '#ef4444',
            ribbonOpacity: '0.28',
            desc: `x·y=k slippage (${(ammImpactRate * 100).toFixed(2)}%) + 0.30% Solana LP fee`
          }
        ]
      : []),
    ...(netSpotCents > 0n
      ? [
          {
            id: 'net_spot_out',
            label: `Net ${verdict.token?.symbol || 'Spot'} Delivered`,
            cents: netSpotCents,
            color: '#ffffff',
            ribbonOpacity: '0.19',
            desc: 'Net effective USD value delivered after AMM slippage & LP fee'
          }
        ]
      : []),
    {
      id: 'protected_out',
      label: 'Protected Vault Capital',
      cents: protectedTotalCents,
      color: '#22c55e',
      ribbonOpacity: '0.24',
      desc: 'Unexposed liquid capital preserved for compounding & TWAP reserves'
    }
  ];

  // Perceptual height scaling (power 0.62 + 40px floor) so 0.1%–10% flows stay tall, legible & uncrushed
  function layoutStack(nodes, startY, spanH, gapPx) {
    const totalGaps = gapPx * Math.max(0, nodes.length - 1);
    const usable = spanH - totalGaps;
    const weights = nodes.map((n) => {
      const share = Math.max(0.001, Number(n.cents) / Math.max(1, Number(bCents)));
      return Math.max(0.14, Math.pow(share, 0.62));
    });
    const wSum = weights.reduce((a, b) => a + b, 0);
    let curY = startY;
    return nodes.map((n, idx) => {
      const h = (weights[idx] / wSum) * usable;
      const y0 = curY;
      const y1 = curY + h;
      curY = y1 + gapPx;
      return { ...n, y0, y1, h };
    });
  }

  const leftStack = layoutStack(rawLeft, topY, totalH, gap);
  const centerInStack = layoutStack(rawLeft, centerTopY, centerH, 0);
  const centerOutStack = layoutStack(rawRight, centerTopY, centerH, 0);
  const rightStack = layoutStack(rawRight, topY, totalH, gap);

  const bezierRibbon = (xA, y0a, y1a, xB, y0b, y1b) => {
    const mx = ((xA + xB) / 2).toFixed(1);
    return `M ${xA.toFixed(1)},${y0a.toFixed(1)} C ${mx},${y0a.toFixed(1)} ${mx},${y0b.toFixed(1)} ${xB.toFixed(1)},${y0b.toFixed(1)} L ${xB.toFixed(1)},${y1b.toFixed(1)} C ${mx},${y1b.toFixed(1)} ${mx},${y1a.toFixed(1)} ${xA.toFixed(1)},${y1a.toFixed(1)} Z`;
  };

  let ribbonsHtml = '';
  const tipMap = [];

  leftStack.forEach((ln, i) => {
    const cn = centerInStack[i];
    const d = bezierRibbon(xL + barW, ln.y0, ln.y1, xC, cn.y0, cn.y1);
    const tipIdx = tipMap.length;
    tipMap.push(ln);
    ribbonsHtml += `<path class="sankey-flow" data-tip="${tipIdx}" d="${d}" fill="${ln.color}" fill-opacity="${ln.ribbonOpacity}"/>`;
  });

  rightStack.forEach((rn, i) => {
    const cn = centerOutStack[i];
    const d = bezierRibbon(xC + barW, cn.y0, cn.y1, xR, rn.y0, rn.y1);
    const tipIdx = tipMap.length;
    tipMap.push(rn);
    ribbonsHtml += `<path class="sankey-flow" data-tip="${tipIdx}" d="${d}" fill="${rn.color}" fill-opacity="${rn.ribbonOpacity}"/>`;
  });

  let barsAndLabels = `
    <text x="${(xC + barW / 2).toFixed(1)}" y="${centerTopY - 14}" text-anchor="middle" fill="#ffffff" font-family="JetBrains Mono, monospace" font-size="11.5" font-weight="700">TOTAL BANKROLL ${esc(fmtUsd(toUsd(bCents)))}</text>
    <rect x="${xC}" y="${centerTopY}" width="${barW}" height="${centerH}" rx="5" fill="#ffffff"/>
  `;

  leftStack.forEach((ln) => {
    const midY = (ln.y0 + ln.y1) / 2;
    barsAndLabels += `
      <rect x="${xL}" y="${ln.y0.toFixed(1)}" width="${barW}" height="${ln.h.toFixed(1)}" rx="5" fill="${ln.color}"/>
      <text x="${xL - 14}" y="${(midY - 3).toFixed(1)}" text-anchor="end" fill="#ffffff" font-family="Inter, system-ui, sans-serif" font-size="12" font-weight="600">${esc(ln.label)}</text>
      <text x="${xL - 14}" y="${(midY + 13).toFixed(1)}" text-anchor="end" fill="#8b929e" font-family="JetBrains Mono, monospace" font-size="11">${esc(fmtUsd(toUsd(ln.cents)))} (${toPct(ln.cents)}%)</text>
    `;
  });

  rightStack.forEach((rn) => {
    const midY = (rn.y0 + rn.y1) / 2;
    const valColor = rn.id === 'protected_out' ? '#22c55e' : rn.id === 'friction_out' ? '#ef4444' : '#ffffff';
    barsAndLabels += `
      <rect x="${xR}" y="${rn.y0.toFixed(1)}" width="${barW}" height="${rn.h.toFixed(1)}" rx="5" fill="${rn.color}"/>
      <text x="${xR + barW + 14}" y="${(midY - 3).toFixed(1)}" text-anchor="start" fill="#ffffff" font-family="Inter, system-ui, sans-serif" font-size="12" font-weight="600">${esc(rn.label)}</text>
      <text x="${xR + barW + 14}" y="${(midY + 13).toFixed(1)}" text-anchor="start" fill="${valColor}" font-family="JetBrains Mono, monospace" font-size="11" font-weight="600">${esc(fmtUsd(toUsd(rn.cents)))} (${toPct(rn.cents)}%)</text>
    `;
  });

  svg.innerHTML = `<rect width="${W}" height="${H}" fill="#07080a" rx="6"/>${ribbonsHtml}${barsAndLabels}`;

  if (tooltip) {
    svg.querySelectorAll('.sankey-flow').forEach((el) => {
      const item = tipMap[Number(el.dataset.tip)];
      if (!item) return;
      const show = () => {
        tooltip.hidden = false;
        tooltip.innerHTML = `<strong>${esc(item.label)}</strong>: ${esc(fmtUsd(toUsd(item.cents)))} (${toPct(item.cents)}% of B)<br/><span class="muted">${esc(item.desc)}</span>`;
      };
      el.addEventListener('mouseenter', show);
      el.addEventListener('click', show);
    });
    svg.addEventListener('mouseleave', () => {
      tooltip.hidden = true;
    });
  }
}

/* ---------- Pure SVG Chart 5: 100-Pool Attrition Stress Test & Real CoinGecko OHLCV Replay ---------- */
function renderEquitySimulator(verdict) {
  const svg = $('equitySvg');
  if (!svg || !verdict) return;

  const startB = Number(verdict.bankrollUsd || 25000);
  const tok = verdict.token;
  const mode = state.equityScenario || 'mixed';
  const lpFeeRate = Number(verdict.survival.dexLpFeeBps || 30) / 10_000;

  let eqFw = startB;
  let eqRaw = startB;
  let vetoedCount = 0;
  const fwCurve = [eqFw];
  const rawCurve = [eqRaw];
  let stepsCount = 100;
  let stepUnitLabel = 'Pool';

  if (mode === 'current' && Array.isArray(tok.ohlcv) && tok.ohlcv.length >= 6) {
    // Mode B: 100% Real CoinGecko OHLCV Candle Replay (zero synthetic PRNG)
    const candles = tok.ohlcv;
    stepsCount = candles.length - 1;
    stepUnitLabel = 'Candle';
    const isVeto = verdict.verdictStatus === 'VETO';
    const liq = Math.max(500, Number(tok.activePoolReserveUsd || 0));
    const fwAllocFrac = startB > 0 ? Math.min(0.1, Number(verdict.sMaxUsd || 0) / startB) : 0;

    for (let i = 1; i < candles.length; i++) {
      const prevC = candles[i - 1].c;
      const curC = candles[i].c;
      const candleRet = prevC > 0 ? Math.max(-0.95, Math.min(1.5, (curC - prevC) / prevC)) : 0;
      // Model realistic round-trip rebalance friction amortized across active candle turns
      const turnFrictionScale = 0.25;

      if (eqRaw > 1) {
        const rawSize = eqRaw * 0.25;
        const rawFriction = (rawSize / (liq / 2 + rawSize) + lpFeeRate) * turnFrictionScale;
        eqRaw = Math.max(0, eqRaw + rawSize * (candleRet - rawFriction));
      }

      if (isVeto || fwAllocFrac <= 0) {
        vetoedCount++;
      } else if (eqFw > 1) {
        const fwSize = Math.min(eqFw * fwAllocFrac, liq * 0.01);
        const fwFriction = (fwSize / (liq / 2 + fwSize) + lpFeeRate) * turnFrictionScale;
        eqFw = Math.max(0, eqFw + fwSize * (candleRet - fwFriction));
      }

      fwCurve.push(eqFw);
      rawCurve.push(eqRaw);
    }
  } else {
    // Mode A: Deterministic 100-Pool Long-Tail Attrition Stress Test across empirical Megafilter cohorts
    let seed = 0x5eed2026;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const empiricalCohorts =
      Array.isArray(verdict.survival.cohorts) && verdict.survival.cohorts.length > 0
        ? verdict.survival.cohorts
        : [];
    const totalSamples = Math.max(
      1,
      empiricalCohorts.reduce((s, c) => s + Number(c.samplePools || 0), 0)
    );
    const mixedCohorts = empiricalCohorts.map((c) => {
      const p = Math.max(0.01, Math.min(0.99, Number(c.survivalPct || 0) / 100));
      const liq = Math.max(1000, Number(c.medianReserveUsd || 10000));
      const empGain = Math.max(0.015, Math.min(0.65, Number(c.medianGainPct || 3.5) / 100));
      const empLoss = Math.max(0.05, Math.min(0.95, Number(c.medianLossPct || 15) / 100));
      // Dead/zombie pools violate the -65% or zero-liquidity threshold from calibrate-cohorts.mjs
      const zombieHaircut = Math.max(empLoss, 0.65 * (1 - p));
      return {
        w: Number(c.samplePools || 1) / totalSamples,
        p,
        liq,
        surviveDrift: empGain,
        deadHaircut: zombieHaircut
      };
    });

    const pickCohort = () => {
      const r = rand();
      let acc = 0;
      for (const c of mixedCohorts) {
        acc += c.w;
        if (r <= acc) return { ...c, vetoed: c.p < 0.55 || c.liq < 15_000 };
      }
      const last = mixedCohorts[mixedCohorts.length - 1];
      return { ...last, vetoed: true };
    };

    stepsCount = 100;
    for (let i = 0; i < stepsCount; i++) {
      const c = pickCohort();
      const survived = rand() < c.p;

      // 1. Uncapped Trader: Fixed 25% bankroll sizing into all long-tail pools (ignores $15K & 55% gates)
      if (eqRaw > 1) {
        const rawSize = eqRaw * 0.25;
        const rawImpact = rawSize / (c.liq / 2 + rawSize) + lpFeeRate;
        const rawPnl = survived
          ? rawSize * (c.surviveDrift - rawImpact)
          : -rawSize * Math.min(1, c.deadHaircut + rawImpact);
        eqRaw = Math.max(0, eqRaw + rawPnl);
      }

      // 2. Firewall Pre-Trade: Hard VETO if p < 55% or L < $15K; else min(f_surv * B, 1% * L)
      if (c.vetoed) {
        vetoedCount++;
      } else if (eqFw > 1) {
        const survFrac = Math.min(0.1, 0.02 + Math.max(0, (c.p - 0.55) / 0.3) * 0.08);
        const fwSize = Math.min(eqFw * survFrac, c.liq * 0.01);
        const fwImpact = fwSize / (c.liq / 2 + fwSize) + lpFeeRate;
        const fwPnl = survived
          ? fwSize * (c.surviveDrift - fwImpact)
          : -fwSize * Math.min(1, c.deadHaircut + fwImpact);
        eqFw = Math.max(0, eqFw + fwPnl);
      }

      fwCurve.push(eqFw);
      rawCurve.push(eqRaw);
    }
  }

  const N = Math.max(1, stepsCount);
  const W = 1160, H = 225;
  const padL = 68, padR = 24, padT = 18, padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxEq = Math.max(startB * 1.15, ...fwCurve, ...rawCurve);
  const xPos = (i) => padL + (i / N) * plotW;
  const yPos = (val) => padT + plotH - (Math.max(0, val) / maxEq) * plotH;

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const val = (maxEq * i) / 4;
    const y = yPos(val);
    grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1c2028" stroke-dasharray="3,3"/>`;
    grid += `<text x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#565d6a" font-family="JetBrains Mono, monospace" font-size="10">${esc(fmtCompactUsd(val))}</text>`;
  }

  const yStart = yPos(startB);
  const baseLine = `<line x1="${padL}" y1="${yStart.toFixed(1)}" x2="${W - padR}" y2="${yStart.toFixed(1)}" stroke="#565d6a" stroke-dasharray="4,4" stroke-width="1"/>`;

  const fwPts = fwCurve.map((v, i) => `${xPos(i).toFixed(1)},${yPos(v).toFixed(1)}`).join(' ');
  const rawPts = rawCurve.map((v, i) => `${xPos(i).toFixed(1)},${yPos(v).toFixed(1)}`).join(' ');

  let xTicks = '';
  for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
    const t = Math.round(N * frac);
    const anchor = frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle';
    xTicks += `<text x="${xPos(t).toFixed(1)}" y="${H - 9}" text-anchor="${anchor}" fill="#8b929e" font-family="JetBrains Mono, monospace" font-size="10">${stepUnitLabel} ${t}</text>`;
  }

  svg.innerHTML = `
    <rect width="${W}" height="${H}" fill="#07080a" rx="6"/>
    ${grid}
    ${baseLine}
    <polyline fill="none" stroke="#ef4444" stroke-width="2" stroke-linejoin="round" points="${rawPts}"/>
    <polyline fill="none" stroke="#22c55e" stroke-width="2.2" stroke-linejoin="round" points="${fwPts}"/>
    <circle cx="${xPos(N).toFixed(1)}" cy="${yPos(eqRaw).toFixed(1)}" r="4" fill="#ef4444"/>
    <circle cx="${xPos(N).toFixed(1)}" cy="${yPos(eqFw).toFixed(1)}" r="4.5" fill="#22c55e"/>
    <text x="${padL + 10}" y="${padT + 12}" fill="#22c55e" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">● WITH FIREWALL PRE-TRADE</text>
    <text x="${padL + 215}" y="${padT + 12}" fill="#ef4444" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700">● WITHOUT FIREWALL (25% UNCAPPED)</text>
    ${xTicks}
  `;

  const fwRet = ((eqFw - startB) / startB) * 100;
  const rawRet = ((eqRaw - startB) / startB) * 100;
  const savedUsd = eqFw - eqRaw;

  $('equityDeltaChip').textContent = `CAPITAL SAVED: ${savedUsd >= 0 ? '+' : ''}${fmtUsd(savedUsd)}`;
  $('eqFwFoot').textContent = `With Firewall: ${fmtUsd(eqFw)} (${fwRet >= 0 ? '+' : ''}${fwRet.toFixed(1)}%)`;
  $('eqRawFoot').textContent = `Without Firewall: ${fmtUsd(eqRaw)} (${rawRet >= 0 ? '+' : ''}${rawRet.toFixed(1)}%)`;
  $('eqBlockedFoot').textContent =
    stepUnitLabel === 'Candle'
      ? `Real OHLCV Candles Replayed: ${N} (${vetoedCount > 0 ? 'VETO SHIELDED' : 'S_MAX CAPPED'})`
      : `Vetoed Dead/Thin Pools Blocked: ${vetoedCount}/${N}`;
}

/* ---------- Exact $0.01-Synced Slider & Order Input ---------- */
function setOrderAmountUsd(amountUsd) {
  const slider = $('tradeSlider');
  const numIn = $('orderAmountInput');
  const maxAllowed = Number(slider.max || 0);
  const raw = Number(amountUsd || 0);
  const clamped = Number.isFinite(raw)
    ? Math.min(maxAllowed, Math.max(0, Math.round(raw * 100) / 100))
    : 0;
  slider.value = clamped.toFixed(2);
  numIn.value = clamped.toFixed(2);
}

function renderVerdict(v) {
  state.verdict = v;
  const isVeto = v.verdictStatus === 'VETO';
  const tok = v.token;
  const solUrl = tok.solscanUrl || solscanTokenHref(tok.mint);

  // Clear stale execution receipt whenever the audited token changes
  if (state.lastRenderedMint && state.lastRenderedMint !== tok.mint) {
    if (swapAbort) swapAbort.abort();
    $('execOutputContent').innerHTML =
      'Select an approved amount within S<sub>max</sub> and click <strong>Get Capped Jupiter Quote</strong> (Mainnet route) or <strong>Seal Devnet Memo Proof</strong> (onchain SHA-256 audit receipt).';
  }
  state.lastRenderedMint = tok.mint;

  // Keep Stage 1 Matrix row synchronized in-memory if present
  if (state.matrixRows.length > 0 && Number(v.bankrollUsd) === Number(state.bankrollUsd)) {
    const idx = state.matrixRows.findIndex((r) => r.mint === tok.mint);
    if (idx !== -1) {
      state.matrixRows[idx] = {
        ...state.matrixRows[idx],
        priceUsd: tok.priceUsd,
        priceChange24hPct: tok.priceChange24hPct,
        sparkline: Array.isArray(tok.sparkline) && tok.sparkline.length >= 2 ? tok.sparkline : state.matrixRows[idx].sparkline,
        activePoolReserveUsd: tok.activePoolReserveUsd,
        volume24hUsd: tok.volume24hUsd,
        poolAgeDays: tok.seasonedAgeDays ?? tok.poolAgeDays,
        survivalPct: v.survival.survivalPct,
        sMaxUsd: v.sMaxUsd,
        sMaxPctOfBankroll: v.sMaxPctOfBankroll,
        bindingBrake: v.bindingBrake,
        verdictStatus: v.verdictStatus
      };
      renderMatrix();
    }
  }

  $('updated-at').textContent = `${v.asOfTs.slice(11, 19)} UTC`;
  $('apiStatusText').textContent = v.dataSource.stale ? 'STALE' : v.dataSource.cached ? 'CACHE HIT' : 'LIVE';
  $('apiStatusDot').className = `status-dot ${v.dataSource.stale ? 'warn' : ''}`;

  const badge = $('verdictBadge');
  badge.textContent = isVeto ? 'VETOED · $0.00' : v.verdictStatus;
  badge.className = `verdict-badge mono ${isVeto ? 'neg' : v.verdictStatus === 'CAPPED_AMM' || v.verdictStatus === 'CAPPED_SURVIVAL' ? 'warn' : 'pos'}`;

  if (tok.imageUrl) {
    $('tokenIcon').src = tok.imageUrl;
    $('tokenIcon').hidden = false;
  } else {
    $('tokenIcon').hidden = true;
  }
  $('tokenSymbol').textContent = tok.symbol;
  $('tokenName').textContent = tok.name;
  updateSelectorChip({ symbol: tok.symbol, imageUrl: tok.imageUrl });
  $('tokenPrice').textContent = fmtPrice(tok.priceUsd);
  const chg = Number(tok.priceChange24hPct || 0);
  $('tokenChange24h').textContent = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% (24h)`;
  $('tokenChange24h').className = `mono tiny ${chg >= 0 ? 'pos' : 'neg'}`;
  const mcapText = fmtMcapLabel(tok.marketCapUsd, tok.fdvUsd);
  const mcapEl = $('tokenMcap');
  if (mcapEl) {
    if (mcapText) {
      mcapEl.textContent = mcapText;
      mcapEl.hidden = false;
    } else {
      mcapEl.hidden = true;
    }
  }
  $('heroSolscanLink').href = solUrl;
  $('heroSolscanLink').textContent = `${shortMint(tok.mint)} · Solscan ↗`;
  $('searchSolscanLink').href = solUrl;
  $('btnExecSolscan').href = solUrl;

  $('heroSMax').textContent = fmtUsd(v.sMaxUsd);
  $('heroSMax').className = `index-value mono ${isVeto ? 'neg' : 'pos'}`;
  $('heroSubCaption').textContent = `Binding Brake: ${v.bindingBrake} · ${v.sMaxPctOfBankroll}% of $${v.bankrollUsd.toLocaleString('en-US')} Bankroll · Exact BigInt Math`;

  $('kpiSurvival').textContent = `${v.survival.survivalPct.toFixed(1)}%`;
  $('kpiSurvival').className = `kpi-val mono ${v.survival.survivalPct >= v.survival.pMinPct ? 'pos' : 'neg'}`;
  $('kpiCohortMeta').textContent = `${v.survival.alivePools}/${v.survival.samplePools} live pools`;

  $('kpiLiquidity').textContent = fmtUsd(tok.activePoolReserveUsd);
  $('kpiVolMeta').textContent = `24h Vol: ${fmtUsd(tok.volume24hUsd)}`;

  $('kpiBrakes').textContent = `${fmtUsd(v.brakes.kellyCapUsd)} / ${fmtUsd(v.brakes.ammCapUsd)}`;
  const effectiveAge = tok.seasonedAgeDays ?? tok.poolAgeDays ?? 0;
  if (tok.backpack && tok.backpack.basisBps !== null && tok.backpack.fundingAprPct !== null) {
    const dislocNote = tok.backpack.dislocated ? ' [DISLOCATED]' : '';
    $('kpiAgeMeta').textContent = `BP ${tok.backpack.symbol.replace('_USDC_PERP', '')}: ${tok.backpack.basisBps >= 0 ? '+' : ''}${tok.backpack.basisBps}bps${dislocNote} · ${tok.backpack.fundingAprPct}% APR`;
  } else {
    $('kpiAgeMeta').textContent = `Seasoned Age: ${effectiveAge}d · ${tok.dexId}`;
  }

  $('gatesGrid').innerHTML = v.gates
    .map(
      (g) => `
      <div class="gate-pill">
        <div class="gate-top">
          <span class="gate-title">${esc(g.label)}</span>
          <span class="gate-status ${esc(g.status)}">${esc(g.status)}</span>
        </div>
        <span class="gate-detail">${esc(g.detail)}</span>
      </div>`
    )
    .join('');

  $('chipVol1h').textContent = `1h Vol: ${tok.hourlyVolPct}%`;
  $('chipTxRatio').textContent = `24h B/S: ${tok.buys24h}/${tok.sells24h}`;
  if (tok.poolAddress) {
    const poolSol = tok.solscanPoolUrl || `https://solscan.io/account/${encodeURIComponent(tok.poolAddress)}`;
    $('poolAddressLabel').innerHTML = `<a class="solscan-link mono" href="${esc(solUrl)}" target="_blank" rel="noopener noreferrer">Token Solscan ↗</a> <a class="solscan-link mono" href="${esc(poolSol)}" target="_blank" rel="noopener noreferrer">Pool ${esc(shortMint(tok.poolAddress))} ↗</a>`;
  } else {
    $('poolAddressLabel').innerHTML = `<a class="solscan-link mono" href="${esc(solUrl)}" target="_blank" rel="noopener noreferrer">Token Solscan ↗</a>`;
  }

  $('chipRiskTier').textContent = `TIER: ${v.survival.riskTier}`;
  const sampleNote = v.survival.totalUniquePoolsSampled
    ? ` · ${v.survival.totalUniquePoolsSampled.toLocaleString('en-US')} CoinGecko Megafilter pools`
    : '';
  $('cohortStatsFoot').textContent = `${v.survival.cohortLabel} (${v.survival.deadPools} dead pools${sampleNote})`;
  $('chipBindingBrake').textContent = `BRAKE: ${v.bindingBrake}`;

  renderAssetChart(tok.ohlcv, tok);
  renderSurvivalCurve(v.survival, effectiveAge);
  renderBrakeWaterfall(v);
  renderCapitalSankey(v);
  renderEquitySimulator(v);

  $('slippageTableBody').innerHTML = v.slippageLadder
    .map(
      (row) => `
      <tr class="${row.status === 'ALLOWED' ? 'clickable' : ''}" ${row.status === 'ALLOWED' ? 'tabindex="0" role="button"' : ''} data-clip="${row.sizeUsd}">
        <td>${esc(fmtUsd(row.sizeUsd))}${row.isCap ? '<span class="badge-cap">S_MAX</span>' : ''}</td>
        <td>${row.poolSharePct.toFixed(2)}%</td>
        <td class="${row.impactPct > 1.96 ? 'neg' : 'pos'}">${row.impactPct.toFixed(2)}% <span class="muted">(+${(row.lpFeePct ?? 0.3).toFixed(2)}%)</span></td>
        <td class="${row.status === 'ALLOWED' ? 'pos' : 'neg'}">${esc(row.status)}</td>
      </tr>`
    )
    .join('');

  $('slippageTableBody').querySelectorAll('tr.clickable').forEach((tr) => {
    const loadClip = () => setOrderAmountUsd(Number(tr.dataset.clip));
    tr.addEventListener('click', loadClip);
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        loadClip();
      }
    });
  });

  const twap = v.twapSchedule || [];
  const opt = twap.find((r) => r.optimal);
  $('twapOptimalChip').textContent = opt ? `OPTIMAL: ${opt.label} (${fmtUsd(opt.clipUsd)}/clip)` : 'VETOED ($0)';
  $('twapTableBody').innerHTML =
    twap.length === 0
      ? `<tr><td colspan="6" class="muted">No TWAP split available while Firewall VETO is active (S_max = $0.00).</td></tr>`
      : twap
          .map(
            (r) => `
          <tr class="clickable" tabindex="0" role="button" data-clip="${r.clipUsd}">
            <td><strong>${esc(r.label)}</strong>${r.optimal ? '<span class="badge-opt">OPTIMAL</span>' : ''}</td>
            <td>${esc(fmtUsd(r.clipUsd))}</td>
            <td>${esc(r.durationLabel)}</td>
            <td class="neg">${esc(fmtUsd(r.slippageUsd))} (${r.impactPct.toFixed(2)}%)</td>
            <td class="warn">${esc(fmtUsd(r.var95Usd))}</td>
            <td><strong>${esc(fmtUsd(r.riskAdjCostUsd))}</strong></td>
          </tr>`
          )
          .join('');

  $('twapTableBody').querySelectorAll('tr.clickable').forEach((tr) => {
    const loadClip = () => setOrderAmountUsd(Number(tr.dataset.clip));
    tr.addEventListener('click', loadClip);
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        loadClip();
      }
    });
  });

  const slider = $('tradeSlider');
  const numIn = $('orderAmountInput');
  const maxAllowed = Number(v.sMaxUsd || 0);
  slider.step = '0.01';
  slider.max = maxAllowed.toFixed(2);
  slider.disabled = maxAllowed <= 0;
  numIn.max = maxAllowed.toFixed(2);
  numIn.disabled = maxAllowed <= 0;
  document.querySelectorAll('#orderPctPills .pct-btn').forEach((b) => {
    b.disabled = maxAllowed <= 0;
  });

  const initialVal = maxAllowed > 0 ? Number((maxAllowed * 0.5).toFixed(2)) : 0;
  setOrderAmountUsd(initialVal);
  $('sliderMaxLabel').textContent = `HARD CAP S_MAX: ${fmtUsd(v.sMaxUsd)}`;
  $('btnJupiterQuote').disabled = maxAllowed <= 0;
  $('btnOpenJupiter').hidden = maxAllowed <= 0;
  $('btnOpenJupiter').href = `https://jup.ag/swap/USDC-${encodeURIComponent(tok.mint)}`;
  $('proofHashBadge').textContent = `SHA-256: ${v.proof.hash.slice(0, 14)}...`;

  $('cacheStatusChip').textContent = v.dataSource.cached ? `CACHE HIT (${v.dataSource.cacheAgeSec}s)` : 'FRESH LIVE FETCH';
  $('traceTableBody').innerHTML = (v.apiTrace || [])
    .map(
      (t) => `
      <tr>
        <td>${esc(t.step)}</td>
        <td>${esc(t.plan)}</td>
        <td class="${t.status === 200 ? 'pos' : 'neg'}">${Number(t.status)}</td>
        <td>${Number(t.latencyMs)} ms</td>
      </tr>`
    )
    .join('');
}

async function evaluate() {
  showError('');
  const seq = ++state.evalSeq;
  if (evalAbort) evalAbort.abort();
  evalAbort = new AbortController();

  $('evaluateBtn').disabled = true;
  $('evaluateBtn').textContent = 'Auditing...';
  try {
    syncUrlState();
    const res = await fetch('/api/evaluate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: evalAbort.signal,
      body: JSON.stringify({
        mint: state.mint,
        bankrollUsd: state.bankrollUsd,
        timeframe: state.timeframe
      })
    });
    const data = await res.json();
    if (seq !== state.evalSeq) return;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    renderVerdict(data);
  } catch (err) {
    if (err.name === 'AbortError' || seq !== state.evalSeq) return;
    showError(err.message || 'Evaluation failed');
  } finally {
    if (seq === state.evalSeq) {
      $('evaluateBtn').disabled = false;
      $('evaluateBtn').textContent = 'Audit ⟶';
    }
  }
}

async function requestCappedJupiterQuote() {
  if (!state.verdict) return;
  readAndSyncBankrollInput();
  const amountUsd = Number($('orderAmountInput').value || $('tradeSlider').value || 0);
  if (amountUsd <= 0) {
    $('execOutputContent').innerHTML = `<span class="warn">Enter an order size greater than $0.00 within S_max.</span>`;
    return;
  }
  const seq = ++state.swapSeq;
  if (swapAbort) swapAbort.abort();
  swapAbort = new AbortController();

  const btnQuote = $('btnJupiterQuote');
  const out = $('execOutputContent');
  btnQuote.disabled = true;
  out.textContent = `Re-verifying exact BigInt S_max on server and fetching live Jupiter Mainnet quote for ${fmtUsd(amountUsd)}...`;
  try {
    const res = await fetch('/api/swap', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: swapAbort.signal,
      body: JSON.stringify({
        mint: state.mint,
        bankrollUsd: state.bankrollUsd,
        amountUsd,
        slippageBps: 50,
        userPublicKey: state.walletPubkey || ''
      })
    });
    const data = await res.json();
    if (seq !== state.swapSeq) return;
    if (!res.ok) throw new Error(data.error || `Blocked HTTP ${res.status}`);
    const routeNames =
      (data.quote.routePlan || []).map((r) => `${r.dex} (${r.percent}%)`).join(' → ') ||
      'Jupiter Direct';
    const sym = data.tokenSymbol || state.verdict.token?.symbol || 'TOKENS';
    const dec = data.tokenDecimals ?? state.verdict.token?.decimals ?? 6;
    const humanOut = formatAtomicTokenAmount(data.quote.outAmount, dec);
    const solUrl = data.solscanUrl || solscanTokenHref(state.mint);
    const txMeta = data.solanaTx || null;
    state.pendingSwapTx = txMeta?.swapTransaction || null;
    state.pendingSwapBlockHeight = txMeta?.lastValidBlockHeight || null;

    const simLine = txMeta?.simulationSlot
      ? `<div>Mainnet Pre-Flight: <span class="pos">Slot #${Number(txMeta.simulationSlot).toLocaleString('en-US')}</span> · Compute Limit ${Number(txMeta.computeUnitLimit || 0).toLocaleString('en-US')} CU</div>`
      : '';
    const signBtnHtml = state.pendingSwapTx
      ? `<button type="button" class="btn btn-xs btn-primary" id="btnSignCappedSwap">Sign &amp; Broadcast Capped Swap (Wallet)</button>`
      : `<button type="button" class="btn btn-xs" id="btnConnectForSwap">Connect Wallet for In-App Signing</button>`;

    out.innerHTML = `
      <div class="pos">✓ SERVER S_MAX GATE PASSED (${esc(fmtUsd(data.requestedUsd))} ≤ ${esc(fmtUsd(data.sMaxUsd))})</div>
      <div>Est. Receive: <strong>${esc(humanOut)} ${esc(sym)}</strong> <span class="muted">(${esc(data.quote.outAmount)} atomic)</span></div>
      <div>Route: ${esc(routeNames)} · Impact ${(Number(data.quote.priceImpactPct || 0) * 100).toFixed(3)}%</div>
      ${simLine}
      <div>Proof Hash: ${esc(data.proofHash.slice(0, 20))}...</div>
      <div class="exec-links-row">
        ${signBtnHtml}
        <a class="exec-link" href="${esc(data.quote.jupiterSwapUrl)}" target="_blank" rel="noopener noreferrer">Open on Jupiter ↗</a>
        <a class="exec-link" href="${esc(solUrl)}" target="_blank" rel="noopener noreferrer">Verify ${esc(sym)} on Solscan ↗</a>
      </div>
    `;
    $('btnSignCappedSwap')?.addEventListener('click', signAndBroadcastCappedSwap);
    $('btnConnectForSwap')?.addEventListener('click', openWalletModal);
  } catch (err) {
    if (err.name === 'AbortError' || seq !== state.swapSeq) return;
    out.innerHTML = `<span class="neg">✕ ${esc(err.message)}</span>`;
  } finally {
    if (seq === state.swapSeq) {
      btnQuote.disabled = Number(state.verdict?.sMaxUsd || 0) <= 0;
    }
  }
}

/* ---------- Live Server HTTP 403 Breach Simulation & Capital Saved Proof ---------- */
async function simulateFirewallBreach() {
  if (!state.verdict) return;
  readAndSyncBankrollInput();
  const v = state.verdict;
  const tok = v.token;
  const seq = ++state.swapSeq;
  if (swapAbort) swapAbort.abort();
  swapAbort = new AbortController();

  const btnBreach = $('btnTestBreach');
  const out = $('execOutputContent');
  btnBreach.disabled = true;
  // Intentionally request an unsafe order (50% bankroll or 4x S_max) to prove server-side 403 enforcement
  const unsafeUsd = Math.min(
    10_000_000,
    Math.max(Math.round(state.bankrollUsd * 0.5), Math.round((v.sMaxUsd || 0) * 4), 1000)
  );
  const liq = Math.max(0, Number(tok.activePoolReserveUsd || 0));
  const unsafeImpactPct = liq > 0 ? (unsafeUsd / (liq / 2 + unsafeUsd)) * 100 : 100;
  const estSlippageLossUsd = unsafeUsd * (unsafeImpactPct / 100);
  const isVeto = v.verdictStatus === 'VETO';

  out.textContent = `Sending intentional unsafe order (${fmtUsd(unsafeUsd)} on ${tok.symbol}) to POST /api/swap to test live HTTP 403 gate...`;
  try {
    const res = await fetch('/api/swap', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: swapAbort.signal,
      body: JSON.stringify({
        mint: state.mint,
        bankrollUsd: state.bankrollUsd,
        amountUsd: unsafeUsd,
        slippageBps: 50
      })
    });
    const data = await res.json();
    if (seq !== state.swapSeq) return;
    const blocked = res.status === 403;
    const savedHeadline = isVeto
      ? `${fmtUsd(unsafeUsd)} principal protected (${fmtUsd(estSlippageLossUsd)} instant impact)`
      : `${fmtUsd(estSlippageLossUsd)} excess slippage avoided`;

    out.innerHTML = `
      <div class="${blocked ? 'pos' : 'warn'}">${blocked ? '✓ LIVE SERVER FIREWALL BLOCKED BREACH (HTTP 403 FORBIDDEN)' : `HTTP ${res.status}`}</div>
      <div class="breach-compare">
        <div class="breach-card neg-border">
          <span class="tiny muted">WITHOUT FIREWALL</span>
          <strong class="neg">-${unsafeImpactPct.toFixed(2)}% AMM Impact</strong>
          <span class="tiny neg">Attempted ${esc(fmtUsd(unsafeUsd))} · Est. loss ${esc(fmtUsd(estSlippageLossUsd))}</span>
        </div>
        <div class="breach-card pos-border">
          <span class="tiny muted">WITH FIREWALL PRE-TRADE</span>
          <strong class="pos">HTTP ${res.status} · $0.00 Lost</strong>
          <span class="tiny pos">${esc(savedHeadline)}</span>
        </div>
      </div>
      <div class="breach-code">${esc(data.error || JSON.stringify(data))}</div>
    `;
  } catch (err) {
    if (err.name === 'AbortError' || seq !== state.swapSeq) return;
    out.innerHTML = `<span class="neg">✕ Breach test failed: ${esc(err.message)}</span>`;
  } finally {
    if (seq === state.swapSeq) btnBreach.disabled = false;
  }
}

/* ---------- Solana Wallet Standard + Legacy Discovery & Devnet-Safe Signing ---------- */
function registerStandardWallets() {
  const onRegister = (wallet) => {
    if (!wallet || !wallet.features || !wallet.features['solana:signTransaction']) return;
    if (state.standardWallets.some((w) => w.name === wallet.name)) return;
    state.standardWallets.push(wallet);
  };
  try {
    window.addEventListener('wallet-standard:register-wallet', (event) => {
      if (typeof event.detail === 'function') event.detail({ register: onRegister });
    });
    window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register: onRegister } }));
  } catch {}
}

/* Official brand SVG data-URI fallbacks when a legacy wallet omits Wallet Standard `icon` */
const WALLET_FALLBACK_ICONS = {
  phantom:
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#AB9FF2"/><path d="M110.6 64.9c0 24.4-22 44.3-49 44.3H28.3c-6.3 0-11.2-5.4-10.6-11.7C20.5 67.3 43.3 20 82.8 20c16.5 0 27.8 11.4 27.8 28.4v16.5z" fill="#FFFDF8"/><circle cx="71" cy="56" r="6" fill="#AB9FF2"/><circle cx="91" cy="56" r="6" fill="#AB9FF2"/></svg>'
    ),
  solflare:
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#FC7227"/><path d="M64 20c19 18 28 34 28 50a28 28 0 0 1-56 0c0-16 9-32 28-50zm0 26c-8 9-12 17-12 24a12 12 0 0 0 24 0c0-7-4-15-12-24z" fill="#FFFFFF"/></svg>'
    ),
  backpack:
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#E33E3F"/><path d="M46 36a18 18 0 0 1 36 0v6h6a14 14 0 0 1 14 14v38a14 14 0 0 1-14 14H40a14 14 0 0 1-14-14V56a14 14 0 0 1 14-14h6v-6zm10 6h16v-6a8 8 0 0 0-16 0v6zm8 18a12 12 0 1 0 0 24 12 12 0 0 0 0-24z" fill="#FFFFFF"/></svg>'
    ),
  'brave wallet':
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#FB542B"/><path d="M64 18l34 14-6 46-28 32-28-32-6-46L64 18zm0 18L44 45l4 27 16 18 16-18 4-27-20-9z" fill="#FFFFFF"/></svg>'
    ),
  solana:
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#13161C"/><path d="M32 84h56l10-12H42L32 84zm0-26h56l10-12H42L32 58zm66 0H42L32 70h56l10-12z" fill="#FFFFFF"/></svg>'
    )
};

function resolveWalletIcon(name, rawIcon) {
  if (typeof rawIcon === 'string' && (rawIcon.startsWith('data:image/') || rawIcon.startsWith('https://'))) {
    return rawIcon;
  }
  const key = String(name || '').toLowerCase();
  for (const [k, icon] of Object.entries(WALLET_FALLBACK_ICONS)) {
    if (key.includes(k)) return icon;
  }
  return WALLET_FALLBACK_ICONS.solana;
}

function discoverWallets() {
  const found = [];
  const seen = new Set();

  for (const sw of state.standardWallets) {
    seen.add(sw.name.toLowerCase());
    found.push({
      name: sw.name,
      icon: resolveWalletIcon(sw.name, sw.icon),
      kind: 'standard',
      wallet: sw
    });
  }

  const legacy = [
    { name: 'Phantom', provider: window.phantom?.solana },
    { name: 'Solflare', provider: window.solflare },
    { name: 'Backpack', provider: window.backpack?.solana },
    { name: 'Brave Wallet', provider: window.braveSolana }
  ];
  for (const l of legacy) {
    if (l.provider && !seen.has(l.name.toLowerCase())) {
      seen.add(l.name.toLowerCase());
      found.push({
        name: l.name,
        icon: resolveWalletIcon(l.name, l.provider.icon),
        kind: 'legacy',
        provider: l.provider
      });
    }
  }
  if (found.length === 0 && window.solana) {
    found.push({
      name: 'Solana Wallet',
      icon: resolveWalletIcon('Solana Wallet', window.solana.icon),
      kind: 'legacy',
      provider: window.solana
    });
  }
  return found;
}

function updateWalletUi() {
  if (state.walletPubkey) {
    $('connectWalletBtn').hidden = true;
    $('walletConnectedBox').hidden = false;
    $('walletAddrText').textContent = `${state.walletPubkey.slice(0, 4)}...${state.walletPubkey.slice(-4)}`;
    if (state.wallet?.icon) {
      $('walletActiveIcon').src = state.wallet.icon;
      $('walletActiveIcon').hidden = false;
    } else {
      $('walletActiveIcon').hidden = true;
    }
  } else {
    $('connectWalletBtn').hidden = false;
    $('walletConnectedBox').hidden = true;
  }
}

function cleanupWalletListeners() {
  if (typeof state.walletCleanup === 'function') {
    try { state.walletCleanup(); } catch {}
  }
  state.walletCleanup = null;
}

async function connectWalletItem(item) {
  cleanupWalletListeners();
  if (item.kind === 'standard') {
    const connectFeat = item.wallet.features['standard:connect'];
    const res = await connectFeat.connect();
    const acc = res?.accounts?.[0] || item.wallet.accounts?.[0];
    if (!acc?.address) throw new Error('No account returned by wallet');
    state.wallet = { ...item, account: acc };
    state.walletPubkey = acc.address;

    const eventsFeat = item.wallet.features['standard:events'];
    if (typeof eventsFeat?.on === 'function') {
      const off = eventsFeat.on('change', ({ accounts }) => {
        if (!Array.isArray(accounts)) return;
        const nextAcc = accounts[0] || null;
        if (!nextAcc?.address) {
          cleanupWalletListeners();
          state.wallet = null;
          state.walletPubkey = null;
        } else {
          state.wallet = { ...item, account: nextAcc };
          state.walletPubkey = nextAcc.address;
        }
        updateWalletUi();
      });
      if (typeof off === 'function') state.walletCleanup = off;
    }
  } else {
    const resp = await item.provider.connect();
    const pk = resp?.publicKey || item.provider.publicKey;
    if (!pk) throw new Error('Connection cancelled by user');
    state.wallet = item;
    state.walletPubkey = pk.toString();

    if (typeof item.provider.on === 'function') {
      const onAcc = (newPk) => {
        state.walletPubkey = newPk ? newPk.toString() : null;
        if (!state.walletPubkey) state.wallet = null;
        updateWalletUi();
      };
      const onDisc = () => {
        cleanupWalletListeners();
        state.wallet = null;
        state.walletPubkey = null;
        updateWalletUi();
      };
      item.provider.on('accountChanged', onAcc);
      item.provider.on('disconnect', onDisc);
      state.walletCleanup = () => {
        item.provider.removeListener?.('accountChanged', onAcc);
        item.provider.removeListener?.('disconnect', onDisc);
      };
    }
  }
  updateWalletUi();
  if (state.walletPubkey) {
    syncWalletBankroll({ applyToBankroll: state.pendingWalletSync });
    state.pendingWalletSync = false;
  }
}

async function syncWalletBankroll({ applyToBankroll = true } = {}) {
  if (!state.walletPubkey) {
    state.pendingWalletSync = true;
    openWalletModal();
    return;
  }
  const btn = $('syncWalletBankrollBtn');
  const hint = $('walletBalanceHint');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Syncing...';
  }
  try {
    const res = await fetch(
      `/api/wallet?address=${encodeURIComponent(state.walletPubkey)}&mint=${encodeURIComponent(state.mint)}`
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (hint) {
      const sym = state.verdict?.token?.symbol || 'Token';
      const targetNote =
        data.targetToken && data.targetToken.balance > 0
          ? ` · Holds ${data.targetToken.balance} ${sym}`
          : '';
      const stableTotal = Number(data.stableBalanceUsd ?? data.usdcBalance ?? 0);
      hint.hidden = false;
      hint.textContent = `Onchain Mainnet: ${data.solBalance} SOL ($${data.solValueUsd.toFixed(2)}) + $${stableTotal.toFixed(2)} USDC/USDT = $${data.totalLiquidUsd.toFixed(2)}${targetNote}`;
    }
    if (applyToBankroll) {
      if (data.canApplyAsBankroll && data.suggestedBankrollUsd) {
        state.bankrollUsd = clampBankroll(data.suggestedBankrollUsd);
        $('bankrollInput').value = String(state.bankrollUsd);
        highlightBankrollPill(state.bankrollUsd);
        await Promise.all([loadMatrix(), evaluate()]);
      } else {
        showError(
          `Connected wallet holds $${data.totalLiquidUsd.toFixed(2)} liquid SOL+USDC (< $10 minimum bankroll). Kept current $${state.bankrollUsd.toLocaleString('en-US')} bankroll.`
        );
      }
    }
  } catch (err) {
    if (applyToBankroll) showError(`Wallet balance lookup failed: ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '◎ Sync Wallet $B';
    }
  }
}

async function signAndBroadcastCappedSwap() {
  if (!state.pendingSwapTx || !state.wallet || !state.walletPubkey) {
    openWalletModal();
    return;
  }
  const out = $('execOutputContent');
  const btn = $('btnSignCappedSwap');
  if (btn) btn.disabled = true;
  out.textContent = 'Signing server-capped Jupiter VersionedTransaction in your Solana wallet...';
  try {
    const [{ Buffer }, web3] = await withTimeout(
      Promise.all([
        import('https://esm.sh/buffer@6.0.3'),
        import('https://esm.sh/@solana/web3.js@1.98.0')
      ]),
      12_000,
      'Solana SDK load'
    );
    if (!globalThis.Buffer) globalThis.Buffer = Buffer;
    const { Connection, VersionedTransaction } = web3;
    const conn = new Connection('https://api.mainnet-beta.solana.com', { commitment: 'confirmed' });
    const rawBytes = Uint8Array.from(Buffer.from(state.pendingSwapTx, 'base64'));
    const unsignedVtx = VersionedTransaction.deserialize(rawBytes);
    const txRecentBlockhash = unsignedVtx.message.recentBlockhash;

    let sig = '';
    if (state.wallet.kind === 'standard') {
      const signFeat = state.wallet.wallet.features['solana:signTransaction'];
      const chains = state.wallet.account?.chains || [];
      const payload = chains.includes('solana:mainnet')
        ? { transaction: rawBytes, account: state.wallet.account, chain: 'solana:mainnet' }
        : { transaction: rawBytes, account: state.wallet.account };
      const signedArr = await signFeat.signTransaction(payload);
      const signedBytes = signedArr?.[0]?.signedTransaction;
      if (!signedBytes) throw new Error('Wallet cancelled or returned empty signed transaction');
      out.textContent = 'Broadcasting server-capped swap transaction to Solana Mainnet...';
      sig = await withTimeout(
        conn.sendRawTransaction(signedBytes, { skipPreflight: false, maxRetries: 3 }),
        15_000,
        'Mainnet broadcast'
      );
    } else if (typeof state.wallet.provider.signTransaction === 'function') {
      const signedVtx = await state.wallet.provider.signTransaction(unsignedVtx);
      out.textContent = 'Broadcasting server-capped swap transaction to Solana Mainnet...';
      sig = await withTimeout(
        conn.sendRawTransaction(signedVtx.serialize(), { skipPreflight: false, maxRetries: 3 }),
        15_000,
        'Mainnet broadcast'
      );
    } else {
      throw new Error('Selected wallet does not support VersionedTransaction signing');
    }

    out.textContent = `Confirming Mainnet swap ${sig.slice(0, 12)}...`;
    let fallbackHeight = state.pendingSwapBlockHeight;
    if (!fallbackHeight) {
      const latest = await withTimeout(conn.getLatestBlockhash('confirmed'), 10_000, 'Mainnet block height');
      fallbackHeight = latest.lastValidBlockHeight;
    }
    const conf = await withTimeout(
      conn.confirmTransaction(
        {
          signature: sig,
          blockhash: txRecentBlockhash,
          lastValidBlockHeight: fallbackHeight
        },
        'confirmed'
      ),
      30_000,
      'Mainnet swap confirmation'
    );
    if (conf?.value?.err) {
      throw new Error(`Mainnet swap failed onchain: ${JSON.stringify(conf.value.err)}`);
    }

    out.innerHTML = `
      <div class="pos">✓ CAPPED SOLANA MAINNET SWAP CONFIRMED</div>
      <div class="exec-links-row">
        <a class="exec-link" href="https://solscan.io/tx/${esc(sig)}" target="_blank" rel="noopener noreferrer">Verify Mainnet Swap on Solscan ↗</a>
        <a class="exec-link" href="${esc(solscanTokenHref(state.mint))}" target="_blank" rel="noopener noreferrer">Token on Solscan ↗</a>
      </div>
    `;
  } catch (err) {
    out.innerHTML = `<span class="warn">Swap signing notice: ${esc(err.message)}</span>`;
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

async function signDevnetMemoProof() {
  if (!state.verdict) return;
  const out = $('execOutputContent');
  const btnMemo = $('btnSignMemo');
  if (!state.wallet || !state.walletPubkey) {
    openWalletModal();
    return;
  }
  if (btnMemo.disabled) return;
  btnMemo.disabled = true;
  out.textContent = 'Checking Devnet balance & building Solana Memo proof transaction...';
  try {
    const [{ Buffer }, web3] = await withTimeout(
      Promise.all([
        import('https://esm.sh/buffer@6.0.3'),
        import('https://esm.sh/@solana/web3.js@1.98.0')
      ]),
      12_000,
      'Solana SDK load'
    );
    if (!globalThis.Buffer) globalThis.Buffer = Buffer;

    const { Connection, PublicKey, Transaction, TransactionInstruction } = web3;
    const conn = new Connection('https://api.devnet.solana.com', { commitment: 'confirmed' });
    const payer = new PublicKey(state.walletPubkey);

    // Ensure Devnet fee lamports exist; attempt bounded Devnet airdrop if empty
    let lamports = await withTimeout(conn.getBalance(payer, 'confirmed'), 10_000, 'Devnet RPC balance check');
    if (lamports < 5000) {
      out.textContent = '0 Devnet SOL detected — requesting bounded Devnet airdrop...';
      try {
        const dropBh = await withTimeout(conn.getLatestBlockhash('confirmed'), 10_000, 'Devnet blockhash');
        const dropSig = await withTimeout(conn.requestAirdrop(payer, 100_000_000), 12_000, 'Devnet airdrop');
        const dropConf = await withTimeout(
          conn.confirmTransaction(
            { signature: dropSig, blockhash: dropBh.blockhash, lastValidBlockHeight: dropBh.lastValidBlockHeight },
            'confirmed'
          ),
          20_000,
          'Devnet airdrop confirmation'
        );
        if (dropConf?.value?.err) throw new Error('Airdrop failed onchain');
        lamports = await withTimeout(conn.getBalance(payer, 'confirmed'), 10_000, 'Devnet balance re-check');
      } catch {
        throw new Error('Wallet has 0 Devnet SOL for fee (~0.000005 SOL). Claim free Devnet SOL at https://faucet.solana.com');
      }
    }

    const memoProgram = new PublicKey(state.verdict.proof.memoProgramId);
    const memoData = Buffer.from(state.verdict.proof.memoText, 'utf8');

    const tx = new Transaction().add(
      new TransactionInstruction({
        keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
        programId: memoProgram,
        data: memoData
      })
    );
    const { blockhash, lastValidBlockHeight } = await withTimeout(
      conn.getLatestBlockhash('confirmed'),
      10_000,
      'Devnet latest blockhash'
    );
    tx.recentBlockhash = blockhash;
    tx.feePayer = payer;

    let sig = '';
    if (state.wallet.kind === 'standard') {
      const signFeat = state.wallet.wallet.features['solana:signTransaction'];
      const serialized = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
      const chains = state.wallet.account?.chains || [];
      const payload = chains.includes('solana:devnet')
        ? { transaction: serialized, account: state.wallet.account, chain: 'solana:devnet' }
        : { transaction: serialized, account: state.wallet.account };
      const signedArr = await signFeat.signTransaction(payload);
      const signedBytes = signedArr?.[0]?.signedTransaction;
      if (!signedBytes) throw new Error('Wallet did not return signed transaction');
      out.textContent = 'Broadcasting Memo transaction to Solana Devnet...';
      sig = await withTimeout(
        conn.sendRawTransaction(signedBytes, { skipPreflight: false, maxRetries: 3 }),
        15_000,
        'Devnet broadcast'
      );
    } else if (typeof state.wallet.provider.signTransaction === 'function') {
      const signedTx = await state.wallet.provider.signTransaction(tx);
      out.textContent = 'Broadcasting Memo transaction to Solana Devnet...';
      sig = await withTimeout(
        conn.sendRawTransaction(signedTx.serialize(), { skipPreflight: false, maxRetries: 3 }),
        15_000,
        'Devnet broadcast'
      );
    } else {
      throw new Error('Selected wallet does not support raw signTransaction for Devnet broadcast');
    }

    out.textContent = `Confirming Memo transaction ${sig.slice(0, 12)}... on Solana Devnet (blockhash-bounded)...`;
    const confirmation = await withTimeout(
      conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed'),
      25_000,
      'Devnet tx confirmation'
    );
    if (confirmation?.value?.err) {
      throw new Error(`Devnet transaction failed onchain: ${JSON.stringify(confirmation.value.err)}`);
    }

    out.innerHTML = `
      <div class="pos">✓ SOLANA DEVNET MEMO CONFIRMED ONCHAIN</div>
      <div>Payload: ${esc(state.verdict.proof.memoText)}</div>
      <div class="exec-links-row">
        <a class="exec-link" href="https://solscan.io/tx/${esc(sig)}?cluster=devnet" target="_blank" rel="noopener noreferrer">Verify Tx on Solscan Devnet ↗</a>
        <a class="exec-link" href="${esc(solscanTokenHref(state.mint))}" target="_blank" rel="noopener noreferrer">Token on Solscan ↗</a>
      </div>
    `;
  } catch (err) {
    out.innerHTML = `<span class="warn">Memo signing notice: ${esc(err.message)}</span>`;
  } finally {
    btnMemo.disabled = false;
  }
}

function openWalletModal() {
  const modal = $('walletModal');
  const listEl = $('walletList');
  const wallets = discoverWallets();
  listEl.innerHTML = '';
  if (wallets.length === 0) {
    listEl.innerHTML = `<div class="tiny muted">No Solana wallet detected. Install Phantom, Solflare, Backpack, or Brave Wallet to sign Devnet Memo proofs.</div>`;
  } else {
    for (const w of wallets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wallet-item mono';
      const iconHtml = w.icon
        ? `<img src="${esc(w.icon)}" alt="${esc(w.name)}" class="wallet-item-icon" />`
        : `<span class="wallet-item-fallback">${esc(w.name.slice(0, 2).toUpperCase())}</span>`;
      btn.innerHTML = `<span class="wallet-item-left">${iconHtml}<span>${esc(w.name)}</span></span><span class="tiny pos">${w.kind === 'standard' ? 'Wallet Standard' : 'Detected'}</span>`;
      btn.addEventListener('click', async () => {
        try {
          await connectWalletItem(w);
          modal.hidden = true;
        } catch (e) {
          showError(`Wallet connection failed: ${e.message}`);
        }
      });
      listEl.appendChild(btn);
    }
  }
  modal.hidden = false;
}

/* ---------- Boot ---------- */
async function init() {
  registerStandardWallets();
  updateWalletUi();

  const params = new URLSearchParams(window.location.search);
  if (params.get('mint')) state.mint = params.get('mint').trim();
  if (params.get('bankroll')) state.bankrollUsd = clampBankroll(params.get('bankroll'));

  $('mintInput').value = '';
  $('clearMintBtn').hidden = true;
  $('bankrollInput').value = String(state.bankrollUsd);
  highlightBankrollPill(state.bankrollUsd);
  syncUrlState();

  // Command Selector: click chip or focus search to browse all 34 assets, or type/paste any Solana mint
  $('activeTokenChip').addEventListener('click', () => {
    const dd = $('searchDropdown');
    if (!dd.hidden && !$('mintInput').value.trim()) {
      dd.hidden = true;
    } else {
      openCatalogPicker();
      $('mintInput').focus();
    }
  });

  $('mintInput').addEventListener('focus', () => {
    if (!$('mintInput').value.trim()) openCatalogPicker();
  });

  $('mintInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    const val = e.target.value;
    $('clearMintBtn').hidden = val.length === 0;
    searchTimer = setTimeout(() => runTokenSearch(val), 180);
  });

  $('clearMintBtn').addEventListener('click', () => {
    $('mintInput').value = '';
    $('clearMintBtn').hidden = true;
    openCatalogPicker();
    $('mintInput').focus();
  });

  $('mintInput').addEventListener('keydown', (e) => {
    const dd = $('searchDropdown');
    const items = dd.hidden ? [] : Array.from(dd.querySelectorAll('.search-item'));
    if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      state.searchKbdIdx = (state.searchKbdIdx + 1) % items.length;
      items.forEach((el, i) => el.classList.toggle('kbd-active', i === state.searchKbdIdx));
      items[state.searchKbdIdx].scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault();
      state.searchKbdIdx = (state.searchKbdIdx - 1 + items.length) % items.length;
      items.forEach((el, i) => el.classList.toggle('kbd-active', i === state.searchKbdIdx));
      items[state.searchKbdIdx].scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!dd.hidden && state.searchKbdIdx >= 0 && items[state.searchKbdIdx]) {
        const chosen = items[state.searchKbdIdx];
        selectSearchedMint(
          chosen.dataset.mint,
          { symbol: chosen.dataset.sym, imageUrl: chosen.dataset.img || null },
          true
        );
        return;
      }
      $('evaluateBtn').click();
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.control-mint')) $('searchDropdown').hidden = true;
  });

  const setNicheFilter = (cat) => {
    state.matrixFilter = cat;
    state.matrixQuery = '';
    $('matrixQuickFilter').value = '';
    const sel = $('matrixNicheSelect');
    if (sel) sel.value = cat;
    document.querySelectorAll('#matrixFilters [data-cat]').forEach((b) =>
      b.classList.toggle('active', b.dataset.cat === cat)
    );
    renderMatrix();
  };

  $('matrixNicheSelect')?.addEventListener('change', (e) => setNicheFilter(e.target.value));
  document.querySelectorAll('#matrixFilters [data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => setNicheFilter(btn.dataset.cat));
  });
  $('matrixQuickFilter').addEventListener('input', (e) => {
    state.matrixQuery = e.target.value || '';
    renderMatrix();
  });

  document.querySelectorAll('.sortable-th').forEach((th) => {
    const toggleSort = () => {
      const k = th.dataset.sort;
      if (state.matrixSortKey === k) {
        state.matrixSortDir = state.matrixSortDir === 'desc' ? 'asc' : 'desc';
      } else {
        state.matrixSortKey = k;
        state.matrixSortDir = k === 'symbol' ? 'asc' : 'desc';
      }
      renderMatrix();
    };
    th.addEventListener('click', toggleSort);
    th.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleSort();
      }
    });
  });

  // Chart Timeframe (24H / 72H / 7D) & Mode (Area / Candles)
  document.querySelectorAll('#timeframeToggle [data-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      readAndSyncBankrollInput();
      state.timeframe = btn.dataset.tf;
      document.querySelectorAll('#timeframeToggle [data-tf]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      evaluate();
    });
  });
  document.querySelectorAll('#chartModeToggle [data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.chartMode = btn.dataset.mode;
      document.querySelectorAll('#chartModeToggle [data-mode]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      if (state.verdict?.token) renderAssetChart(state.verdict.token.ohlcv, state.verdict.token);
    });
  });
  document.querySelectorAll('#equityScenarioToggle [data-eq]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.equityScenario = btn.dataset.eq;
      document.querySelectorAll('#equityScenarioToggle [data-eq]').forEach((b) =>
        b.classList.toggle('active', b === btn)
      );
      if (state.verdict) renderEquitySimulator(state.verdict);
    });
  });

  // Bankroll pills + reactive custom numeric input
  document.querySelectorAll('[data-bankroll]').forEach((b) => {
    b.addEventListener('click', () => {
      clearTimeout(bankrollTimer);
      state.bankrollUsd = Number(b.dataset.bankroll);
      $('bankrollInput').value = String(state.bankrollUsd);
      highlightBankrollPill(state.bankrollUsd);
      loadMatrix();
      evaluate();
    });
  });

  $('bankrollInput').addEventListener('input', () => {
    const val = Number($('bankrollInput').value);
    highlightBankrollPill(val);
    clearTimeout(bankrollTimer);
    if (Number.isFinite(val) && val >= 10 && val <= 10_000_000) {
      bankrollTimer = setTimeout(() => {
        state.bankrollUsd = clampBankroll(val);
        loadMatrix();
        evaluate();
      }, 380);
    }
  });

  $('bankrollInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(bankrollTimer);
      readAndSyncBankrollInput();
      loadMatrix();
      evaluate();
    }
  });

  $('bankrollInput').addEventListener('blur', () => {
    clearTimeout(bankrollTimer);
    const prev = state.bankrollUsd;
    const next = readAndSyncBankrollInput();
    if (next !== prev) {
      loadMatrix();
      evaluate();
    }
  });

  $('evaluateBtn').addEventListener('click', async () => {
    clearTimeout(searchTimer);
    showError('');
    const raw = $('mintInput').value.trim();

    // Case 1: Empty search box -> re-audit currently selected chip asset + bankroll & scroll to Stage 2 Verdict
    if (!raw) {
      readAndSyncBankrollInput();
      $('searchDropdown').hidden = true;
      loadMatrix();
      await evaluate();
      scrollToVerdictHero();
      return;
    }

    // Case 2: Raw Base58 Solana mint OR pasted Solscan/Jupiter/DexScreener/Birdeye URL
    const extractedMint = extractMintCandidate(raw);
    if (extractedMint) {
      state.mint = extractedMint;
      $('mintInput').value = '';
      $('clearMintBtn').hidden = true;
      readAndSyncBankrollInput();
      $('searchDropdown').hidden = true;
      const known = state.matrixRows.find((r) => r.mint === extractedMint);
      updateSelectorChip(known || { symbol: shortMint(extractedMint), imageUrl: null });
      renderPresets();
      loadMatrix();
      await evaluate();
      scrollToVerdictHero();
      return;
    }

    // Case 3: Ticker or name query -> resolve via local catalog or live CoinGecko Onchain search
    if (raw.length < 2) {
      showError('Enter at least 2 characters to search by ticker/name, or paste a valid Solana Base58 mint.');
      return;
    }

    $('evaluateBtn').disabled = true;
    $('evaluateBtn').textContent = 'Searching...';
    try {
      await runTokenSearch(raw);
      const firstMatch = $('searchDropdown').querySelector('.search-item');
      if (firstMatch) {
        selectSearchedMint(
          firstMatch.dataset.mint,
          {
            symbol: firstMatch.dataset.sym,
            imageUrl: firstMatch.dataset.img || null
          },
          true
        );
      } else {
        $('searchDropdown').hidden = true;
        showError(`No Solana SPL / Token-2022 pool found for "${raw}". Paste a valid Base58 mint address (32–44 chars).`);
      }
    } finally {
      $('evaluateBtn').disabled = false;
      $('evaluateBtn').textContent = 'Audit ⟶';
    }
  });

  // Copy Mint button in Hero
  $('copyMintBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.mint);
      $('copyMintBtn').textContent = 'Copied!';
      setTimeout(() => { $('copyMintBtn').textContent = 'Copy Mint'; }, 1200);
    } catch {}
  });

  // Synced $0.01 Slider + Numeric Order Input + Quick % Pills
  $('tradeSlider').addEventListener('input', (e) => {
    setOrderAmountUsd(Number(e.target.value || 0));
  });

  $('orderAmountInput').addEventListener('input', (e) => {
    const maxAllowed = Number($('tradeSlider').max || 0);
    const v = Number(e.target.value);
    if (Number.isFinite(v)) {
      const clamped = Math.min(maxAllowed, Math.max(0, v));
      $('tradeSlider').value = clamped.toFixed(2);
      if (v > maxAllowed) e.target.value = maxAllowed.toFixed(2);
    }
  });

  $('orderAmountInput').addEventListener('blur', (e) => {
    setOrderAmountUsd(Number(e.target.value || 0));
  });

  $('orderAmountInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      setOrderAmountUsd(Number(e.target.value || 0));
      if (!$('btnJupiterQuote').disabled) requestCappedJupiterQuote();
    }
  });

  document.querySelectorAll('#orderPctPills .pct-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const maxAllowed = Number($('tradeSlider').max || 0);
      const pct = Number(btn.dataset.pct || 0);
      setOrderAmountUsd(maxAllowed * pct);
    });
  });

  $('btnJupiterQuote').addEventListener('click', requestCappedJupiterQuote);
  $('btnTestBreach').addEventListener('click', simulateFirewallBreach);
  $('btnSignMemo').addEventListener('click', signDevnetMemoProof);
  $('syncWalletBankrollBtn')?.addEventListener('click', () => syncWalletBankroll({ applyToBankroll: true }));
  $('connectWalletBtn').addEventListener('click', openWalletModal);
  $('closeWalletModal').addEventListener('click', () => { $('walletModal').hidden = true; });
  $('walletModal').addEventListener('click', (e) => {
    if (e.target === $('walletModal')) $('walletModal').hidden = true;
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      $('walletModal').hidden = true;
      $('searchDropdown').hidden = true;
    }
  });

  $('disconnectWalletBtn').addEventListener('click', async () => {
    cleanupWalletListeners();
    try {
      if (state.wallet?.kind === 'standard') {
        await state.wallet.wallet.features['standard:disconnect']?.disconnect?.();
      } else {
        await state.wallet?.provider?.disconnect?.();
      }
    } catch {}
    state.wallet = null;
    state.walletPubkey = null;
    if ($('walletBalanceHint')) $('walletBalanceHint').hidden = true;
    updateWalletUi();
  });

  $('walletAddrBtn').addEventListener('click', async () => {
    if (!state.walletPubkey) return;
    try {
      await navigator.clipboard.writeText(state.walletPubkey);
      const old = $('walletAddrText').textContent;
      $('walletAddrText').textContent = 'Copied!';
      setTimeout(() => { $('walletAddrText').textContent = old; }, 1200);
    } catch {}
  });

  $('btn-share-x').addEventListener('click', () => {
    if (!state.verdict) return;
    const v = state.verdict;
    const shareUrl = window.location.href;
    const solUrl = solscanTokenHref(v.token.mint);
    const text = `Firewall Pre-Trade audited ${v.token.symbol} on Solana:\n• Mandatory S_max Cap: ${fmtUsd(v.sMaxUsd)} (${v.bindingBrake})\n• Empirical Survival p: ${v.survival.survivalPct.toFixed(1)}%\n• Solscan: ${solUrl}\n• Audit: ${shareUrl}\nData powered by @coingecko_api`;
    window.open(`https://x.com/intent/tweet?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  });

  await Promise.all([loadMatrix(), evaluate()]);

  // Visibility-aware 60s live heartbeat so Live Liquidity Agent profiles & matrix rotate automatically without reload
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (document.activeElement === $('mintInput') || document.activeElement === $('bankrollInput')) return;
    loadMatrix();
  }, 60_000);
}

init();
