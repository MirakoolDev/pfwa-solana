# PFWA Solana app

A small open-source web app for PFWA's prediction markets on Solana. It talks to the program directly from your browser: no backend, no database, no API keys.

- **Markets:** every market in the program, with its question, outcomes and chances, pot in SOL, deadline (UTC) and status.
- **Market page:**
  - Buy: pick an outcome and an amount of SOL. You see the shares you get, the fees, and "if it wins, at least X SOL", all from the program's own curve maths.
  - Sell before the deadline, with the sell tax shown.
  - Claim winnings or refunds once a market is resolved or voided.
  - Propose, settle or void a market when you're allowed to.
  - Recent trades, read from the program's onchain events.
- **Create a market:** question, 2 to 6 outcomes, deadline (UTC), curve, promise and your fee.
- **Wallets:** any Wallet Standard Solana wallet: Phantom, Solflare, Backpack and others.

Live hosted version: **https://www.pfwa.fun/sol**. It adds what this app leaves out on purpose: oracle data and the resolver bot that settles markets from it, usernames, paying from any chain (NEAR Intents) and share cards. Markets you create here settle the plain onchain way: you propose the outcome after the deadline, anyone can dispute it during the dispute window, then anyone can settle it.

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

Copy `.env.example` to `.env.local` and edit. All of these end up in the browser, so never put a secret here.

| Variable | Default | What it does |
| --- | --- | --- |
| `VITE_SOLANA_CLUSTER` | `mainnet-beta` | `mainnet-beta` or `devnet` |
| `VITE_SOLANA_RPC_URL` | the public endpoint | `https://api.mainnet-beta.solana.com` or `https://api.devnet.solana.com` |
| `VITE_PFWA_PROGRAM_ID` | from `../deploy` | `programId` in `deploy/<cluster>.json` if it has one, else the address in `deploy/pfwa_markets.idl.json` (`12qdJhURJzqZXXPJEJwJzBAe4c5n87jbYahXYzkc3AX5`) |

Restart `npm run dev` after changing them.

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

## How it's built

- `src/lib/pfwa.ts`: account layouts, PDAs, instruction builders (create, buy, sell, claim, propose, settle, creator fees) and the curve maths. The maths mirrors `programs/pfwa_markets/src/curve.rs` with BigInt and the same rounding, so a quote matches what the program does.
- `src/lib/trades.ts`: reads buys, sells and claims from the program's Anchor events in each transaction's logs.
- `src/lib/wallet.ts`: finds Wallet Standard wallets, builds a v0 transaction with `@solana/kit`, and has the wallet sign and send it.
- `src/pages/`: the market list, market page and create form. Routes are hash routes (`#/market/3`), so `dist/` works from any static host.

Every buy and sell includes a slippage limit: a buy fails if it would get under 99% of the quoted shares, and a sale fails if it would pay under 98% of the quote.
