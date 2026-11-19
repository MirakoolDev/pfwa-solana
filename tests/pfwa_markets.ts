// End-to-end test on a local validator (`anchor test`): open a market, trade both sides, sell early, check the grace
// period, resolve, claim, pay the creator. Mirrors the lifecycle of PFWAMarketFactory on Robinhood Chain.
import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, getAccount, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { expect } from "chai";
import { PfwaMarkets } from "../target/types/pfwa_markets";

const ONE = 1_000_000; // one share in raw units
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("pfwa_markets", () => {
  // Confirm every transaction at "confirmed", the level the checks below read at.
  const env = anchor.AnchorProvider.env();
  const provider = new anchor.AnchorProvider(env.connection, env.wallet, { commitment: "confirmed", preflightCommitment: "confirmed" });
  anchor.setProvider(provider);
  const program = anchor.workspace.PfwaMarkets as Program<PfwaMarkets>;
  const conn = provider.connection;
  const creator = provider.wallet as anchor.Wallet;

  const relayer = Keypair.generate();
  const treasury = Keypair.generate();
  const alice = Keypair.generate();
  const bob = Keypair.generate();

  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], program.programId);
  const marketPda = (id: number) =>
    PublicKey.findProgramAddressSync([Buffer.from("market"), new BN(id).toArrayLike(Buffer, "le", 8)], program.programId)[0];
  const mintPda = (market: PublicKey, i: number) =>
    PublicKey.findProgramAddressSync([Buffer.from("option"), market.toBuffer(), Buffer.from([i])], program.programId)[0];

  // Example settings for the test, not the launch settings.
  const settings = {
    relayer: relayer.publicKey,
    treasury: treasury.publicKey,
    creationFee: new BN(0.01 * LAMPORTS_PER_SOL),
    defaultBasePrice: new BN(600),
    defaultSlope: new BN(600),
    defaultFeePerMille: 15,
    defaultSellFeePerMille: 100,
    postExpirationGrace: new BN(3),
    maxDailyMarkets: 100,
  };

  const market = marketPda(0);
  const yes = mintPda(market, 0);
  const no = mintPda(market, 1);
  let expiration = 0;

  const airdrop = async (to: PublicKey, sol: number) => {
    const sig = await conn.requestAirdrop(to, sol * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
  };
  const bal = (k: PublicKey) => conn.getBalance(k, "confirmed");
  const shares = async (mint: PublicKey, owner: PublicKey) =>
    Number((await getAccount(conn, getAssociatedTokenAddressSync(mint, owner), "confirmed")).amount);

  const buyAccounts = (option: PublicKey, buyer: PublicKey) => ({
    config,
    market,
    optionMint: option,
    buyer,
    buyerShares: getAssociatedTokenAddressSync(option, buyer),
    treasury: treasury.publicKey,
    tokenProgram: TOKEN_PROGRAM_ID,
    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
  });

  before(async () => {
    await Promise.all([airdrop(relayer.publicKey, 2), airdrop(treasury.publicKey, 1), airdrop(alice.publicKey, 10), airdrop(bob.publicKey, 10)]);
  });

  it("initializes", async () => {
    await program.methods.initialize(settings).accountsPartial({ config, admin: creator.publicKey }).rpc();
    const c = await program.account.config.fetch(config);
    expect(c.admin.toBase58()).to.eq(creator.publicKey.toBase58());
    expect(c.defaultFeePerMille).to.eq(15);
  });

  it("opens a market and pays the creation fee to the treasury", async () => {
    const before = await bal(treasury.publicKey);
    expiration = Math.floor(Date.now() / 1000) + 12;
    await program.methods
      .createMarket("PONS or STONK: higher market cap at expiry?", ["PONS", "STONK"], new BN(expiration), 0)
      .accountsPartial({ config, market, creator: creator.publicKey, treasury: treasury.publicKey })
      .rpc();
    for (const [i, mint] of [yes, no].entries()) {
      await program.methods.initOption(i).accountsPartial({ market, optionMint: mint, payer: creator.publicKey }).rpc();
    }
    expect((await bal(treasury.publicKey)) - before).to.eq(0.01 * LAMPORTS_PER_SOL);
    const m = await program.account.market.fetch(market);
    expect(m.optionNames).to.deep.eq(["PONS", "STONK"]);
    expect(m.optionsReady).to.eq(0b11);
  });

  it("buys exact shares: curve cost into the market, 1.5% to the creator's tab and 1.5% to the treasury", async () => {
    const tBefore = await bal(treasury.publicKey);
    // 100 shares from zero: 600·100 + 600·100²/2 = 3,060,000 lamports; fee 45,900 each side
    await program.methods.buy(0, new BN(100 * ONE), new BN(LAMPORTS_PER_SOL)).accountsPartial(buyAccounts(yes, alice.publicKey)).signers([alice]).rpc();
    expect(await shares(yes, alice.publicKey)).to.eq(100 * ONE);
    const m = await program.account.market.fetch(market);
    expect(m.reserves[0].toNumber()).to.eq(3_060_000);
    expect(m.creatorFeesOwed.toNumber()).to.eq(45_900);
    expect((await bal(treasury.publicKey)) - tBefore).to.eq(45_900);
  });

  it("rejects a buy past the slippage limit", async () => {
    try {
      await program.methods.buy(0, new BN(100 * ONE), new BN(1000)).accountsPartial(buyAccounts(yes, alice.publicKey)).signers([alice]).rpc();
      expect.fail("should fail");
    } catch (e: any) {
      expect(String(e)).to.match(/Slippage/);
    }
  });

  it("buys with a fixed amount of SOL (what pay-from-any-chain uses)", async () => {
    const before = await bal(bob.publicKey);
    await program.methods.buyExactIn(1, new BN(0.05 * LAMPORTS_PER_SOL), new BN(1)).accountsPartial(buyAccounts(no, bob.publicKey)).signers([bob]).rpc();
    const got = await shares(no, bob.publicKey);
    expect(got).to.be.greaterThan(0);
    const spent = before - (await bal(bob.publicKey));
    // Spent at most 0.05 SOL plus the token account's rent and the transaction fee.
    expect(spent).to.be.lessThan(0.05 * LAMPORTS_PER_SOL + 0.003 * LAMPORTS_PER_SOL);
  });

  it("sells early with the 10% penalty: half to the treasury, half to the winners' pot", async () => {
    const m0 = await program.account.market.fetch(market);
    await program.methods.sell(0, new BN(10 * ONE), new BN(0)).accountsPartial({
      config, market, optionMint: yes, seller: alice.publicKey,
      sellerShares: getAssociatedTokenAddressSync(yes, alice.publicKey), treasury: treasury.publicKey, tokenProgram: TOKEN_PROGRAM_ID,
    }).signers([alice]).rpc();
    const m1 = await program.account.market.fetch(market);
    // Selling shares 90→100: 600·10 + 600·(10·90 + 10²/2) = 576,000; penalty 57,600 → 28,800 pot
    expect(m0.reserves[0].toNumber() - m1.reserves[0].toNumber()).to.eq(576_000);
    expect(m1.bonusPot.toNumber()).to.eq(28_800);
  });

  it("blocks trading in the grace period after expiration", async () => {
    // Wait on the chain's clock, not this machine's.
    const chainTime = async () => (await conn.getBlockTime(await conn.getSlot("confirmed"))) ?? 0;
    while ((await chainTime()) < expiration + 1) await sleep(500);
    try {
      await program.methods.buy(0, new BN(ONE), new BN(LAMPORTS_PER_SOL)).accountsPartial(buyAccounts(yes, alice.publicKey)).signers([alice]).rpc();
      expect.fail("should fail");
    } catch (e: any) {
      expect(String(e)).to.match(/GracePeriod/);
    }
  });

  it("only the creator, admin or relayer can resolve", async () => {
    try {
      await program.methods.resolve(0).accountsPartial({ config, market, winningMint: yes, signer: bob.publicKey, treasury: treasury.publicKey }).signers([bob]).rpc();
      expect.fail("should fail");
    } catch (e: any) {
      expect(String(e)).to.match(/NotResolver/);
    }
  });

  it("resolves: every reserve plus the pot goes to the winners at one fixed price", async () => {
    const m0 = await program.account.market.fetch(market);
    const pool = m0.reserves[0].toNumber() + m0.reserves[1].toNumber() + m0.bonusPot.toNumber();
    await program.methods.resolve(0).accountsPartial({ config, market, winningMint: yes, signer: creator.publicKey, treasury: treasury.publicKey }).rpc();
    const m = await program.account.market.fetch(market);
    expect(m.resolved).to.eq(true);
    expect(m.payoutPool.toNumber()).to.eq(pool);

    const before = await bal(alice.publicKey);
    await program.methods.claimWinnings(0).accountsPartial({
      market, optionMint: yes, claimant: alice.publicKey,
      claimantShares: getAssociatedTokenAddressSync(yes, alice.publicKey), tokenProgram: TOKEN_PROGRAM_ID,
    }).signers([alice]).rpc();
    const gained = (await bal(alice.publicKey)) - before;
    // Alice holds every YES share, so she gets the whole pool, less rounding and the transaction fee.
    expect(gained).to.be.greaterThan(pool - 10_000);
    expect(await shares(yes, alice.publicKey)).to.eq(0);
  });

  it("losers can't claim", async () => {
    try {
      await program.methods.claimWinnings(1).accountsPartial({
        market, optionMint: no, claimant: bob.publicKey,
        claimantShares: getAssociatedTokenAddressSync(no, bob.publicKey), tokenProgram: TOKEN_PROGRAM_ID,
      }).signers([bob]).rpc();
      expect.fail("should fail");
    } catch (e: any) {
      expect(String(e)).to.match(/NotWinner/);
    }
  });

  it("anyone can send the creator their fees", async () => {
    const owed = (await program.account.market.fetch(market)).creatorFeesOwed.toNumber();
    const before = await bal(creator.publicKey);
    await program.methods.claimCreatorFees().accountsPartial({ market, feeRecipient: creator.publicKey }).rpc();
    // The creator also paid this transaction's fee here.
    expect((await bal(creator.publicKey)) - before).to.be.greaterThan(owed - 10_000);
    expect((await program.account.market.fetch(market)).creatorFeesOwed.toNumber()).to.eq(0);
  });

  it("fees can only go down", async () => {
    const id = 1;
    const m2 = marketPda(id);
    await program.methods
      .createMarket("Second market", ["YES", "NO"], new BN(Math.floor(Date.now() / 1000) + 3600), 0)
      .accountsPartial({ config, market: m2, creator: creator.publicKey, treasury: treasury.publicKey })
      .rpc();
    await program.methods.setMarketFee(10).accountsPartial({ config, market: m2, signer: creator.publicKey }).rpc();
    try {
      await program.methods.setMarketFee(20).accountsPartial({ config, market: m2, signer: creator.publicKey }).rpc();
      expect.fail("should fail");
    } catch (e: any) {
      expect(String(e)).to.match(/FeeCanOnlyGoDown/);
    }
  });
});
