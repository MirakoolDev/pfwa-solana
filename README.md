# PFWA markets on Solana

PFWA's bonding curve prediction markets as one Anchor program. It's the Solana version of PFWA's markets on Robinhood Chain ([pfwa-contracts](https://github.com/MirakoolDev/pfwa-contracts)), redesigned. Live on Solana mainnet and devnet at `12qdJhURJzqZXXPJEJwJzBAe4c5n87jbYahXYzkc3AX5`.

## How it works

- **A market** has 2 to 10 options and holds all its SOL in one program-owned account. Opening one costs the creation fee plus rent.
- **Each option has its own bonding curve.** The creator picks one of three shapes:
  - **Steep:** linear.
  - **Balanced:** square root (the default).
  - **Gentle:** logarithmic.

  All three start at the same price and double at the same point, then flatten differently. Every reserve is computed exactly from the supply (`reserve_at`), so buying in pieces costs the same as buying at once.
- **Positions, not tokens.** A holding is an account per wallet, market and option, because each buy carries its own promise.
- **Promises.** Every buy locks in a minimum payout if its option wins: at least what it cost, plus part of its share of the pot above that.
  - The creator sets how much: Strong (all of it), Balanced (half) or None.
  - After every trade the program checks that the pot covers every option's promises.
- **Buy fees.** A protocol fee, and a creator fee the creator sets (capped by the config, and it can only go down). The protocol's cut is split between the treasury and a $PFWA buyback vault.
- **Sell tax.** Selling before the deadline always pays the sell tax, which is always higher than the buy fees.
  - Most of it goes to the winners' pot; the rest to the protocol and the creator.
  - It rises above the minimum only when paying the seller would leave a promise uncovered. That extra stays in the pot.
- **Payouts.** A winning position gets its promise plus its share of what's left in the pot beyond every promise. Claiming closes the position and returns its rent.
- **Resolution.**
  - The resolver can propose an outcome at any time; the creator once the market has ended. Trading stops.
  - Anyone can dispute within the dispute window by posting a bond, and the admin settles it. The bond comes back if the outcome changes.
  - With no dispute, anyone can settle the market with `settle` after the window.
  - An outcome can be Invalid, which refunds everyone by what they paid in. So does a winning option nobody holds.
  - A market nobody settles in time can be voided by anyone, with the same `settle`.
- **$PFWA buyback.** The resolver sends the buyback vault's SOL through [Relay](https://relay.link) to buy $PFWA on Robinhood Chain. The program builds the deposit itself and only pays Relay accounts named in the config. The exact amount must leave the vault.
- **Limits.** A market's pot can be capped, and the number of markets opened per day too.

## Settings

Everything is set in `initialize` and `update_config`:

- fees and the splits
- the sell tax
- curve values
- creation fee
- dispute window and bond
- timeout
- caps

A market keeps the curve and fees it was opened with. The config refuses a sell tax at or below the buy fees, and splits that don't add up to 100%.

| Setting | Planned value |
| --- | --- |
| Protocol buy fee | 0.5%, half treasury, half $PFWA buyback |
| Creator buy fee | set by the creator, up to 2% |
| Minimum sell tax | 10%: 70% winners' pot, 20% protocol, 10% creator |
| Curve | price doubles once a side holds 0.25 SOL |
| Creation fee | 0.02 SOL |
| Dispute bond | 1 SOL |
| Pot cap per market | 150 SOL until audited |

## Code

- `programs/pfwa_markets/src/curve.rs`: the maths (curves, fees, promises, the sell split, payouts), with no Solana types, and its unit tests, including a randomised check that no market ever promises more than its pot.
- `programs/pfwa_markets/src/lib.rs`: accounts, instructions and events.
- `tests/pfwa_markets.ts`: the full lifecycle on a local validator. It covers fees, an early sell, the pot cap, a dispute, claims, creator fees, a timed-out void, an Invalid outcome and the buyback guard.

## Run the app yourself

`app/` is a small open-source web app for these markets (Vite + React). It reads everything onchain from your browser, with no backend and no keys. You can list markets, buy, sell and claim with any Solana wallet, see recent trades and create a market.

```
cd app
npm install
npm run dev
```

It opens on mainnet by default. Set `VITE_SOLANA_CLUSTER=devnet` to try it with test SOL. [app/README.md](app/README.md) covers the settings, using your own RPC URL, and devnet. The hosted version, which adds oracle data and automatic settlement, is at https://www.pfwa.fun/sol.

## Build and test

CI (`.github/workflows/test.yml`) installs Solana 3.1 and Anchor 0.31.1. It runs the maths tests (`cargo test`), then `anchor test`, which builds the program and runs the end-to-end test on a local validator. Locally on Linux/WSL:

```
anchor keys sync && anchor test
```
