import { useEffect, useState } from "react";
import { CLUSTER, HOSTED_APP, explorer } from "../lib/config";
import { CURVES, MAX_NAME_BYTES, MAX_OPTION_BYTES, PROMISES, byteLength, createMarketIx, fetchConfig, fmtSol, type SolConfig } from "../lib/pfwa";
import { errorText, sendIxs, type WalletState } from "../lib/wallet";
import { btn, input, label, panel, pill } from "../components/ui";

const FEES = [0, 50, 100, 150, 200];
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;

/** "YYYY-MM-DDTHH:MM" for a datetime-local input, in UTC. */
const toInput = (ms: number) => new Date(ms).toISOString().slice(0, 16);

export default function CreateMarket({ wallet }: { wallet: WalletState }) {
  const [cfg, setCfg] = useState<SolConfig | null>(null);
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [options, setOptions] = useState(["Yes", "No"]);
  const [deadline, setDeadline] = useState(() => toInput(Date.now() + 7 * 86_400_000).slice(0, 14) + "00");
  const [curve, setCurve] = useState(1);
  const [promiseBps, setPromiseBps] = useState(10_000);
  const [fee, setFee] = useState(100);
  const [state, setState] = useState<{ busy?: boolean; error?: string; id?: string; sig?: string }>({});

  useEffect(() => {
    fetchConfig().then(setCfg).catch((e) => setCfgError((e as Error).message));
  }, []);

  // The input is read as UTC, whatever the browser's time zone.
  const deadlineSec = Math.floor(Date.parse(deadline + ":00Z") / 1000);
  const names = options.map((o) => o.trim());
  const problem =
    !q.trim() ? "Write the question" :
    byteLength(q.trim()) > MAX_NAME_BYTES ? `The question is over ${MAX_NAME_BYTES} bytes` :
    names.some((n) => !n) ? "Name every outcome" :
    names.find((n) => byteLength(n) > MAX_OPTION_BYTES) ? `Outcome names are at most ${MAX_OPTION_BYTES} bytes` :
    new Set(names.map((n) => n.toLowerCase())).size !== names.length ? "Outcome names must differ" :
    !Number.isFinite(deadlineSec) ? "Pick a deadline" :
    deadlineSec <= Date.now() / 1000 + 300 ? "The deadline must be at least 5 minutes away" :
    cfg && fee > cfg.maxCreatorFeeBps ? "Fee is above the maximum" :
    cfg?.creationPaused ? "Market creation is paused" :
    null;

  async function create() {
    if (!wallet.wallet || !wallet.account || !wallet.owner || problem) return;
    setState({ busy: true });
    try {
      // The new market's address depends on how many markets exist right now, so read the config fresh.
      const fresh = await fetchConfig();
      const { ix, id } = await createMarketIx(wallet.owner, fresh, {
        name: q.trim(),
        optionNames: names,
        expirationTime: deadlineSec,
        curve,
        creatorFeeBps: fee,
        promiseBps,
      });
      const sig = await sendIxs(wallet.wallet, wallet.account, [ix]);
      setState({ id: id.toString(), sig });
    } catch (e) {
      setState({ error: errorText(e) });
    }
  }

  if (state.id) {
    return (
      <div className={`${panel} p-6 space-y-4 max-w-xl`}>
        <h1 className="text-2xl font-semibold">Market #{state.id} is live onchain</h1>
        <p className="text-sm text-muted">
          After the deadline, propose the outcome from the market page. <a className="underline" href={explorer("tx", state.sig!)} target="_blank" rel="noreferrer">View the transaction</a>
        </p>
        <a href={`#/market/${state.id}`} className="inline-block bg-accent text-black px-4 py-2.5 font-semibold">Open the market</a>
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Create a market</h1>
        <p className="text-sm text-muted leading-relaxed">
          Opens a market in the PFWA program on Solana {CLUSTER}, signed by your wallet. You earn your fee on every buy. Markets made here
          are settled by you: propose the outcome after the deadline, and anyone can settle it once the dispute window passes. For
          markets that settle themselves from price data, use the hosted app at <a className="underline" href={HOSTED_APP} target="_blank" rel="noreferrer">{HOSTED_APP}</a>.
        </p>
      </header>

      <div className={`${panel} p-5 space-y-6`}>
        <div className="space-y-2">
          <label className={label} htmlFor="q">Question</label>
          <input id="q" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Will SOL close above $300 on Dec 31?" />
          <p className="text-[11px] text-muted font-mono">{byteLength(q.trim())}/{MAX_NAME_BYTES} bytes</p>
        </div>

        <div className="space-y-2">
          <p className={label}>Outcomes ({MIN_OPTIONS} to {MAX_OPTIONS})</p>
          {options.map((o, i) => (
            <div key={i} className="flex gap-2">
              <input
                className={input}
                value={o}
                aria-label={`Outcome ${i + 1}`}
                onChange={(e) => setOptions((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))}
              />
              {options.length > MIN_OPTIONS && (
                <button className="px-3 border border-line text-muted hover:text-white" aria-label={`Remove outcome ${i + 1}`} onClick={() => setOptions((xs) => xs.filter((_, j) => j !== i))}>
                  ×
                </button>
              )}
            </div>
          ))}
          {options.length < MAX_OPTIONS && (
            <button className="text-sm text-muted underline hover:text-white" onClick={() => setOptions((xs) => [...xs, ""])}>Add an outcome</button>
          )}
        </div>

        <div className="space-y-2">
          <label className={label} htmlFor="deadline">Deadline (UTC)</label>
          <input id="deadline" type="datetime-local" className={`${input} font-mono`} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          {Number.isFinite(deadlineSec) && <p className="text-[11px] text-muted font-mono">Trading closes {new Date(deadlineSec * 1000).toISOString().replace("T", " ").slice(0, 16)} UTC</p>}
        </div>

        <div className="space-y-2">
          <p className={label}>Curve: how fast the price climbs</p>
          <div className="flex flex-wrap gap-2">
            {CURVES.map((c) => <button key={c.id} className={pill(curve === c.id)} onClick={() => setCurve(c.id)}>{c.name}</button>)}
          </div>
          <p className="text-xs text-muted">{CURVES[curve].note}</p>
        </div>

        <div className="space-y-2">
          <p className={label}>Promise: what every buy is guaranteed if it wins</p>
          <div className="flex flex-wrap gap-2">
            {PROMISES.map((p) => <button key={p.bps} className={pill(promiseBps === p.bps)} onClick={() => setPromiseBps(p.bps)}>{p.name}</button>)}
          </div>
          <p className="text-xs text-muted">{PROMISES.find((p) => p.bps === promiseBps)?.note}</p>
        </div>

        <div className="space-y-2">
          <p className={label}>Your fee on every buy</p>
          <div className="flex flex-wrap gap-2">
            {FEES.filter((f) => !cfg || f <= cfg.maxCreatorFeeBps).map((f) => (
              <button key={f} className={pill(fee === f)} onClick={() => setFee(f)}>{f / 100}%</button>
            ))}
          </div>
          <p className="text-xs text-muted">
            Protocol fee {cfg ? cfg.protocolFeeBps / 100 : "…"}% · sell tax {cfg ? cfg.sellTaxBps / 100 : "…"}%
          </p>
        </div>
      </div>

      {cfgError && <p className="text-sm text-red-400">Couldn't read the program's config: {cfgError}</p>}
      {state.error && <p className="text-sm text-red-400 break-words">{state.error}</p>}

      <div className="space-y-2">
        <button className={btn} disabled={!wallet.account || !cfg || !!problem || state.busy} onClick={create}>
          {state.busy ? "Confirm in your wallet…" : !wallet.account ? "Connect a wallet to create" : problem ?? `Create market · ${cfg ? fmtSol(cfg.creationFee) : "…"} SOL`}
        </button>
        <p className="text-[11px] text-muted text-center">
          Plus about 0.006 SOL rent for the market's account.
          {cfg && cfg.maxPot > 0n && <> Each market holds at most {fmtSol(cfg.maxPot)} SOL until the program is audited.</>}
          {CLUSTER === "devnet" && <> Devnet: test SOL only.</>}
        </p>
      </div>
    </div>
  );
}
