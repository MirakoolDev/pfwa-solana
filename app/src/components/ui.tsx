// The app's look, from pfwa.fun's own components: panels, labels, the market card with dithered outcome bars, the
// status pill, the wallet box and the theme toggle.
import { useEffect, useState, type ReactNode } from "react";
import { Check, CheckCircle2, Copy, ExternalLink, LogOut, Moon, Sun, TrendingUp, Users } from "lucide-react";
import { DitherButton } from "./dither-kit/button";
import { DitherPlate } from "./dither-kit/plate";
import { fillOf, type PixelColor } from "./dither-kit/pixel";
import { rgb } from "./dither-kit/palette";
import { CLUSTER, explorer } from "../lib/config";
import { STATUS, type SolMarket } from "../lib/pfwa";
import type { WalletState } from "../lib/wallet";

export const SOL_LOGO = "https://coin-images.coingecko.com/coins/images/4128/large/solana.png";

export const label = "font-mono text-[10px] uppercase tracking-widest text-neutral-500";
export const panel = "bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800";
export const ghost =
  "px-3 py-2 border border-neutral-300 dark:border-neutral-700 font-mono text-xs font-bold text-black dark:text-white hover:border-black dark:hover:border-white disabled:opacity-40 transition-colors focus-visible:ring-2 focus-visible:ring-neutral-400";
export const cta = "w-full font-heading font-600 text-[15px] py-3.5 enabled:active:scale-[0.96] transition-[scale,opacity] duration-150 ease-out";
export const input =
  "w-full bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 px-3 py-2.5 font-mono text-sm text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-600 focus:border-neutral-400 dark:focus:border-neutral-600";
/** A segmented tab, as on pfwa.fun's create page. */
export const seg = (on: boolean) =>
  `px-4 py-2 font-mono text-sm transition-colors ${on ? "bg-black text-white dark:bg-white dark:text-black" : "text-neutral-500 hover:text-black dark:hover:text-white"}`;
/** A small filter chip. */
export const chip = (on: boolean) =>
  `px-4 py-2 font-mono text-xs uppercase tracking-widest border transition-colors ${on ? "bg-black text-white border-black dark:bg-white dark:text-black dark:border-white" : "border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white"}`;

/** Outcome colours, in the same order as pfwa.fun's market cards. */
export const CARD_COLORS = ["blue", "purple", "pink", "green", "orange", "red"] as const;
export const outcomeColor = (i: number) => CARD_COLORS[i % CARD_COLORS.length];
export const outcomeHex = (i: number) => rgb(fillOf(outcomeColor(i) as PixelColor));

export const fmtPct = (c: number) => `${c >= 10 || c === 0 ? Math.round(c) : c.toFixed(1)}%`;

/** Status as a reader sees it: an open market past its deadline is "Ended" until someone proposes. */
export function statusOf(m: SolMarket, now: number): string {
  if (m.status === 0 && now >= Number(m.expirationTime)) return "Ended";
  if (m.status === 0 && m.paused) return "Paused";
  return STATUS[m.status] ?? "Unknown";
}

/** "3 days", "5 hours", "12 min" left, or the status once trading has closed. */
export function StatusPill({ m, now }: { m: SolMarket; now: number }) {
  const s = statusOf(m, now);
  const left = Number(m.expirationTime) - now;
  const live = s === "Open";
  const text = live
    ? left >= 86_400 ? `${Math.floor(left / 86_400)} days` : left >= 3600 ? `${Math.floor(left / 3600)} hours` : `${Math.max(1, Math.floor(left / 60))} min`
    : s;
  return (
    <span className="flex items-center gap-1.5 bg-neutral-50 dark:bg-neutral-900/80 border border-neutral-200 dark:border-neutral-800 px-2 py-0.5 whitespace-nowrap">
      <span className={`w-1.5 h-1.5 rounded-full ${live ? "bg-emerald-500 animate-pulse" : s === "Resolved" ? "bg-sky-500" : "bg-neutral-400"}`} />
      <span className="font-mono text-[9px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wider">{text}</span>
    </span>
  );
}

export type CardOutcome = { label: string; chance: number };

/**
 * pfwa.fun's market card: a meta line (kind · Solana, time left), the coin avatar(s) and question, activity, and the
 * outcomes as dithered bars flush to the bottom.
 */
