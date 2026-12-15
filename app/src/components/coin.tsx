import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { onchainRule, onchainToken, pfwaRules, priceAt, quotes, usd, type CoinQuote, type MarketRule } from "../lib/coingecko";
import { CLUSTER } from "../lib/config";
import { utc, type SolMarket } from "../lib/pfwa";
import { panel } from "./ui";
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

/** "$7.8M": market caps, compact. */
const usdCompact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", style: "currency", currency: "USD", maximumFractionDigits: 1 }).format(n);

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
  if (rule.kind === "mcap") {
    const q = live[rule.coinIds[0]];
    return (
      <div className="flex items-center gap-3 text-xs font-mono">
        {q && <CoinLogo q={q} />}
        <span className="text-neutral-500 whitespace-nowrap truncate">{q ? usd(q.price) : "…"} now · FDV target {usdCompact(rule.target)}</span>
        {q && <span className="ml-auto"><Sparkline points={q.sparkline} width={90} height={24} /></span>}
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

const Badge = ({ children, tone = "violet" }: { children: React.ReactNode; tone?: "violet" | "green" }) => (
  <span className={`font-mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 rounded border ${tone === "green" ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20" : "bg-violet-500/10 text-violet-400 border-violet-500/20"}`}>{children}</span>
);
const Stat = ({ label: l, value, accent }: { label: string; value: React.ReactNode; accent?: boolean }) => (
  <div className="flex flex-col gap-0.5 p-3 bg-neutral-50 dark:bg-neutral-900/60 rounded-lg border border-neutral-100 dark:border-neutral-800/60 min-w-0">
    <span className="text-[10px] text-neutral-400 uppercase tracking-widest truncate">{l}</span>
    <span className={`font-bold text-sm truncate ${accent ? "text-emerald-700 dark:text-[#00ff87]" : "text-black dark:text-white"}`}>{value}</span>
  </div>
);

/** Progress from the opening price to the target (as on pfwa.fun's Oracle Data): a price that has to go from $1 to $1.25 is 0% of the way there at $1. */
function TargetTrack({ start, now, target, hit, nowLabel, format = usd }: { start: number | null; now: number | null; target: number; hit: boolean; nowLabel: string; format?: (n: number) => string }) {
  const lo = start !== null && start < target ? start : 0;
  const span = target - lo;
  const at = now === null || span <= 0 ? null : Math.min(1, Math.max(0, (now - lo) / span)) * 100;
  return (
    <div className="space-y-2">
      <div className="relative h-2 rounded-full bg-neutral-200 dark:bg-neutral-800">
        <div className={`absolute inset-y-0 left-0 rounded-full transition-all duration-700 ${hit ? "bg-[#00ff87] shadow-[0_0_12px_rgba(0,255,135,0.45)]" : "bg-gradient-to-r from-indigo-500 to-violet-400"}`} style={{ width: `${hit ? 100 : at ?? 0}%` }} />
        {!hit && at !== null && <span title={`${nowLabel} ${format(now!)}`} className="absolute top-1/2 w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-indigo-500 shadow" style={{ left: `${at}%` }} />}
      </div>
      <div className="flex items-center justify-between gap-3 font-mono text-[10px] text-neutral-400">
        <span>{start !== null && lo > 0 ? `Open ${format(lo)}` : "0"}</span>
        <span className={hit ? "text-emerald-700 dark:text-[#00ff87]" : ""}>Target {format(target)}</span>
      </div>
    </div>
  );
}

/**
 * The market's oracle data, from CoinGecko (laid out like pfwa.fun's Oracle Data box): the coin, its 7-day line, where the
 * price stands against the target, and after the deadline CoinGecko's price at the deadline, the outcome and a button that
 * proposes it. `openedAt` (the first trade, in seconds) gives the opening price for the progress bar.
 */
export function CoinRulePanel({ m, rule, onPropose, busy, openedAt }: { m: SolMarket; rule: MarketRule; onPropose?: (option: number) => void; busy?: boolean; openedAt?: number }) {
  const { data, error } = useQuotes(rule.coinIds);
  const deadline = Number(m.expirationTime);
  const ended = Date.now() / 1000 >= deadline;
  const [finals, setFinals] = useState<({ price: number; at: number } | null)[] | undefined>(undefined);
  const [finalError, setFinalError] = useState<string | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  const [dex, setDex] = useState<{ price: number | null; fdv: number | null } | null>(null);
  const dexKey = rule.kind === "mcap" ? `${rule.network}/${rule.address}` : "";
  useEffect(() => {
    if (!dexKey) return;
    const [n, a] = dexKey.split("/");
    const load = () => onchainToken(n, a).then(setDex).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [dexKey]);
  const ids = rule.coinIds.join(",");

  useEffect(() => {
    if (!ended || rule.kind === "mcap") return;
    Promise.all(ids.split(",").map((id) => priceAt(id, deadline))).then(setFinals).catch((e) => setFinalError((e as Error).message));
  }, [ended, ids, deadline]);
  useEffect(() => {
    if (rule.kind !== "above" || !openedAt) return;
    priceAt(rule.coinIds[0], openedAt).then((r) => setOpening(r?.price ?? null)).catch(() => {});
  }, [rule, openedAt]);

  const yes = m.optionNames.findIndex((n) => /^yes$/i.test(n));
  const no = m.optionNames.findIndex((n) => /^no$/i.test(n));
  const complete = !!finals && finals.every((f) => f);
  let verdict = -1;
  if (complete) {
    if (rule.kind === "above") verdict = finals![0]!.price > rule.target ? yes : no;
    else {
      const ps = finals!.map((f) => f!.price);
      const top = Math.max(...ps);
      verdict = ps.filter((p) => p === top).length === 1 ? ps.indexOf(top) : -1;
    }
  }
  const dates = <>{openedAt ? <>Opened {utc(openedAt)} · </> : null}Deadline {utc(deadline)}</>;
  const coinRow = (id: string, extra?: React.ReactNode) => {
    const q = data[id];
    return (
      <div key={id} className="flex items-center gap-4 flex-wrap">
        {q ? <CoinLogo q={q} size={48} /> : <span className="w-12 h-12 rounded-full bg-neutral-200 dark:bg-neutral-800" />}
        <div className="flex-1 min-w-[12rem]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-heading font-bold text-base">{q?.name ?? id}</span>
            {q && <span className="font-mono text-xs text-neutral-400">{q.symbol.toUpperCase()}</span>}
            {extra}
          </div>
          <p className="font-mono text-[10px] text-neutral-400 mt-0.5">
            {q?.change24h != null && <span className={q.change24h >= 0 ? "text-emerald-700 dark:text-[#00ff87]" : "text-rose-400"}>{q.change24h >= 0 ? "+" : ""}{q.change24h.toFixed(1)}% 24h · </span>}
            {dates}
          </p>
        </div>
        {q && <div className="w-full sm:w-auto"><Sparkline points={q.sparkline} target={rule.kind === "above" ? rule.target : undefined} width={220} height={52} /></div>}
      </div>
    );
  };

  let body: React.ReactNode;
  if (rule.kind === "above") {
    const id = rule.coinIds[0];
    const now = data[id]?.price ?? null;
    const final = complete ? finals![0]!.price : null;
    const shown = ended ? final : now;
    const hit = shown !== null && shown > rule.target;
    const gap = shown !== null ? (rule.target / shown - 1) * 100 : null;
    body = (
      <>
        {coinRow(id, <><Badge>Price target</Badge>{!ended && hit && <Badge tone="green">Above the target now</Badge>}</>)}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
          <Stat label="Opened at" value={opening !== null ? usd(opening) : "—"} />
          <Stat label={ended ? "At the deadline" : "Now"} value={shown !== null ? usd(shown) : error ? "Unavailable" : ended && finals === undefined ? "Reading…" : "—"} accent={hit} />
          <Stat label="Target" value={`Above ${usd(rule.target)}`} />
          <Stat label={hit ? "Above by" : ended ? "Missed by" : "To go"} value={gap === null ? "—" : hit || ended ? `${Math.abs(gap).toFixed(1)}%` : `+${gap.toFixed(gap < 100 ? 1 : 0)}%`} accent={hit} />
        </div>
        <TargetTrack start={opening} now={shown} target={rule.target} hit={hit} nowLabel={ended ? "At the deadline" : "Now"} />
      </>
    );
  } else if (rule.kind === "mcap") {
    const now = dex?.fdv ?? null;
    const hit = now !== null && now >= rule.target;
    const gap = now ? (rule.target / now - 1) * 100 : null;
    body = (
      <>
        {coinRow(rule.coinIds[0], <Badge>Market cap target</Badge>)}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
          <Stat label="Price now" value={dex?.price != null ? usd(dex.price) : "—"} />
          <Stat label="FDV now" value={now !== null ? usdCompact(now) : dex ? "Unavailable" : "…"} accent={hit} />
          <Stat label="Target" value={usdCompact(rule.target)} />
          <Stat label={hit ? "Above by" : "To go"} value={gap === null ? "—" : hit ? `${Math.abs(gap).toFixed(1)}%` : `+${gap.toFixed(gap < 100 ? 1 : 0)}%`} accent={hit} />
        </div>
        <TargetTrack start={null} now={now} target={rule.target} hit={hit} nowLabel="FDV now" format={usdCompact} />
      </>
    );
  } else {
    body = (
      <>
        {rule.coinIds.map((id, i) => coinRow(id, <Badge>{m.optionNames[i]}</Badge>))}
        <div className={`grid gap-3 font-mono text-xs ${rule.coinIds.length > 2 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2"}`}>
          {rule.coinIds.map((id, i) => {
            const v = ended ? (complete ? finals![i]!.price : null) : data[id]?.price ?? null;
            const vals = rule.coinIds.map((x, j) => (ended ? (complete ? finals![j]!.price : 0) : data[x]?.price ?? 0));
            return <Stat key={id} label={`${m.optionNames[i]} · ${ended ? "at the deadline" : "now"}`} value={v !== null ? usd(v) : "—"} accent={v !== null && v === Math.max(...vals)} />;
          })}
        </div>
      </>
    );
  }

  return (
    <section className={`${panel} p-4 sm:p-6 flex flex-col gap-4`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="font-heading font-600 text-sm flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-blue-500" /> Oracle Data</h2>
        <PoweredByCoinGecko />
      </div>
      {body}

      {ended && rule.kind !== "mcap" && (
        <div className="border-t border-neutral-200 dark:border-neutral-800 pt-4 flex flex-col gap-3 text-sm">
          {finals === undefined && !finalError && <p className="text-neutral-500 font-mono">Reading CoinGecko's prices at {utc(deadline)}…</p>}
          {finalError && <p className="text-red-600 dark:text-red-400">Couldn't read the price at the deadline: {finalError}</p>}
          {finals && !complete && <p className="text-neutral-500">CoinGecko has no price at or before {utc(deadline)} yet. Check again in a few minutes.</p>}
          {complete && (
            <p>
              {rule.kind === "above"
                ? <>CoinGecko's last price at or before {utc(finals![0]!.at)} was <strong className="font-mono">{usd(finals![0]!.price)}</strong>, {finals![0]!.price > rule.target ? "above" : "not above"} {usd(rule.target)}, so the outcome is </>
                : <>Highest price at the deadline, so the outcome is </>}
              <strong className="text-emerald-700 dark:text-[#00ff87]">{verdict >= 0 ? m.optionNames[verdict] : "a tie"}</strong>.
            </p>
          )}
          {complete && onPropose && rule.via === "onchain" && verdict >= 0 && (
            <DitherButton color="green" variant="gradient" bloom="low" className="w-full sm:w-auto self-start" disabled={busy} onClick={() => onPropose(verdict)}>
              <DitherPlate invert className="px-6 py-2.5">Propose {m.optionNames[verdict]} from CoinGecko</DitherPlate>
            </DitherButton>
          )}
        </div>
      )}

      <p className="font-mono text-[10px] text-neutral-400 leading-relaxed">
        {rule.via === "onchain" ? (
          <>Resolves YES if CoinGecko's last USD price for <span className="text-neutral-500">{rule.coinIds[0]}</span> at or before the deadline is above {usd((rule as { target: number }).target)}, otherwise NO. The rule is stored onchain in the market's name, so anyone can check it against CoinGecko's price history and dispute a wrong proposal.</>
        ) : (
          <>Made on pfwa.fun, which keeps this market's setup and settles it with its resolver from CoinGecko's onchain DEX prices (GeckoTerminal) at the deadline. {rule.kind === "above" ? `YES if the price is above ${usd(rule.target)}.` : rule.kind === "mcap" ? `YES if its market cap (FDV) reaches ${usdCompact(rule.target)} at any hourly high before the deadline.` : "The coin with the highest price wins."} {rule.kind === "mcap" ? "Price and FDV here are for this token's DEX pools on " + rule.network + ", from CoinGecko's onchain data (GeckoTerminal), the numbers the resolver uses." : "Shown here with CoinGecko's own price for each coin."}</>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {rule.coinIds.map((id) => (
          <a key={id} href={`https://www.coingecko.com/en/coins/${id}`} target="_blank" rel="noreferrer" className="text-blue-500 hover:underline flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest w-fit bg-blue-500/10 px-2 py-1 rounded">
            {data[id]?.name ?? id} on CoinGecko <ExternalLink className="w-3 h-3" />
          </a>
        ))}
      </div>
    </section>
  );
}
