import { useEffect, useState } from "react";
import { CLUSTER, HOSTED_APP, PROGRAM_ID, REPO, RPC_PROXIED, RPC_URL, explorer } from "./lib/config";
import { useWallet } from "./lib/wallet";
import WalletButton from "./components/WalletButton";
import { DitherAvatar } from "./components/dither-kit/avatar";
import { HeaderThemeToggle, ThemeToggle, useTheme } from "./components/ui";
import MarketList from "./pages/MarketList";
import MarketPage from "./pages/MarketPage";
import CreateMarket from "./pages/CreateMarket";

// Hash routes, so the build is a static folder that works from any host: #/, #/market/<id>, #/create
function useRoute() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const f = () => { setHash(window.location.hash); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return hash.replace(/^#\/?/, "").split("/");
}

export default function App() {
  const wallet = useWallet();
  const theme = useTheme();
  const [page, arg] = useRoute();
  const publicRpc = RPC_URL.includes("api.mainnet-beta.solana.com") || RPC_URL.includes("api.devnet.solana.com");
  const tab = (on: boolean) =>
    `relative py-2.5 font-heading text-sm transition-colors ${on ? "text-black dark:text-white font-bold after:absolute after:left-0 after:right-0 after:-bottom-px after:h-0.5 after:bg-black dark:after:bg-white" : "text-neutral-500 hover:text-black dark:hover:text-white"}`;

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-black text-black dark:text-white">
      <header className="sticky top-0 z-50 bg-white/80 dark:bg-black/80 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3">
          <a href="#/" className="flex items-center gap-2 select-none group">
            <DitherAvatar name="pfwa" className="w-8 h-8 group-hover:scale-105 transition-transform" />
            <span className="font-heading text-xl font-bold tracking-tight">PFWA</span>
            <span className="font-heading text-xl font-light text-neutral-300 dark:text-neutral-600">·</span>
            <span className="hidden sm:inline font-mono text-[11px] uppercase tracking-widest text-[#9945ff] dark:text-[#14f195]">
              Solana{CLUSTER === "devnet" ? " devnet" : ""}
            </span>
          </a>
          <div className="flex items-center gap-1">
            <HeaderThemeToggle theme={theme} />
            <WalletButton wallet={wallet} />
          </div>
        </div>
        <nav className="flex items-center justify-center gap-6 sm:gap-8 px-4">
          <a href="#/" className={tab(page !== "create")}>Markets</a>
          <a href="#/create" className={tab(page === "create")}>Create</a>
          <a href="#/create" className="my-1.5 px-3 py-1 border border-emerald-500/50 bg-emerald-500/10 font-mono text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-[#00ff87] hover:bg-emerald-500/20">
            Create market
          </a>
        </nav>
      </header>

      <main className="flex-1 w-full">
        {page === "market" && arg ? <MarketPage id={arg} wallet={wallet} /> : page === "create" ? <CreateMarket wallet={wallet} /> : <MarketList />}
      </main>

      <footer className="border-t border-neutral-200 dark:border-neutral-800">
        <div className="max-w-7xl mx-auto px-6 py-6 font-mono text-[11px] text-neutral-500 space-y-1.5 break-all">
          <p>
            Program <a className="underline hover:text-black dark:hover:text-white" href={explorer("address", PROGRAM_ID)} target="_blank" rel="noreferrer">{PROGRAM_ID}</a> on Solana {CLUSTER}
          </p>
          <p>
            RPC {RPC_URL.replace(/\?.*$/, "")}
            {RPC_PROXIED && " via this server's /rpc forwarder"}
            {publicRpc && " (public endpoint, rate-limited: set VITE_SOLANA_RPC_URL for a faster one)"}
          </p>
          <p>
            Open source: <a className="underline hover:text-black dark:hover:text-white" href={REPO} target="_blank" rel="noreferrer">{REPO}</a> · Price data by{" "}
            <a className="underline hover:text-black dark:hover:text-white" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko</a> · Hosted app:{" "}
            <a className="underline hover:text-black dark:hover:text-white" href={HOSTED_APP} target="_blank" rel="noreferrer">{HOSTED_APP}</a>
          </p>
        </div>
      </footer>
      <ThemeToggle theme={theme} />
    </div>
  );
}
