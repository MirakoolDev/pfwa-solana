import { useState } from "react";
import { explorer } from "../lib/config";
import { short } from "../lib/pfwa";
import type { WalletState } from "../lib/wallet";

export default function WalletButton({ wallet }: { wallet: WalletState }) {
  const [open, setOpen] = useState(false);

  if (wallet.account) {
    return (
      <div className="flex items-center gap-2">
        <a
          href={explorer("address", wallet.account.address)}
          target="_blank"
          rel="noreferrer"
          className="font-mono text-xs border border-line px-2.5 py-1.5 hover:border-muted flex items-center gap-2"
          title={wallet.account.address}
        >
          {wallet.wallet?.icon && <img src={wallet.wallet.icon} alt="" className="w-4 h-4" />}
          {short(wallet.account.address)}
        </a>
        <button onClick={wallet.disconnect} className="text-xs text-muted hover:text-white">Disconnect</button>
      </div>
    );
  }

  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} className="text-sm font-medium bg-accent text-black px-3 py-1.5 hover:brightness-110">
        Connect wallet
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-64 bg-panel border border-line p-2 shadow-xl z-20">
          {wallet.wallets.length === 0 ? (
            <p className="text-xs text-muted p-2 leading-relaxed">
              No Solana wallet found. Install Phantom, Solflare or Backpack (any Wallet Standard wallet works), then reload.
            </p>
          ) : (
            wallet.wallets.map((w) => (
              <button
                key={w.name}
                onClick={() => { setOpen(false); wallet.connect(w); }}
                className="w-full flex items-center gap-3 p-2 text-sm hover:bg-white/5 text-left"
              >
                <img src={w.icon} alt="" className="w-6 h-6" />
                {w.name}
              </button>
            ))
          )}
          {wallet.error && <p className="text-xs text-red-400 p-2">{wallet.error}</p>}
        </div>
      )}
    </div>
  );
}
