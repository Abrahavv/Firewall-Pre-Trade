# Firewall Pre-Trade

**Anti-survivorship pre-trade risk firewall for Solana xStocks, Backpack Securities, Stonks & SPL pools — converting live CoinGecko onchain liquidity, security telemetry, and live-vs-dead pool cohorts into a deterministic `BigInt` execution cap ($S_{\max}$), discrete Almgren-Chriss TWAP split, and server-enforced `HTTP 403` Jupiter gate before you sign.**

| | |
| --- | --- |
| **Track** | Long Tail: Trading & Financial Markets with CoinGecko Data |
| **Live App** | **https://firewall-pre-trade.vercel.app/** |
| **Built by** | **TargetsFi** (`targetsfi`) · *Simple targets, efficient returns.* |
| **Coverage** | **4 Auto-Rotating Live Liquidity Agent Profiles** (*Backpack Perp*, *AMM 1% + TWAP*, *Stonks*, *Thin Pool Veto*) · **34 Curated Solana Assets** (`17` xStocks, `7` Backpack Securities incl. Pre-IPO, `6` Stonks, `4` Treasuries & Gold) + **Any Solana Base58 Mint** |
| **CoinGecko Layer** | **CoinGecko Analyst Pro Onchain API** (server-side only, zero-key public fallback with real 34-asset baseline): **Analyst `pools/megafilter` PAVA Isotonic Calibration (`1,268` unique Solana pools, zero-volume included)**, Chunked `tokens/multi`, Token Top Pools, Token Security Info, `24H`/`72H`/`7D` Base & Quote-Token OHLCV & Universal Pool Search |
| **Risk Engine** | **Exact `BigInt` Cents & Basis Points** (`0` IEEE-754 drift · Survival-Weighted Risk Budget `f_surv` · Discrete Almgren-Chriss TWAP · `100`-Pool Attrition Stress Test & **Real Pool OHLCV Candle Replay**) |
| **Architecture** | **Zero-Build** (`0 npm install`, pure Node 18+ ESM + Vanilla HTML/CSS/Pure SVG + Vercel Functions) |
| **Solana Layer** | **Wallet Standard** (`Phantom`, `Solflare`, `Backpack`, `Brave`) + **Onchain Mainnet Wallet Balance Sync (`SOL + USDC → $B`)** + **Server-Enforced Jupiter Swap v1 `VersionedTransaction` Builder, Mainnet Validator Pre-Flight & In-App Signing** (`HTTP 403` on breach) + **Free Confirmed Devnet Memo Proof** |
| **Data Attribution** | **Data powered by CoinGecko API** · Backpack Exchange Perps · Solscan |
| **License** | Apache-2.0 |

> ### `Zero-Build (0 npm install) · 34-Asset Sortable Matrix · Live Liquidity Agent Profiles · Exact BigInt Cents/Bps · Quote-Token OHLCV · Test 403 Breach Simulator · 100-Trade Equity Curve · Solscan Links · 0 Leaked Secrets`
>
> Most Solana trading terminals suffer from **Survivorship Bias**: they only showcase tokens that survived, hide the empirical mortality rate of *long-tail* pools, and let traders size orders blindly into thin AMM reserves or security traps.
>
> **Firewall Pre-Trade** sits deterministically in front of Solana execution. Its **Live Liquidity Agent** scans all **34 curated xStocks, Backpack Securities, Stonks & Gold/Treasury pools** (plus **any arbitrary Solana SPL / Token-2022 mint**) in real time, computes the exact integer **Mandatory Safe Cap ($S_{\max}$)** with zero float drift, optimizes **Almgren-Chriss TWAP tranches**, proves the survival edge on a **100-Trade Anti-Survivorship Equity Curve**, and physically enforces $S_{\max}$ at both the `$0.01` UI slider and the server-side `POST /api/swap` Jupiter gate (`HTTP 403 Forbidden` on breach).

---

## For Judges: Verify in 60 Seconds

