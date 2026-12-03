import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The program id and its config come from the repo's own deploy files, read here at build time so the app
// doesn't bundle the whole IDL: VITE_PFWA_PROGRAM_ID if set, else `programId` in deploy/<cluster>.json if it has one,
// else the address in deploy/pfwa_markets.idl.json.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const cluster = env.VITE_SOLANA_CLUSTER === "devnet" ? "devnet" : "mainnet";
  const deployDir = resolve(__dirname, "../deploy");
  const read = (f: string) => {
    const p = resolve(deployDir, f);
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
  };
  const deploy = read(`${cluster}.json`);
  const idl = read("pfwa_markets.idl.json");
  const programId = env.VITE_PFWA_PROGRAM_ID || deploy.programId || idl.address;
  if (!programId) throw new Error("No program id: set VITE_PFWA_PROGRAM_ID or keep ../deploy/pfwa_markets.idl.json");

  // Solana's public mainnet endpoint answers 403 to any request a browser sends (it has an Origin header), so with
  // no RPC URL set on mainnet, the dev and preview servers forward the app's calls to it at /rpc, without the Origin.
  // Devnet's public endpoint and providers like Helius accept browser calls directly.
  const rpcUrl = env.VITE_SOLANA_RPC_URL || (cluster === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");
  const useProxy = !env.VITE_SOLANA_RPC_URL && cluster === "mainnet";
  const target = new URL(rpcUrl);
  const proxy = {
    "/rpc": {
      target: target.origin,
      changeOrigin: true,
      rewrite: () => target.pathname + target.search,
      configure: (p: { on: (e: "proxyReq", f: (req: { removeHeader: (h: string) => void }) => void) => void }) =>
        p.on("proxyReq", (req) => { req.removeHeader("origin"); req.removeHeader("referer"); }),
    },
  };

  return {
    plugins: [react(), tailwindcss()],
    define: {
      __PFWA_PROGRAM_ID__: JSON.stringify(programId),
      __PFWA_DEPLOY__: JSON.stringify(deploy),
      __PFWA_RPC_PROXY__: JSON.stringify(useProxy),
    },
    server: { port: 5180, proxy },
    preview: { port: 5180, proxy },
  };
});
