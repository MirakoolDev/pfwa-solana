// Any Solana wallet that speaks the Wallet Standard (Phantom, Solflare, Backpack, ...), found without an adapter
// library: wallets announce themselves on window events. The transaction is built here; the wallet signs and sends it.
import { useCallback, useEffect, useState } from "react";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
} from "@solana/kit";
import { rawRpc, rpc, WALLET_CHAIN } from "./config";
import { base58 } from "./pfwa";

export type SolAccount = { address: string; publicKey: Uint8Array; chains: readonly string[] };
export type SolWallet = { name: string; icon: string; chains: readonly string[]; accounts: readonly SolAccount[]; features: Record<string, unknown> };
type ConnectFeature = { connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly SolAccount[] }> };
type SignAndSend = {
  signAndSendTransaction: (...i: { account: SolAccount; chain: string; transaction: Uint8Array }[]) => Promise<{ signature: Uint8Array }[]>;
};
type Disconnect = { disconnect: () => Promise<void> };

// Wallets register once, at load or whenever they inject. Keep every one we hear about.
const registered = new Set<SolWallet>();
const listeners = new Set<() => void>();
const api = {
  register: (...ws: SolWallet[]) => {
    ws.forEach((w) => registered.add(w));
    listeners.forEach((f) => f());
    return () => {};
  },
};
if (typeof window !== "undefined") {
  window.addEventListener("wallet-standard:register-wallet", (e) => (e as CustomEvent<(a: typeof api) => void>).detail?.(api));
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
}
const usable = () =>
  [...registered].filter(
    (w) => w.chains.some((c) => c.startsWith("solana:")) && "standard:connect" in w.features && "solana:signAndSendTransaction" in w.features,
  );

const KEY = "pfwa-solana-app.wallet";

export function useWallet() {
  const [wallets, setWallets] = useState<SolWallet[]>(usable);
  const [wallet, setWallet] = useState<SolWallet | null>(null);
  const [account, setAccount] = useState<SolAccount | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const f = () => setWallets(usable());
    listeners.add(f);
    f();
    return () => { listeners.delete(f); };
  }, []);

  const connect = useCallback(async (w: SolWallet) => {
    setError(null);
    try {
      const { accounts } = await (w.features["standard:connect"] as ConnectFeature).connect();
      const a = accounts[0] ?? w.accounts[0];
      if (!a) throw new Error(`${w.name} didn't share an account`);
      setWallet(w);
      setAccount(a);
      try { localStorage.setItem(KEY, w.name); } catch { /* storage blocked */ }
    } catch (e) {
      setError((e as Error).message || "The wallet didn't connect");
    }
  }, []);

  // Reconnect quietly to the wallet used last time, if it allows it.
  useEffect(() => {
    if (account) return;
    let last: string | null = null;
    try { last = localStorage.getItem(KEY); } catch { /* storage blocked */ }
    const w = last ? wallets.find((x) => x.name === last) : null;
    if (!w) return;
    (w.features["standard:connect"] as ConnectFeature)
      .connect({ silent: true })
      .then(({ accounts }) => { if (accounts[0]) { setWallet(w); setAccount(accounts[0]); } })
      .catch(() => {});
  }, [wallets, account]);

  const disconnect = useCallback(async () => {
    try { await (wallet?.features["standard:disconnect"] as Disconnect | undefined)?.disconnect(); } catch { /* ignore */ }
    try { localStorage.removeItem(KEY); } catch { /* storage blocked */ }
    setWallet(null);
    setAccount(null);
  }, [wallet]);

  return { wallets, wallet, account, owner: account ? (address(account.address) as Address) : null, connect, disconnect, error };
}
export type WalletState = ReturnType<typeof useWallet>;

/** Builds a transaction from `ixs`, has the wallet sign and send it, and waits until it's confirmed. */
export async function sendIxs(wallet: SolWallet, account: SolAccount, ixs: Instruction[]): Promise<string> {
  const payer = createNoopSigner(address(account.address));
  const { value: blockhash } = await rpc().getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const transaction = new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
  const [res] = await (wallet.features["solana:signAndSendTransaction"] as SignAndSend).signAndSendTransaction({
    account,
    chain: WALLET_CHAIN,
    transaction,
  });
  const sig = base58(res.signature);
  for (let i = 0; i < 60; i++) {
    const { value } = await rawRpc<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>("getSignatureStatuses", [[sig]]);
    const s = value[0];
    if (s?.err) throw new Error(`The transaction failed: ${JSON.stringify(s.err)}`);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return sig;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Not confirmed yet. Check ${sig} on the explorer`);
}

/** Program error codes (6000 + the order in the program's error list) as plain text. */
const ERRORS = [
  "Only the admin can do this", "Only the program's upgrade authority can set it up", "Only the market's creator or the admin can do this",
  "You can't resolve this market", "Market creation is paused", "A market needs 2 to 10 options", "Name is empty or too long",
  "Unknown market type", "The deadline is in the past", "Today's market limit is reached", "No such option", "Amount is zero",
  "Trading is paused on this market", "This market has ended", "This market isn't open for trading", "This market has no outcome proposed",
  "This market isn't disputed", "The dispute window has closed", "The dispute window is still open", "This market can't be voided yet",
  "This market isn't settled yet", "That isn't the disputer", "You don't hold that many shares", "The position still holds shares",
  "The price moved past your limit", "This market is full until the program is audited", "Not enough SOL for this",
  "This would leave a promise uncovered", "Fees can only be lowered", "Fee is above the maximum", "The sell tax must be higher than the buy fees",
  "Splits must add up to 100%", "Unknown curve, or a curve with no price", "Promise strength is above 100%", "Dispute window or timeout out of range",
  "Address can't be empty", "That isn't the treasury", "That isn't Relay's account from the config", "The buyback moved the wrong amount", "Number too large",
];

export function errorText(e: unknown): string {
  const msg = (e as Error)?.message ?? String(e);
  if (/reject|denied|cancel/i.test(msg)) return "You cancelled it in your wallet";
  const custom = msg.match(/"Custom":\s*(\d+)/)?.[1];
  const hexCode = msg.match(/custom program error: 0x([0-9a-f]+)/i)?.[1];
  const n = custom ? Number(custom) : hexCode ? parseInt(hexCode, 16) : NaN;
  if (n >= 6000 && ERRORS[n - 6000]) return ERRORS[n - 6000];
  if (/insufficient (funds|lamports)/i.test(msg)) return "Not enough SOL in your wallet for this";
  return msg.length > 200 ? msg.slice(0, 200) + "…" : msg;
}
