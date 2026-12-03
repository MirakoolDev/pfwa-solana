import { useEffect, useMemo, useState } from "react";
import { CLUSTER, RPC_URL } from "../lib/config";
import { chances, fetchAllMarkets, fmtSol, pot, question, utc, type SolMarket } from "../lib/pfwa";
import { ChanceBar, StatusBadge, label, panel, pill, statusOf } from "../components/ui";

type Filter = "open" | "ended" | "all";

export default function MarketList() {
  const [markets, setMarkets] = useState<SolMarket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("open");
  const now = Math.floor(Date.now() / 1000);

  useEffect(() => {
    fetchAllMarkets()
      .then(setMarkets)
      .catch((e) => setError((e as Error).message));
  }, []);

  const shown = useMemo(() => {
    if (!markets) return [];
    if (filter === "all") return markets;
    return markets.filter((m) => (statusOf(m, now) === "Open") === (filter === "open"));
  }, [markets, filter, now]);
  const totalPot = markets?.reduce((a, m) => a + pot(m), 0n) ?? 0n;
  const openCount = markets?.filter((m) => statusOf(m, now) === "Open").length ?? 0;

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">Prediction markets, fully onchain</h1>
        <p className="text-muted max-w-2xl leading-relaxed">
          Every market below is read straight from the PFWA program on Solana {CLUSTER}. Pick a side with SOL; each buy raises
          that side's price and locks in a minimum payout if it wins. When the market settles, the winning side splits the pot.
        </p>
        <dl className="grid grid-cols-3 gap-px bg-line border border-line max-w-xl">
          {[
            ["Markets", markets ? String(markets.length) : "…"],
            ["Open now", markets ? String(openCount) : "…"],
            ["SOL in pots", markets ? fmtSol(totalPot, totalPot >= 10n ** 9n ? 2 : 4) : "…"],
          ].map(([k, v]) => (
            <div key={k} className="bg-panel p-3">
              <dt className={label}>{k}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex gap-2">
            {(["open", "ended", "all"] as const).map((f) => (
              <button key={f} className={pill(filter === f)} onClick={() => setFilter(f)}>
                {f === "open" ? "Open" : f === "ended" ? "Ended" : "All"}
              </button>
            ))}
          </div>
          <a href="#/create" className="text-sm underline text-muted hover:text-white">Create a market</a>
        </div>

        {error ? (
          <div className={`${panel} p-5 text-sm space-y-2`}>
            <p className="text-red-400">Couldn't read markets from {RPC_URL.replace(/\?.*$/, "")}: {error}</p>
            <p className="text-muted">The public RPC rate-limits getProgramAccounts. Set VITE_SOLANA_RPC_URL to a free Helius, QuickNode or Triton URL and restart.</p>
          </div>
        ) : !markets ? (
          <p className="text-sm text-muted font-mono">Loading markets from Solana…</p>
        ) : shown.length === 0 ? (
          <p className={`${panel} p-6 text-sm text-muted`}>No {filter === "all" ? "" : filter} markets on {CLUSTER} right now.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {shown.map((m) => (
              <a key={m.address} href={`#/market/${m.id}`} className={`${panel} p-5 flex flex-col gap-4 hover:border-muted transition-colors min-w-0`}>
                <div className="flex items-start justify-between gap-3">
                  <h2 className="font-medium leading-snug break-words min-w-0">{question(m)}</h2>
                  <StatusBadge m={m} now={now} />
                </div>
                <ChanceBar names={m.optionNames} chances={chances(m)} />
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs font-mono text-muted">
                  <span>#{m.id.toString()}</span>
                  <span>Pot {fmtSol(pot(m))} SOL</span>
                  <span>Deadline {utc(m.expirationTime)}</span>
                </div>
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
