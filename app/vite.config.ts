import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, loadEnv, type Connect, type Plugin } from "vite";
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
    plugins: [react(), tailwindcss(), coingecko(loadEnv(mode, process.cwd(), "COINGECKO_"))],
    define: {
      __PFWA_PROGRAM_ID__: JSON.stringify(programId),
      __PFWA_DEPLOY__: JSON.stringify(deploy),
      __PFWA_RPC_PROXY__: JSON.stringify(useProxy),
    },
    server: { port: 5180, proxy },
    preview: { port: 5180, proxy },
  };
});

// CoinGecko: GET /cg/<path> is forwarded to the CoinGecko API v3 with the key added here on the server, so the key never
// reaches the browser. COINGECKO_API_KEY is a paid key (pro-api.coingecko.com), COINGECKO_DEMO_API_KEY a free Demo key
// (api.coingecko.com). Neither has the VITE_ prefix, so Vite never puts them in the bundle. Only the read-only paths the
// app uses are forwarded, and answers are cached for 30 seconds. With no key, /cg answers 503 and the app runs without
// CoinGecko data.
function coingecko(env: Record<string, string>): Plugin {
  const pro = env.COINGECKO_API_KEY?.trim();
  const demo = env.COINGECKO_DEMO_API_KEY?.trim();
  const base = pro ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  const header = pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key";
  const allowed = /^\/(search|search\/trending|coins\/markets|coins\/[a-z0-9-]+\/market_chart\/range|coins\/[a-z0-9-]+\/contract\/[A-Za-z0-9]+|onchain\/networks\/[a-z0-9-]+\/tokens\/[A-Za-z0-9]+)(\?|$)/;
  const cache = new Map<string, { at: number; status: number; body: string }>();

  const handle: Connect.NextHandleFunction = async (req, res, next) => {
    // pfwa.fun's public setups for markets made there (GET /api/sol/oracle?ids=...). It sends no CORS headers, so the
    // browser reads it through here.
    if (req.url && /^\/pfwa\/api\/sol\/oracle\?ids=[0-9,]{1,200}$/.test(req.url)) {
      try {
        const r = await fetch("https://www.pfwa.fun" + req.url.slice(5), { headers: { accept: "application/json" } });
        res.statusCode = r.status;
        res.setHeader("content-type", "application/json");
        return res.end(await r.text());
      } catch (e) {
        res.statusCode = 502;
        return res.end(JSON.stringify({ error: `pfwa.fun unreachable: ${(e as Error).message}` }));
      }
    }
    if (!req.url?.startsWith("/cg/")) return next();
    const path = req.url.slice(3);
    const send = (status: number, body: string) => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(body);
    };
    if (req.method !== "GET" || !allowed.test(path)) return send(404, JSON.stringify({ error: "Not a CoinGecko path this app uses" }));
    if (!pro && !demo) return send(503, JSON.stringify({ error: "No CoinGecko key: set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY in app/.env.local" }));
    const hit = cache.get(path);
    if (hit && Date.now() - hit.at < 30_000) return send(hit.status, hit.body);
    try {
      const r = await fetch(base + path, { headers: { accept: "application/json", [header]: (pro || demo)! } });
      const body = await r.text();
      if (r.ok) cache.set(path, { at: Date.now(), status: r.status, body });
      send(r.status, body);
    } catch (e) {
      send(502, JSON.stringify({ error: `CoinGecko unreachable: ${(e as Error).message}` }));
    }
  };

  return {
    name: "pfwa-coingecko",
    configureServer: (server) => { server.middlewares.use(handle); },
    configurePreviewServer: (server) => { server.middlewares.use(handle); },
  };
}
