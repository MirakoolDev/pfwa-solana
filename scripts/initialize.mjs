// Sets the program up right after a deploy, while the deployer still controls program updates:
// initialize with the settings file, then hand the admin role to the settings' admin.
// Usage: node scripts/initialize.mjs <rpc url> <deployer keypair file> <settings file>   (RESOLVER_ADDRESS in the env)
import anchor from "@coral-xyz/anchor";
import { readFileSync } from "node:fs";

const [rpc, keyFile, settingsFile] = process.argv.slice(2);
const { AnchorProvider, Program, Wallet, BN, web3 } = anchor;
const { Connection, Keypair, PublicKey } = web3;

const s = JSON.parse(readFileSync(settingsFile, "utf8"));
const resolver = process.env.RESOLVER_ADDRESS;
if (!resolver) throw new Error("RESOLVER_ADDRESS is not set");
const deployer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyFile, "utf8"))));
const provider = new AnchorProvider(new Connection(rpc, "confirmed"), new Wallet(deployer), { commitment: "confirmed" });
const idl = JSON.parse(readFileSync("target/idl/pfwa_markets.json", "utf8"));
const program = new Program(idl, provider);
const id = program.programId;

const pda = (seed) => PublicKey.findProgramAddressSync([Buffer.from(seed)], id)[0];
const config = pda("config");
const programData = PublicKey.findProgramAddressSync([id.toBuffer()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0];

const params = {
  resolver: new PublicKey(resolver),
  treasury: new PublicKey(s.treasury),
  creationFee: new BN(s.creationFee),
  protocolFeeBps: s.protocolFeeBps,
  maxCreatorFeeBps: s.maxCreatorFeeBps,
  protocolTreasuryBps: s.protocolTreasuryBps,
  sellTaxBps: s.sellTaxBps,
  sellPotBps: s.sellPotBps,
  sellProtocolBps: s.sellProtocolBps,
  sellCreatorBps: s.sellCreatorBps,
  basePrice: new BN(s.basePrice),
  doublingShares: new BN(s.doublingShares),
  maxPot: new BN(s.maxPot),
  disputeWindow: new BN(s.disputeWindow),
  disputeBond: new BN(s.disputeBond),
  resolveTimeout: new BN(s.resolveTimeout),
  maxDailyMarkets: s.maxDailyMarkets,
  relayProgram: new PublicKey(s.relayProgram),
  relayConfig: new PublicKey(s.relayConfig),
  relayVault: new PublicKey(s.relayVault),
  relayDepositDiscriminator: s.relayDepositDiscriminator,
};

if (await provider.connection.getAccountInfo(config)) {
  console.log("Already initialized; leaving the settings as they are.");
} else {
  const sig = await program.methods
    .initialize(params)
    .accountsPartial({ config, buybackVault: pda("buyback"), admin: deployer.publicKey, program: id, programData })
    .rpc();
  console.log("initialize", sig);
}

const c = await program.account.config.fetch(config);
if (c.admin.equals(deployer.publicKey) && s.admin !== deployer.publicKey.toBase58()) {
  const none = Object.fromEntries(
    ["resolver", "treasury", "creationFee", "protocolFeeBps", "maxCreatorFeeBps", "protocolTreasuryBps", "sellTaxBps", "sellPotBps", "sellProtocolBps", "sellCreatorBps", "basePrice", "doublingShares", "maxPot", "disputeWindow", "disputeBond", "resolveTimeout", "maxDailyMarkets", "creationPaused", "relayProgram", "relayConfig", "relayVault", "relayDepositDiscriminator"].map((k) => [k, null]),
  );
  const sig = await program.methods.updateConfig({ ...none, newAdmin: new PublicKey(s.admin) }).accountsPartial({ config, admin: deployer.publicKey }).rpc();
  console.log("admin handed to", s.admin, sig);
}
console.log("program", id.toBase58(), "config", config.toBase58(), "admin", (await program.account.config.fetch(config)).admin.toBase58());
