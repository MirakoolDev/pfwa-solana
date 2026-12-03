import { useEffect, useState } from "react";
import { CLUSTER, HOSTED_APP, PROGRAM_ID, REPO, RPC_PROXIED, RPC_URL, explorer } from "./lib/config";
import { useWallet } from "./lib/wallet";
import WalletButton from "./components/WalletButton";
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
  const [page, arg] = useRoute();
  const publicRpc = RPC_URL.includes("api.mainnet-beta.solana.com") || RPC_URL.includes("api.devnet.solana.com");

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-line bg-bg/90 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <a href="#/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="w-2.5 h-2.5 rounded-full bg-accent" />
            PFWA <span className="text-muted font-normal">on Solana</span>
            {CLUSTER === "devnet" && <span className="ml-1 text-[11px] font-mono uppercase text-amber-400 border border-amber-400/40 px-1.5 py-0.5">devnet</span>}
          </a>
          <nav className="flex items-center gap-2 sm:gap-4 text-sm">
            <a href="#/" className="text-muted hover:text-white hidden sm:inline">Markets</a>
            <a href="#/create" className="text-muted hover:text-white">Create</a>
            <WalletButton wallet={wallet} />
          </nav>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-8">
        {page === "market" && arg ? <MarketPage id={arg} wallet={wallet} /> : page === "create" ? <CreateMarket wallet={wallet} /> : <MarketList />}
      </main>

      <footer className="border-t border-line">
        <div className="max-w-6xl mx-auto px-4 py-6 text-xs text-muted space-y-1.5 font-mono break-all">
          <p>
            Program <a className="underline hover:text-white" href={explorer("address", PROGRAM_ID)} target="_blank" rel="noreferrer">{PROGRAM_ID}</a> on Solana {CLUSTER}
          </p>
          <p>
            RPC {RPC_URL.replace(/\?.*$/, "")}
            {RPC_PROXIED && " via this server's /rpc forwarder"}
            {publicRpc && " (public endpoint, rate-limited: set VITE_SOLANA_RPC_URL for a faster one)"}
          </p>
          <p>
            Everything here is read onchain from your browser. Source: <a className="underline hover:text-white" href={REPO} target="_blank" rel="noreferrer">{REPO}</a>.
            Hosted app with oracle data and automatic settlement: <a className="underline hover:text-white" href={HOSTED_APP} target="_blank" rel="noreferrer">{HOSTED_APP}</a>
          </p>
        </div>
      </footer>
    </div>
  );
}
