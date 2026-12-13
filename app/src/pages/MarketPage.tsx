import { useCallback, useEffect, useMemo, useState } from "react";
import type { Instruction } from "@solana/kit";
import { AlertCircle, ArrowLeft, CheckCircle2, ChevronDown, ExternalLink, Loader2, X } from "lucide-react";
import { CLUSTER, PROGRAM_ID, REPO, explorer } from "../lib/config";
import {
  INVALID, PROMISES, buyIx, chances, claimCreatorFeesIx, claimIx, computeLimit, fetchConfig, fetchMarket, fetchPositions,
  fmtShares, fmtSol, parseSol, payoutFor, pot, proposeIx, question, quoteBuy, quoteSell, reserveAt, sellIx, settleIx, utc,
  type SolConfig, type SolMarket, type SolPosition,
} from "../lib/pfwa";
import { readTrades, type Trade } from "../lib/trades";
import { errorText, sendIxs, type WalletState } from "../lib/wallet";
import { MarketCard, SOL_LOGO, WalletBox, cta, ghost, label, outcomeColor, outcomeHex, panel } from "../components/ui";
import { SlipAmount, SlipHeader, SlipOutcomeSelect, SlipQuick, SlipRow, SlipSummary, SlipTabs } from "../components/SlipParts";
import { CoinRulePanel, useMarketRules, useQuotes } from "../components/coin";
import { DitherAvatar } from "../components/dither-kit/avatar";
import { DitherButton } from "../components/dither-kit/button";
import { DitherPlate } from "../components/dither-kit/plate";
import { Line, LineChart, Tooltip, XAxis, YAxis } from "../components/dither-kit";

const QUICK = ["0.05", "0.1", "0.5", "1"];

