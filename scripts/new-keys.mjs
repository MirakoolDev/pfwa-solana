// Makes the three keys the deploy needs and stores them as GitHub secrets, without printing them.
//   deployer: pays for the deploy (fund it with SOL), and hands control to the admin afterwards
//   program:  fixes the program's address
//   resolver: the bot that proposes outcomes and runs the buyback (its key also goes in the website's server settings)
// Run from the repo root: node scripts/new-keys.mjs
// The keys are saved in keys/ (ignored by git). Keep a backup of keys/program.json and keys/resolver.json somewhere safe.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const REPO = "MirakoolDev/pfwa-solana";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const base58 = (bytes) => {
  let n = BigInt("0x" + Buffer.from(bytes).toString("hex"));
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
};
const b64url = (s) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

mkdirSync("keys", { recursive: true });
for (const name of ["deployer", "program", "resolver"]) {
  const file = `keys/${name}.json`;
  if (existsSync(file)) {
    console.log(`${file} already exists, keeping it`);
    continue;
  }
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  const secret = Buffer.concat([b64url(jwk.d), b64url(jwk.x)]); // Solana keypair format: 32-byte seed + 32-byte public key
  writeFileSync(file, JSON.stringify([...secret]), { mode: 0o600 });
}

// Secrets go to gh on stdin, so they never appear on a command line or on screen.
const pub = (name) => base58(Uint8Array.from(JSON.parse(readFileSync(`keys/${name}.json`, "utf8")).slice(32)));
for (const [name, secret] of [["deployer", "DEPLOYER_KEYPAIR"], ["program", "PROGRAM_KEYPAIR"]]) {
  execFileSync("gh", ["secret", "set", secret, "-R", REPO], { input: readFileSync(`keys/${name}.json`), stdio: ["pipe", "inherit", "inherit"] });
}
execFileSync("gh", ["variable", "set", "RESOLVER_ADDRESS", "-R", REPO, "--body", pub("resolver")], { stdio: "inherit" });