```bash
# 1. Configure environment (COINGECKO_API_KEY stays strictly server-side; public fallback works out of the box)
cp .env.example .env

# 2. Run the 8-stage automated verification suite
#    (IEEE-754-proof BigInt cents, 2,000 fuzz invariants, Live Agent rotation, ZCAT quote-token OHLCV,
#     24H/72H/7D S_max invariance, Matrix===Evaluate parity, 403 cap enforcement, UI & anti-leak scan)
node tests/verify.mjs

# 3. Optional: re-calibrate data/cohorts.json live from CoinGecko Analyst megafilter (1,200+ real Solana pools)
npm run calibrate

# 4. Launch the zero-build server (0 npm install required)
node server.mjs
# Open http://localhost:3000 (or live at https://firewall-pre-trade.vercel.app/)
```

### Live Interface Screenshots

#### 1. Live Liquidity Agent Profiles, Aevo Command Selector & 34-Asset Sortable Matrix
![Live Liquidity Agent & 34-Asset Matrix](docs/screenshots/01-agent-matrix.png)

#### 2. Mandatory S_max Audit, 5 Fail-Closed Gates, Capital & Friction Sankey, 30 bps Fee Ladder & 100-Trade Equity Curve
![Risk Audit, Capital Sankey & Anti-Survivorship Equity Curve](docs/screenshots/02-audit-charts.png)

#### 3. Thin Pool Fail-Closed VETO ($0.00 Cap) & Physically Capped Solana Execution (`Test 403 Breach`)
![Fail-Closed VETO & Server-Enforced 403 Execution](docs/screenshots/03-veto-execution.png)

### Before vs. After (Generic Trading Terminals vs. Firewall Pre-Trade)

| Dimension | Generic Solana DEX Terminals | Firewall Pre-Trade |
| :--- | :--- | :--- |
| **Survivorship Bias** | Only displays winning tokens; hides dead-pool attrition | **Live + dead pool cohorts (`data/cohorts.json`)** with `55.0%` veto floor ($p_{\min}$) + **100-Trade Anti-Survivorship Equity Curve** |
| **Position Sizing & Math** | Arbitrary sliders, float rounding drift, blind sizing into thin pools | **Exact `BigInt` Cents/Bps** (`10%` No-Ruin Cap · `0.25 f*` Quarter-Kelly · `1.00%` AMM Reserve Cap $\le 1.96\%$ impact) verified across **2,000 fuzz cases** |
| **Static Lists vs. Live Risk** | Hardcoded featured tokens that go stale as liquidity moves | **Live Liquidity Agent** auto-rotates the 4 Quick Risk Profiles in real time (e.g., if `SNDKx` gains $\ge \$15\text{K}$ TVL, it rotates out of `THIN POOL VETO` automatically) |
| **Execution Enforcement** | Advisory warnings users ignore before losing funds | **Hard-locked `$0.01` slider/input** + **Server-Enforced `HTTP 403` Jupiter Gate** + **1-click `Test 403 Breach`** simulator showing exact loss prevented |
| **Transparency & Footprint** | Heavy React/Webpack bundles, opaque routing | **0 `npm install`**, pure SVG charts, **direct `Solscan ↗` links on every token & pool**, **1200×630 Verdict SVG Card (`/api/card.svg`)** & **Free Devnet Memo Proof** |

---

## 1. What It Is

**In one sentence:** A deterministic, zero-build pre-trade risk firewall for Solana xStocks, Backpack Securities, Stonks, and SPL pools that turns CoinGecko onchain liquidity and anti-survivorship cohorts into an enforceable `BigInt` execution cap before you sign.

### Core Capabilities

