import { useState } from "react";
import { LogOut, Wallet } from "lucide-react";
import { explorer } from "../lib/config";
import type { WalletState } from "../lib/wallet";

/** The header's wallet button: white "Connect" with the installed wallets, or the connected address. */
export default function WalletButton({ wallet }: { wallet: WalletState }) {
  const [open, setOpen] = useState(false);

  if (wallet.account) {
    const a = wallet.account.address;
    return (
      <div className="flex items-center gap-1">
        <a href={explorer("address", a)} target="_blank" rel="noreferrer" title={a}
          className="flex items-center gap-2 px-3 py-2 border border-neutral-200 dark:border-neutral-800 font-mono text-xs font-bold hover:border-neutral-400 dark:hover:border-neutral-600">
          {wallet.wallet?.icon && <img src={wallet.wallet.icon} alt="" className="w-4 h-4" />}
          {a.slice(0, 4)}…{a.slice(-4)}
        </a>
        <button onClick={wallet.disconnect} aria-label="Disconnect" className="p-2 text-neutral-500 hover:text-black dark:hover:text-white"><LogOut className="w-4 h-4" /></button>
      </div>
    );
  }

  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 px-4 py-2 bg-black text-white dark:bg-white dark:text-black font-heading font-bold text-sm hover:opacity-90">
        <Wallet className="w-4 h-4" /> Connect
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-64 bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 p-2 shadow-xl z-20">
          {wallet.wallets.length === 0 ? (
            <p className="font-mono text-xs text-neutral-500 p-2 leading-relaxed">
              No Solana wallet found. Install Phantom, Solflare or Backpack (any Wallet Standard wallet works), then reload.
            </p>
          ) : (
            wallet.wallets.map((w) => (
              <button key={w.name} onClick={() => { setOpen(false); wallet.connect(w); }}
                className="w-full flex items-center gap-3 p-2 font-heading font-bold text-sm hover:bg-neutral-100 dark:hover:bg-neutral-900 text-left">
                <img src={w.icon} alt="" className="w-6 h-6" />
                {w.name}
              </button>
            ))
          )}
          {wallet.error && <p className="font-mono text-xs text-red-500 p-2">{wallet.error}</p>}
        </div>
      )}
    </div>
  );
}
