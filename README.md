# PFWA markets on Solana

PFWA's bonding curve prediction markets as one Anchor program, ported from `PFWAMarketFactory` + `BondingCurveToken` on Robinhood Chain ([pfwa-contracts](https://github.com/MirakoolDev/pfwa-contracts)). Not deployed.

## How it works

- **A market** is an account owned by the program, and it holds the market's SOL. Opening one costs the creation fee (to the treasury) plus rent for the account.
- **Each option** is an SPL token mint with 6 decimals. The market account is the mint authority, created by `init_option` after `create_market`.
- **Pricing.** Every option has its own linear curve, the same one as on Robinhood Chain: price = `base + slope × supply`, in lamports per share.
  - `buy` takes an exact number of shares and a maximum to pay.
  - `buy_exact_in` spends a fixed amount of SOL, for pay-from-any-chain.
  - `sell` burns shares for SOL, with a minimum to receive.
- **Fees** are per mille on every buy: one to the creator, one to the platform.
  - Selling before expiration costs a penalty. Half goes to the treasury, half to the winners' pot.
  - Selling after the grace period pays the normal fees.
  - A market's fee can only be lowered.
- **Resolution.** Trading stops at expiration for the grace period.
  - The creator, the admin, or the relayer (on protocol markets, or on any market after the grace period) picks the winner.
  - Every option's reserve plus the pot is paid to the winning option's holders at one fixed price per share (`claim_winnings`).
  - If nobody holds the winner, the pool goes to the treasury.

## Differences from the Robinhood Chain version

- **Creator fees** build up in the market, and `claim_creator_fees` (anyone can call it) sends them to the creator. A closed creator wallet can't block trades.
- **The creation fee** goes to the treasury. There's no $PFWA buyback on Solana yet.
- **Caps.** Fees are capped at 5% per side and the early-sell penalty at 25%. Every trade has a slippage limit.

## Settings still to decide

Base price, slope, fees, creation fee, grace period and the daily market cap are all set in `initialize` / `update_config`. The tests use example values (600 lamports base, 600 slope, 1.5% each side, 10% early-sell penalty, 0.01 SOL to create).

## Build and test

CI (`.github/workflows/test.yml`) installs Solana 3.1 and Anchor 0.31.1. It runs the curve maths tests (`cargo test`) and then `anchor test`, which builds the program and runs `tests/pfwa_markets.ts` on a local validator. Locally on Linux/WSL:

```
anchor keys sync && anchor test
```