1. **4 Auto-Rotating Live Liquidity Agent Profiles (`QUICK RISK PROFILES · LIVE LIQUIDITY AGENT`):**
   - **Slot 1 (`BACKPACK PERP`):** Automatically selects the deepest liquid approved pool with an active non-dislocated Backpack Perp (`|basisBps| < 500`, e.g., `MU`, `NVDAx`).
   - **Slot 2 (`AMM 1% + TWAP`):** Automatically selects the most actively traded RWA/Equity pool genuinely constrained by `AMM_SLIPPAGE_CAP` at `$100K` bankroll (e.g., `GLDx`, `AAPLx`).
   - **Slot 3 (`STONKS`):** Automatically selects the highest-volume active Solana Stonk (`STONK`, `ZCAT`, `RAYCAT`, `PURR`, `SNDK`, `ALLINU`).
   - **Slot 4 (`THIN POOL VETO` → `THINNEST POOL WATCH`):** Automatically tracks the thinnest vetoed pool (`< $15K` TVL, e.g., `SNDK` / `SNDKx`). The moment a pool gains $\ge \$15\text{K}$ liquidity and clears all 5 gates, the agent rotates it out and promotes the next thin/vetoed pool (or switches to `THINNEST POOL WATCH` if `0/34` pools are vetoed). Refreshes automatically every **60s** while visible, displaying each token's live circular icon, real-time TVL, and direct `Solscan ↗` link.
2. **Live 34-Asset Sortable Matrix (`/api/matrix`) + Universal CA Command Selector:**
   - Covers **17 xStocks (Token-2022)**, **7 Native Backpack Securities** (including Pre-IPO `ANT`, `SPCX`, `OPENAI`), **6 Solana Stonks**, and **4 Treasuries, Gold & Hard Money** (`USDY`, `XAUt0`, `GLDx`, `cbBTC`) — with **100% `$0.00`-diff parity** between Stage 1 Matrix and Stage 2 Risk Audit and fail-closed capping of spoofed exotic-pair TVL (`activePoolReserveUsd <= totalReserveUsd`).
   - Clickable sortable columns (`Asset`, `Spot & 24h`, `Pool TVL`, `Backpack Security Perp`, `Survival`, `S_max`), live **Market Cap (`MCap / FDV`)**, instant niche tabs, live Backpack mark/basis/funding APR overlay (with `DISLOCATED` warning when `|basis| >= 500 bps`), and direct `Solscan ↗` links on every row.
   - Clean Aevo Command Selector (`[Icon] NVDAx ▾`) resolves **any Solana CA** (Base58 mint or pasted Solscan/Jupiter/DexScreener/Birdeye URL) directly against CoinGecko Onchain (`51M+` tokens) with instant icon, price, TVL, `MCap / FDV`, and 1-click audit.
3. **Pure SVG Quantitative Analytics (`0 KB` Chart Libraries):**
   - **Interactive `24H` / `72H` / `7D` Pool Price Chart (`Area` & `Candles`):** Quote-token aware (`&token=quote` for pools like `ZEC / ZCAT`) with canonical 1-hour volatility scaling so chart zoom **never mutates $S_{\max}$**.
   - **Dual Anti-Survivorship Cohort Curve (`<24h → 180d+`)**: Contrasts **Executable Liquid Tiers ($\ge \$15\text{K}$)** against **Thin Long-Tail Pools ($<\$15\text{K}$)** and the `55.0%` veto floor ($p_{\min}$) + **$S_{\max}$ Brake Waterfall**.
   - **Pre-Trade Capital & Friction Flow Sankey:** Cent-exact `BigInt` cubic-Bézier Sankey diagram conserving `100%` of Bankroll ($B = \text{Protected Vault} + \text{Net Spot Delivered} + \text{AMM/LP Friction}$), showing how the 90% No-Ruin shield and Survival/AMM brakes protect reinvestable capital.
   - **100-Pool Attrition Stress Test & Real CoinGecko OHLCV Candle Replay:** Switch between a 100-pool Megafilter long-tail attrition stress test and a **100% real historical OHLCV candle replay** of the audited pool (`0` synthetic PRNG), comparing *Uncapped 25% Sizing* vs. *Firewall Pre-Trade*.
   - **Clickable Constant-Product ($x \cdot y = k$) Slippage Ladder** & **Discrete Almgren-Chriss TWAP Optimizer** (35% permanent + 65% resilient temporary impact vs. exact discrete inventory Timing VaR $\sqrt{T(2K-1)/(6K)}$).
