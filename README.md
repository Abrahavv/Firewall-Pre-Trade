# Firewall Pre-Trade · Anti-Survivorship Risk Gate for Solana

**Deterministic `BigInt` pre-trade firewall for Solana xStocks, Backpack Securities, Stonks & SPL pools. Converts live CoinGecko onchain liquidity, security telemetry, and anti-survivorship pool cohorts into a mandatory execution cap ($S_{\max}$), discrete Almgren-Chriss TWAP split, and server-enforced `HTTP 403` Jupiter gate before you sign.**

| | |
| :--- | :--- |
| **Track** | Long Tail: Trading & Financial Markets with CoinGecko Data |
| **Built by** | **TargetsFi** (`targetsfi`) · *Simple targets, efficient returns.* |
| **Risk Engine** | **Exact `BigInt` Cents & Basis Points** (`0` float drift · `2,000` randomized fuzz invariants + `8/8` CI checks) |
| **Live Market Coverage** | **34-Asset Matrix**: **17 xStocks (Token-2022)** · **7 Native Backpack Securities (incl. Pre-IPO)** · **6 Solana Stonks** · **4 Treasuries, Gold & Hard Money** + **Universal Search for any Solana SPL / Token-2022 Mint** |
| **Dynamic Risk Agent** | **Live Liquidity Agent** (`selectAgentRiskProfiles`) auto-rotates Quick Risk Profiles in real time as pool TVL, Backpack perp basis & survival gates change |
| **Solana Layer** | **Server-Enforced Jupiter Swap v1 Gate** (`HTTP 403` on breach) · **Direct Solscan Verification (`solscan.io/token/<mint>`)** · **Solana Devnet Memo Proof** (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) |
| **Architecture** | **Zero-Build Stack** (`0 npm install` · Pure Node 18+ ESM · Vanilla HTML/CSS/ES Modules · Pure SVG Charts · Vercel Serverless Ready) |
| **Data Attribution** | **Data powered by CoinGecko API** · Backpack Exchange Perps (Mark & Funding) · Solscan |
| **License** | Apache-2.0 |

---

## Why Firewall Pre-Trade Exists

Almost every onchain trading terminal suffers from **Survivorship Bias**: it only displays tokens that survived, hides the empirical mortality rate of *long-tail* Solana pools, and lets traders size orders blindly into thin AMM reserves or security traps.

**Firewall Pre-Trade** sits deterministically in front of Solana execution:
1. **Measures survival, not just price:** Maps every pool onto calibrated live-vs-dead Solana cohorts (`data/cohorts.json`), adjusted for realized 1-hour volatility, GeckoTerminal trust score, and holder concentration.
2. **Enforces a mathematical ceiling ($S_{\max}$):** Computes exact integer `BigInt` limits across **No-Ruin 10% Bankroll Cap**, **Volatility-Damped Quarter-Kelly (`0.25 f*`)**, and **1.00% Constant-Product AMM Reserve Cap** ($\le 1.96\%$ execution price impact).
3. **Physically blocks ruinous execution:** Locks the UI order input & slider at `$0.01` precision to `[0, S_max]`, re-verifies $S_{\max}$ fresh on the server before querying Jupiter Swap v1, and returns **`HTTP 403 Forbidden`** on any vetoed pool or over-cap order.

---

## System Architecture (Single-Pass Deterministic DAG)

```mermaid
flowchart LR
    CG["CoinGecko Onchain API<br/>(tokens/multi · info · OHLCV)"] --> NORM["Normalizer & Pool Context<br/>(Base/Quote · Canonical 1h Vol)"]
    BP["Backpack Exchange API<br/>(Perp Mark · Basis · Funding)"] --> NORM
    NORM --> ENGINE["Exact BigInt Risk Engine<br/>(lib/riskEngine.mjs)"]
    COH["Anti-Survivorship Cohorts<br/>(data/cohorts.json)"] --> ENGINE
    ENGINE --> AGENT["Live Liquidity Agent<br/>(4 Auto-Rotating Profiles)"]
    ENGINE --> UI["Aevo Obsidian UI<br/>(Pure SVG Charts · Solscan Links)"]
    ENGINE --> GATE{"Server S_max Gate<br/>POST /api/swap"}
    GATE -- "amount > S_max or VETO" --> BLOCK["HTTP 403 Forbidden<br/>(Zero Capital Lost)"]
    GATE -- "0 < amount <= S_max" --> JUP["Jupiter Swap v1 Quote<br/>(Human-Readable Output)"]
    ENGINE --> MEMO["Solana Devnet Memo<br/>(SHA-256 Risk Receipt)"]
```

