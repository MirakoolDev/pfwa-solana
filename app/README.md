# PFWA Solana app

A small open-source web app for PFWA's prediction markets on Solana. It talks to the program directly from your browser, with no backend and no database. Coin data comes from the [CoinGecko API](https://www.coingecko.com/en/api) through a small forwarder on the dev or preview server, which adds your key so it never reaches the browser.

![Create a coin price market from CoinGecko data](../docs/screenshots/create-coin.png)

- **Markets:** every market in the program, with its question, outcomes and chances, pot in SOL, deadline (UTC) and status.
- **Market page:**
  - Buy: pick an outcome and an amount of SOL. You see the shares you get, the fees, and "if it wins, at least X SOL", all from the program's own curve maths.
  - Sell before the deadline, with the sell tax shown.
  - Claim winnings or refunds once a market is resolved or voided.
  - Propose, settle or void a market when you're allowed to.
  - Recent trades, read from the program's onchain events.
- **Coin price markets, from CoinGecko:** search any coin CoinGecko lists (or pick from what's trending on CoinGecko), see its live price, 24-hour change and 7-day line, set a target, and the app writes the question for you: "Will Bonk (BONK) be above $0.0000023 on 2026-12-20 19:00 UTC?". The rule goes onchain with the market. After the deadline, the market page reads CoinGecko's price at the deadline, shows the outcome it gives, and the creator proposes it in one click. Anyone can check the same price and dispute a wrong proposal.
- **Create any market:** question, 2 to 6 outcomes, deadline (UTC), curve, promise and your fee.
- **Wallets:** any Wallet Standard Solana wallet: Phantom, Solflare, Backpack and others.

Try it without installing anything: **https://www.pfwa.fun/coingecko** shows today's trending coins from CoinGecko, each with a market you can open on Solana in one click. Live hosted version: **https://www.pfwa.fun/sol**. It adds what this app leaves out on purpose: the resolver bot that settles markets on its own, usernames, paying from any chain (NEAR Intents) and share cards. Markets you create here settle the plain onchain way: you propose the outcome after the deadline (for a coin price market, the app reads it from CoinGecko for you), anyone can dispute it during the dispute window, then anyone can settle it.

## Run it

Needs Node 20 or newer.

```
cd app
npm install
npm run dev        # http://localhost:5180
```

```
npm run build      # type-checks, then builds a static site into dist/
npm run preview    # serves dist/ on http://localhost:5180
```

`npx tsc --noEmit` type-checks on its own.

## Settings

Copy `.env.example` to `.env.local` and edit. The `VITE_` settings end up in the browser, so never put a secret in one. The CoinGecko keys have no `VITE_` prefix: they stay on the dev or preview server.

| Variable | Default | What it does |
| --- | --- | --- |
| `COINGECKO_API_KEY` | none | A paid CoinGecko key (calls go to `pro-api.coingecko.com`) |
| `COINGECKO_DEMO_API_KEY` | none | Or a free Demo key from [coingecko.com/en/api](https://www.coingecko.com/en/api) (calls go to `api.coingecko.com`) |
| `VITE_SOLANA_CLUSTER` | `mainnet-beta` | `mainnet-beta` or `devnet` |
| `VITE_SOLANA_RPC_URL` | the public endpoint | `https://api.mainnet-beta.solana.com` or `https://api.devnet.solana.com` |
| `VITE_PFWA_PROGRAM_ID` | from `../deploy` | `programId` in `deploy/<cluster>.json` if it has one, else the address in `deploy/pfwa_markets.idl.json` (`12qdJhURJzqZXXPJEJwJzBAe4c5n87jbYahXYzkc3AX5`) |

Restart `npm run dev` after changing them. With no CoinGecko key, everything else works and coin price markets say the key is missing.

### About RPC

Solana's public endpoints are rate-limited, hardest on the two calls this app depends on: `getProgramAccounts` (the market list and your positions) and `getSignaturesForAddress` (recent trades). The public **mainnet** endpoint also refuses every request a browser makes. So with no `VITE_SOLANA_RPC_URL` set on mainnet, `npm run dev` and `npm run preview` forward the app's calls to it through `/rpc`. A static copy of `dist/` hosted anywhere else needs its own RPC URL.

For a smoother run, get a free RPC URL and set it as `VITE_SOLANA_RPC_URL`:

- [Helius](https://www.helius.dev): `https://mainnet.helius-rpc.com/?api-key=<key>` or `https://devnet.helius-rpc.com/?api-key=<key>`
- [QuickNode](https://www.quicknode.com): the HTTP URL of a Solana endpoint
- [Triton](https://triton.one): the URL they give you

Free plans of these accept calls from the browser. Their keys are public once they're in a web page, so restrict the key to your domain in the provider's dashboard if you host the app.

## Try it on devnet

The program runs on devnet at the same address, so you can trade with test SOL:

1. Set `VITE_SOLANA_CLUSTER=devnet` in `.env.local` and restart `npm run dev`.
2. Switch your wallet to devnet. In Phantom: Settings → Developer Settings → Testnet Mode, then pick Solana Devnet. Solflare and Backpack have a network switch in their settings.
3. Get free devnet SOL from https://faucet.solana.com, or run `solana airdrop 2 <your address> --url devnet`.
4. Create a market with a deadline a few minutes away, buy both sides from two wallets, propose the outcome after the deadline, settle it after the dispute window, and claim.

## How the CoinGecko API is used

CoinGecko is how a market gets made and how it gets settled. Every call goes from the browser to `/cg/...` on this app's own server (a Vite plugin in `vite.config.ts`), which forwards it to CoinGecko API v3 with the key, caches answers for 30 seconds and forwards only the paths below.

| Where | Endpoint | What for |
| --- | --- | --- |
| Create: before you type | `GET /search/trending` | Trending coins as one-click picks |
| Create: coin search | `GET /search?query=` | Any coin CoinGecko lists, by name or ticker |
| Create, market list, market page | `GET /coins/markets?ids=…&sparkline=true&price_change_percentage=24h` | Live USD price, 24-hour change and the 7-day line, drawn with the target as a dashed line. Refreshed every minute |
| Market page, after the deadline | `GET /coins/{id}/market_chart/range?from=…&to=…` | CoinGecko's last price at or before the deadline, which decides the outcome |
| Markets made on pfwa.fun | `GET /coins/{platform}/contract/{address}` | Matches each token in a pfwa.fun market's setup to its CoinGecko coin |
| Market cap markets made on pfwa.fun | `GET /onchain/networks/{network}/tokens/{address}` | The token's price and FDV on its DEX pools (GeckoTerminal data), the numbers pfwa.fun's resolver settles on, refreshed every minute |

The rule is stored onchain, in the market's name after the question: `<question> | cg:<coin id>:above:<target USD>`. `src/lib/coingecko.ts` writes and reads it, so any market made this way, from any app, shows its CoinGecko panel here.

Markets made on pfwa.fun keep their setup on pfwa.fun's server instead (their onchain name ends in its fingerprint, `| setup:0x…`). On mainnet the app reads those setups from pfwa.fun's public endpoint (`/api/sol/oracle?ids=…`, through the same server, which forwards only that path), matches each token to its CoinGecko coin, and shows the same panel: live prices against the target, or which coin leads a "which will be highest" market. pfwa.fun's resolver settles those markets.

Every place CoinGecko data appears says "Price data by CoinGecko" and links to it.

## How Solana is used

- **The program** (`programs/pfwa_markets`, Anchor) holds every market and every SOL: one account per market with its outcomes, curve, fees, pot and status, and one per position. Buys, sells, claims, proposals, disputes and settlement are instructions; the app builds them itself in `src/lib/pfwa.ts` with `@solana/kit`, with no Anchor client.
- **Prices are bonding curves onchain:** each buy raises its outcome's price and records the minimum it pays if it wins. The app's quotes run the program's own maths in BigInt.
- **Reads:** markets and positions with `getProgramAccounts`, recent trades from the program's Anchor events in transaction logs (`getSignaturesForAddress` and `getTransaction`).
- **Wallets:** any Wallet Standard wallet (Phantom, Solflare, Backpack) signs a v0 transaction with a compute-budget instruction.
- **Mainnet:** program `12qdJhURJzqZXXPJEJwJzBAe4c5n87jbYahXYzkc3AX5`, also on devnet at the same address.

## Built in December 2026

- Coin price markets from CoinGecko data: coin search and trending picks, live prices and 7-day lines on the create page, the market list and the market page, and the outcome read from CoinGecko's price at the deadline, proposed in one click.
- The server-side CoinGecko forwarder, so the key stays off the browser.
- The rule format stored onchain with each coin market (`cg:<coin id>:above:<target>`).
- CoinGecko prices on markets made on pfwa.fun, from their public setups, including market cap markets, which read the token's DEX FDV from CoinGecko's onchain API (the numbers pfwa.fun's resolver uses).
- An Oracle Data section on every coin market: the coin, its 7-day line, the opening price, the price now or at the deadline, the target and how far there is to go, and the outcome after the deadline.
- A live market on the home page: the coin's last 7 days from CoinGecko, its target and each side's odds.
- Each side's price per share as the market chart.

The program and the rest of the app were built before December; the program went live on mainnet on December 2.

## Screenshots

| | |
| --- | --- |
| ![Coin search with trending picks](../docs/screenshots/create-trending.png) | ![A coin, its live price, 7-day line and a target](../docs/screenshots/create-coin.png) |
| ![Home page with a live market](../docs/screenshots/markets.png) | ![A market's Oracle Data after the deadline](../docs/screenshots/market-coingecko.png) |

## How it's built

- `src/lib/pfwa.ts`: account layouts, PDAs, instruction builders (create, buy, sell, claim, propose, settle, creator fees) and the curve maths. The maths mirrors `programs/pfwa_markets/src/curve.rs` with BigInt and the same rounding, so a quote matches what the program does.
- `src/lib/trades.ts`: reads buys, sells and claims from the program's Anchor events in each transaction's logs.
- `src/lib/wallet.ts`: finds Wallet Standard wallets, builds a v0 transaction with `@solana/kit`, and has the wallet sign and send it.
- `src/lib/coingecko.ts`: the CoinGecko calls, the onchain rule format and price formatting. `src/components/coin.tsx`: the 7-day line, the attribution and the market page's CoinGecko panel.
- `src/components/ui.tsx`, `src/components/SlipParts.tsx` and `src/components/dither-kit/`: PFWA's look, the same parts pfwa.fun uses: the market card with dithered outcome bars, the order slip, the dithered buttons and charts (the dither kit is inspired by [Evil Charts](https://evilcharts.com); see its `COMPONENTS.md`), Space Grotesk and JetBrains Mono (SIL Open Font License, in `src/fonts/`), dark by default with a light mode.
- `src/pages/`: the market list, market page and create form. Routes are hash routes (`#/market/3`), so `dist/` works from any static host.

Every buy and sell includes a slippage limit: a buy fails if it would get under 99% of the quoted shares, and a sale fails if it would pay under 98% of the quote.