4. **Physically Capped Execution + Live `Test 403 Breach` (`/api/swap`):**
   - Order numeric input, `25% / 50% / 75% / MAX` pills, and range slider hard-locked at `$0.01` precision to `[0, S_max]`.
   - **1-Click `Test 403 Breach`:** Intentionally sends an unsafe over-cap order to `POST /api/swap` to demonstrate live server **`HTTP 403 Forbidden`** enforcement and display exact AMM slippage loss avoided (`Without Firewall` vs. `With Firewall`).
   - **Onchain Mainnet Wallet Sync (`GET /api/wallet`) + In-App Capped Jupiter Swap (`POST /api/swap`):** Sync real `SOL + USDC` Mainnet wallet balance into Bankroll `$B` with 1 click; `/api/swap` runs **Jupiter Swap v1 `VersionedTransaction` assembly + Mainnet validator pre-flight simulation (`simulationSlot` + `computeUnitLimit`)** for direct **in-app wallet signing & broadcast** (plus **Free Confirmed Solana Devnet Memo Proof** for `$0` judge verification).
5. **1200×630 Verdict SVG Card (`/api/card.svg`), `How It Works`, Collapsed `FAQs` & 1-Click Share on X:**
   - Server-rendered shareable SVG card with live $S_{\max}$, binding brake, empirical survival, SHA-256 digest, and CoinGecko attribution; X share automatically attaches both the deep-link URL and direct `Solscan` token URL.

---

## 2. Deterministic Risk & Pre-Trade Pipeline

```mermaid
flowchart LR
    A["CoinGecko Onchain API (34 Assets + Any Mint)"] --> B["Pool Context + Quote-Token OHLCV + Canonical 1h Vol"]
    BP["Backpack Exchange Perps (Mark & Funding)"] --> B
    B --> C["Exact BigInt Risk Engine (lib/riskEngine.mjs)"]
    COH["Live + Dead Cohorts (data/cohorts.json)"] --> C
    C --> D["Live Liquidity Agent (4 Auto-Rotating Profiles)"]
    C --> E["Aevo Obsidian UI (Pure SVG Charts + Equity Curve)"]
    C --> F["Server S_max Gate (POST /api/swap -> HTTP 403 or Jupiter v1)"]
    C --> G["1200x630 Verdict SVG (/api/card.svg) + Devnet Memo Proof"]
```

### Exact `BigInt` Risk Invariants (`lib/riskEngine.mjs`, 2,000 Fuzz Cases Verified)

| Invariant | Exact Integer Equation (`10,000 bps = 100%`) | Risk Guarantee |
| :--- | :--- | :--- |
| **`no_ruin_cap`** | $0 \le S_{\max} \le \lfloor 1000 \cdot B / 10000 \rfloor \;\land\; (p < 5500 \Rightarrow S_{\max} = 0)$ | Never risks more than **10.00%** of bankroll $B$; pools below **55.0%** survival are vetoed to `$0.00`. |
| **`amm_slippage_bound`** | $S_{\max} \le \lfloor 100 \cdot L / 10000 \rfloor$ | Caps every trade at **1.00%** of active pool reserve $L$, bounding $x \cdot y = k$ execution impact to $\le 1.96\%$. |
| **`security_veto_and_monotonicity`** | $\text{veto} \Rightarrow S_{\max} = 0 \;\land\; (L' \le L \Rightarrow S_{\max}(L') \le S_{\max}(L))$ | Missing feeds, `<$15K` liquidity, `<$1K` 24h volume, or honeypot/authority flags force `$0.00`; shrinking liquidity never increases allowed size. |

---

## 3. How CoinGecko API is Used

