# Firewall Pre-Trade

**Anti-survivorship pre-trade risk firewall for Solana xStocks, Backpack Securities & crypto pools that transforms CoinGecko live and dead pool cohorts into a deterministic `BigInt` mandatory cap ($S_{\text{max}}$) and Almgren-Chriss TWAP split, physically blocking ruinous or illiquid swaps before you sign.**

| | |
| --- | --- |
| **Track** | Long Tail: Trading & Financial Markets with CoinGecko Data |
| **Built by** | **TargetsFi** (`targetsfi`) |
| **Identity** | *Simple targets, efficient returns.* |
| **Risk Engine** | **Exact `BigInt` Cents/Bps Invariants** (`2,000` randomized fuzz cases verified in CI) |
| **Coverage** | **27-Asset Live Matrix**: **19 xStocks** (`NVDAx`, `SPYx`, `QQQx`, `TSLAx`, `AAPLx`, `GOOGLx`, `AMZNx`, `MSFTx`, `METAx`, `CRCLx`, `HOODx`, `SNDKx`, `ANTx`, `SPCXx`, `MCDx`, `COINx`, `MSTRx`, `PLTRx`, `STRCx`) + **15 Backpack Securities Perp Hedges** + **4 Treasuries/Gold** (`USDY`, `SGOVx`, `XAUt0`, `GLDx`) + **4 Crypto/Veto** + **Any Solana Base58 Mint** |
| **Architecture** | **Zero-Build** (`0 npm install`, pure Node 18+ ESM + Vanilla HTML/CSS/Pure SVG + Vercel Functions) |
| **Solana Layer** | **Server-Enforced Jupiter Mainnet Routing** (`/api/swap`) + **Devnet Memo Proof** (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) |
| **Data Attribution** | **Data powered by CoinGecko API** · Backpack Securities Mark & Funding |
| **License** | Apache-2.0 |

> ### `Zero-Build (0 npm install) · 19 xStocks + 15 Backpack Securities Perps · Exact BigInt Cents/Bps · 5 Fail-Closed Gates · Almgren-Chriss TWAP · 0 Leaked Secrets`
>
> Most Solana trading tools suffer from **Survivorship Bias**: they only show tokens that survived, hiding the empirical mortality rate of *long-tail* pools and letting traders size positions blindly into thin liquidity or security traps.
>
> **Firewall Pre-Trade** sits deterministically in front of Solana execution. It tracks **27 curated Solana xStocks, Backpack Securities perps, Treasuries/Gold & crypto pools** in one batched CoinGecko call — plus **any arbitrary Solana SPL mint** — computes the exact integer **Mandatory Safe Cap ($S_{\text{max}}$)**, optimizes **Almgren-Chriss TWAP tranches**, and physically locks both the UI slider and the server-side `/api/swap` Jupiter gate at $S_{\text{max}}$.

---

## For Judges: Verify in 60 Seconds

```bash
# 1. Configure environment (COINGECKO_API_KEY stays strictly server-side; public fallback works out of the box)
cp .env.example .env

# 2. Run the automated verification suite (2,000 BigInt fuzz cases, 27-asset matrix, live Backpack perps, 403 cap enforcement, security & anti-leak scan)
node tests/verify.mjs

# 3. Launch the zero-build server (0 npm install required)
node server.mjs
# Open http://localhost:3000
```

---

## 1. Core Capabilities

1. **Live 27-Asset xStocks & Backpack Securities Matrix (`/api/matrix`):**
   - **19 Solana xStocks** (including Pre-IPO `ANTx` & `SPCXx`), **4 Treasuries & Gold** (`USDY`, `SGOVx`, `XAUt0`, `GLDx`), and **4 Crypto/Veto** pools fetched in **1 batched CoinGecko `tokens/multi` call**.
   - **Live Backpack Securities Perp Overlay:** Real-time `*.US_USDC_PERP` mark price, spot-to-perp basis (bps), and annualized funding APR from Backpack Exchange.