export default function MarketPage({ id, wallet }: { id: string; wallet: WalletState }) {
  const [m, setM] = useState<SolMarket | null | undefined>(undefined);
  const [cfg, setCfg] = useState<SolConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mine, setMine] = useState<SolPosition[]>([]);
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [option, setOption] = useState(0);
  const [amount, setAmount] = useState("0.1");
  const [tab, setTab] = useState<"buy" | "sell">("buy");
  const [resolveOpen, setResolveOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tx, setTx] = useState<{ busy?: string; error?: string; sig?: string; done?: string }>({});
  const now = Math.floor(Date.now() / 1000);
  const owner = wallet.owner;

  const load = useCallback(async () => {
    if (!/^\d+$/.test(id)) return setM(null);
    try {
      const [market, c] = await Promise.all([fetchMarket(BigInt(id)), fetchConfig().catch(() => null)]);
      setM(market);
      setCfg(c);
      if (market) readTrades(market.address, market.id).then(setTrades).catch(() => setTrades([]));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [id]);

  useEffect(() => { setM(undefined); setTrades(null); load(); }, [load]);
  useEffect(() => {
    if (m && owner) fetchPositions(owner, m).then(setMine).catch(() => setMine([]));
    else setMine([]);
  }, [m, owner]);

  const rules = useMarketRules(m ? [m] : null);
  const rule = m ? rules[m.id.toString()] : undefined;
  const { data: live } = useQuotes(rule?.coinIds ?? []);

  const lamports = parseSol(amount);
  const quote = useMemo(() => (m && lamports ? quoteBuy(m, option, lamports) : null), [m, option, lamports]);

  // Each side's chance after every trade (its share of the SOL in the sides' reserves), replayed from the trades:
  // each buy or sell moves its side's supply, and the curve gives the reserve at that supply.
  const { chartData, chartConfig } = useMemo(() => {
    if (!m) return { chartData: [], chartConfig: {} };
    const config: Record<string, { label: string; color: ReturnType<typeof outcomeColor> }> = {};
    m.optionNames.forEach((n, i) => { config[n] = { label: n, color: outcomeColor(i) }; });
    const list = (trades ?? []).filter((t) => t.kind !== "claim").sort((a, b) => a.timestamp - b.timestamp);
    // Start from today's supplies minus what these trades did, so a market with older trades than we read still adds up.
    const supply = [...m.supplies.slice(0, m.optionCount)];
    for (const t of list) supply[t.option] -= t.kind === "buy" ? t.shares : -t.shares;
    const row = (ms: number) => {
      const r = supply.map((s) => (s > 0n ? reserveAt(m, s) : 0n));
      const total = r.reduce((a, b) => a + b, 0n);
      const out: Record<string, number | string> = { time: new Date(ms).toISOString().slice(5, 16).replace("T", " ") + " UTC" };
      m.optionNames.forEach((n, i) => { out[n] = total > 0n ? Number((r[i] * 1000n) / total) / 10 : Number((100 / m.optionCount).toFixed(1)); });
      return out;
    };
    const end = Math.min(Date.now(), Number(m.expirationTime) * 1000);
    const first = list[0]?.timestamp ?? end - 3_600_000;
    const start = first - Math.max(60_000, (end - first) * 0.05);
    const rows = [];
    let k = 0;
    for (let s = 0; s <= 120; s++) {
      const at = start + ((end - start) * s) / 120;
      while (k < list.length && list[k].timestamp <= at) {
        const t = list[k++];
        supply[t.option] += t.kind === "buy" ? t.shares : -t.shares;
      }
      rows.push(row(at));
    }
    return { chartData: rows, chartConfig: config };
  }, [m, trades]);

  async function run(what: string, build: () => Promise<Instruction[]>) {
    if (!wallet.wallet || !wallet.account) return;
    setTx({ busy: what });
    try {
      const sig = await sendIxs(wallet.wallet, wallet.account, await build());
      setTx({ sig, done: what });
      await load();
    } catch (e) {
      setTx({ error: errorText(e) });
    }
  }

  if (loadError) return <div className="p-12 text-center font-mono text-sm text-red-500">Couldn&apos;t read market #{id}: {loadError}</div>;
  if (m === undefined) return <div className="p-12 text-center font-mono text-sm text-neutral-500 flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading the market from Solana…</div>;
  if (m === null) return <div className="p-12 text-center font-mono text-sm text-red-500">No market #{id} on Solana {CLUSTER}. <a href="#/" className="underline">All markets</a></div>;

  const ch = chances(m);
  const open = m.status === 0 && !m.paused && now < Number(m.expirationTime);
  const ended = now >= Number(m.expirationTime);
  const settled = m.status === 3 || m.status === 4;
  const isCreator = !!owner && owner === m.creator;
  const canPropose = m.status === 0 && !!owner && (isCreator ? ended : !!cfg && (owner === cfg.resolver || owner === cfg.admin));
  const finalizeAt = Number(m.proposedAt) + Number(cfg?.disputeWindow ?? 0);
  const voidAt = m.status === 0 ? Number(m.expirationTime) + Number(cfg?.resolveTimeout ?? 0) : m.status === 2 ? Number(m.proposedAt) + Number(cfg?.resolveTimeout ?? 0) : Infinity;
  const canResolve = !!owner && (canPropose || (m.status === 1 && now >= finalizeAt) || (!!cfg && now >= voidAt));
  const outcomeName = (o: number) => (o === INVALID ? "Invalid (everyone refunded)" : m.optionNames[o] ?? `Option ${o}`);
  const promise = PROMISES.find((p) => p.bps === m.promiseBps)?.name ?? `${m.promiseBps / 100}%`;
  const picked = m.optionNames[option];
  const treasury = cfg?.treasury;
  const connected = !!wallet.account;
  const images = rule ? rule.coinIds.map((c) => live[c]?.image).filter((x): x is string => !!x) : [];
  const kind = !rule ? "Market" : rule.kind === "highest" ? "VS" : "Target";

  const buyLabel = !connected ? "Connect wallet" : tx.busy === "Buying" ? "Confirm in wallet…" : !lamports ? "Enter an amount" : !quote || quote.shares === 0n ? "Amount too small" : `Buy ${picked}`;
  const buyDisabled = connected && (!!tx.busy || !lamports || !quote || quote.shares === 0n || !treasury);
  const buyClick = () => {
    if (!connected) {
      if (wallet.wallets.length === 1) return wallet.connect(wallet.wallets[0]);
      return document.getElementById("sol-connect")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (lamports && quote && treasury) run("Buying", async () => [computeLimit(), await buyIx(owner!, m, treasury, option, lamports, (quote.shares * 99n) / 100n)]);
  };

  return (
    <div className="flex flex-col lg:flex-row w-full bg-neutral-50 dark:bg-black text-black dark:text-white">
      {/* Left: the market */}
      <div className="flex-1 min-w-0 border-b lg:border-b-0 lg:border-r border-neutral-200 dark:border-neutral-800 p-4 lg:p-6 flex flex-col gap-6">
        <div className="flex justify-between items-center gap-3 flex-wrap">
          <a href="#/" className="flex items-center gap-2 text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white font-mono text-xs uppercase tracking-widest bg-neutral-200 dark:bg-neutral-900 px-3 py-1.5 border border-neutral-300 dark:border-neutral-800">
            <ArrowLeft className="w-3 h-3" /> Solana markets
          </a>
          <span className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-[#9945ff] dark:text-[#14f195] bg-[#9945ff]/10 px-3 py-1.5 border border-[#9945ff]/20">
            <img src={SOL_LOGO} alt="" width={14} height={14} className="rounded-full" />
            Solana{CLUSTER === "devnet" ? " devnet" : ""} · #{m.id.toString()} · {["Open", "Proposed", "Disputed", "Resolved", "Voided"][m.status] ?? "?"}{m.paused ? " · paused" : ""}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3 sm:pl-8">
          <div className="flex items-center gap-3 sm:gap-5 min-w-0">
            <DitherAvatar name={String(m.creator)} className="w-10 h-10 sm:w-12 sm:h-12 rounded-full flex-shrink-0" />
            <div className="min-w-0">
              <h3 className="font-heading font-bold text-sm sm:text-base">{isCreator ? "Your market" : "Creator"}</h3>
              <a href={explorer("address", m.creator)} target="_blank" rel="noreferrer" title={m.creator} className="block font-mono text-[10px] sm:text-xs text-neutral-500 hover:underline truncate">{m.creator}</a>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {canResolve && (
              <button onClick={() => setResolveOpen((v) => !v)} className="flex items-center gap-1.5 bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 hover:bg-emerald-500/20">
                <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-500">Resolve</span>
              </button>
            )}
            <button
              onClick={() => navigator.clipboard?.writeText(window.location.href).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {})}
              className="flex items-center gap-1.5 bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-500 hover:text-black dark:hover:text-white"
            >
              <ExternalLink className="w-3 h-3" /> {copied ? "Copied" : "Share"}
            </button>
          </div>
        </div>

        {resolveOpen && canResolve && (
          <div className={`${panel} p-4 space-y-3`}>
            <p className={label}>Resolve</p>
            <p className="font-mono text-xs text-neutral-500 leading-relaxed">
              The creator proposes the outcome after the deadline. Anyone can dispute a proposal while the dispute window is open
              {cfg ? ` (${Math.round(Number(cfg.disputeWindow) / 3600)}h)` : ""}; then anyone can settle it.
            </p>
            {canPropose && (
              <div className="flex flex-wrap gap-2">
                {[...m.optionNames.map((_, i) => i), INVALID].map((o) => (
                  <button key={o} className={ghost} disabled={!!tx.busy} onClick={() => run("Proposing", async () => [await proposeIx(owner!, m, o)])}>Propose {outcomeName(o)}</button>
                ))}
              </div>
            )}
            {m.status === 1 && now >= finalizeAt && treasury && (
              <button className={ghost} disabled={!!tx.busy} onClick={() => run("Settling", async () => [await settleIx(owner!, m, treasury)])}>Settle: {outcomeName(m.proposedOutcome)}</button>
            )}
            {treasury && now >= voidAt && (
              <button className={ghost} disabled={!!tx.busy} onClick={() => run("Voiding", async () => [await settleIx(owner!, m, treasury)])}>Void (refunds everyone)</button>
            )}
          </div>
        )}

        <MarketCard
          big
          kind={kind}
          question={question(m)}
          images={images}
          outcomes={m.optionNames.map((l, i) => ({ label: l, chance: ch[i] }))}
          m={m}
          now={now}
          potSol={fmtSol(pot(m))}
          trades={(trades ?? []).filter((t) => t.kind !== "claim").length}
          selected={open ? option : undefined}
          onSelect={open ? (i) => { setOption(i); setTab("buy"); } : undefined}
        />

        {rule && (
          <CoinRulePanel m={m} rule={rule} busy={!!tx.busy} onPropose={connected && canPropose ? (o) => run("Proposing", async () => [await proposeIx(owner!, m, o)]) : undefined} />
        )}

        {(m.status !== 0 || ended) && (
          <div className={`${panel} p-4 font-mono text-sm`}>
            {m.status === 0 && <span className="text-neutral-500">Trading has ended. The outcome is proposed next.</span>}
            {m.status === 1 && <>Outcome proposed: <strong>{outcomeName(m.proposedOutcome)}</strong>. {now < finalizeAt ? `Disputes close ${utc(finalizeAt)}.` : "Ready to settle."}</>}
            {m.status === 2 && <span className="text-amber-600">Disputed. The admin settles it.</span>}
            {m.status === 3 && <>Resolved: <strong className="text-emerald-700 dark:text-[#00ff87]">{m.optionNames[m.winningOption]}</strong>. Winners claim in the order slip.</>}
            {m.status === 4 && <>Voided: everyone gets back their share of the pot by what they paid in.</>}
          </div>
        )}

        <details className={`group ${panel} p-4`}>
          <summary className="font-heading text-sm flex items-center justify-between cursor-pointer list-none">
            <span className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-blue-500" /> Resolution Rules</span>
            <ChevronDown className="w-4 h-4 text-neutral-500 group-open:rotate-180 transition-transform" />
          </summary>
          <div className="pt-4 mt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
            <p>Your SOL goes into the side you pick, and each buy raises that side&apos;s price, so earlier is cheaper. When the market settles, the winning side splits all the SOL in the market by shares.</p>
            <p>Every buy locks in a minimum it gets if its side wins ({promise} promise). Selling before the deadline costs at least {m.sellTaxBps / 100}%, most of it kept for the winners.</p>
            <p>
              {rule?.via === "pfwa" ? "pfwa.fun's resolver proposes the outcome onchain from its price data." : rule ? "After the deadline, the creator proposes the outcome CoinGecko's price gives, in one click from this page." : "The creator proposes the outcome onchain after the deadline."}{" "}
              Anyone can dispute it while the dispute window is open{cfg ? ` (${Math.round(Number(cfg.disputeWindow) / 3600)}h)` : ""}; then it settles and winners claim. A market nobody settles in time can be voided, refunding everyone.
            </p>
          </div>
        </details>

        <div className={`w-full h-80 ${panel} relative flex flex-col p-4`}>
          <div className="flex flex-col">
            <span className="font-mono text-xs text-neutral-500">Chance History · each side&apos;s share of the SOL</span>
            <span className="font-mono text-[10px] text-green-500 mt-1">Winners&apos; pot: {fmtSol(m.bonusPot)} SOL · from early sellers, paid to whoever wins</span>
          </div>
          <div className="flex-1 mt-4 overflow-visible relative min-h-[200px]">
            {trades === null ? (
              <div className="absolute inset-0 flex items-center justify-center font-mono text-xs text-neutral-500">Loading price history…</div>
            ) : (
              <LineChart data={chartData} config={chartConfig} margins={{ left: 48, top: 10, bottom: 20, right: 10 }} interactive bloom="low">
                <XAxis dataKey="time" hide />
                <YAxis tickFormatter={(v: number) => `${Math.round(v)}%`} />
                <Tooltip valueFormatter={(v: number) => `${v.toFixed(1)}%`} />
                {Object.keys(chartConfig).map((k) => <Line key={k} dataKey={k} />)}
              </LineChart>
            )}
          </div>
        </div>

        <div className="w-full flex flex-col">
          <div className="flex gap-4 mb-4 border-b border-neutral-200 dark:border-neutral-800">
            <span className="pb-2 font-heading text-sm text-black dark:text-white border-b-2 border-black dark:border-white">Trade History</span>
          </div>
          <div className="border border-neutral-200 dark:border-neutral-800 overflow-x-auto bg-white dark:bg-[#0a0a0a]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 text-xs font-mono text-neutral-500 uppercase tracking-widest">
                  {["Time", "Trader", "Outcome", "Type", "Shares", "SOL", "Price"].map((h) => <th key={h} className="p-3 font-medium">{h}</th>)}
                  <th className="p-3 font-medium text-right">Tx</th>
                </tr>
              </thead>
              <tbody>
                {!trades || trades.length === 0 ? (
                  <tr><td colSpan={8} className="p-4 text-center text-xs font-mono text-neutral-500">{trades ? "No trades yet." : "Loading…"}</td></tr>
                ) : (
                  trades.map((t, i) => (
                    <tr key={`${t.sig}-${i}`} className="border-b border-neutral-100 dark:border-neutral-800/50 font-mono text-xs text-black dark:text-neutral-300">
                      <td className="p-3 whitespace-nowrap">{new Date(t.timestamp).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC</td>
                      <td className="p-3 text-neutral-400 whitespace-nowrap">
                        <a className="hover:underline" href={explorer("address", t.user)} target="_blank" rel="noreferrer" title={t.user}>{t.user.slice(0, 4)}…{t.user.slice(-4)}</a>
                        {owner === t.user && <span className="ml-2 px-1.5 py-0.5 bg-neutral-200 dark:bg-neutral-800 text-[10px] text-neutral-600 dark:text-neutral-400">You</span>}
                      </td>
                      <td className="p-3"><span className="inline-flex items-center gap-2"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: outcomeHex(t.option) }} />{m.optionNames[t.option] ?? `Option ${t.option}`}</span></td>
                      <td className={`p-3 font-bold ${t.kind === "buy" ? "text-emerald-700 dark:text-[#00ff87]" : t.kind === "claim" ? "text-amber-400" : "text-red-400"}`}>{t.kind === "buy" ? "Buy" : t.kind === "claim" ? "Claim" : "Sell"}</td>
                      <td className="p-3">{t.shares ? fmtShares(t.shares) : "-"}</td>
                      <td className="p-3">{fmtSol(t.lamports)}</td>
                      <td className="p-3">{t.spotPrice ? fmtSol(t.spotPrice, 9) : "-"}</td>
                      <td className="p-3 text-right">
                        <a href={explorer("tx", t.sig)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-neutral-400 hover:text-black dark:hover:text-white">{t.sig.slice(0, 6)}… <ExternalLink className="w-3 h-3" /></a>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className={`${panel} p-4 space-y-2`}>
          <p className="font-heading text-sm flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Verified Program</p>
          <div className="font-mono text-[11px] text-neutral-500 space-y-1 break-all">
            <p>Program <a className="underline" href={explorer("address", PROGRAM_ID)} target="_blank" rel="noreferrer">{PROGRAM_ID}</a></p>
            <p>Market account <a className="underline" href={explorer("address", m.address)} target="_blank" rel="noreferrer">{m.address}</a></p>
            <p>Fees {m.protocolFeeBps / 100}% protocol · {m.creatorFeeBps / 100}% creator · sell tax {m.sellTaxBps / 100}%</p>
            <p>Source <a className="underline" href={REPO} target="_blank" rel="noreferrer">{REPO.replace("https://", "")}</a></p>
          </div>
        </div>

        {m.creatorFeesOwed > 0n && (
          <button className={ghost} disabled={!connected || !!tx.busy} onClick={() => run("Paying the creator", async () => [claimCreatorFeesIx(m)])}>
            Send {fmtSol(m.creatorFeesOwed, 9)} SOL of creator fees to the creator
          </button>
        )}
      </div>

      {/* Right: the order slip, built from pfwa.fun's slip parts */}
      <div className="w-full lg:w-[380px] flex flex-col bg-white dark:bg-[#0a0a0a]">
        <div className="p-4 space-y-4 lg:sticky lg:top-[105px]">
          <div className="w-full bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 flex flex-col">
            <SlipHeader right={<span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-neutral-500"><img src={SOL_LOGO} alt="" width={12} height={12} className="rounded-full" />Solana{CLUSTER === "devnet" ? " devnet" : ""}</span>} />
            <SlipTabs value={tab} onChange={setTab} options={[{ value: "buy", label: "Buy" }, { value: "sell", label: "Sell" }]} closedLabel={open ? undefined : settled ? "Settled" : ended ? "Trading closed" : "Paused"} />

            <div className="p-4 flex flex-col gap-3">
              <WalletBox wallet={wallet} />

              {open && tab === "buy" && (
                <>
                  <SlipOutcomeSelect value={String(option)} options={m.optionNames.map((n, i) => ({ value: String(i), label: `${n} · ${Math.round(ch[i])}%` }))} onChange={(v) => setOption(Number(v))} />
                  <SlipAmount label="Amount (SOL)" value={amount} onChange={setAmount} unit={<img src={SOL_LOGO} alt="SOL" width={20} height={20} className="rounded-full flex-shrink-0" />} />
                  <SlipQuick items={QUICK.map((q) => ({ key: q, label: q, on: amount === q, onClick: () => setAmount(q) }))} />
                  <SlipSummary>
                    <SlipRow label="Slippage" value="1%" tone="muted" />
                    <SlipRow label="You get" value={`${quote && quote.shares > 0n ? fmtShares(quote.shares) : "0"} ${picked} shares`} divided />
                    <SlipRow label="Fees" value={`${quote ? fmtSol(quote.protocolFee + quote.creatorFee) : "0"} SOL`} tone="muted" />
                    <SlipRow label={`Min. payout if ${picked} wins`} value={`${quote && quote.shares > 0n ? fmtSol(quote.promise) : "0"} SOL`} tone="good" />
                  </SlipSummary>
                </>
              )}

              {!open && (
                <p className="font-mono text-xs text-neutral-500">
                  {m.status === 3 ? <>Resolved: <strong className="text-emerald-700 dark:text-[#00ff87]">{m.optionNames[m.winningOption]}</strong></> : m.status === 4 ? "Voided: everyone is refunded" : ended ? "Waiting for the outcome" : "Trading is paused"}
                </p>
              )}

              {(tab === "sell" || !open) && connected && (
                mine.length === 0 ? <p className="font-mono text-xs text-neutral-500">No positions in this market.</p> : (
                  <div className="flex flex-col gap-3">
                    {mine.map((p) => <Position key={p.address} m={m} p={p} open={open} settled={settled} busy={!!tx.busy} run={(what, ixs) => run(what, ixs)} owner={owner!} treasury={treasury} />)}
                  </div>
                )
              )}

              {tx.busy && (
                <p className="flex items-center gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 px-3 py-2.5 font-mono text-xs text-neutral-600 dark:text-neutral-300" role="status">
                  <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" /> {tx.busy}… confirm in your wallet
                </p>
              )}
              {tx.error && (
                <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5 font-mono text-xs text-red-600 dark:text-red-400" role="alert">
                  <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
                  <span className="flex-1 min-w-0 break-words">{tx.error}</span>
                  <button type="button" onClick={() => setTx({})} aria-label="Dismiss" className="flex-shrink-0 text-red-500/70 hover:text-red-500"><X className="w-3.5 h-3.5" /></button>
                </div>
              )}
              {tx.sig && (
                <p className="flex items-center gap-2 rounded-lg border border-[#00ff87]/30 bg-[#00ff87]/10 px-3 py-2.5 font-mono text-xs text-emerald-700 dark:text-[#00ff87]" role="status">
                  <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
                  <span className="flex-1">{tx.done ?? "Done"}: confirmed</span>
                  <a className="inline-flex items-center gap-1 underline" href={explorer("tx", tx.sig)} target="_blank" rel="noreferrer">View <ExternalLink className="w-3 h-3" /></a>
                </p>
              )}
            </div>

            {open && tab === "buy" && (
              <div className="p-4 border-t border-neutral-200 dark:border-neutral-800">
                <DitherButton onClick={buyClick} disabled={buyDisabled} color={buyDisabled ? "grey" : "green"} variant="gradient" bloom="low" className={cta}>
                  <DitherPlate invert className="px-4 py-2">
                    {tx.busy === "Buying" && <Loader2 className="w-4 h-4 animate-spin" />}
                    {buyLabel}
                  </DitherPlate>
                </DitherButton>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Position(props: {
  m: SolMarket; p: SolPosition; open: boolean; settled: boolean; busy: boolean; owner: NonNullable<WalletState["owner"]>;
  treasury?: SolConfig["treasury"]; run: (what: string, build: () => Promise<Instruction[]>) => void;
}) {
  const { m, p, open, settled, busy, owner, treasury, run } = props;
  const qs = open && p.shares > 0n ? quoteSell(m, p, p.shares) : null;
  const payout = settled ? payoutFor(m, p) : 0n;
  const half = p.shares / 2n;
  return (
    <div className="bg-white dark:bg-[#0a0a0a] rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-heading font-bold text-sm text-black dark:text-white min-w-0">
          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: outcomeHex(p.option) }} />
          <span className="truncate">{m.optionNames[p.option]}</span>
        </span>
        <span className="font-mono text-xs text-black dark:text-white font-bold tabular-nums">{fmtShares(p.shares)} shares</span>
      </div>
      <div className="space-y-1.5">
        <SlipRow label="Paid" value={`${fmtSol(p.cost)} SOL`} tone="muted" />
        {!settled && <SlipRow label="Min. payout if it wins" value={`${fmtSol(p.promise)} SOL`} tone="good" />}
        {qs && <SlipRow label="Sell tax" value={`${qs.taxPct.toFixed(1)}%`} tone="muted" />}
      </div>
      {qs && treasury && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={busy || half === 0n} className="h-10 rounded-lg border border-neutral-300 dark:border-neutral-700 font-heading font-600 text-xs text-black dark:text-white hover:border-black dark:hover:border-white disabled:opacity-40"
            onClick={() => run("Selling", async () => [computeLimit(), await sellIx(owner, m, treasury, p.option, half, 0n)])}>
            Sell half
          </button>
          <DitherButton color="red" variant="gradient" disabled={busy} className="w-full h-10 font-heading font-600 text-xs"
            onClick={() => run("Selling", async () => [computeLimit(), await sellIx(owner, m, treasury, p.option, p.shares, (qs.toSeller * 98n) / 100n)])}>
            <DitherPlate invert className="px-1 py-1 tabular-nums whitespace-nowrap">Sell all · {fmtSol(qs.toSeller)}</DitherPlate>
          </DitherButton>
        </div>
      )}
      {settled && (
        <DitherButton color={payout > 0n ? "green" : "grey"} variant="gradient" bloom="low" disabled={busy} className={cta}
          onClick={() => run("Claiming", async () => [await claimIx(owner, m, p.option)])}>
          <DitherPlate invert className="px-4 py-2 tabular-nums">{payout > 0n ? `Claim ${fmtSol(payout)} SOL` : "Close position, get rent back"}</DitherPlate>
        </DitherButton>
      )}
    </div>
  );
}