---

## For Judges: Verify Everything in 60 Seconds

```bash
# 1. Configure server-side environment (public CoinGecko fallback works even without a key)
cp .env.example .env

# 2. Run the 8-stage automated verification suite
#    (2,000 BigInt fuzz cases, Agent rotation simulation, ZCAT quote-token OHLCV,
#     24H/72H/7D S_max invariance, Matrix===Evaluate exact parity, 403 enforcement & anti-leak scan)
node tests/verify.mjs

# 3. Start the zero-build server (0 npm install required)
node server.mjs
# Open http://localhost:3000
```

### 4-Step Live Demo Script
1. **Observe the Live Liquidity Agent (Top Strip):** The 4 **Quick Risk Profiles** (`BACKPACK PERP`, `AMM 1% + TWAP`, `STONKS`, `THIN POOL VETO`) automatically scan all **34 live pools** with coin icons and live TVL. When a thin pool (e.g., `SNDKx`) crosses `$15K` TVL, it rotates out automatically and the next thin/vetoed pool takes its place.
2. **Explore & Sort the 34-Asset Matrix (Stage 1):** Filter by niche (`xStocks`, `Backpack`, `Stonks`, `Yield & Gold`), sort by **Pool TVL**, **Backpack Perp Basis**, **Survival (`p`)**, or **$S_{\max}$**, and click **`Solscan ↗`** on any token to verify the contract directly on `https://solscan.io/token/<mint>`.
3. **Inspect Quantitative Analytics (Stages 2–3):** Switch the interactive price chart between **`24H` / `72H` / `7D`** and **`Area` / `Candles`** (verifying $S_{\max}$ remains 100% invariant to chart zoom), compare **Unprotected 25% Sizing vs. Firewall Pre-Trade** on the **100-Trade Anti-Survivorship Equity Curve**, and click any row in the **Almgren-Chriss TWAP** or **Slippage Ladder** to load its exact `$0.01` clip size.
4. **Prove Enforcement Live (Stage 4):** Click **`Test 403 Breach`** to send an intentional unsafe swap to `POST /api/swap` and watch the server block it with **`HTTP 403 Forbidden`** alongside the exact AMM loss prevented; then request a capped **Jupiter Swap v1 Quote** or seal the **SHA-256 Proof** onto Solana Devnet via **Memo Program**.

---

## 1. Curated 34-Asset Live Universe (+ Universal SPL / Token-2022 Search)

All 34 catalog assets are fetched in batched CoinGecko Onchain `tokens/multi` calls (automatically chunked at `<= 30` mints per request) with **100% exact `$0.00`-diff parity** between `/api/matrix`, `/api/evaluate`, and `/api/swap`, and every asset links directly to `https://solscan.io/token/<mint>`.

| Category | Count | Live Assets |
| :--- | :---: | :--- |
| **xStocks (Token-2022 Equities & ETFs)** | 17 | `NVDAx`, `SPYx`, `QQQx`, `TSLAx`, `AAPLx`, `GOOGLx`, `AMZNx`, `MSFTx`, `METAx`, `CRCLx`, `HOODx`, `SNDKx`, `MCDx`, `COINx`, `MSTRx`, `PLTRx`, `STRCx` |
| **Backpack Security (Native & Pre-IPO)** | 7 | `MU`, `ANT` *(Anthropic Pre-IPO)*, `SPCX` *(SpaceX Pre-IPO)*, `SKHY`, `OPENAI` *(Pre-IPO)*, `DRAM`, `AMD` |
| **Solana Stonks** | 6 | `STONK`, `ZCAT`, `RAYCAT`, `PURR`, `SNDK`, `ALLINU` |
| **RWA Treasuries, Gold & Hard Money** | 4 | `USDY` *(Ondo)*, `XAUt0` *(Tether Gold)*, `GLDx` *(SPDR Gold)*, `cbBTC` *(Coinbase Wrapped BTC)* |
| **Universal Onchain Search** | Unlimited | Any arbitrary Solana SPL or Token-2022 mint via `/api/search` or direct Base58 paste |

---

## 2. Deterministic Mathematical Specification (`lib/riskEngine.mjs`)

