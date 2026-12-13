
// The order slip's building blocks, shared by the Robinhood Chain slip (components/OrderSlip.tsx) and the Solana
// slip (app/sol/[id]): header, Buy/Sell tabs, outcome dropdown, chip toggles (Pay with, Slippage), the amount box with
// Bal and MAX, quick amounts, and the summary rows. Markup only; each slip keeps its own logic.
import type { ReactNode, Ref } from "react";
import { ChevronDown } from "lucide-react";

export function SlipHeader({ title = "Order Slip", right }: { title?: string; right?: ReactNode }) {
  return (
    <div className="p-4 border-b border-neutral-200 dark:border-neutral-800 flex justify-between items-center gap-3">
      <h2 className="font-heading font-600 text-base text-black dark:text-white">{title}</h2>
      {right}
    </div>
  );
}

const tabCls = (on: boolean) =>
  `flex-1 py-3 text-xs font-mono uppercase tracking-wider transition-colors ${on ? "text-black dark:text-white border-b-2 border-black dark:border-white font-600" : "text-neutral-400 hover:text-black dark:hover:text-white"}`;

/** Buy / Sell, or a single status tab when trading is closed (`closedLabel`). */
export function SlipTabs<T extends string>({ value, options, onChange, closedLabel }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; closedLabel?: string }) {
  return (
    <div className="flex border-b border-neutral-200 dark:border-neutral-800">
      {closedLabel ? (
        <div className={`${tabCls(true)} text-center`}>{closedLabel}</div>
      ) : (
        options.map((o) => (
          <button key={o.value} type="button" onClick={() => onChange(o.value)} aria-pressed={value === o.value} className={tabCls(value === o.value)}>
            {o.label}
          </button>
        ))
      )}
    </div>
  );
}

export function SlipLabel({ children }: { children: ReactNode }) {
  return <span className="font-mono text-[10px] text-neutral-500 uppercase tracking-widest">{children}</span>;
}

/** The outcome dropdown: "Outcome" on the left, the picked outcome on the right. */
export function SlipOutcomeSelect({ value, options, onChange, selectRef }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; selectRef?: Ref<HTMLSelectElement> }) {
  return (
    <div className="relative bg-white dark:bg-[#0a0a0a] px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 focus-within:border-neutral-400 dark:focus-within:border-neutral-600 transition-colors flex items-center justify-between">
      <SlipLabel>Outcome</SlipLabel>
      <div className="relative">
        <select
          ref={selectRef}
          aria-label="Outcome"
          className="bg-transparent outline-none font-heading font-bold text-sm text-black dark:text-white cursor-pointer appearance-none pr-6 text-right"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value} className="bg-white dark:bg-[#0a0a0a] text-black dark:text-white text-sm">
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown className="absolute right-0 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500 pointer-events-none" />
      </div>
    </div>
  );
}

/** A small chip, picked or not (Pay with, Slippage). */
export function SlipChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`px-2.5 py-1 text-[10px] font-mono rounded transition-colors ${on ? "bg-black dark:bg-white text-white dark:text-black font-bold" : "bg-white dark:bg-neutral-900 text-neutral-500 hover:text-black dark:hover:text-white border border-neutral-200 dark:border-neutral-800"}`}
    >
      {children}
    </button>
  );
}

/** A label on the left and chips on the right (Pay with ETH / USDC, Slippage 0.5 / 1 / 2 / 5%). */
export function SlipChipRow({ label, children, divided }: { label: string; children: ReactNode; divided?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${divided ? "border-b border-neutral-200 dark:border-neutral-800/50 pb-2" : ""}`}>
      <SlipLabel>{label}</SlipLabel>
      <div className="flex gap-1.5">{children}</div>
    </div>
  );
}

/** The amount box: label and Bal on top, a big input and MAX, and an optional line under it. */
export function SlipAmount({
  label, balance, value, onChange, onMax, placeholder = "0.00", inputRef, unit, children,
}: {
  label: string;
  /** Shown as "Bal: <balance>" when set. */
  balance?: ReactNode;
  value: string;
  /** Called with the typed value (a comma becomes a dot) only when it's a number or empty. */
  onChange: (v: string) => void;
  onMax?: () => void;
  placeholder?: string;
  inputRef?: Ref<HTMLInputElement>;
  /** A unit or logo after the input. */
  unit?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="bg-white dark:bg-[#0a0a0a] p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 focus-within:border-neutral-400 dark:focus-within:border-neutral-600 transition-colors">
      <div className="flex justify-between items-center mb-1">
        <p className="font-mono text-[10px] text-neutral-500 uppercase tracking-widest">{label}</p>
        {balance !== undefined && (
          <p className="font-mono text-[10px] text-neutral-500">
            Bal: <span className="text-black dark:text-neutral-300 font-bold tabular-nums">{balance}</span>
          </p>
        )}
      </div>
      <div className="flex items-center gap-3">
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          value={value}
          aria-label={label}
          onChange={(e) => {
            const val = e.target.value.replace(/,/g, ".");
            if (val === "" || /^[0-9]*\.?[0-9]*$/.test(val)) onChange(val);
          }}
          placeholder={placeholder}
          className="w-full bg-transparent outline-none font-heading font-bold text-2xl text-black dark:text-white placeholder:text-neutral-300 dark:placeholder:text-neutral-800"
        />
        {unit}
        {onMax && (
          <button
            type="button"
            onClick={onMax}
            className="px-2.5 py-1 bg-neutral-100 dark:bg-neutral-900 rounded font-mono text-[9px] font-bold uppercase text-neutral-500 hover:text-black dark:hover:text-white transition-colors"
          >
            MAX
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

/** Quick amounts under the amount box. */
export function SlipQuick({ items }: { items: { key: string; label: ReactNode; onClick: () => void; on?: boolean }[] }) {
  return (
    <div className="flex gap-1.5">
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          onClick={it.onClick}
          aria-pressed={it.on}
          className={`flex-1 py-1.5 bg-neutral-50 dark:bg-neutral-900/50 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded border hover:border-neutral-200 dark:hover:border-neutral-700 transition-all font-mono text-[10px] hover:text-black dark:hover:text-white tabular-nums ${it.on ? "border-neutral-300 dark:border-neutral-700 text-black dark:text-white" : "border-transparent text-neutral-500"}`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** The grey box that holds the slippage row and the summary rows. */
export function SlipSummary({ children }: { children: ReactNode }) {
  return <div className="bg-neutral-50 dark:bg-[#0a0a0a] rounded-lg border border-neutral-200 dark:border-neutral-800 px-3 py-3 space-y-3">{children}</div>;
}

/** One summary row: a label and a value. `tone` colours the value; `divided` puts a line above it. */
export function SlipRow({ label, value, tone, divided }: { label: ReactNode; value: ReactNode; tone?: "good" | "bad" | "muted"; divided?: boolean }) {
  const v = tone === "good" ? "text-emerald-700 dark:text-[#00ff87]" : tone === "bad" ? "text-red-600 dark:text-red-400" : tone === "muted" ? "text-neutral-600 dark:text-neutral-400" : "text-black dark:text-white";
  return (
    <div className={`flex justify-between items-center gap-3 text-sm font-sans w-full ${divided ? "mt-2 pt-2 border-t border-neutral-200 dark:border-neutral-800/50" : ""}`}>
      <span className="text-neutral-600 dark:text-neutral-400">{label}</span>
      <span className={`font-semibold tabular-nums text-right ${v}`}>{value}</span>
    </div>
  );
}
