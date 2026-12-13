import { useEffect, useState } from "react";
import { ExternalLink, Loader2, Search, X } from "lucide-react";
import { CLUSTER, HOSTED_APP, explorer } from "../lib/config";
import { CURVES, MAX_NAME_BYTES, MAX_OPTION_BYTES, PROMISES, byteLength, createMarketIx, fetchConfig, fmtSol, type SolConfig } from "../lib/pfwa";
import { errorText, sendIxs, type WalletState } from "../lib/wallet";
import { SOL_LOGO, cta, input, label, panel, seg } from "../components/ui";
import { CoinLogo, PoweredByCoinGecko, Sparkline, useQuotes } from "../components/coin";
import { DitherButton } from "../components/dither-kit/button";
import { DitherPlate } from "../components/dither-kit/plate";
import { fmtNumber, ruleSuffix, searchCoins, trendingCoins, usd, type Coin } from "../lib/coingecko";

const FEES = [0, 50, 100, 150, 200];
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;
const MOVES = [0.8, 0.9, 1.1, 1.25, 1.5, 2];

/** "YYYY-MM-DDTHH:MM" for a datetime-local input, in UTC. */
const toInput = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const step = "font-mono text-[11px] uppercase tracking-widest text-neutral-500";
const pick = (on: boolean) =>
  `px-3 py-1.5 border font-mono text-xs font-bold transition-colors ${on ? "bg-black text-white dark:bg-white dark:text-black border-transparent" : "border-neutral-300 dark:border-neutral-700 text-neutral-500 hover:text-black dark:hover:text-white"}`;