### A. Exact Decimal-to-BigInt Cents Parser
Currency inputs are parsed directly from fixed decimal strings into integer `BigInt` cents (`usdToCentsBigInt`), eliminating IEEE-754 float truncation bugs (e.g., `19.99 * 100 === 1998.9999999999998` parses cleanly to `1999n`, while sub-cent fractions like `19.999` floor fail-closed to `1999n`).

### B. Three Formal Risk Invariants (2,000 Randomized Fuzz Cases in CI)

| Invariant | Exact Integer Equation (`10,000 bps = 100%`) | Guarantee |
| :--- | :--- | :--- |
| **`no_ruin_cap`** | $0 \le S_{\max} \le \lfloor 1000 \cdot B / 10000 \rfloor \;\land\; (p < 5500 \Rightarrow S_{\max} = 0)$ | Never risks more than **10.00%** of bankroll $B$; any pool below **55.0%** survival is vetoed to `$0.00`. |
| **`amm_slippage_bound`** | $S_{\max} \le \lfloor 100 \cdot L / 10000 \rfloor$ | Caps every trade at **1.00%** of active pool reserve $L$, algebraically bounding 50/50 constant-product ($x \cdot y = k$) execution impact to $\le 1.96\%$. |
| **`security_veto_and_monotonicity`** | $\text{veto} \Rightarrow S_{\max} = 0 \;\land\; (L' \le L \Rightarrow S_{\max}(L') \le S_{\max}(L))$ | Missing feeds, `<$15K` liquidity, `<$1K` 24h volume, or honeypot/authority flags force `$0.00`; lower liquidity can never increase allowed size. |

### C. Volatility-Damped Quarter-Kelly (`0.25 f*`)
For empirical survival probability $p$ and net win/loss payoff odds ratio $b = \text{AvgWin}/\text{AvgLoss}$ (`expectedPayoffBps` in `data/cohorts.json`):

$$f^* = \frac{p \cdot b - (1 - p)}{b}, \qquad f_{\text{QK}} = \min\!\left(F_{\max},\; \left\lfloor \frac{f^*}{4} \cdot \text{VolDamper}(\sigma_{1\text{h}}) \right\rfloor\right)$$

### D. Discrete Almgren-Chriss (2000) TWAP vs. 95% Timing VaR
For $K \in \{1, 2, 4, 6, 8\}$ uniform clips spaced by $\Delta\tau = 2\text{ min}$ over total horizon $T = (K-1)\Delta\tau$:
- **Expected Slippage:** Combines **35% permanent impact** (non-replenished pool displacement) + **65% resilient temporary per-clip impact**.
- **Exact Discrete Inventory Timing VaR (95% one-sided):**

$$\text{VaR}_{95\%}(K) = 1.64485 \cdot S \cdot \sigma_{1\text{h}} \cdot \sqrt{\frac{T_{\text{hours}} \cdot (2K - 1)}{6K}}$$

### E. Timeframe-Invariant Canonical 1-Hour Volatility & Quote-Token Awareness
- Per-candle log-return volatility is normalized by $\sigma_{1\text{h}} = \sigma_{\Delta t} / \sqrt{\Delta t_{\text{hours}}}$ and anchored to the canonical `72h` (1-hour) series so switching the visual chart between `24H`, `72H`, and `7D` **never mutates $S_{\max}$, survival $p$, or `/api/swap`**.
- Pools where the audited asset is the **`quote_token`** (e.g., `ZEC / ZCAT`) automatically request `&token=quote` for OHLCV candles, invert `buys`/`sells`, and never leak the counterparty token's price or 24h delta.

---

## 3. Live Liquidity Agent (`selectAgentRiskProfiles`)

Rather than hardcoding static showcase tokens, `selectAgentRiskProfiles` runs deterministically across all 34 live pools on every Matrix refresh and assigns 4 non-duplicate exemplars:
1. **`BACKPACK PERP`:** Deepest liquid approved pool with an active non-dislocated Backpack Perp (`|basisBps| < 500`).
2. **`AMM 1% + TWAP`:** Most actively traded non-vetoed RWA/Equity pool genuinely constrained by `AMM_SLIPPAGE_CAP` at `$100K` bankroll.
3. **`STONKS`:** Highest-volume non-vetoed Solana Stonk (`STONK`, `ZCAT`, `RAYCAT`, `PURR`, `SNDK`, `ALLINU`).
4. **`THIN POOL VETO` → `THINNEST POOL WATCH`:** Automatically selects the thinnest vetoed pool (`< $15K` TVL). The moment that pool gains `>= $15K` liquidity and passes all 5 gates, it rotates out automatically; if `0/34` pools are vetoed, Slot 4 switches to `THINNEST POOL WATCH` tracking the lowest-TVL pool in the catalog.

