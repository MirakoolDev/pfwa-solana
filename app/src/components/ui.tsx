import type { ReactNode } from "react";
import { STATUS, type SolMarket } from "../lib/pfwa";

export const COLORS = ["#14f195", "#ff5c7a", "#9945ff", "#ffb020", "#3ab8ff", "#e879f9", "#a3e635", "#f97316", "#22d3ee", "#facc15"];

export const panel = "bg-panel border border-line";
export const label = "font-mono text-[11px] uppercase tracking-widest text-muted";
export const btn = "w-full py-3 font-semibold bg-accent text-black hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed";
export const ghost = "px-3 py-2 border border-line text-sm hover:border-muted disabled:opacity-40 disabled:cursor-not-allowed";
export const input = "w-full bg-bg border border-line px-3 py-2.5 outline-none focus:border-muted";
export const pill = (on: boolean) =>
  `px-3 py-2 border text-sm transition-colors ${on ? "bg-white text-black border-white" : "border-line text-muted hover:text-white hover:border-muted"}`;

/** Status as a reader sees it: an open market past its deadline is "Ended" until someone proposes. */
export function statusOf(m: SolMarket, now: number): string {
  if (m.status === 0 && now >= Number(m.expirationTime)) return "Ended";
  if (m.status === 0 && m.paused) return "Paused";
  return STATUS[m.status] ?? "Unknown";
}

export function StatusBadge({ m, now }: { m: SolMarket; now: number }) {
  const s = statusOf(m, now);
  const tone =
    s === "Open" ? "text-accent border-accent/40" : s === "Resolved" ? "text-sky-300 border-sky-300/40" : s === "Voided" ? "text-muted border-line" : "text-amber-300 border-amber-300/40";
  return <span className={`font-mono text-[11px] uppercase tracking-wider border px-2 py-0.5 whitespace-nowrap ${tone}`}>{s}</span>;
}

export function ChanceBar({ names, chances }: { names: string[]; chances: number[] }) {
  return (
    <div className="space-y-2">
      <div className="flex h-1.5 w-full overflow-hidden bg-line">
        {chances.map((c, i) => <div key={i} style={{ width: `${c}%`, background: COLORS[i % COLORS.length] }} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {names.map((n, i) => (
          <span key={i} className="inline-flex items-center gap-1.5 min-w-0">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: COLORS[i % COLORS.length] }} />
            <span className="truncate max-w-[12rem]">{n}</span>
            <span className="font-mono text-muted tabular-nums">{fmtPct(chances[i])}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export const fmtPct = (c: number) => `${c >= 10 || c === 0 ? Math.round(c) : c.toFixed(1)}%`;

export function Row({ k, v, strong }: { k: ReactNode; v: ReactNode; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-2 text-sm">
      <span className="text-muted">{k}</span>
      <span className={`text-right font-mono tabular-nums ${strong ? "font-semibold text-accent" : ""}`}>{v}</span>
    </div>
  );
}
