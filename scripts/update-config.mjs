// Builds the admin update_config instruction that changes only the settings named on the command line, keeping every
// other live setting as it is onchain. Writes the instruction as JSON for the admin wallet to sign.
// Usage: node scripts/update-config.mjs <rpc url> <out.json> key=value [key=value ...]
//   e.g. basePrice=23000 doublingShares=7246376811   or   maxPot=150000000000
import anchor from "@coral-xyz/anchor";
import { readFileSync, writeFileSync } from "node:fs";

const [rpc, out, ...pairs] = process.argv.slice(2);
const { AnchorProvider, Program, Wallet, BN, web3 } = anchor;
const { Connection, Keypair, PublicKey } = web3;
const provider = new AnchorProvider(new Connection(rpc, "confirmed"), new Wallet(Keypair.generate()), {});
const idl = JSON.parse(readFileSync("deploy/pfwa_markets.idl.json", "utf8"));
const program = new Program(idl, provider);
const config = PublicKey.findProgramAddressSync([Buffer.from("config")], program.programId)[0];
const c = await program.account.config.fetch(config);
const keys = ["resolver","treasury","creationFee","protocolFeeBps","maxCreatorFeeBps","protocolTreasuryBps","sellTaxBps","sellPotBps","sellProtocolBps","sellCreatorBps","basePrice","doublingShares","maxPot","disputeWindow","disputeBond","resolveTimeout","maxDailyMarkets","relayProgram","relayConfig","relayVault","relayDepositDiscriminator"];
const params = Object.fromEntries(keys.map((k) => [k, c[k]]));
for (const p of pairs) {
  const [k, v] = p.split("=");
  if (!(k in params)) throw new Error(`unknown setting ${k}`);
  const old = params[k];
  params[k] = BN.isBN(old) ? new BN(v) : old instanceof PublicKey ? new PublicKey(v) : Number(v);
  console.log(`${k}: ${old.toString()} -> ${params[k].toString()}`);
}
const ix = await program.methods.updateConfig(params, c.creationPaused).accountsPartial({ config, admin: c.admin }).instruction();
writeFileSync(out, JSON.stringify({ programId: ix.programId.toBase58(), keys: ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })), data: ix.data.toString("base64"), admin: c.admin.toBase58() }, null, 1));
console.log("wrote", out);
process.exit(0);
