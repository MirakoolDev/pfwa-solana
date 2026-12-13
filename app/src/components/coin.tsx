import { useEffect, useState } from "react";
import { onchainRule, pfwaRules, priceAt, quotes, usd, type CoinQuote, type MarketRule } from "../lib/coingecko";
import { CLUSTER } from "../lib/config";
import { utc, type SolMarket } from "../lib/pfwa";
import { cta, label, panel } from "./ui";
import { DitherButton } from "./dither-kit/button";
import { DitherPlate } from "./dither-kit/plate";

/** CoinGecko's attribution, shown wherever its data is. */
export function PoweredByCoinGecko({ className = "" }: { className?: string }) {
  return (
    <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-neutral-500 hover:text-black dark:hover:text-black dark:hover:text-white ${className}`}>
      Price data by <span className="font-bold text-[#4bcc00] normal-case tracking-normal text-[11px]">CoinGecko</span>
    </a>
  );
}

/**
 * A coin's 7-day price line (CoinGecko's sparkline), drawn like pfwa.fun's: green up, red down, a soft fill under it.
 * A target inside the range is a dashed line; one outside it is a small arrow label, so a far-off target doesn't
 * flatten the line.
 */
export function Sparkline({ points, target, width = 160, height = 40 }: { points: number[]; target?: number; width?: number; height?: number }) {
  if (points.length < 2) return <div style={{ width, height }} />;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || hi || 1;
  const pad = 4;
  const x = (i: number) => (i / (points.length - 1)) * width;
  const y = (v: number) => height - pad - ((v - lo) / span) * (height - 2 * pad);
  const d = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const up = points[points.length - 1] >= points[0];
  const color = up ? "#00a85a" : "#e5484d";
  const inRange = target !== undefined && target >= lo && target <= hi;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block max-w-full text-neutral-500" aria-label="7-day price">
      <path d={`${d} L${width},${height} L0,${height} Z`} fill={color} opacity={0.08} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
      {inRange && <line x1={0} x2={width} y1={y(target!)} y2={y(target!)} stroke="currentColor" strokeOpacity={0.55} strokeDasharray="4 4" />}
      {target !== undefined && !inRange && (
        <text x={width} y={target > hi ? 8 : height - 2} textAnchor="end" fontSize={9} fill="currentColor" fontFamily="JetBrains Mono, monospace">
          {target > hi ? "target ↑" : "target ↓"}
        </text>
      )}
    </svg>
  );
}

export function CoinLogo({ q, size = 20 }: { q: Pick<CoinQuote, "image" | "symbol">; size?: number }) {
  return q.image ? <img src={q.image} alt="" width={size} height={size} className="rounded-full shrink-0" /> : <span className="rounded-full bg-neutral-200 dark:bg-neutral-800 shrink-0" style={{ width: size, height: size }} />;
}

/** Live quotes for a set of coin ids, refreshed every minute. Errors leave the map empty. */
export function useQuotes(ids: string[]) {
  const key = [...new Set(ids)].sort().join(",");
  const [data, setData] = useState<Record<string, CoinQuote>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const load = () => quotes(key.split(",")).then((d) => live && (setData(d), setError(null))).catch((e) => live && setError((e as Error).message));
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [key]);
  return { data, error };
}

/**
 * CoinGecko rules for a list of markets: from each market's onchain name, or for markets made on pfwa.fun (mainnet),
 * from pfwa.fun's public setup. Keyed by market id.
 */
export function useMarketRules(markets: SolMarket[] | null) {
  const [rules, setRules] = useState<Record<string, MarketRule>>({});
  const key = (markets ?? []).map((m) => m.id.toString()).join(",");
  useEffect(() => {
    if (!markets) return;
    let live = true;
    const own: Record<string, MarketRule> = {};
    const fromPfwa: bigint[] = [];
    for (const m of markets) {
      const r = onchainRule(m.name);
      if (r) own[m.id.toString()] = r;
      else if (CLUSTER === "mainnet" && / \| setup:0x[0-9a-f]+$/i.test(m.name)) fromPfwa.push(m.id);
    }
    setRules(own);
    if (fromPfwa.length) pfwaRules(fromPfwa).then((r) => live && setRules({ ...own, ...r })).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return rules;
}

/** A one-line summary of a rule for the market list: live price against the target, or who leads. */
export function RuleLine({ rule, live }: { rule: MarketRule; live: Record<string, CoinQuote> }) {
  if (rule.kind === "above") {
    const q = live[rule.coinIds[0]];
    return (
      <div className="flex items-center gap-3 text-xs font-mono">
        {q && <CoinLogo q={q} />}
        <span className="text-neutral-500 whitespace-nowrap truncate">{q ? usd(q.price) : "…"} now · target {usd(rule.target)}</span>
        {q && <span className="ml-auto"><Sparkline points={q.sparkline} target={rule.target} width={90} height={24} /></span>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono">
      {rule.coinIds.map((id) => {
        const q = live[id];
        return (
          <span key={id} className="inline-flex items-center gap-1.5 text-neutral-500">
            {q && <CoinLogo q={q} size={16} />}
            {q ? `${q.symbol.toUpperCase()} ${usd(q.price)}` : "…"}
          </span>
        );
      })}
    </div>
  );
}

/**
 * The market page's CoinGecko panel: live prices against the rule, the 7-day lines, and once the deadline has passed,
 * CoinGecko's price at the deadline and the outcome it gives. `onPropose` is offered when the caller may propose.
 */
export function CoinRulePanel({ m, rule, onPropose, busy }: { m: SolMarket; rule: MarketRule; onPropose?: (option: number) => void; busy?: boolean }) {
  const { data, error } = useQuotes(rule.coinIds);
  const deadline = Number(m.expirationTime);
  const ended = Date.now() / 1000 >= deadline;
  const [finals, setFinals] = useState<({ price: number; at: number } | null)[] | undefined>(undefined);
  const [finalError, setFinalError] = useState<string | null>(null);
  const ids = rule.coinIds.join(",");

  useEffect(() => {
    if (!ended) return;
    Promise.all(ids.split(",").map((id) => priceAt(id, deadline))).then(setFinals).catch((e) => setFinalError((e as Error).message));
  }, [ended, ids, deadline]);

  const yes = m.optionNames.findIndex((n) => /^yes$/i.test(n));
  const no = m.optionNames.findIndex((n) => /^no$/i.test(n));
  const complete = finals && finals.every((f) => f);
  let verdict = -1;
  if (complete) {
    if (rule.kind === "above") verdict = finals![0]!.price > rule.target ? yes : no;
    else {
      const ps = finals!.map((f) => f!.price);
      const top = Math.max(...ps);
      verdict = ps.filter((p) => p === top).length === 1 ? ps.indexOf(top) : -1;
    }
  }

  return (
    <section className={`${panel} p-4 space-y-4`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className={label}>{rule.via === "pfwa" ? "Prices from CoinGecko" : "Settles on CoinGecko"}</p>
        <PoweredByCoinGecko />
      </div>

      {rule.coinIds.map((id, i) => {
        const q = data[id];
        return (
          <div key={id} className="flex items-center gap-4 flex-wrap">
            {q && <CoinLogo q={q} size={32} />}
            <div className="min-w-[12rem] flex-1">
              <p className="font-heading font-bold">
                {q ? `${q.name} (${q.symbol.toUpperCase()})` : id}
                {rule.kind === "highest" && <span className="ml-2 text-xs text-neutral-500 font-mono">{m.optionNames[i]}</span>}
                <a className="ml-2 text-xs text-neutral-500 underline hover:text-black dark:hover:text-white" href={`https://www.coingecko.com/en/coins/${id}`} target="_blank" rel="noreferrer">on CoinGecko</a>
              </p>
              <p className="text-sm font-mono text-neutral-500">
                Now {q ? usd(q.price) : error ? "unavailable" : "…"}
                {q?.change24h != null && <span className={q.change24h >= 0 ? "text-emerald-700 dark:text-[#00ff87]" : "text-rose-400"}> {q.change24h >= 0 ? "+" : ""}{q.change24h.toFixed(1)}% 24h</span>}
                {rule.kind === "above" && <> · target {usd(rule.target)}</>}
              </p>
            </div>
            {q && <div className="w-full sm:w-auto"><Sparkline points={q.sparkline} target={rule.kind === "above" ? rule.target : undefined} width={240} height={56} /></div>}
          </div>
        );
      })}

      {!ended && rule.kind === "above" && data[rule.coinIds[0]] && (() => {
        const p = data[rule.coinIds[0]].price;
        return (
          <p className="text-sm">
            {p > rule.target ? "Above the target right now: YES if it stays there." : "Below the target right now: it needs to climb above it for YES."}
            <span className="text-neutral-500"> {((p / rule.target - 1) * 100).toFixed(1)}% from the target.</span>
          </p>
        );
      })()}
      {!ended && rule.kind === "highest" && rule.coinIds.every((id) => data[id]) && (() => {
        const ps = rule.coinIds.map((id) => data[id].price);
        return <p className="text-sm">{m.optionNames[ps.indexOf(Math.max(...ps))]} has the highest price right now.</p>;
      })()}

      {ended && (
        <div className="border-t border-neutral-200 dark:border-neutral-800 pt-3 space-y-2 text-sm">
          {finals === undefined && !finalError && <p className="text-neutral-500 font-mono">Reading CoinGecko's prices at {utc(deadline)}…</p>}
          {finalError && <p className="text-red-600 dark:text-red-400">Couldn't read the price at the deadline: {finalError}</p>}
          {finals && !complete && <p className="text-neutral-500">CoinGecko has no price at or before {utc(deadline)} yet. Check again in a few minutes.</p>}
          {complete && (
            <>
              {finals!.map((f, i) => (
                <p key={i}>
                  {rule.kind === "highest" ? `${m.optionNames[i]}: ` : "CoinGecko's last price at or before the deadline: "}
                  <strong className="font-mono">{usd(f!.price)}</strong>
                  <span className="text-neutral-500 font-mono"> ({utc(f!.at)})</span>
                </p>
              ))}
              <p>
                {rule.kind === "above" && <>That is {finals![0]!.price > rule.target ? "above" : "not above"} {usd(rule.target)}, so the outcome is </>}
                {rule.kind === "highest" && <>Highest price, so the outcome is </>}
                <strong className="text-emerald-700 dark:text-[#00ff87]">{verdict >= 0 ? m.optionNames[verdict] : "a tie"}</strong>.
              </p>
              {onPropose && rule.via === "onchain" && verdict >= 0 && (
                <DitherButton color="green" variant="gradient" bloom="low" className={cta} disabled={busy} onClick={() => onPropose(verdict)}>
                  <DitherPlate invert className="px-4 py-2">Propose {m.optionNames[verdict]} from CoinGecko</DitherPlate>
                </DitherButton>
              )}
            </>
          )}
        </div>
      )}

      <p className="text-[11px] text-neutral-500 leading-relaxed">
        {rule.via === "onchain" ? (
          <>
            Rule, stored onchain in the market's name: YES if CoinGecko's last USD price for <span className="font-mono">{rule.coinIds[0]}</span> at or before {utc(deadline)} is above {usd((rule as { target: number }).target)}, otherwise NO.
            Anyone can check it against CoinGecko's price history and dispute a wrong proposal.
          </>
        ) : (
          <>
            Made on pfwa.fun, which keeps this market's setup (read from its public endpoint) and settles it with its resolver from
            CoinGecko's onchain DEX prices (GeckoTerminal) at the deadline. {rule.kind === "above" ? `YES if the price is above ${usd(rule.target)}.` : "The coin with the highest price wins."}{" "}
            Shown here with CoinGecko's own price for each coin.
          </>
        )}
      </p>
    </section>
  );
}
