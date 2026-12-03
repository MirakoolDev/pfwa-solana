import { useCallback, useEffect, useMemo, useState } from "react";
import type { Instruction } from "@solana/kit";
import { CLUSTER, HOSTED_APP, explorer } from "../lib/config";
import {
  CURVES, INVALID, PROMISES, SHARE, buyIx, chances, claimCreatorFeesIx, claimIx, computeLimit, fetchConfig, fetchMarket, fetchPositions,
  fmtShares, fmtSol, parseShares, parseSol, payoutFor, pot, proposeIx, question, quoteBuy, quoteSell, sellIx, settleIx, short, spotPrice, utc,
  type SolConfig, type SolMarket, type SolPosition,
} from "../lib/pfwa";
import { readTrades, type Trade } from "../lib/trades";
import { errorText, sendIxs, type WalletState } from "../lib/wallet";
import { COLORS, Row, StatusBadge, btn, fmtPct, ghost, input, label, panel } from "../components/ui";

const QUICK = ["0.05", "0.1", "0.5", "1"];

export default function MarketPage({ id, wallet }: { id: string; wallet: WalletState }) {
  const [m, setM] = useState<SolMarket | null | undefined>(undefined);
  const [cfg, setCfg] = useState<SolConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mine, setMine] = useState<SolPosition[]>([]);
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [tradesError, setTradesError] = useState<string | null>(null);
  const [option, setOption] = useState(0);
  const [amount, setAmount] = useState("0.1");
  const [tx, setTx] = useState<{ busy?: string; error?: string; sig?: string }>({});
  const now = Math.floor(Date.now() / 1000);
  const owner = wallet.owner;

  const load = useCallback(async () => {
    if (!/^\d+$/.test(id)) return setM(null);
    try {
      const [market, c] = await Promise.all([fetchMarket(BigInt(id)), fetchConfig().catch(() => null)]);
      setM(market);
      setCfg(c);
      return market;
    } catch (e) {
      setLoadError((e as Error).message);
      return null;
    }
  }, [id]);

  const loadTrades = useCallback((market: SolMarket) => {
    setTradesError(null);
    readTrades(market.address, market.id)
      .then(setTrades)
      .catch((e) => { setTrades([]); setTradesError((e as Error).message); });
  }, []);

  useEffect(() => {
    setM(undefined);
    setTrades(null);
    load().then((market) => market && loadTrades(market));
  }, [load, loadTrades]);

  useEffect(() => {
    if (m && owner) fetchPositions(owner, m).then(setMine).catch(() => setMine([]));
    else setMine([]);
  }, [m, owner]);

  const lamports = parseSol(amount);
  const quote = useMemo(() => (m && lamports ? quoteBuy(m, option, lamports) : null), [m, option, lamports]);

  async function run(what: string, build: () => Promise<Instruction[]>) {
    if (!wallet.wallet || !wallet.account) return;
    setTx({ busy: what });
    try {
      const sig = await sendIxs(wallet.wallet, wallet.account, await build());
      setTx({ sig });
      const market = await load();
      if (market) loadTrades(market);
    } catch (e) {
      setTx({ error: errorText(e) });
    }
  }

  if (loadError) return <p className="text-red-400 text-sm">Couldn't read market #{id}: {loadError}</p>;
  if (m === undefined) return <p className="text-sm text-muted font-mono">Loading market #{id} from Solana…</p>;
  if (m === null) return <p className="text-sm">No market #{id} on Solana {CLUSTER}. <a href="#/" className="underline">All markets</a></p>;

  const ch = chances(m);
  const open = m.status === 0 && !m.paused && now < Number(m.expirationTime);
  const ended = now >= Number(m.expirationTime);
  const settled = m.status === 3 || m.status === 4;
  const isCreator = !!owner && owner === m.creator;
  const canPropose = m.status === 0 && !!owner && (isCreator ? ended : !!cfg && (owner === cfg.resolver || owner === cfg.admin));
  const finalizeAt = Number(m.proposedAt) + Number(cfg?.disputeWindow ?? 0);
  const voidAt =
    m.status === 0 ? Number(m.expirationTime) + Number(cfg?.resolveTimeout ?? 0) : m.status === 2 ? Number(m.proposedAt) + Number(cfg?.resolveTimeout ?? 0) : Infinity;
  const outcomeName = (o: number) => (o === INVALID ? "Invalid (everyone refunded)" : m.optionNames[o] ?? `Option ${o}`);
  const picked = m.optionNames[option];
  const treasury = cfg?.treasury;
  const connected = !!wallet.account;

  return (
    <div className="space-y-6">
      <a href="#/" className="text-sm text-muted hover:text-white">← All markets</a>

      <header className="space-y-3">
        <div className="flex items-center gap-3 flex-wrap">
          <StatusBadge m={m} now={now} />
          <span className="font-mono text-xs text-muted">Market #{m.id.toString()} · Solana {CLUSTER}</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight break-words">{question(m)}</h1>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-line border border-line">
          {[
            ["Pot", `${fmtSol(pot(m))} SOL`],
            ["Deadline", utc(m.expirationTime)],
            ["Curve", CURVES[m.curve]?.name ?? String(m.curve)],
            ["Promise", PROMISES.find((p) => p.bps === m.promiseBps)?.name ?? `${m.promiseBps / 100}%`],
          ].map(([k, v]) => (
            <div key={k} className="bg-panel p-3 min-w-0">
              <p className={label}>{k}</p>
              <p className="mt-1 text-sm font-mono truncate">{v}</p>
            </div>
          ))}
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px] items-start">
        {/* left: outcomes, status, resolution, trades */}
        <div className="space-y-6 min-w-0">
          <section className={`${panel} divide-y divide-line`}>
            {m.optionNames.map((n, i) => (
              <button
                key={i}
                onClick={() => setOption(i)}
                disabled={!open}
                className={`w-full flex items-center gap-4 p-4 text-left ${open ? "hover:bg-white/[0.03]" : "cursor-default"} ${open && option === i ? "bg-white/[0.04]" : ""}`}
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: COLORS[i % COLORS.length] }} />
                <span className="flex-1 min-w-0">
                  <span className="block font-medium truncate">
                    {n}
                    {m.status === 3 && m.winningOption === i && <span className="ml-2 text-xs text-accent font-mono">WINNER</span>}
                  </span>
                  <span className="block text-xs text-muted font-mono">
                    {fmtSol(m.reserves[i])} SOL in · {fmtSol(spotPrice(m, m.supplies[i]), 9)} SOL / share
                  </span>
                </span>
                <span className="text-xl font-semibold tabular-nums">{fmtPct(ch[i])}</span>
              </button>
            ))}
          </section>

          {(m.status !== 0 || ended) && (
            <section className={`${panel} p-4 text-sm`}>
              {m.status === 0 && <span className="text-muted">Trading has ended. The outcome is proposed next.</span>}
              {m.status === 1 && (
                <>Outcome proposed: <strong>{outcomeName(m.proposedOutcome)}</strong>. {now < finalizeAt ? `Disputes close ${utc(finalizeAt)}.` : "Ready to settle: anyone can settle it."}</>
              )}
              {m.status === 2 && <span className="text-amber-300">Disputed. The admin settles it.</span>}
              {m.status === 3 && <>Resolved: <strong className="text-accent">{m.optionNames[m.winningOption]}</strong>. Winners claim on the right.</>}
              {m.status === 4 && <>Voided: everyone gets back their share of the pot by what they paid in.</>}
            </section>
          )}

          {connected && (canPropose || (m.status === 1 && now >= finalizeAt) || (!!cfg && now >= voidAt)) && (
            <section className={`${panel} p-4 space-y-3`}>
              <p className={label}>Resolve</p>
              <p className="text-xs text-muted leading-relaxed">
                The creator proposes the outcome after the deadline. Anyone can dispute a proposal while the dispute window is open
                {cfg ? ` (${Math.round(Number(cfg.disputeWindow) / 3600)}h)` : ""}; after that anyone can settle it.
              </p>
              {canPropose && (
                <div className="flex flex-wrap gap-2">
                  {[...m.optionNames.map((_, i) => i), INVALID].map((o) => (
                    <button key={o} className={ghost} disabled={!!tx.busy} onClick={() => run("Proposing", async () => [await proposeIx(owner!, m, o)])}>
                      Propose {outcomeName(o)}
                    </button>
                  ))}
                </div>
              )}
              {m.status === 1 && now >= finalizeAt && treasury && (
                <button className={ghost} disabled={!!tx.busy} onClick={() => run("Settling", async () => [await settleIx(owner!, m, treasury)])}>
                  Settle: {outcomeName(m.proposedOutcome)}
                </button>
              )}
              {treasury && now >= voidAt && (
                <button className={ghost} disabled={!!tx.busy} onClick={() => run("Voiding", async () => [await settleIx(owner!, m, treasury)])}>
                  Void (refunds everyone)
                </button>
              )}
            </section>
          )}

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-medium">Recent trades</h2>
              <span className="text-xs text-muted font-mono">from program events</span>
            </div>
            <div className={`${panel} overflow-x-auto`}>
              <table className="w-full text-left text-xs font-mono">
                <thead className="text-muted uppercase tracking-wider">
                  <tr className="border-b border-line">
                    {["Time (UTC)", "Trader", "Outcome", "Type", "Shares", "SOL", "Price after", "Tx"].map((h) => (
                      <th key={h} className="p-3 font-normal whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {!trades || trades.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-4 text-center text-muted">
                        {!trades ? "Reading transactions…" : tradesError ? `Couldn't read trades: ${tradesError}` : "No trades yet."}
                      </td>
                    </tr>
                  ) : (
                    trades.map((t, i) => (
                      <tr key={`${t.sig}-${i}`} className="border-b border-line/60 last:border-0">
                        <td className="p-3 whitespace-nowrap">{new Date(t.timestamp).toISOString().slice(0, 16).replace("T", " ")}</td>
                        <td className="p-3 whitespace-nowrap">
                          <a className="hover:underline" href={explorer("address", t.user)} target="_blank" rel="noreferrer" title={t.user}>{short(t.user)}</a>
                          {owner === t.user && <span className="ml-1.5 text-accent">you</span>}
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: COLORS[t.option % COLORS.length] }} />
                          {m.optionNames[t.option] ?? t.option}
                        </td>
                        <td className={`p-3 ${t.kind === "buy" ? "text-accent" : t.kind === "sell" ? "text-rose-400" : "text-amber-300"}`}>{t.kind}</td>
                        <td className="p-3">{t.shares ? fmtShares(t.shares) : "-"}</td>
                        <td className="p-3">{fmtSol(t.lamports)}</td>
                        <td className="p-3">{t.spotPrice ? fmtSol(t.spotPrice, 9) : "-"}</td>
                        <td className="p-3">
                          <a className="hover:underline text-muted" href={explorer("tx", t.sig)} target="_blank" rel="noreferrer">{t.sig.slice(0, 8)}</a>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className={`${panel} p-4 text-xs text-muted space-y-1.5 font-mono break-all`}>
            <p>Market account <a className="underline hover:text-white" href={explorer("address", m.address)} target="_blank" rel="noreferrer">{m.address}</a></p>
            <p>Creator <a className="underline hover:text-white" href={explorer("address", m.creator)} target="_blank" rel="noreferrer">{m.creator}</a>{isCreator && " (you)"}</p>
            <p>Fees {m.protocolFeeBps / 100}% protocol · {m.creatorFeeBps / 100}% creator · sell tax {m.sellTaxBps / 100}%</p>
            <p>
              Oracle data and the resolver bot live in the hosted app: <a className="underline hover:text-white" href={HOSTED_APP} target="_blank" rel="noreferrer">{HOSTED_APP}</a>
            </p>
            {m.creatorFeesOwed > 0n && (
              <button className={`${ghost} mt-2 font-sans`} disabled={!connected || !!tx.busy} onClick={() => run("Paying the creator", async () => [claimCreatorFeesIx(m)])}>
                Send {fmtSol(m.creatorFeesOwed, 9)} SOL of creator fees to the creator
              </button>
            )}
          </section>
        </div>

        {/* right: order slip */}
        <aside className={`${panel} p-4 space-y-5 lg:sticky lg:top-20`}>
          <h2 className="font-medium">{open ? "Buy" : settled ? "Collect" : "Trading closed"}</h2>

          {open ? (
            <>
              <div className="space-y-2">
                <p className={label}>Outcome</p>
                <div className="grid grid-cols-2 gap-2">
                  {m.optionNames.map((n, i) => (
                    <button
                      key={i}
                      onClick={() => setOption(i)}
                      className={`py-2.5 px-2 border text-sm truncate ${option === i ? "bg-white text-black border-white" : "border-line text-muted hover:text-white hover:border-muted"}`}
                    >
                      {n} · {fmtPct(ch[i])}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <label className={label} htmlFor="amount">Amount (SOL)</label>
                <input id="amount" className={`${input} text-xl font-mono`} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
                <div className="grid grid-cols-4 gap-2">
                  {QUICK.map((q) => (
                    <button key={q} onClick={() => setAmount(q)} className={`py-1.5 border text-xs font-mono ${amount === q ? "border-white" : "border-line text-muted"}`}>{q}</button>
                  ))}
                </div>
              </div>
              {quote && quote.shares > 0n ? (
                <div className="border-t border-line divide-y divide-line">
                  <Row k="You get" v={`${fmtShares(quote.shares)} ${picked} shares`} />
                  <Row k="Fees" v={`${fmtSol(quote.protocolFee + quote.creatorFee, 6)} SOL`} />
                  <Row k="Slippage" v="1%" />
                  <Row k={`Min. payout if ${picked} wins`} v={`${fmtSol(quote.promise)} SOL`} strong />
                </div>
              ) : lamports && quote ? (
                <p className="text-xs text-muted">That amount is too small to buy a share.</p>
              ) : null}
              <button
                className={btn}
                disabled={!connected || !quote || quote.shares === 0n || !!tx.busy || !treasury}
                onClick={() =>
                  lamports && quote && treasury &&
                  run("Buying", async () => [computeLimit(), await buyIx(owner!, m, treasury, option, lamports, (quote.shares * 99n) / 100n)])
                }
              >
                {!connected ? "Connect a wallet to buy" : `Buy ${picked}`}
              </button>
            </>
          ) : (
            <p className="text-sm text-muted">{settled ? "This market has settled." : ended ? "Trading has ended." : "Trading is paused."}</p>
          )}

          {tx.busy && <p className="text-xs text-muted">{tx.busy}: confirm in your wallet…</p>}
          {tx.error && <p className="text-xs text-red-400 break-words">{tx.error}</p>}
          {tx.sig && (
            <p className="text-xs text-accent">
              Done. <a className="underline" href={explorer("tx", tx.sig)} target="_blank" rel="noreferrer">View the transaction</a>
            </p>
          )}

          <div className="space-y-3 border-t border-line pt-4">
            <p className={label}>Your positions</p>
            {!connected ? (
              <p className="text-xs text-muted">Connect a wallet to see your positions.</p>
            ) : mine.length === 0 ? (
              <p className="text-xs text-muted">No positions in this market.</p>
            ) : (
              mine.map((p) => (
                <PositionCard key={p.address} m={m} p={p} open={open} settled={settled} busy={!!tx.busy} treasury={treasury} owner={owner!} run={run} />
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function PositionCard(props: {
  m: SolMarket; p: SolPosition; open: boolean; settled: boolean; busy: boolean; treasury?: SolConfig["treasury"]; owner: NonNullable<WalletState["owner"]>;
  run: (what: string, build: () => Promise<Instruction[]>) => void;
}) {
  const { m, p, open, settled, busy, treasury, owner, run } = props;
  const [sellAmount, setSellAmount] = useState("");
  const shares = parseShares(sellAmount);
  const tooMany = !!shares && shares > p.shares;
  const qs = open && shares && !tooMany ? quoteSell(m, p, shares) : null;
  const payout = settled ? payoutFor(m, p) : 0n;

  return (
    <div className="border border-line p-3 space-y-2">
      <div className="flex justify-between text-sm">
        <span className="font-medium">{m.optionNames[p.option]}</span>
        <span className="font-mono tabular-nums">{fmtShares(p.shares)} shares</span>
      </div>
      <p className="text-[11px] text-muted font-mono">Paid {fmtSol(p.cost)} SOL · min. payout {fmtSol(p.promise)} SOL</p>

      {open && p.shares > 0n && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input className={`${input} py-1.5 text-sm font-mono`} placeholder="Shares to sell" value={sellAmount} onChange={(e) => setSellAmount(e.target.value)} inputMode="decimal" />
            <button className={`${ghost} py-1.5 text-xs`} onClick={() => setSellAmount(`${p.shares / SHARE}.${(p.shares % SHARE).toString().padStart(6, "0")}`)}>Max</button>
          </div>
          {tooMany && <p className="text-[11px] text-red-400">You hold {fmtShares(p.shares)} shares.</p>}
          {qs && (
            <p className="text-[11px] text-muted font-mono">
              You get ~{fmtSol(qs.toSeller)} SOL · sell tax {qs.taxPct.toFixed(1)}%
            </p>
          )}
          <button
            className={`${ghost} w-full`}
            disabled={busy || !qs || !treasury}
            onClick={() => qs && shares && treasury && run("Selling", async () => [computeLimit(), await sellIx(owner, m, treasury, p.option, shares, (qs.toSeller * 98n) / 100n)])}
          >
            Sell
          </button>
        </div>
      )}

      {settled && (
        <button className={btn} disabled={busy} onClick={() => run("Claiming", async () => [await claimIx(owner, m, p.option)])}>
          {payout > 0n ? `Claim ${fmtSol(payout)} SOL` : "Close position (get its rent back)"}
        </button>
      )}
    </div>
  );
}
