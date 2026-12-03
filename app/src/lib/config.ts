// Cluster, RPC and program id. All from env (see .env.example); nothing here is secret.
import { address, createSolanaRpc } from "@solana/kit";

export type Cluster = "mainnet" | "devnet";
export const CLUSTER: Cluster = import.meta.env.VITE_SOLANA_CLUSTER === "devnet" ? "devnet" : "mainnet";
export const RPC_URL =
  import.meta.env.VITE_SOLANA_RPC_URL || (CLUSTER === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");
/** True when calls go through the dev/preview server's /rpc forwarder (public mainnet RPC refuses browser calls). */
export const RPC_PROXIED = __PFWA_RPC_PROXY__;
/** Where the browser actually sends RPC calls. */
const FETCH_URL = RPC_PROXIED ? `${window.location.origin}/rpc` : RPC_URL;
/** Injected by vite.config.ts from VITE_PFWA_PROGRAM_ID or ../deploy. */
export const PROGRAM_ID = address(__PFWA_PROGRAM_ID__);
/** The Wallet Standard chain the wallet signs for. */
export const WALLET_CHAIN = CLUSTER === "mainnet" ? "solana:mainnet" : "solana:devnet";
export const HOSTED_APP = "https://www.pfwa.fun/sol";
export const REPO = "https://github.com/MirakoolDev/pfwa-solana";

export const explorer = (kind: "tx" | "address", id: string) =>
  `https://explorer.solana.com/${kind}/${id}${CLUSTER === "devnet" ? "?cluster=devnet" : ""}`;

let client: ReturnType<typeof createSolanaRpc> | null = null;
export const rpc = () => (client ??= createSolanaRpc(FETCH_URL));

/** POSTs one raw JSON-RPC call (for the methods we read as plain JSON). Retries a rate limit a few times. */
export async function rawRpc<T = unknown>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(FETCH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      continue;
    }
    if (!res.ok)
      throw new Error(
        `Solana RPC ${res.status}` +
          (res.status === 429 ? " (rate limited: set VITE_SOLANA_RPC_URL)" : res.status === 403 ? " (this endpoint refuses browser calls: set VITE_SOLANA_RPC_URL)" : ""),
      );
    const json = await res.json();
    if (json.error) throw new Error(json.error.message ?? "Solana RPC error");
    return json.result as T;
  }
}