All requests execute strictly server-side in [`lib/coingecko.mjs`](lib/coingecko.mjs) with `x-cg-pro-api-key` read from environment variables (automatic graceful fallback to CoinGecko's public onchain API, zero client leaks), protected by singleflight promise coalescing, bounded LRU caches (`45s` token / `5m` OHLCV / `10m` info), a `40 req/min` per-IP FIFO rate limiter, and upstream `429` circuit-breaker backoff:

1. **Analyst Exclusive `pools/megafilter` PAVA Isotonic Calibration (`/onchain/pools/megafilter?networks=solana&sort=pool_created_at_desc`):** Run via [`scripts/calibrate-cohorts.mjs`](scripts/calibrate-cohorts.mjs) (`npm run calibrate`) across **1,268 unique deduplicated Solana pools** with **no minimum-volume exclusion** (zero-volume zombie pools remain in the sample), measuring cross-sectional liveness (`reserve >= $1,000`, `24h vol >= $250`, `buys >= 2`, `sells >= 2`, `24h change > -65%`) with Pool-Adjacent-Violators (PAVA) isotonic pooling (`rawAliveBps` + `isotonicAliveBps`) stored in [`data/cohorts.json`](data/cohorts.json) and zero-key public parity baseline in [`data/catalog-baseline.json`](data/catalog-baseline.json). Every slippage ladder, TWAP schedule, and OHLCV replay explicitly models **30 bps Solana AMM LP fee + $x \cdot y = k$ execution impact**.
2. **Chunked Multi-Token Prices & Top Pools (`/onchain/networks/solana/tokens/multi/{mints}?include=top_pools`):** Automatically chunks the 34-asset catalog into `<= 30`-mint batches, fetching live USD prices, `decimals`, 24h volumes, and primary pool reserves.
3. **Single-Token Deep Pool Context (`/onchain/networks/solana/tokens/{mint}?include=top_pools`):** Resolves multi-pool seasoned age (preventing false vetoes on mature assets like `XAUt0` after pool rotation) and detects `base_token` vs. `quote_token` orientation.
4. **Token Security & Distribution (`/onchain/networks/solana/tokens/{mint}/info`):** Fetches honeypot flags, mint/freeze authorities, GeckoTerminal trust score, top-10 holder concentration, and official token icons.
5. **Timeframe-Invariant Base & Quote OHLCV (`/onchain/networks/solana/pools/{pool}/ohlcv/{unit}?aggregate={a}&limit={l}&token={base|quote}`):** Powers `24H` (`15m`), `72H` (`1h`), and `7D` (`4h`) charts while anchoring realized 1-hour volatility ($\sigma_{1\text{h}} = \sigma_{\Delta t}/\sqrt{\Delta t}$) to the canonical `72h` series so zooming never alters $S_{\max}$.
6. **Universal Solana SPL & Token-2022 Search (`/onchain/search/pools?query={q}&network=solana&page=1`):** Discovers any Solana token across both `base_token` and `quote_token` sides.

---

## 4. How Solana is Used

- **34 Verified Solana Assets + Direct Solscan Links (`https://solscan.io/token/<mint>`):**
  - **17 xStocks (Token-2022):** `NVDAx` ([`Xsc9qv...9qEh`](https://solscan.io/token/Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh)), `SPYx`, `QQQx`, `TSLAx`, `AAPLx`, `GOOGLx`, `AMZNx`, `MSFTx`, `METAx`, `CRCLx`, `HOODx`, `SNDKx` ([`Xswbpc...e7jj`](https://solscan.io/token/Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj)), `MCDx`, `COINx`, `MSTRx`, `PLTRx`, `STRCx`.
  - **7 Native Backpack Securities (incl. Pre-IPO):** `MU` ([`MUxEsU...Gay1`](https://solscan.io/token/MUxEsUKSMACyw5fZf68wxf5FLnZVhtU9CwH8uNNGay1)), `ANT` *(Anthropic)*, `SPCX` *(SpaceX)*, `SKHY`, `OPENAI`, `DRAM`, `AMD`.
  - **6 Solana Stonks:** `STONK` ([`6GmAFS...UNgx`](https://solscan.io/token/6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx)), `ZCAT` ([`HcRLc9...DeJR`](https://solscan.io/token/HcRLc9VDgjLeK154xDawfb1dmVJ98DoSqcwTHGqiDeJR)), `RAYCAT`, `PURR`, `SNDK`, `ALLINU`.
  - **4 RWA Treasuries, Gold & Hard Money:** `USDY`, `XAUt0`, `GLDx` ([`Xsv9hR...D3re`](https://solscan.io/token/Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re)), `cbBTC`.
- **Onchain Mainnet Wallet Balance Sync (`/api/wallet`):** Reads real `SOL` (`getBalance`) and dynamic-decimal `USDC` (`getTokenAccountsByOwner` `jsonParsed`) on Solana Mainnet RPC, values SOL using live CoinGecko spot price, and populates `Bankroll ($B)` in 1 click.
- **Server-Enforced Jupiter Mainnet Gate, Validator Pre-Flight & In-App Signing (`/api/swap`):** Re-evaluates exact `BigInt` $S_{\max}$ fresh on the server before calling Jupiter Swap v1 (`/quote` + `/swap`), returning `HTTP 403 Forbidden` on any breach, or returning the base64 `VersionedTransaction` + live Mainnet `simulationSlot` and `computeUnitLimit` for direct in-app wallet signing and confirmation.
- **Free Onchain Risk Receipt (Solana Devnet Memo Program):** Connects via **Solana Wallet Standard** (`Phantom`, `Solflare`, `Backpack`, `Brave`, with `standard:events` account/disconnect listeners) or legacy providers, checks Devnet SOL balance (auto-requesting bounded airdrop if empty), broadcasts and confirms `FW1|<symbol>|<mint8>|B=<bankroll>|SMAX=<sMax>|<sha256_12>` onto `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` using `{ signature, blockhash, lastValidBlockHeight }` confirmation with a Solscan Devnet verification link.

---

## 5. Built vs. Roadmap

`●` = built & verified · `—` = not claimed.

| Capability | Built & Tested | Roadmap | Status Today |
| :--- | :---: | :---: | :--- |
| **Exact `BigInt` Risk Engine (3 Invariants + Survival Risk Budget `f_surv` + Almgren-Chriss TWAP)** | ● | — | ✅ Verified across 2,000 fuzz cases & automated suites (`node tests/verify.mjs`) |
| **Live Liquidity Agent (4 Auto-Rotating Profiles with Coin Icons & TVL Telemetry)** | ● | — | ✅ Rotates dynamically as pool TVL changes (unit + live verified) |
| **34-Asset Sortable Matrix + Real 24h Sparklines + Backpack Perps + Universal Search** | ● | — | ✅ `0/34` Matrix-vs-Evaluate mismatches (both Pro & Zero-Key Public mode) |
| **Live `Test 403 Breach` + 100-Pool Attrition Stress Test + Real Pool OHLCV Replay** | ● | — | ✅ Live server `HTTP 403` verification + real CoinGecko candle backtest |
| **Mainnet Wallet `$B` Sync + In-App Jupiter `VersionedTransaction` Signing + Confirmed Devnet Memo** | ● | — | ✅ Live Mainnet validator pre-flight (`simulationSlot`) + blockhash-confirmed Memo |
| **Native Solana Actions / Blinks (`actions.json`) for X Feed Execution** | — | ● | Planned post-hackathon extension for direct X feed unfurling |

---

## 6. Stack & Repository Layout

```text
Firewall Pre-Trade/
├── server.mjs               # Zero-dependency Node 18+ static server + API router
├── vercel.json              # Vercel rewrites (/api/card.svg) & security headers
├── package.json             # ESM scripts (`npm start`, `npm test`, `npm run calibrate`)
├── .env.example             # Server-only COINGECKO_API_KEY template
├── data/
│   ├── cohorts.json         # PAVA isotonic Solana cohorts & dual curves from 1,268 unique Megafilter pools
│   └── catalog-baseline.json# Real 34-asset CoinGecko sparkline/security baseline for zero-key parity
├── scripts/
│   └── calibrate-cohorts.mjs# Reproducible CoinGecko Analyst megafilter & baseline script (`npm run calibrate`)
├── docs/
│   └── screenshots/         # Live application screenshots for GitHub & submission review
├── api/
│   ├── evaluate.js          # GET/POST /api/evaluate -> S_max verdict, OHLCV, TWAP & audit trace
│   ├── matrix.js            # GET /api/matrix -> 34-asset matrix + real 24h sparklines + 4 Agent profiles
│   ├── presets.js           # GET /api/presets -> Live Liquidity Agent profiles (with fallback)
│   ├── search.js            # GET /api/search -> universal Solana SPL & Token-2022 live search
│   ├── swap.js              # GET/POST /api/swap -> HTTP 403 gate + Jupiter v1 VersionedTransaction & pre-flight
│   ├── wallet.js            # GET /api/wallet -> Mainnet RPC SOL + dynamic-decimal USDC balance sync
│   └── card.svg.js          # GET /api/card.svg -> live 1200x630 SVG Verdict Card
├── lib/
│   ├── coingecko.mjs        # Chunked CoinGecko Onchain + Backpack Perps + quote-token OHLCV client
│   ├── riskEngine.mjs       # Exact BigInt S_max engine, Quarter-Kelly, TWAP & Live Liquidity Agent
│   ├── jupiter.mjs          # Jupiter Swap v1 quote client
│   ├── card.mjs             # Pure SVG 1200x630 Verdict Card renderer
│   └── security.mjs         # True 32-byte Base58 validator, FIFO IP rate limiter, 16KB body cap & CSP/headers
├── tests/
│   └── verify.mjs           # 8-stage E2E verification (2,000 fuzz, Agent rotation, parity & anti-leak)
└── public/
    ├── index.html           # Aevo Obsidian UI + Command Selector + Sortable Matrix + Equity Curve
    ├── style.css            # Obsidian design tokens (#07080a) + strict monochromatic styling
    ├── app.js               # Pure SVG charts, 403 Breach Test, Wallet Standard & Devnet Memo
    ├── favicon.svg          # Minimal geometric firewall icon
    ├── manifest.webmanifest # PWA web manifest
    ├── robots.txt           # SEO crawl policy (protects /api/swap)
    ├── sitemap.xml          # Sitemap
    └── TargesFi Logo.png / Solana.svg / coingeko.svg / xcom.svg
```

---

## 7. Local Setup & Live Embed Example

```bash
cp .env.example .env
# Optional: set COINGECKO_API_KEY in .env (public fallback works out of the box)
node tests/verify.mjs
node server.mjs
```

### Live X / Newsletter / GitHub Verdict Card Embed

```html
<!-- NVIDIA xStock (NVDAx) · $25,000 Bankroll -->
<img src="https://firewall-pre-trade.vercel.app/api/card.svg?mint=Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh&bankroll=25000" alt="Firewall Pre-Trade NVDAx Verdict" width="1200" height="630" />

<!-- SanDisk xStock (SNDKx) · Thin Pool Fail-Closed VETO ($0.00 Cap) -->
<img src="https://firewall-pre-trade.vercel.app/api/card.svg?mint=Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj&bankroll=10000" alt="Firewall Pre-Trade SNDKx VETO" width="1200" height="630" />
```

---

## 8. What This Repository Will Not Do

- **No exposed API keys:** `COINGECKO_API_KEY` never enters `public/` or client code — enforced automatically by stage `[8/8]` of `node tests/verify.mjs`.
- **No fabricated or stale risk numbers:** Every price, reserve, OHLCV candle, and Backpack perp mark is fetched live; missing feeds fail closed to `$0.00` (`VETO`).
- **No custody of user funds:** 100% stateless verification and user-signed transactions via **Solana Wallet Standard** (`Phantom`, `Solflare`, `Backpack`, `Brave`).
- **No financial advice:** Deterministic mathematical pre-trade risk filter for research and execution safety powered by CoinGecko API.