---

## 4. CoinGecko API & Solana Integration

### CoinGecko Onchain Endpoints (`lib/coingecko.mjs`)
- `GET /onchain/networks/solana/tokens/multi/{mints}?include=top_pools` — auto-chunked (`<= 30` mints/batch) for the 34-asset matrix.
- `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` — spot price, `decimals`, active reserve $L$, 24h volume, multi-pool seasoned age, and buy/sell flow.
- `GET /onchain/networks/solana/tokens/{mint}/info` — honeypot flags, mint/freeze authorities, GeckoTerminal score, top-10 holder concentration, and token logos.
- `GET /onchain/networks/solana/pools/{pool}/ohlcv/{unit}?aggregate={a}&limit={l}&token={base|quote}` — interactive `24H` / `72H` / `7D` candles and canonical 1h realized volatility.
- `GET /onchain/search/pools?query={q}&network=solana&page=1` — universal SPL / Token-2022 search (both `base_token` and `quote_token` aware).
- **Hardening:** Server-side-only `x-cg-pro-api-key` header (graceful public fallback), singleflight promise coalescing, bounded LRU caches (`45s` token / `5m` OHLCV / `10m` info), `40 req/min` per-IP sliding-window rate limiter with FIFO eviction, and upstream `429` backoff.

### Solana Execution & Verification
- **Server-Enforced Jupiter Mainnet Quote (`/api/swap`):** Re-runs `evaluateFirewall` fresh on the server; returns `HTTP 403` on any vetoed token or `amountUsd > S_max`. Converts atomic `outAmount` to exact human-readable token quantities using `BigInt` + `tokenDecimals`.
- **Direct Solscan Deep Links:** Every token in the Matrix, Quick Risk Profiles, Command Selector, Search Dropdown, Hero Banner, Chart Footer, and Execution Receipt links directly to `https://solscan.io/token/<mint>` (and pools to `https://solscan.io/account/<pool>`).
- **Solana Devnet Memo Proof:** Supports Solana Wallet Standard + legacy wallets (Phantom, Solflare, Backpack, Brave), checks Devnet SOL balance (attempting auto-airdrop if empty), and seals `FW1|<SYM>|<MINT8>|B=<B>|SMAX=<SMAX>|<SHA256_12>` onto `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`.

---

## 5. API Reference

| Endpoint | Method | Description |
| :--- | :---: | :--- |
| `/api/matrix?bankroll=25000` | `GET` | 34-asset live matrix + 4 dynamic `agentProfiles` + Backpack perp basis/funding + Solscan URLs |
| `/api/evaluate` | `GET` / `POST` | Full deterministic `BigInt` audit (`sMaxUsd`, 5 gates, OHLCV, slippage ladder, TWAP, SHA-256 proof, API trace) |
| `/api/swap` | `GET` / `POST` | Server-enforced `S_max` gate (`HTTP 403` if breached/vetoed) → live Jupiter Swap v1 quote |
| `/api/presets` | `GET` | Live Agent Risk Profiles (`LIVE_AUTO` mode with fallback) |
| `/api/search?q=BONK` | `GET` | Universal Solana SPL & Token-2022 live pool search |
| `/api/card.svg?mint=...&bankroll=...` | `GET` | Server-rendered `1200×630` SVG Verdict Card with CoinGecko attribution |

---

## 6. Automated 8-Stage Verification Suite (`tests/verify.mjs`)