2. **InfoFi / CoinGecko-Grade Pure SVG Charts (`0 KB` chart libraries):**
   - **72h Pool OHLCV & Realized Volatility Chart** with candlesticks, volume histogram, and interactive hover/touch O/H/L/C tooltip.
   - **Anti-Survivorship Cohort Survival Curve (`<24h → 180d+`)** showing live vs. dead pool attrition against the `55.0%` veto floor ($p_{\min}$).
   - **$S_{\text{max}}$ Brake Waterfall**, clickable **Constant-Product ($x \cdot y = k$) Slippage Ladder**, and **Almgren-Chriss TWAP Split vs. 95% Timing VaR** optimizer.
3. **Physically Capped Solana Execution:** Slider hard-locked to `[0, S_max]`, server-verified **Jupiter Mainnet Quote** (`/api/swap`), and Devnet-safe **Solana Memo Proof** (`signTransaction` + direct Devnet broadcast, working even when Phantom/Solflare is on Mainnet).
4. **Shareable Verdict Card Studio (`/api/card.svg`):** Live `1200×630` server-rendered SVG verdict card with CoinGecko attribution and 1-click Share to X.

---

## 2. Deterministic Exact `BigInt` Risk Invariants (`lib/riskEngine.mjs`)

All 3 invariants operate in exact integer cents & basis points (`10,000 bps = 100%`, zero floats) and are verified across **2,000 randomized fuzz cases** on every commit (`.github/workflows/verify.yml`):

| Invariant | Exact Integer Formula | Risk Guarantee |
| :--- | :--- | :--- |
| **`no_ruin_cap`** | $0 \le S_{\text{max}} \le \lfloor 1000 \cdot B / 10000 \rfloor$ and $p < 5500 \Rightarrow S_{\text{max}} = 0$ | Never risks more than 10% of bankroll $B$; pools below 55% survival are vetoed to `$0.00`. |
| **`amm_slippage_bound`** | $S_{\text{max}} \le \lfloor 100 \cdot L / 10000 \rfloor$ | Caps every trade at 1.00% of active pool reserve $L$, bounding $x \cdot y = k$ impact to $\le 1.96\%$ before signing. |
| **`security_veto_and_monotonicity`** | $\text{veto} = \text{true} \Rightarrow S_{\text{max}} = 0$ and $L' \le L \Rightarrow S_{\text{max}}(L') \le S_{\text{max}}(L)$ | Security red flags collapse $S_{\text{max}}$ to `$0.00`; shrinking liquidity can never increase allowed size. |

---

## 3. How CoinGecko API is Used

- **Primary Server-Side Client (`lib/coingecko.mjs`):** Uses `COINGECKO_API_KEY` strictly on the server (`x-cg-pro-api-key` header against `https://pro-api.coingecko.com/api/v3/onchain/...`) with automatic graceful fallback to CoinGecko's public onchain API.
- **Endpoints Consumed:**
  - `GET /onchain/networks/solana/tokens/multi/{mints}?include=top_pools` — powers the entire 27-asset xStocks & Crypto matrix in 1 single API call (45s singleflight cache).
  - `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` — live USD price, active pool reserve ($L$), 24h volume, pool age, and 24h buy/sell counts for any Solana mint.
  - `GET /onchain/networks/solana/tokens/{mint}/info` — token security flags, GeckoTerminal score, holder top-10 concentration, and official token icon.
  - `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=72` — 72-hour OHLCV candles for charting and realized 1h volatility.
- **Rate-Limit & Quota Protection:** Singleflight promise coalescing, bounded LRU cache (`max 256` entries), `40 req/min` per-IP sliding-window rate limiter (`429` + `Retry-After`), and upstream `429` circuit-breaker backoff.

---

## 4. How Solana is Used

