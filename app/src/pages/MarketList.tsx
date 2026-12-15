import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { CLUSTER, RPC_URL } from "../lib/config";
import { chances, fetchAllMarkets, fmtSol, pot, question, type SolMarket } from "../lib/pfwa";
import { MarketCard, SOL_LOGO, chip, outcomeColor, statusOf } from "../components/ui";
import { DitherButton } from "../components/dither-kit/button";
import { DitherPlate } from "../components/dither-kit/plate";
import { CoinLogo, PoweredByCoinGecko, RuleLine, useMarketRules, useQuotes } from "../components/coin";
import { AreaChart, Area, ReferenceLine } from "../components/dither-kit";
import { usd, type CoinQuote } from "../lib/coingecko";
import type { MarketRule } from "../lib/coingecko";

type Filter = "open" | "ended" | "all";

export default function MarketList() {
  const [markets, setMarkets] = useState<SolMarket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("open");
  const now = Math.floor(Date.now() / 1000);

  useEffect(() => {
    fetchAllMarkets().then(setMarkets).catch((e) => setError((e as Error).message));
  }, []);

  const rules = useMarketRules(markets);
  const ruleIds = useMemo(() => Object.values(rules).flatMap((r) => r.coinIds), [rules]);
  const { data: live } = useQuotes(ruleIds);

  const shown = useMemo(() => {
    if (!markets) return [];
    if (filter === "all") return markets;
    return markets.filter((m) => (statusOf(m, now) === "Open") === (filter === "open"));
  }, [markets, filter, now]);
  const totalPot = markets?.reduce((a, m) => a + pot(m), 0n) ?? 0n;
  const openCount = markets?.filter((m) => statusOf(m, now) === "Open").length ?? 0;
  const stats: [string, string][] = [
    ["Markets", markets ? String(markets.length) : "…"],
    ["Open now", markets ? String(openCount) : "…"],
    ["SOL in pots", markets ? fmtSol(totalPot, 2) : "…"],
    ["Network fee", "< $0.01"],
  ];

  // The hero's market as plain values (no bigints in props): an open market with a price target, else any open one with a coin.
  const heroPick = useMemo(() => {
    const open = (markets ?? []).filter((m) => statusOf(m, now) === "Open" && rules[m.id.toString()]);
    const m = open.find((x) => rules[x.id.toString()].kind === "above") ?? open[0];
    return m ? { id: m.id.toString(), question: question(m), options: m.optionNames, chances: chances(m) } : null;
  }, [markets, rules, now]);

  const kindOf = (r?: MarketRule) => (!r ? "Market" : r.kind === "highest" ? "VS" : "Target");
  const imagesOf = (r?: MarketRule) => (r ? r.coinIds.map((id) => live[id]?.image).filter((x): x is string => !!x) : []);

  return (
    <div className="bg-neutral-50 dark:bg-[#0a0a0a] p-4 sm:p-6">
      <div className="max-w-7xl mx-auto space-y-12">
        <header className="relative overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black p-6 sm:p-10">
          <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 w-[420px] h-[420px] rounded-full opacity-25 blur-3xl" style={{ background: "radial-gradient(circle, #9945ff, transparent 60%)" }} />
          <div aria-hidden="true" className="pointer-events-none absolute right-24 -bottom-32 w-[360px] h-[360px] rounded-full opacity-20 blur-3xl" style={{ background: "radial-gradient(circle, #14f195, transparent 60%)" }} />
          <div className="relative grid gap-8 lg:grid-cols-[minmax(0,1fr)_400px] items-center">
          <div className="flex flex-col gap-5 max-w-3xl min-w-0">
            <p className="font-mono text-[11px] sm:text-xs uppercase tracking-widest text-neutral-500 flex items-center gap-2">
              <img src={SOL_LOGO} alt="" width={18} height={18} className="rounded-full" />
              Prediction markets on Solana{CLUSTER === "devnet" ? " · devnet" : ""}
            </p>
            <h1 className="font-heading text-4xl sm:text-6xl font-bold text-black dark:text-white tracking-tight leading-[0.95] [text-wrap:balance]">
              Bet on any coin.{" "}
              <span className="bg-gradient-to-r from-[#9945ff] to-[#14f195] bg-clip-text text-transparent">Settled by CoinGecko.</span>
            </h1>
            <p className="text-neutral-600 dark:text-neutral-400 max-w-2xl leading-relaxed">
              Pick any coin CoinGecko lists, set a price target and a deadline, and the market is live on Solana. Everyone picks a side
              with SOL. After the deadline, CoinGecko&apos;s price decides the outcome, and everyone who picked wrong pays the winners.
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="#/create" className="font-mono text-xs uppercase tracking-widest px-4 py-2.5 bg-black text-white dark:bg-white dark:text-black font-bold">Make a market</a>
              <a href="#markets" onClick={(e) => { e.preventDefault(); document.getElementById("markets")?.scrollIntoView({ behavior: "smooth" }); }} className="font-mono text-xs uppercase tracking-widest px-4 py-2.5 border border-neutral-300 dark:border-neutral-700 text-black dark:text-white">See markets</a>
            </div>
          </div>
          <HeroMarket pick={heroPick} rule={heroPick ? rules[heroPick.id] : undefined} live={live} />
          </div>
          <dl className="relative mt-10 grid grid-cols-2 sm:grid-cols-4 gap-px bg-neutral-200 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-800">
            {stats.map(([k, v]) => (
              <div key={k} className="bg-white dark:bg-black p-4">
                <dt className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">{k}</dt>
                <dd className="mt-1 font-heading text-2xl font-bold text-black dark:text-white tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </header>

        <section className="grid gap-4 sm:grid-cols-3">
          {[
            ["1. Pick a coin", "Search any coin CoinGecko lists or pick one that's trending, see its live price and last 7 days, and set a target."],
            ["2. Buy a side with SOL", "Each buy raises that side's price and locks in a minimum payout if it wins. Sell any time before the deadline."],
            ["3. CoinGecko decides", "After the deadline, the market page reads CoinGecko's price at the deadline and shows the outcome. It's proposed onchain in one click."],
          ].map(([title, body]) => (
            <div key={title} className="p-5 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black">
              <h2 className="font-heading font-bold text-black dark:text-white mb-1">{title}</h2>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">{body}</p>
            </div>
          ))}
        </section>

        <section id="markets" className="space-y-4 scroll-mt-28">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <h2 className="font-heading text-2xl font-bold text-black dark:text-white">Markets</h2>
            <div className="flex gap-2">
              {(["open", "ended", "all"] as const).map((f) => (
                <button key={f} className={chip(filter === f)} onClick={() => setFilter(f)}>{f === "open" ? "Live" : f === "ended" ? "Ended" : "All"}</button>
              ))}
            </div>
          </div>

          {error ? (
            <div className="p-5 border border-red-500/30 bg-red-500/5 font-mono text-xs space-y-2">
              <p className="text-red-600 dark:text-red-400">Couldn&apos;t read markets from {RPC_URL.replace(/\?.*$/, "")}: {error}</p>
              <p className="text-neutral-500">The public RPC rate-limits getProgramAccounts. Set VITE_SOLANA_RPC_URL to a free Helius, QuickNode or Triton URL and restart.</p>
            </div>
          ) : !markets ? (
            <p className="font-mono text-xs text-neutral-500 flex items-center gap-2"><Loader2 className="w-3 h-3 animate-spin" /> Loading markets from Solana…</p>
          ) : shown.length === 0 ? (
            <div className="p-8 border border-dashed border-neutral-300 dark:border-neutral-700 text-center space-y-3">
              <p className="font-heading text-lg font-bold text-black dark:text-white">No {filter === "all" ? "" : filter === "open" ? "live " : "ended "}markets.</p>
              <p className="text-sm text-neutral-500">Make one: pick a coin, set a target and a deadline.</p>
              <a href="#/create" className="inline-block font-mono text-xs uppercase tracking-widest px-4 py-2.5 bg-black text-white dark:bg-white dark:text-black font-bold">Make a market</a>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {shown.map((m) => {
                const r = rules[m.id.toString()];
                const ch = chances(m);
                return (
                  <a key={m.address} href={`#/market/${m.id}`} className="block">
                    <MarketCard
                      kind={kindOf(r)}
                      question={question(m)}
                      images={imagesOf(r)}
                      outcomes={m.optionNames.map((label, i) => ({ label, chance: ch[i] }))}
                      m={m}
                      now={now}
                      potSol={fmtSol(pot(m))}
                      extra={r && <RuleLine rule={r} live={live} />}
                    />
                  </a>
                );
              })}
            </div>
          )}
          {ruleIds.length > 0 && <PoweredByCoinGecko />}
        </section>
      </div>
    </div>
  );
}

/**
 * The hero's right side: a live market drawn from CoinGecko, its coin's last 7 days as a dithered chart with the
 * target, and each side's chance. Picks an open market with a price target, else any open market with a coin.
 */
function HeroMarket({ pick, rule, live }: { pick: { id: string; question: string; options: string[]; chances: number[] } | null; rule?: MarketRule; live: Record<string, CoinQuote> }) {
  const q = rule ? live[rule.coinIds[0]] : undefined;
  const target = rule && rule.kind === "above" ? rule.target : undefined;

  // The chart kit draws from zero, which would flatten a coin's line, so plot the price above its 7-day low.
  const { data, base, inRange } = useMemo(() => {
    const pts = q?.sparkline ?? [];
    if (!pts.length) return { data: [], base: 0, inRange: false };
    const lo = Math.min(...pts), hi = Math.max(...pts);
    const pad = (hi - lo) * 0.15 || lo * 0.02;
    const b = lo - pad;
    const step = Math.max(1, Math.floor(pts.length / 84));
    const rows = pts.filter((_, i) => i % step === 0).map((p, i) => ({ i: String(i), Price: p - b }));
    return { data: rows, base: b, inRange: target !== undefined && target <= hi + pad && target >= b };
  }, [q, target]);

  if (!pick || !rule) {
    return <div aria-hidden="true" className="hidden lg:block h-[320px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950" />;
  }
  const ch = pick.chances;
  return (
    <a href={`#/market/${pick.id}`} className="group block border border-neutral-200 dark:border-neutral-800 bg-white/80 dark:bg-neutral-950/80 backdrop-blur-sm hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors">
      <div className="flex items-center justify-between px-4 pt-4">
        <span className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-emerald-700 dark:text-[#00ff87]">
          <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" /> Live on Solana
        </span>
        <span className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">Last 7 days</span>
      </div>
      <div className="flex items-center gap-3 px-4 pt-3">
        {q && <CoinLogo q={q} size={36} />}
        <div className="min-w-0">
          <p className="font-heading font-bold text-sm text-black dark:text-white line-clamp-2">{pick.question}</p>
          {q && (
            <p className="font-mono text-xs text-neutral-500">
              {usd(q.price)}
              {q.change24h != null && <span className={q.change24h >= 0 ? "text-emerald-700 dark:text-[#00ff87]" : "text-rose-400"}> {q.change24h >= 0 ? "+" : ""}{q.change24h.toFixed(1)}%</span>}
              {target !== undefined && <> · target {usd(target)}</>}
            </p>
          )}
        </div>
      </div>
      <div className="h-[170px] px-2 mt-2">
        {data.length > 1 && (
          <AreaChart data={data} config={{ Price: { label: "Price", color: (q?.change24h ?? 0) >= 0 ? "green" : "red" } }} margins={{ left: 4, top: 8, bottom: 4, right: 4 }} bloom="low">
            <Area dataKey="Price" />
            {inRange && target !== undefined && <ReferenceLine y={target - base} label="target" />}
          </AreaChart>
        )}
      </div>
      <div className="grid gap-1 px-4 pb-4 pt-2" style={{ gridTemplateColumns: `repeat(${pick.options.length}, minmax(0, 1fr))` }}>
        {pick.options.map((n, i) => (
          <DitherButton key={n} color={outcomeColor(i)} variant="gradient" className="w-full font-mono uppercase text-[12px] tracking-wide py-2.5 pointer-events-none">
            <DitherPlate className="max-w-full"><span className="truncate">{n}</span>{ch[i] > 0 && <span className="tabular-nums">{Math.round(ch[i])}%</span>}</DitherPlate>
          </DitherButton>
        ))}
      </div>
      <p className="border-t border-neutral-200 dark:border-neutral-800 px-4 py-2.5 font-mono text-[10px] uppercase tracking-widest text-neutral-500 group-hover:text-black dark:group-hover:text-white flex justify-between">
        <span>Open the market →</span><span>Price data by <span className="text-[#4bcc00]">CoinGecko</span></span>
      </p>
    </a>
  );
}