export default function CreateMarket({ wallet }: { wallet: WalletState }) {
  const [cfg, setCfg] = useState<SolConfig | null>(null);
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [kind, setKind] = useState<"coin" | "custom">("coin");
  const [coin, setCoin] = useState<Coin | null>(null);
  const [target, setTarget] = useState("");
  const { data: live } = useQuotes(coin ? [coin.id] : []);
  const quote = coin ? live[coin.id] : undefined;
  const [q, setQ] = useState("");
  const [options, setOptions] = useState(["Yes", "No"]);
  const [deadline, setDeadline] = useState(() => toInput(Date.now() + 7 * 86_400_000).slice(0, 14) + "00");
  const [curve, setCurve] = useState(1);
  const [promiseBps, setPromiseBps] = useState(10_000);
  const [fee, setFee] = useState(100);
  const [state, setState] = useState<{ busy?: boolean; error?: string; id?: string; sig?: string }>({});

  useEffect(() => { fetchConfig().then(setCfg).catch((e) => setCfgError((e as Error).message)); }, []);

  // The deadline input is read as UTC, whatever the browser's time zone.
  const deadlineSec = Math.floor(Date.parse(deadline + ":00Z") / 1000);
  const targetUsd = Number(target);
  const coinReady = kind === "coin" && !!coin && Number.isFinite(targetUsd) && targetUsd > 0;
  const deadlineText = Number.isFinite(deadlineSec) ? new Date(deadlineSec * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "";
  const coinQuestion = coin ? `Will ${coin.name} (${coin.symbol.toUpperCase()}) be above ${usd(targetUsd || 0)} on ${deadlineText}?` : "";
  // A coin market's onchain name is its question plus its rule, which the market page and anyone else can read back.
  const fullName = kind === "coin" ? (coinReady ? coinQuestion + ruleSuffix({ coinId: coin!.id, target: targetUsd }) : "") : q.trim();
  const names = kind === "coin" ? ["Yes", "No"] : options.map((o) => o.trim());
  const problem =
    kind === "coin" && !coin ? "Pick a coin" :
    kind === "coin" && !coinReady ? "Set a target price" :
    !fullName ? "Write the question" :
    byteLength(fullName) > MAX_NAME_BYTES ? `The question is over ${MAX_NAME_BYTES} bytes` :
    names.some((n) => !n) ? "Name every outcome" :
    names.find((n) => byteLength(n) > MAX_OPTION_BYTES) ? `Outcome names are at most ${MAX_OPTION_BYTES} bytes` :
    new Set(names.map((n) => n.toLowerCase())).size !== names.length ? "Outcome names must differ" :
    !Number.isFinite(deadlineSec) ? "Pick a deadline" :
    deadlineSec <= Date.now() / 1000 + 300 ? "The deadline must be at least 5 minutes away" :
    cfg && fee > cfg.maxCreatorFeeBps ? "Fee is above the maximum" :
    cfg?.creationPaused ? "Market creation is paused" :
    null;

  async function create() {
    if (!wallet.account) {
      if (wallet.wallets.length === 1) return wallet.connect(wallet.wallets[0]);
      return document.getElementById("create-wallets")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (!wallet.wallet || !wallet.owner || problem) return;
    setState({ busy: true });
    try {
      // The new market's address depends on how many markets exist right now, so read the config fresh.
      const fresh = await fetchConfig();
      const { ix, id } = await createMarketIx(wallet.owner, fresh, { name: fullName, optionNames: names, expirationTime: deadlineSec, curve, creatorFeeBps: fee, promiseBps });
      const sig = await sendIxs(wallet.wallet, wallet.account, [ix]);
      setState({ id: id.toString(), sig });
    } catch (e) {
      setState({ error: errorText(e) });
    }
  }

  if (state.id) {
    return (
      <div className="bg-neutral-50 dark:bg-[#0a0a0a] min-h-[60vh] p-4 sm:p-6">
        <div className={`max-w-xl mx-auto mt-10 ${panel} p-6 space-y-4`}>
          <p className={step}>Market created</p>
          <h1 className="font-heading text-3xl font-bold">Market #{state.id} is live onchain</h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {kind === "coin" ? "After the deadline, open the market: it reads CoinGecko's price at the deadline and you propose the outcome in one click." : "After the deadline, propose the outcome from the market page."}{" "}
            <a className="underline" href={explorer("tx", state.sig!)} target="_blank" rel="noreferrer">View the transaction</a>
          </p>
          <a href={`#/market/${state.id}`} className="inline-block font-mono text-xs uppercase tracking-widest px-4 py-2.5 bg-black text-white dark:bg-white dark:text-black font-bold">Open the market</a>
        </div>
      </div>
    );
  }

  const buttonText = state.busy ? "Confirm in your wallet…" : !wallet.account ? "Connect wallet" : problem ?? `Create market · ${cfg ? fmtSol(cfg.creationFee) : "…"} SOL`;

  return (
    <div className="bg-white dark:bg-black p-4 sm:p-6">
      <div className="max-w-[640px] mx-auto py-8 space-y-8">
        <header className="space-y-3">
          <p className={step}>Prediction market · Solana{CLUSTER === "devnet" ? " devnet" : ""}</p>
          <h1 className="font-heading text-4xl font-bold tracking-tight">Create a Market</h1>
        </header>

        <div className="space-y-3">
          <div className="inline-flex p-1 border border-neutral-200 dark:border-neutral-800">
            <button className={seg(kind === "coin")} onClick={() => setKind("coin")}>Coin price</button>
            <button className={seg(kind === "custom")} onClick={() => setKind("custom")}>Any question</button>
          </div>
          <p className="font-mono text-sm text-neutral-500 leading-relaxed">
            {kind === "coin" ? (
              <>Will a coin be above a price at the deadline? Priced and decided by <strong className="text-black dark:text-white">CoinGecko</strong>: after the deadline the market page reads its price and you propose the outcome in one click.</>
            ) : (
              <>Any question with 2 to 6 outcomes. You propose the outcome after the deadline. For markets that settle themselves, use <a className="underline" href={HOSTED_APP} target="_blank" rel="noreferrer">pfwa.fun/sol</a>.</>
            )}
          </p>
        </div>

        <div className="border-t border-neutral-200 dark:border-neutral-800" />

        {kind === "coin" ? (
          <>
            <section className="space-y-3">
              <p className={step}>Step 1 · Pick a coin</p>
              {coin ? (
                <div className={`${panel} p-4 space-y-4`}>
                  <div className="flex items-center gap-3">
                    <CoinLogo q={quote ?? coin} size={40} />
                    <div className="flex-1 min-w-0">
                      <p className="font-heading font-bold text-lg leading-tight">{coin.name} <span className="font-mono text-xs text-neutral-500">{coin.symbol.toUpperCase()}</span></p>
                      <p className="font-mono text-sm">
                        {quote ? usd(quote.price) : "…"}
                        {quote?.change24h != null && <span className={quote.change24h >= 0 ? "text-emerald-700 dark:text-[#00ff87]" : "text-red-600 dark:text-red-400"}> {quote.change24h >= 0 ? "+" : ""}{quote.change24h.toFixed(2)}%</span>}
                      </p>
                    </div>
                    <button onClick={() => { setCoin(null); setTarget(""); }} className="p-2 text-neutral-500 hover:text-black dark:hover:text-white" aria-label="Pick another coin"><X className="w-4 h-4" /></button>
                  </div>
                  {quote && (
                    <div className="space-y-1">
                      <p className={label}>Last 7 days</p>
                      <Sparkline points={quote.sparkline} target={coinReady ? targetUsd : undefined} width={590} height={72} />
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <a className="inline-flex items-center gap-1 font-mono text-[11px] text-neutral-500 hover:text-black dark:hover:text-white underline" href={`https://www.coingecko.com/en/coins/${coin.id}`} target="_blank" rel="noreferrer">
                      {coin.name} on CoinGecko <ExternalLink className="w-3 h-3" />
                    </a>
                    <PoweredByCoinGecko />
                  </div>
                </div>
              ) : (
                <CoinPicker onPick={(c) => { setCoin(c); setTarget(""); }} />
              )}
            </section>

            {coin && (
              <section className="space-y-3">
                <p className={step}>Step 2 · Set a target</p>
                <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] focus-within:border-neutral-400 dark:focus-within:border-neutral-600">
                  <span className="pl-3 font-heading font-bold text-xl text-neutral-400">$</span>
                  <input aria-label="Target price in USD" className="w-full bg-transparent px-2 py-3 font-heading font-bold text-xl outline-none" value={target}
                    onChange={(e) => setTarget(e.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" placeholder={quote ? fmtNumber(quote.price) : "0.00"} />
                </div>
                {quote && (
                  <div className="flex flex-wrap gap-2">
                    {MOVES.map((x) => {
                      const v = fmtNumber(Number((quote.price * x).toPrecision(2)));
                      return (
                        <button key={x} className={pick(target === v)} onClick={() => setTarget(v)}>
                          {x > 1 ? "+" : ""}{Math.round((x - 1) * 100)}%
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </>
        ) : (
          <section className="space-y-5">
            <div className="space-y-2">
              <label className={step} htmlFor="q">Step 1 · The question</label>
              <input id="q" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Will SOL close above $300 on Dec 31?" />
              <p className="font-mono text-[10px] text-neutral-500">{byteLength(q.trim())}/{MAX_NAME_BYTES} bytes</p>
            </div>
            <div className="space-y-2">
              <p className={step}>Step 2 · Outcomes ({MIN_OPTIONS} to {MAX_OPTIONS})</p>
              {options.map((o, i) => (
                <div key={i} className="flex gap-2">
                  <input className={input} value={o} aria-label={`Outcome ${i + 1}`} onChange={(e) => setOptions((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))} />
                  {options.length > MIN_OPTIONS && (
                    <button className="px-3 border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white" aria-label={`Remove outcome ${i + 1}`} onClick={() => setOptions((xs) => xs.filter((_, j) => j !== i))}>
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              {options.length < MAX_OPTIONS && <button className="font-mono text-xs text-neutral-500 underline hover:text-black dark:hover:text-white" onClick={() => setOptions((xs) => [...xs, ""])}>Add an outcome</button>}
            </div>
          </section>
        )}

        <section className="space-y-3">
          <label className={step} htmlFor="deadline">Step 3 · Deadline (UTC)</label>
          <input id="deadline" type="datetime-local" className={input} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {[["1 hour", 3600], ["1 day", 86_400], ["3 days", 3 * 86_400], ["1 week", 7 * 86_400]].map(([l, s]) => (
              <button key={l} className={pick(false)} onClick={() => setDeadline(toInput(Math.ceil((Date.now() + Number(s) * 1000) / 3_600_000) * 3_600_000))}>{l}</button>
            ))}
          </div>
        </section>

        {kind === "coin" && coinReady && (
          <section className={`${panel} p-4 space-y-2`}>
            <p className={label}>Your market</p>
            <div className="flex items-start gap-3">
              <CoinLogo q={quote ?? coin!} size={36} />
              <p className="font-heading font-bold text-lg leading-snug">{coinQuestion}</p>
            </div>
            <p className="font-mono text-[11px] text-neutral-500 leading-relaxed">
              YES if CoinGecko&apos;s last USD price for {coin!.name} at or before {deadlineText} is above {usd(targetUsd)}, otherwise NO. The rule is stored onchain with the market, so anyone can check it. {byteLength(fullName)}/{MAX_NAME_BYTES} bytes
            </p>
          </section>
        )}

        <details className={`group ${panel} p-4`}>
          <summary className="font-heading text-sm flex items-center justify-between cursor-pointer list-none">
            <span>Curve, promise and your fee</span>
            <span className="font-mono text-[11px] text-neutral-500">{CURVES[curve].name} · {PROMISES.find((p) => p.bps === promiseBps)?.name} · {fee / 100}%</span>
          </summary>
          <div className="pt-4 mt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-5">
            <div className="space-y-2">
              <p className={label}>Curve: how fast the price climbs</p>
              <div className="flex flex-wrap gap-2">{CURVES.map((c) => <button key={c.id} className={pick(curve === c.id)} onClick={() => setCurve(c.id)}>{c.name}</button>)}</div>
              <p className="text-xs text-neutral-500">{CURVES[curve].note}</p>
            </div>
            <div className="space-y-2">
              <p className={label}>Promise: what every buy is guaranteed if it wins</p>
              <div className="flex flex-wrap gap-2">{PROMISES.map((p) => <button key={p.bps} className={pick(promiseBps === p.bps)} onClick={() => setPromiseBps(p.bps)}>{p.name}</button>)}</div>
              <p className="text-xs text-neutral-500">{PROMISES.find((p) => p.bps === promiseBps)?.note}</p>
            </div>
            <div className="space-y-2">
              <p className={label}>Your fee on every buy</p>
              <div className="flex flex-wrap gap-2">{FEES.filter((f) => !cfg || f <= cfg.maxCreatorFeeBps).map((f) => <button key={f} className={pick(fee === f)} onClick={() => setFee(f)}>{f / 100}%</button>)}</div>
              <p className="text-xs text-neutral-500">Protocol fee {cfg ? cfg.protocolFeeBps / 100 : "…"}% · sell tax {cfg ? cfg.sellTaxBps / 100 : "…"}%</p>
            </div>
          </div>
        </details>

        {!wallet.account && wallet.wallets.length > 1 && (
          <div id="create-wallets" className="grid gap-1.5">
            {wallet.wallets.map((w) => (
              <button key={w.name} type="button" onClick={() => wallet.connect(w)} className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-200 dark:border-neutral-800 font-heading font-bold text-sm hover:border-neutral-400 dark:hover:border-neutral-600">
                <img src={w.icon} alt="" width={18} height={18} /> {w.name}
                <span className="ml-auto font-mono text-[10px] font-normal uppercase tracking-widest text-neutral-500">Connect</span>
              </button>
            ))}
          </div>
        )}

        {cfgError && <p className="font-mono text-xs text-red-500">Couldn&apos;t read the program&apos;s config: {cfgError}</p>}
        {state.error && <p className="font-mono text-xs text-red-500 break-words">{state.error}</p>}

        <div className="space-y-2">
          <DitherButton onClick={create} disabled={!!wallet.account && (!cfg || !!problem || !!state.busy)} color={wallet.account && (problem || !cfg) ? "grey" : "green"} variant="gradient" bloom="low" className={cta}>
            <DitherPlate invert className="px-4 py-2">
              {state.busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {buttonText}
            </DitherPlate>
          </DitherButton>
          <p className="flex items-center justify-center gap-1.5 font-mono text-[10px] text-neutral-500 text-center">
            <img src={SOL_LOGO} alt="" width={12} height={12} className="rounded-full" />
            Plus about 0.006 SOL rent for the market&apos;s account.
            {cfg && cfg.maxPot > 0n && <> Each market holds at most {fmtSol(cfg.maxPot, 0)} SOL until the program is audited.</>}
          </p>
        </div>
      </div>
    </div>
  );
}

/** CoinGecko coin search as pfwa.fun's list: logo, name, ticker, price and 24h change; trending before anything is typed. */
function CoinPicker({ onPick }: { onPick: (c: Coin) => void }) {
  const [text, setText] = useState("");
  const [results, setResults] = useState<Coin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: prices } = useQuotes((results ?? []).map((c) => c.id));

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      (text.trim() ? searchCoins(text) : trendingCoins())
        .then((r) => live && (setResults(r), setError(null)))
        .catch((e) => live && setError((e as Error).message));
    }, text.trim() ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [text]);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] px-3 focus-within:border-neutral-400 dark:focus-within:border-neutral-600">
        <Search className="w-4 h-4 text-neutral-500 flex-shrink-0" />
        <input aria-label="Search coins" className="w-full bg-transparent py-3 font-mono text-sm outline-none placeholder:text-neutral-500" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search any coin on CoinGecko: bonk, jup, fartcoin…" autoComplete="off" />
      </div>
      <div className="flex items-center justify-between">
        <p className={step}>{text.trim() ? "Results" : "Trending on CoinGecko"}</p>
        <PoweredByCoinGecko />
      </div>
      {error ? (
        <p className="font-mono text-xs text-red-500">{error}</p>
      ) : !results ? (
        <p className="font-mono text-xs text-neutral-500 flex items-center gap-2"><Loader2 className="w-3 h-3 animate-spin" /> Loading…</p>
      ) : results.length === 0 ? (
        <p className="font-mono text-xs text-neutral-500">No coins match.</p>
      ) : (
        <div className="border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800">
          {results.map((c) => {
            const p = prices[c.id];
            return (
              <button key={c.id} onClick={() => onPick(c)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900/60 transition-colors">
                <CoinLogo q={p ?? c} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="font-mono text-sm font-bold">{c.name}</span>{" "}
                  <span className="font-mono text-[11px] text-neutral-500">{c.symbol.toUpperCase()}</span>
                </span>
                <span className="text-right font-mono">
                  <span className="block text-sm font-bold tabular-nums">{p ? usd(p.price) : ""}</span>
                  {p?.change24h != null && <span className={`block text-[10px] tabular-nums ${p.change24h >= 0 ? "text-emerald-700 dark:text-[#00ff87]" : "text-red-600 dark:text-red-400"}`}>{p.change24h >= 0 ? "+" : ""}{p.change24h.toFixed(2)}%</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