- **Universal Solana Base58 SPL Mint & xStocks Auditing:** Validates and audits all 19 xStocks, 4 Treasuries/Gold, and any arbitrary Solana SPL mint in real time.
- **Server-Enforced Jupiter Mainnet Routing (`/api/swap`):** Re-evaluates $S_{\text{max}}$ fresh on the server before querying Jupiter Swap v1 (`USDC → Target Mint`), returning `403 Forbidden` if a token is vetoed or if `amountUsd > S_max`.
- **Onchain Proof of Bounded Risk (Solana Memo Program):** Connects via Solana Wallet Standard or legacy providers (Phantom, Solflare, Backpack, Brave) and seals `FW1|<symbol>|<mint8>|B=<bankroll>|SMAX=<sMax>|<sha256_12>` onto `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` on Solana Devnet.

---

## 5. Stack & Repository Layout

```text
Firewall Pre-Trade/
├── .github/workflows/
│   └── verify.yml           # Runs `node tests/verify.mjs` (2,000 BigInt fuzz + security audit)
├── data/
│   └── cohorts.json         # Reproducible Anti-Survivorship live/dead pool matrix
├── api/
│   ├── evaluate.js          # GET/POST /api/evaluate -> S_max verdict, OHLCV, TWAP & audit trace
│   ├── swap.js              # GET/POST /api/swap -> server-enforced S_max Jupiter quote
│   ├── presets.js           # GET /api/presets -> 4 differentiated live brake scenarios
│   ├── matrix.js            # GET /api/matrix -> batched 27-asset xStocks & Backpack matrix
│   ├── search.js            # GET /api/search -> universal Solana SPL & Token-2022 live search
│   └── card.svg.js          # GET /api/card.svg -> live 1200x630 SVG Verdict Card
├── lib/
│   ├── coingecko.mjs        # Hardened CoinGecko Onchain + Backpack Securities client
│   ├── riskEngine.mjs       # Exact BigInt S_max engine + Almgren-Chriss TWAP optimizer
│   ├── jupiter.mjs          # Jupiter Quote API client
│   ├── card.mjs             # Pure SVG 1200x630 Verdict Card renderer
│   └── security.mjs         # Base58 validator, IP rate limiter, 16KB body cap, headers
├── public/
│   ├── index.html           # Responsive Aevo Obsidian UI + SEO/OG/JSON-LD + Favicon
│   ├── style.css            # Obsidian design tokens (#07080a) + 100% responsive grid
│   ├── app.js               # Pure SVG InfoFi charts, Wallet Standard, Devnet Memo & TWAP
│   ├── favicon.svg          # Minimal obsidian/white geometric firewall shield
│   ├── robots.txt           # Search crawler directives
│   ├── sitemap.xml          # Sitemap for indexing
│   ├── manifest.webmanifest # PWA web manifest
│   ├── Solana.svg           # Partner logo
│   ├── coingeko.svg         # Partner logo
│   ├── TargesFi Logo.png    # TargetsFi brand mark
│   └── xcom.svg             # X share icon
├── tests/
│   └── verify.mjs           # 2,000 invariant fuzz cases + 27-asset matrix + anti-leak suite
├── server.mjs               # Hardened zero-build Node 18+ static server & API router
├── vercel.json              # Vercel rewrites & security headers
├── package.json             # ESM config & scripts (`npm start`, `npm test`)
└── .env.example             # Server-only COINGECKO_API_KEY & SOLANA_DEVNET_RPC_URL
```

---

## 6. Security & What This Repository Will Not Do

- **No exposed API keys:** `COINGECKO_API_KEY` never enters `public/` or client code — enforced automatically by `node tests/verify.mjs`.
- **No unverified or fabricated numbers:** Every price, reserve, OHLCV candle, and Backpack perp mark is fetched live; missing feeds fail closed to `$0.00`.
- **No custody of user funds:** 100% non-custodial; users sign Devnet Memo proofs or execute capped Jupiter swaps directly via their own Solana wallet.
- **No financial advice:** Deterministic mathematical pre-trade risk filter for research and execution safety.