export function MarketCard(props: {
  kind: string; question: string; images: string[]; outcomes: CardOutcome[]; m: SolMarket; now: number;
  potSol?: string; trades?: number; big?: boolean; selected?: number; onSelect?: (i: number) => void; extra?: ReactNode;
}) {
  const { kind, question, images, outcomes, m, now, potSol, trades, big, selected, onSelect, extra } = props;
  const resolved = m.status === 3;
  const live = statusOf(m, now) === "Open";
  const size = big ? "w-20 h-20" : "w-12 h-12";
  return (
    <div className="bg-white dark:bg-[#0d0d0d] border border-neutral-200 dark:border-neutral-800/80 hover:border-neutral-400 dark:hover:border-neutral-600 transition-[border-color] duration-200 flex flex-col relative overflow-hidden h-full">
      {live && <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-emerald-500/60 to-transparent" />}
      <div className="p-4 flex flex-col gap-3 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[9px] uppercase tracking-widest whitespace-nowrap text-neutral-400 dark:text-neutral-500">{kind}</span>
          <span className="font-mono text-[9px] uppercase tracking-widest whitespace-nowrap text-[#9945ff] dark:text-[#14f195]">
            <span className="text-neutral-300 dark:text-neutral-700 mr-1">&bull;</span>Solana{CLUSTER === "devnet" ? " devnet" : ""}
          </span>
          <span className="ml-auto flex-shrink-0"><StatusPill m={m} now={now} /></span>
        </div>

        <div className="flex items-center gap-3">
          <div className={`flex ${big ? "-space-x-6" : "-space-x-4"} flex-shrink-0`}>
            {(images.length ? images.slice(0, 3) : ["/dither-logo.svg"]).map((src, i) => (
              <div key={i} className={`${size} rounded-full ring-2 ring-white dark:ring-[#0d0d0d] relative overflow-hidden bg-neutral-100 dark:bg-neutral-900`} style={{ zIndex: 3 - i }}>
                <img src={src} alt="" className="w-full h-full object-cover" />
              </div>
            ))}
          </div>
          <h3 className={`flex-1 min-w-0 font-heading font-bold text-black dark:text-white ${big ? "text-xl sm:text-2xl" : "text-[15px]"} leading-snug ${big ? "" : "line-clamp-2"}`} title={question}>
            {question}
          </h3>
        </div>

        {(potSol || trades !== undefined) && (
          <div className="flex items-center gap-4 flex-wrap">
            {potSol && (
              <span className="flex items-center gap-1 font-mono text-[10px] text-neutral-500">
                <TrendingUp className="w-3 h-3 text-neutral-400" /> {potSol} SOL
              </span>
            )}
            {trades !== undefined && (
              <span className="flex items-center gap-1 font-mono text-[10px] text-neutral-500">
                <Users className="w-3 h-3 text-neutral-400" /> {trades} {trades === 1 ? "trade" : "trades"}
              </span>
            )}
          </div>
        )}
        {extra}
      </div>

      <div className={`grid gap-px border-t border-neutral-200 dark:border-neutral-800/80 ${outcomes.length >= 3 ? "grid-cols-3" : "grid-cols-2"}`}>
        {outcomes.map((o, i) => {
          const winner = resolved && m.winningOption === i;
          return (
            <div key={i} className={`relative ${resolved && !winner ? "opacity-30" : ""}`} onClick={onSelect ? (e) => { e.preventDefault(); e.stopPropagation(); onSelect(i); } : undefined}>
              <DitherButton color={outcomeColor(i)} variant="gradient" className={`w-full font-mono uppercase ${outcomes.length > 3 ? "text-[10px] tracking-normal px-1 py-2.5" : "text-[13px] tracking-wide py-3"}`}>
                <DitherPlate className="max-w-full" title={o.label}>
                  {winner && <CheckCircle2 className="w-3 h-3 flex-shrink-0" />}
                  <span className="truncate">{o.label}</span>
                  {!resolved && o.chance > 0 && <span className="flex-shrink-0 tabular-nums">{o.chance.toFixed(0)}%</span>}
                </DitherPlate>
              </DitherButton>
              {selected === i && <div className="absolute inset-0 ring-2 ring-inset ring-blue-500 pointer-events-none" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const iconBtn =
  "inline-flex items-center justify-center w-7 h-7 flex-shrink-0 text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors";
const box = "bg-white dark:bg-[#0a0a0a] rounded-lg border border-neutral-200 dark:border-neutral-800";

/** The order slip's wallet box: the installed wallets to connect, or the connected one in one row. */
export function WalletBox({ wallet }: { wallet: WalletState }) {
  const [copied, setCopied] = useState(false);
  if (wallet.account) {
    const a = wallet.account.address;
    return (
      <div className={`${box} flex items-center gap-1 pl-3 pr-1.5 py-1.5`}>
        {wallet.wallet?.icon && <img src={wallet.wallet.icon} alt={wallet.wallet.name} width={16} height={16} className="flex-shrink-0 mr-1" />}
        <span className="font-mono text-xs font-bold text-black dark:text-white tabular-nums" title={a}>{a.slice(0, 4)}…{a.slice(-4)}</span>
        <button type="button" className={iconBtn} aria-label="Copy address" onClick={() => navigator.clipboard?.writeText(a).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {})}>
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-[#00ff87]" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
        <a href={explorer("address", a)} target="_blank" rel="noreferrer" className={iconBtn} aria-label="View on the explorer"><ExternalLink className="w-3.5 h-3.5" /></a>
        <span className="flex-1" />
        <button type="button" onClick={wallet.disconnect} className={iconBtn} aria-label="Disconnect"><LogOut className="w-3.5 h-3.5" /></button>
      </div>
    );
  }
  return (
    <div id="sol-connect" className={`${box} p-3 space-y-2.5`}>
      <span className="font-mono text-[10px] text-neutral-500 uppercase tracking-widest">Wallet</span>
      {wallet.wallets.length ? (
        <div className="grid gap-1.5">
          {wallet.wallets.map((w) => (
            <button key={w.name} type="button" onClick={() => wallet.connect(w)} className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-200 dark:border-neutral-800 font-heading font-bold text-sm text-black dark:text-white hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors">
              <img src={w.icon} alt="" width={18} height={18} />
              {w.name}
              <span className="ml-auto font-mono text-[10px] font-normal uppercase tracking-widest text-neutral-500">Connect</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="font-mono text-xs text-neutral-500">
          No Solana wallet found. Get <a className="underline hover:text-black dark:hover:text-white" href="https://phantom.com" target="_blank" rel="noreferrer">Phantom</a>,{" "}
          <a className="underline hover:text-black dark:hover:text-white" href="https://solflare.com" target="_blank" rel="noreferrer">Solflare</a> or{" "}
          <a className="underline hover:text-black dark:hover:text-white" href="https://backpack.app" target="_blank" rel="noreferrer">Backpack</a>.
        </p>
      )}
      {wallet.error && <p className="font-mono text-xs text-red-500" role="alert">{wallet.error}</p>}
    </div>
  );
}

/** Light or dark, remembered in this browser. */
export function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try { localStorage.setItem("pfwa-theme", dark ? "dark" : "light"); } catch { /* storage blocked */ }
  }, [dark]);
  return { dark, toggle: () => setDark((d) => !d) };
}

/** The light/dark switch in the header, on phones (where a floating one would cover the page). */
export function HeaderThemeToggle({ theme }: { theme: ReturnType<typeof useTheme> }) {
  return (
    <button onClick={theme.toggle} className="md:hidden p-2 text-neutral-500 hover:text-black dark:hover:text-white" aria-label="Toggle dark mode">
      {theme.dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
    </button>
  );
}

/** The floating light/dark switch in the bottom-left corner on wider screens, as on pfwa.fun. */
export function ThemeToggle({ theme }: { theme: ReturnType<typeof useTheme> }) {
  const dark = theme.dark;
  return (
    <button
      onClick={theme.toggle}
      className="hidden md:block fixed bottom-6 left-6 z-50 p-3 bg-white/40 dark:bg-black/40 backdrop-blur-sm border border-neutral-200/50 dark:border-neutral-800/50 shadow-lg text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white transition-all hover:scale-110"
      aria-label="Toggle dark mode"
    >
      {dark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
    </button>
  );
}