Running `node tests/verify.mjs` executes:
1. **`[1/8]` Math & Agent Unit Tests:** Exact decimal-to-`BigInt` cents (`19.99 -> 1999n`), Quarter-Kelly (`1/4`), exact `S_max` slippage ladder, Almgren-Chriss TWAP bounds, and Live Liquidity Agent rotation simulation (`SNDKx` gaining liquidity → auto-rotates out of `THIN POOL VETO` → `THINNEST POOL WATCH`).
2. **`[2/8]` 2,000-Case Fuzzing:** Proves `no_ruin_cap`, `amm_slippage_bound`, and `security_veto_and_monotonicity` across 2,000 randomized `BigInt` portfolios.
3. **`[3/8]` Live Pipeline Invariance:** Singleflight SHA-256 determinism, `ZCAT` quote-token OHLCV accuracy, and `24H` / `72H` / `7D` exact $S_{\max}$ invariance.
4. **`[4/8]` Static & Security Headers:** Verifies `200 OK`, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: DENY` across all assets and SEO files.
5. **`[5/8]` Live Parity & Enforcement:** Verifies `HTTP 403` on vetoed/over-cap `/api/swap`, all 34 matrix rows + 6 Stonks + 4 Agent profiles + Solscan URLs, exact `$0.00`-diff parity between `/api/matrix` and `/api/evaluate`, and `XAUt0` multi-pool maturity.
6. **`[6/8]` DoS & Input Guards:** Verifies `400` on malformed URIs and `413 Payload Too Large` on `>16 KB` bodies.
7. **`[7/8]` UI & Aevo Monochromatic Compliance:** Verifies SVG `viewBox="0 0 640 230"`, zero forbidden gradients/neon colors, Solscan links, `Test 403 Breach`, Equity Simulator, and sortable Matrix headers.
8. **`[8/8]` Anti-Leak Secret Scan:** Scans every repository and client file to confirm zero leaked API keys.

---

## 7. Repository Layout

```text
Firewall Pre-Trade/
├── api/
│   ├── evaluate.js          # GET/POST /api/evaluate -> S_max verdict, OHLCV, TWAP & audit trace
│   ├── matrix.js            # GET /api/matrix -> 34-asset matrix + 4 dynamic Agent Risk Profiles
│   ├── presets.js           # GET /api/presets -> Live Liquidity Agent profiles
│   ├── search.js            # GET /api/search -> universal Solana SPL & Token-2022 search
│   ├── swap.js              # GET/POST /api/swap -> server-enforced HTTP 403 Jupiter Swap v1 gate
│   └── card.svg.js          # GET /api/card.svg -> live 1200x630 SVG Verdict Card
├── data/
│   └── cohorts.json         # Calibrated Anti-Survivorship live vs. dead Solana pool cohorts
├── lib/
│   ├── coingecko.mjs        # Chunked CoinGecko Onchain + Backpack Perps + quote-token OHLCV client
│   ├── riskEngine.mjs       # Exact BigInt S_max engine, Quarter-Kelly, TWAP & Live Liquidity Agent
│   ├── jupiter.mjs          # Jupiter Swap v1 quote client
│   ├── card.mjs             # Pure SVG 1200x630 Verdict Card renderer
│   └── security.mjs         # Base58 validator, FIFO IP rate limiter, 16KB body cap & headers
├── public/
│   ├── index.html           # Responsive Aevo Obsidian UI + SEO/OG/JSON-LD
│   ├── style.css            # Obsidian design tokens (#07080a) + zero-gradient monochromatic styling
│   ├── app.js               # Pure SVG charts, 100-Trade Equity Simulator, 403 Breach Test & Wallet Standard
│   ├── favicon.svg          # Minimal geometric firewall icon
│   ├── manifest.webmanifest # PWA manifest
│   ├── robots.txt           # Search crawler rules
│   ├── sitemap.xml          # Sitemap
│   ├── Solana.svg           # Partner logo
│   ├── coingeko.svg         # Partner logo
│   ├── TargesFi Logo.png    # TargetsFi brand mark
│   └── xcom.svg             # X share icon
├── tests/
│   └── verify.mjs           # 8-stage automated verification & 2,000-case fuzz suite
├── server.mjs               # Zero-build Node 18+ static server & API router
├── vercel.json              # Vercel rewrites & security headers
├── package.json             # ESM scripts (`npm start`, `npm test`)
└── .env.example             # Server-only COINGECKO_API_KEY template
```

---

## 8. Security & Non-Custodial Guarantees

- **Zero exposed secrets:** `COINGECKO_API_KEY` stays strictly server-side (`process.env` / `.env` ignored by `.gitignore`) and is verified by `[8/8]` in `tests/verify.mjs`.
- **Fail-closed on missing data:** Any unindexed token, zero price feed, or missing liquidity fails closed to `$0.00` (`VETO`).
- **100% non-custodial:** No private keys are ever requested or stored; users sign via their own Solana wallet.
- **Research & pre-trade safety filter:** Deterministic mathematical risk tooling — not financial advice.
