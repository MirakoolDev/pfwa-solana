// End-to-end test on a local validator (`anchor test`): open a market, trade both sides, sell early, propose,
// dispute, settle, claim, pay the creator, void a market nobody settled, and check the limits.
import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";
import { PfwaMarkets } from "../target/types/pfwa_markets";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SOL = LAMPORTS_PER_SOL;
// The test wallet pays every transaction fee, so other wallets' balances change only by what the program moves.
const BALANCED = 1;
const INVALID = 255;

describe("pfwa_markets", () => {
  const env = anchor.AnchorProvider.env();
  const provider = new anchor.AnchorProvider(env.connection, env.wallet, { commitment: "confirmed", preflightCommitment: "confirmed" });
  anchor.setProvider(provider);
  const program = anchor.workspace.PfwaMarkets as Program<PfwaMarkets>;
  const conn = provider.connection;
  const admin = provider.wallet as anchor.Wallet;

  const resolver = Keypair.generate();
  const treasury = Keypair.generate();
  const alice = Keypair.generate();
  const bob = Keypair.generate();

  const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, program.programId)[0];
  const config = pda(Buffer.from("config"));
  const vault = pda(Buffer.from("buyback"));
  const programData = PublicKey.findProgramAddressSync([program.programId.toBuffer()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0];
  const marketPda = (id: number) => pda(Buffer.from("market"), new BN(id).toArrayLike(Buffer, "le", 8));
  const positionPda = (market: PublicKey, owner: PublicKey, option: number) =>
    pda(Buffer.from("position"), market.toBuffer(), owner.toBuffer(), Buffer.from([option]));

  // Test settings: the planned launch fees, with short windows so the test runs in seconds.
  const params = {
    resolver: resolver.publicKey,
    treasury: treasury.publicKey,
    creationFee: new BN(0.02 * SOL),
    protocolFeeBps: 50,
    maxCreatorFeeBps: 200,
    protocolTreasuryBps: 5000,
    sellTaxBps: 1000,
    sellPotBps: 7000,
    sellProtocolBps: 2000,
    sellCreatorBps: 1000,
    basePrice: new BN(1000),
    doublingShares: new BN("166666666666"),
    maxPot: new BN(10 * SOL),
    disputeWindow: new BN(10),
    disputeBond: new BN(1 * SOL),
    resolveTimeout: new BN(4),
    maxDailyMarkets: 100,
    relayProgram: Keypair.generate().publicKey,
    relayConfig: Keypair.generate().publicKey,
    relayVault: Keypair.generate().publicKey,
    relayDepositDiscriminator: [0x0d, 0x9e, 0x0d, 0xdf, 0x5f, 0xd5, 0x1c, 0x06],
  };
  const update = (u: Record<string, unknown>) =>
    program.methods.updateConfig({ ...params, ...u } as any, false).accountsPartial({ config, admin: admin.publicKey }).rpc();

  const airdrop = async (to: PublicKey, sol: number) => {
    const sig = await conn.requestAirdrop(to, sol * SOL);
    await conn.confirmTransaction(sig, "confirmed");
  };
  const bal = (k: PublicKey) => conn.getBalance(k, "confirmed");
  const chainTime = async () => (await conn.getBlockTime(await conn.getSlot("confirmed"))) ?? 0;
  const waitUntil = async (t: number) => {
    while ((await chainTime()) < t) await sleep(500);
  };
  const fails = async (p: Promise<unknown>, code: string) => {
    try {
      await p;
    } catch (e: any) {
      expect(String(e?.error?.errorCode?.code ?? e)).to.contain(code);
      return;
    }
    throw new Error(`expected ${code}`);
  };

  const create = async (expiresIn: number, promiseBps = 10_000) => {
    const id = (await program.account.config.fetch(config)).marketCount.toNumber();
    const market = marketPda(id);
    const expirationTime = (await chainTime()) + expiresIn;
    await program.methods
      .createMarket({ name: `Test market ${id}`, optionNames: ["Yes", "No"], expirationTime: new BN(expirationTime), marketType: 0, curve: BALANCED, creatorFeeBps: 100, promiseBps, protocol: false })
      .accountsPartial({ config, market, creator: admin.publicKey, treasury: treasury.publicKey, buybackVault: vault })
      .rpc();
    return { market, expirationTime };
  };
  const buyIn = (market: PublicKey, who: Keypair, option: number, lamports: number) =>
    program.methods
      .buy(option, new BN(lamports), new BN(1), true)
      .accountsPartial({ config, market, position: positionPda(market, who.publicKey, option), buyer: who.publicKey, treasury: treasury.publicKey, buybackVault: vault })
      .signers([who])
      .rpc();
  const claim = (market: PublicKey, who: Keypair, option: number) =>
    program.methods
      .claim(option)
      .accountsPartial({ market, position: positionPda(market, who.publicKey, option), owner: who.publicKey })
      .signers([who])
      .rpc();
  const voidLate = (market: PublicKey) =>
    program.methods
      .settle(0)
      .accountsPartial({ config, market, signer: alice.publicKey, disputer: alice.publicKey, treasury: treasury.publicKey })
      .signers([alice])
      .rpc();

  before(async () => {
    await Promise.all([airdrop(resolver.publicKey, 2), airdrop(treasury.publicKey, 1), airdrop(alice.publicKey, 20), airdrop(bob.publicKey, 20)]);
  });

  it("only the upgrade authority can initialize; it refuses a sell tax at or below the buy fees", async () => {
    const init = (who: PublicKey) =>
      program.methods.initialize(params, admin.publicKey).accountsPartial({ config, buybackVault: vault, authority: who, program: program.programId, programData });
    await fails(init(alice.publicKey).signers([alice]).rpc(), "NotUpgradeAuthority");
    await init(admin.publicKey).rpc();
    const c = await program.account.config.fetch(config);
    expect(c.admin.toBase58()).to.eq(admin.publicKey.toBase58());
    expect(c.sellTaxBps).to.eq(1000);
    await fails(update({ sellTaxBps: 250 }), "SellTaxTooLow");
    await fails(update({ sellPotBps: 6000 }), "BadSplit");
  });

  let m0: PublicKey;

  it("charges the creation fee, half to the treasury and half to the buyback vault", async () => {
    const [t0, v0] = [await bal(treasury.publicKey), await bal(vault)];
    ({ market: m0 } = await create(60));
    expect((await bal(treasury.publicKey)) - t0).to.eq(0.01 * SOL);
    expect((await bal(vault)) - v0).to.eq(0.01 * SOL);
  });

  it("buys lock in a promise of at least the cost, and the fees split as set", async () => {
    const [t0, v0] = [await bal(treasury.publicKey), await bal(vault)];
    const sig = await buyIn(m0, alice, 0, 1 * SOL);
    const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    console.log("      compute used by a 1 SOL buy:", tx?.meta?.computeUnitsConsumed, "of 200000");
    await buyIn(m0, bob, 1, 1 * SOL);
    const m = await program.account.market.fetch(m0);
    const a = await program.account.position.fetch(positionPda(m0, alice.publicKey, 0));
    const b = await program.account.position.fetch(positionPda(m0, bob.publicKey, 1));
    expect(a.promise.gte(a.cost)).to.eq(true);
    expect(b.promise.gte(b.cost)).to.eq(true);
    const pot = m.reserves[0].add(m.reserves[1]).add(m.bonusPot);
    expect(m.promised[0].lte(pot) && m.promised[1].lte(pot)).to.eq(true);
    // 0.5% protocol fee on each buy's curve cost, split between treasury and vault; the 1% creator fee stays in the market.
    const protocol = Math.floor((a.cost.toNumber() * 50) / 10_000) + Math.floor((b.cost.toNumber() * 50) / 10_000);
    const toTreasury = (await bal(treasury.publicKey)) - t0;
    const toVault = (await bal(vault)) - v0;
    expect(toTreasury + toVault).to.eq(protocol);
    expect(Math.abs(toTreasury - toVault)).to.be.lte(2);
    expect(m.creatorFeesOwed.toNumber()).to.be.greaterThan(0);
  });

  it("an early sell pays at least the 10% sell tax, and most of it stays in the pot", async () => {
    const pos = positionPda(m0, bob.publicKey, 1);
    const before = await program.account.position.fetch(pos);
    const m1 = await program.account.market.fetch(m0);
    const b0 = await bal(bob.publicKey);
    await program.methods
      .sell(1, before.shares.divn(2), new BN(0))
      .accountsPartial({ config, market: m0, position: pos, seller: bob.publicKey, treasury: treasury.publicKey, buybackVault: vault })
      .signers([bob])
      .rpc();
    const m2 = await program.account.market.fetch(m0);
    const value = m1.reserves[1].sub(m2.reserves[1]).toNumber();
    const got = (await bal(bob.publicKey)) - b0;
    expect(got).to.be.lte(Math.floor(value * 0.9) + 1);
    expect(m2.bonusPot.toNumber()).to.be.gte(Math.floor(value * 0.07) - 1);
    const pot = m2.reserves[0].add(m2.reserves[1]).add(m2.bonusPot);
    expect(m2.promised[0].lte(pot) && m2.promised[1].lte(pot)).to.eq(true);
  });

  it("caps a market's pot", async () => {
    await update({ maxPot: new BN(2.5 * SOL) });
    await fails(buyIn(m0, alice, 0, 2 * SOL), "MarketFull");
    await update({ maxPot: new BN(10 * SOL) });
  });

  it("only the resolver or admin can propose before the end, and trading stops once proposed", async () => {
    await fails(program.methods.propose(0).accountsPartial({ config, market: m0, signer: alice.publicKey }).signers([alice]).rpc(), "NotResolver");
    await program.methods.propose(1).accountsPartial({ config, market: m0, signer: resolver.publicKey }).signers([resolver]).rpc();
    await fails(buyIn(m0, alice, 0, 0.1 * SOL), "NotOpen");
  });

  it("only the admin settles a dispute, and a dispute that changes the outcome gets its bond back", async () => {
    await program.methods.dispute().accountsPartial({ config, market: m0, disputer: alice.publicKey }).signers([alice]).rpc();
    const settle = (signer: Keypair | null) =>
      program.methods
        .settle(0)
        .accountsPartial({ config, market: m0, signer: signer ? signer.publicKey : admin.publicKey, disputer: alice.publicKey, treasury: treasury.publicKey })
        .signers(signer ? [signer] : [])
        .rpc();
    await fails(settle(bob), "NotTimedOut"); // only the admin can pick the outcome of a dispute
    const a0 = await bal(alice.publicKey);
    await settle(null);
    expect((await bal(alice.publicKey)) - a0).to.eq(1 * SOL);
    const m = await program.account.market.fetch(m0);
    expect(m.status).to.eq(3);
    expect(m.winningOption).to.eq(0);
  });

  it("the winner gets at least their promise, and the whole pot is paid out", async () => {
    const a = await program.account.position.fetch(positionPda(m0, alice.publicKey, 0));
    const a0 = await bal(alice.publicKey);
    await claim(m0, alice, 0);
    expect((await bal(alice.publicKey)) - a0).to.be.gte(a.promise.toNumber());
    expect(await conn.getAccountInfo(positionPda(m0, alice.publicKey, 0), "confirmed")).to.eq(null);
    await claim(m0, bob, 1); // a losing position just closes
    expect((await program.account.market.fetch(m0)).payoutLeft.toNumber()).to.be.lte(1);
  });

  it("creator fees go to the creator", async () => {
    const owed = (await program.account.market.fetch(m0)).creatorFeesOwed.toNumber();
    expect(owed).to.be.greaterThan(0);
    const m0Before = await bal(m0);
    await program.methods.claimCreatorFees().accountsPartial({ market: m0, feeRecipient: admin.publicKey }).rpc();
    expect(m0Before - (await bal(m0))).to.eq(owed);
    expect((await program.account.market.fetch(m0)).creatorFeesOwed.toNumber()).to.eq(0);
  });

  it("a market nobody settles is voided after the timeout and refunds by what each paid", async () => {
    const { market, expirationTime } = await create(4, 5000);
    await buyIn(market, alice, 0, 0.5 * SOL);
    await buyIn(market, bob, 1, 1.5 * SOL);
    await fails(voidLate(market), "NotTimedOut");
    await waitUntil(expirationTime + params.resolveTimeout.toNumber() + 1);
    await voidLate(market);
    const a = await program.account.position.fetch(positionPda(market, alice.publicKey, 0));
    const b = await program.account.position.fetch(positionPda(market, bob.publicKey, 1));
    const [a0, b0] = [await bal(alice.publicKey), await bal(bob.publicKey)];
    await claim(market, alice, 0);
    await claim(market, bob, 1);
    // Each gets back what they paid into the curve, plus the position's rent.
    expect(Math.abs((await bal(alice.publicKey)) - a0 - a.cost.toNumber())).to.be.lt(0.01 * SOL);
    expect(Math.abs((await bal(bob.publicKey)) - b0 - b.cost.toNumber())).to.be.lt(0.01 * SOL);
    expect((await program.account.market.fetch(market)).status).to.eq(4);
  });

  it("the creator can propose once the market has ended, and it finalizes after the dispute window", async () => {
    const { market, expirationTime } = await create(4);
    await buyIn(market, alice, 0, 0.2 * SOL);
    await waitUntil(expirationTime + 1);
    await program.methods.propose(0).accountsPartial({ config, market, signer: admin.publicKey }).rpc();
    await fails(program.methods.settle(0).accountsPartial({ config, market, signer: admin.publicKey, disputer: admin.publicKey, treasury: treasury.publicKey }).rpc(), "DisputeWindowOpen");
    const m = await program.account.market.fetch(market);
    await waitUntil(m.proposedAt.toNumber() + params.disputeWindow.toNumber() + 1);
    await program.methods.settle(0).accountsPartial({ config, market, signer: admin.publicKey, disputer: admin.publicKey, treasury: treasury.publicKey }).rpc();
    expect((await program.account.market.fetch(market)).status).to.eq(3);
    await claim(market, alice, 0);
  });

  it("an invalid outcome refunds everyone", async () => {
    const { market } = await create(60);
    await buyIn(market, alice, 0, 0.3 * SOL);
    await program.methods.propose(INVALID).accountsPartial({ config, market, signer: resolver.publicKey }).signers([resolver]).rpc();
    const m = await program.account.market.fetch(market);
    await waitUntil(m.proposedAt.toNumber() + params.disputeWindow.toNumber() + 1);
    await program.methods.settle(0).accountsPartial({ config, market, signer: admin.publicKey, disputer: admin.publicKey, treasury: treasury.publicKey }).rpc();
    expect((await program.account.market.fetch(market)).status).to.eq(4);
    await claim(market, alice, 0);
  });

  it("buyback only sends to Relay's accounts from the config", async () => {
    await fails(
      program.methods
        .buyback(new BN(1000), Array(32).fill(1))
        .accountsPartial({ config, buybackVault: vault, signer: resolver.publicKey, relayProgram: SystemProgram.programId, relayConfig: params.relayConfig, relayVault: params.relayVault })
        .signers([resolver])
        .rpc(),
      "WrongRelay",
    );
  });

  it("hands the admin role over in two steps, and the admin can cancel", async () => {
    const pending = PublicKey.findProgramAddressSync([Buffer.from("pending_admin")], program.programId)[0];
    const propose = (by: Keypair | null, to: PublicKey) =>
      program.methods.proposeAdmin(to).accountsPartial({ config, pending, admin: by ? by.publicKey : admin.publicKey }).signers(by ? [by] : []).rpc();
    const accept = (by: Keypair | null) =>
      program.methods.acceptAdmin().accountsPartial({ config, pending, signer: by ? by.publicKey : admin.publicKey }).signers(by ? [by] : []).rpc();
    const adminNow = async () => (await program.account.config.fetch(config)).admin.toBase58();
    await fails(propose(alice, bob.publicKey), "NotAdmin");
    await propose(null, bob.publicKey);
    expect(await adminNow()).to.eq(admin.publicKey.toBase58());
    await fails(accept(alice), "NotAdmin");
    await accept(bob);
    expect(await adminNow()).to.eq(bob.publicKey.toBase58());
    await propose(bob, admin.publicKey);
    await accept(null);
    expect(await adminNow()).to.eq(admin.publicKey.toBase58());
    await propose(null, bob.publicKey);
    await accept(null); // the admin cancels
    expect(await adminNow()).to.eq(admin.publicKey.toBase58());
    expect(await conn.getAccountInfo(pending, "confirmed")).to.eq(null);
  });
});
