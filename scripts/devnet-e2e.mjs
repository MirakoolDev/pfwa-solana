// A real market on devnet, start to finish, with the deployed program.
//   node scripts/devnet-e2e.mjs start    create a market, buy both sides, sell some, propose the outcome
//   node scripts/devnet-e2e.mjs finish   after the dispute window: settle, claim both positions, pay the creator
// Uses keys/deployer.json (creator and first trader) and keys/resolver.json; makes keys/trader.json for a second trader.
// State between the two steps is kept in keys/devnet-e2e.json.
import anchor from "@coral-xyz/anchor";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const { AnchorProvider, Program, Wallet, BN, web3 } = anchor;
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, ComputeBudgetProgram, LAMPORTS_PER_SOL: SOL } = web3;

const RPC = process.env.DEVNET_RPC_URL || "https://api.devnet.solana.com";
const conn = new Connection(RPC, "confirmed");
const load = (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(f, "utf8"))));
const deployer = load("keys/deployer.json");
const resolver = load("keys/resolver.json");
if (!existsSync("keys/trader.json")) writeFileSync("keys/trader.json", JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
const trader = load("keys/trader.json");

const provider = new AnchorProvider(conn, new Wallet(deployer), { commitment: "confirmed" });
const program = new Program(JSON.parse(readFileSync("deploy/pfwa_markets.idl.json", "utf8")), provider);
const id = program.programId;
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, id)[0];
const config = pda(Buffer.from("config"));
const vault = pda(Buffer.from("buyback"));
const marketPda = (n) => pda(Buffer.from("market"), new BN(n).toArrayLike(Buffer, "le", 8));
const positionPda = (m, owner, o) => pda(Buffer.from("position"), m.toBuffer(), owner.toBuffer(), Buffer.from([o]));
const moreCompute = [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })];
const sol = (l) => (Number(l) / SOL).toFixed(6);
const link = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

const cfg = await program.account.config.fetch(config);
const treasury = cfg.treasury;

async function fund(to, lamports) {
  const have = await conn.getBalance(to.publicKey);
  if (have >= lamports) return;
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: to.publicKey, lamports: lamports - have }));
  await provider.sendAndConfirm(tx);
}

const buy = (market, who, option, lamports) =>
  program.methods
    .buy(option, new BN(lamports), new BN(1), true)
    .accountsPartial({ config, market, position: positionPda(market, who.publicKey, option), buyer: who.publicKey, treasury, buybackVault: vault })
    .preInstructions(moreCompute)
    .signers(who === deployer ? [] : [who])
    .rpc();

async function show(market) {
  const m = await program.account.market.fetch(market);
  const pot = m.reserves.slice(0, m.optionCount).reduce((a, b) => a.add(b), m.bonusPot);
  console.log(`  pot ${sol(pot)} SOL (winners' pot ${sol(m.bonusPot)}), promised YES ${sol(m.promised[0])} / NO ${sol(m.promised[1])}, creator fees owed ${sol(m.creatorFeesOwed)}`);
}

const step = process.argv[2];
if (step === "start") {
  await fund(trader, 0.6 * SOL);
  await fund(resolver, 0.05 * SOL);
  const n = cfg.marketCount.toNumber();
  const market = marketPda(n);
  const expires = Math.floor(Date.now() / 1000) + 3600;
  let sig = await program.methods
    .createMarket({ name: "Devnet check: will SOL close above $100 today?", optionNames: ["Yes", "No"], expirationTime: new BN(expires), marketType: 0, curve: 1, creatorFeeBps: 100, promiseBps: 10_000, protocol: false })
    .accountsPartial({ config, market, creator: deployer.publicKey, treasury, buybackVault: vault })
    .rpc();
  console.log(`market #${n} ${market.toBase58()}\n  created ${link(sig)}`);

  sig = await buy(market, deployer, 0, 0.3 * SOL);
  console.log(`  deployer bought YES for 0.3 SOL ${link(sig)}`);
  sig = await buy(market, trader, 1, 0.4 * SOL);
  console.log(`  trader bought NO for 0.4 SOL ${link(sig)}`);
  await show(market);

  const pos = await program.account.position.fetch(positionPda(market, trader.publicKey, 1));
  const before = await conn.getBalance(trader.publicKey);
  sig = await program.methods
    .sell(1, pos.shares.divn(2), new BN(0))
    .accountsPartial({ config, market, position: positionPda(market, trader.publicKey, 1), seller: trader.publicKey, treasury, buybackVault: vault })
    .signers([trader])
    .rpc();
  console.log(`  trader sold half their NO, got ${sol((await conn.getBalance(trader.publicKey)) - before)} SOL (after the fee) ${link(sig)}`);
  await show(market);

  sig = await program.methods.propose(0).accountsPartial({ config, market, signer: resolver.publicKey }).signers([resolver]).rpc();
  const m = await program.account.market.fetch(market);
  const finalizeAt = m.proposedAt.toNumber() + cfg.disputeWindow.toNumber();
  console.log(`  resolver proposed YES ${link(sig)}\n  finalize after ${new Date(finalizeAt * 1000).toISOString()}`);
  writeFileSync("keys/devnet-e2e.json", JSON.stringify({ market: market.toBase58(), finalizeAt }));
} else if (step === "finish") {
  const { market: m58, finalizeAt } = JSON.parse(readFileSync("keys/devnet-e2e.json", "utf8"));
  const market = new PublicKey(m58);
  if (Date.now() / 1000 < finalizeAt) throw new Error(`Too early: the dispute window ends ${new Date(finalizeAt * 1000).toISOString()}`);
  let sig = await program.methods.settle(0).accountsPartial({ config, market, signer: provider.wallet.publicKey, disputer: provider.wallet.publicKey, treasury }).rpc();
  const m = await program.account.market.fetch(market);
  console.log(`finalized: status ${m.status}, winner ${m.winningOption}, pot ${sol(m.finalPot)} SOL ${link(sig)}`);
  const promise = (await program.account.position.fetch(positionPda(market, deployer.publicKey, 0))).promise;
  const before = await conn.getBalance(deployer.publicKey);
  sig = await program.methods.claim(0).accountsPartial({ market, position: positionPda(market, deployer.publicKey, 0), owner: deployer.publicKey }).rpc();
  console.log(`  YES claimed ${sol((await conn.getBalance(deployer.publicKey)) - before)} SOL (promise was ${sol(promise)}, plus position rent, less the fee) ${link(sig)}`);
  sig = await program.methods.claim(1).accountsPartial({ market, position: positionPda(market, trader.publicKey, 1), owner: trader.publicKey }).signers([trader]).rpc();
  console.log(`  NO position closed ${link(sig)}`);
  sig = await program.methods.claimCreatorFees().accountsPartial({ market, feeRecipient: deployer.publicKey }).rpc();
  console.log(`  creator fees paid ${link(sig)}`);
  console.log(`  left in the market for positions: ${sol((await program.account.market.fetch(market)).payoutLeft)} SOL`);
} else {
  console.log("usage: node scripts/devnet-e2e.mjs start|finish");
}
