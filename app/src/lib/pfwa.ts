// PFWA markets on Solana: addresses, reading accounts, building instructions, and the program's maths for quotes.
// The maths mirrors programs/pfwa_markets/src/curve.rs exactly (BigInt, same rounding), so a quote here is what the
// program will do. Account layouts follow programs/pfwa_markets/src/lib.rs (see ../deploy/pfwa_markets.idl.json).
import {
  AccountRole,
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Address,
  type Instruction,
} from "@solana/kit";
import { PROGRAM_ID, rawRpc } from "./config";

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
export const LAMPORTS = 1_000_000_000n;
export const SHARE = 1_000_000n; // raw units per whole share
const BPS = 10_000n;
export const INVALID = 255;
export const STATUS = ["Open", "Outcome proposed", "Disputed", "Resolved", "Voided"] as const;
export const CURVES = [
  { id: 0, name: "Steep", note: "Linear: the price climbs fastest. Early buyers gain the most." },
  { id: 1, name: "Balanced", note: "Square root: a steady climb. The default." },
  { id: 2, name: "Gentle", note: "Logarithmic: flattens out, so late buyers pay less extra." },
] as const;
export const PROMISES = [
  { bps: 10_000, name: "Strong", note: "Each buy locks in its full share of the pot at the time, if its side wins." },
  { bps: 5_000, name: "Balanced", note: "Each buy locks in half of what its share of the pot is worth above its cost." },
  { bps: 0, name: "None", note: "Each buy locks in only its cost back, if its side wins." },
] as const;

// ── Addresses ──────────────────────────────────────────────────────────────────────────────────────────────────

const enc = new TextEncoder();
const addrEnc = getAddressEncoder();
const u64le = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
const pda = async (seeds: (Uint8Array | string)[]) =>
  (await getProgramDerivedAddress({ programAddress: PROGRAM_ID, seeds: seeds.map((s) => (typeof s === "string" ? enc.encode(s) : s)) }))[0];

export const configAddress = () => pda(["config"]);
export const vaultAddress = () => pda(["buyback"]);
export const marketAddress = (id: bigint | number) => pda(["market", u64le(BigInt(id))]);
export const positionAddress = (market: Address, owner: Address, option: number) =>
  pda(["position", addrEnc.encode(market) as Uint8Array, addrEnc.encode(owner) as Uint8Array, Uint8Array.of(option)]);

// ── Reading accounts (Borsh, by hand) ──────────────────────────────────────────────────────────────────────────

const DISC = {
  Config: [155, 12, 170, 224, 30, 250, 204, 130],
  Market: [219, 190, 213, 55, 0, 227, 198, 154],
  Position: [170, 188, 143, 228, 122, 64, 247, 208],
};
const addrDec = getAddressDecoder();
const dec = new TextDecoder();

class Reader {
  private v: DataView;
  o = 8; // after the account discriminator
  constructor(private b: Uint8Array) {
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  u8() { return this.b[this.o++]; }
  bool() { return this.u8() !== 0; }
  u16() { const x = this.v.getUint16(this.o, true); this.o += 2; return x; }
  u32() { const x = this.v.getUint32(this.o, true); this.o += 4; return x; }
  u64() { const x = this.v.getBigUint64(this.o, true); this.o += 8; return x; }
  i64() { const x = this.v.getBigInt64(this.o, true); this.o += 8; return x; }
  addr() { const a = addrDec.decode(this.b.subarray(this.o, this.o + 32)); this.o += 32; return a; }
  str() { const n = this.u32(); const s = dec.decode(this.b.subarray(this.o, this.o + n)); this.o += n; return s; }
  arr(n: number) { return Array.from({ length: n }, () => this.u64()); }
}

export type SolConfig = {
  admin: Address; resolver: Address; treasury: Address; creationFee: bigint; protocolFeeBps: number; maxCreatorFeeBps: number;
  protocolTreasuryBps: number; sellTaxBps: number; sellPotBps: number; sellProtocolBps: number; sellCreatorBps: number;
  basePrice: bigint; doublingShares: bigint; maxPot: bigint; disputeWindow: bigint; disputeBond: bigint; resolveTimeout: bigint;
  maxDailyMarkets: number; creationPaused: boolean; marketCount: bigint;
};
export function decodeConfig(b: Uint8Array): SolConfig {
  const r = new Reader(b);
  return {
    admin: r.addr(), resolver: r.addr(), treasury: r.addr(), creationFee: r.u64(), protocolFeeBps: r.u16(), maxCreatorFeeBps: r.u16(),
    protocolTreasuryBps: r.u16(), sellTaxBps: r.u16(), sellPotBps: r.u16(), sellProtocolBps: r.u16(), sellCreatorBps: r.u16(),
    basePrice: r.u64(), doublingShares: r.u64(), maxPot: r.u64(), disputeWindow: r.i64(), disputeBond: r.u64(), resolveTimeout: r.i64(),
    maxDailyMarkets: r.u32(), creationPaused: r.bool(), marketCount: r.u64(),
  };
}

export type SolMarket = {
  address: Address; id: bigint; creator: Address; feeRecipient: Address; marketType: number; name: string; optionNames: string[];
  optionCount: number; expirationTime: bigint; curve: number; basePrice: bigint; doublingShares: bigint; protocolFeeBps: number;
  creatorFeeBps: number; protocolTreasuryBps: number; sellTaxBps: number; sellPotBps: number; sellCreatorBps: number; promiseBps: number;
  supplies: bigint[]; reserves: bigint[]; promised: bigint[]; bonusPot: bigint; totalCost: bigint; creatorFeesOwed: bigint; paused: boolean;
  status: number; proposedOutcome: number; proposedAt: bigint; proposer: Address; disputer: Address; disputeBond: bigint; winningOption: number;
  finalPot: bigint; finalPromised: bigint; finalSupply: bigint; finalCost: bigint; payoutLeft: bigint;
};
export function decodeMarket(addr: Address, b: Uint8Array): SolMarket {
  const r = new Reader(b);
  const id = r.u64(), creator = r.addr(), feeRecipient = r.addr(), marketType = r.u8(), name = r.str();
  const optionNames = Array.from({ length: r.u32() }, () => r.str());
  return {
    address: addr, id, creator, feeRecipient, marketType, name, optionNames,
    optionCount: r.u8(), expirationTime: r.i64(), curve: r.u8(), basePrice: r.u64(), doublingShares: r.u64(), protocolFeeBps: r.u16(),
    creatorFeeBps: r.u16(), protocolTreasuryBps: r.u16(), sellTaxBps: r.u16(), sellPotBps: r.u16(), sellCreatorBps: r.u16(), promiseBps: r.u16(),
    supplies: r.arr(10), reserves: r.arr(10), promised: r.arr(10), bonusPot: r.u64(), totalCost: r.u64(), creatorFeesOwed: r.u64(), paused: r.bool(),
    status: r.u8(), proposedOutcome: r.u8(), proposedAt: r.i64(), proposer: r.addr(), disputer: r.addr(), disputeBond: r.u64(), winningOption: r.u8(),
    finalPot: r.u64(), finalPromised: r.u64(), finalSupply: r.u64(), finalCost: r.u64(), payoutLeft: r.u64(),
  };
}

export type SolPosition = { address: Address; market: Address; owner: Address; option: number; shares: bigint; promise: bigint; cost: bigint };
export function decodePosition(addr: Address, b: Uint8Array): SolPosition {
  const r = new Reader(b);
  return { address: addr, market: r.addr(), owner: r.addr(), option: r.u8(), shares: r.u64(), promise: r.u64(), cost: r.u64() };
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hasDisc = (b: Uint8Array, d: number[]) => d.every((x, i) => b[i] === x);
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: ArrayLike<number>): string {
  let n = 0n;
  for (let i = 0; i < bytes.length; i++) n = n * 256n + BigInt(bytes[i]);
  let s = "";
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) s = "1" + s;
  return s;
}

type AccountInfo = { data: [string, string] } | null;
type ProgramAccount = { pubkey: Address; account: { data: [string, string] } };

export async function fetchConfig(): Promise<SolConfig> {
  const res = await rawRpc<{ value: AccountInfo }>("getAccountInfo", [await configAddress(), { encoding: "base64" }]);
  if (!res.value) throw new Error("PFWA isn't set up on this Solana cluster");
  return decodeConfig(b64(res.value.data[0]));
}

export async function fetchMarket(id: bigint | number): Promise<SolMarket | null> {
  const a = await marketAddress(id);
  const res = await rawRpc<{ value: AccountInfo }>("getAccountInfo", [a, { encoding: "base64" }]);
  if (!res.value) return null;
  const b = b64(res.value.data[0]);
  return hasDisc(b, DISC.Market) ? decodeMarket(a, b) : null;
}

export async function fetchAllMarkets(): Promise<SolMarket[]> {
  const res = await rawRpc<ProgramAccount[]>("getProgramAccounts", [
    PROGRAM_ID,
    { encoding: "base64", filters: [{ memcmp: { offset: 0, bytes: base58(DISC.Market), encoding: "base58" } }] },
  ]);
  return res.map((x) => decodeMarket(x.pubkey, b64(x.account.data[0]))).sort((a, b) => Number(b.id - a.id));
}

export async function fetchPositions(owner: Address, market: SolMarket): Promise<SolPosition[]> {
  const res = await rawRpc<ProgramAccount[]>("getProgramAccounts", [
    PROGRAM_ID,
    {
      encoding: "base64",
      filters: [
        { memcmp: { offset: 0, bytes: base58(DISC.Position), encoding: "base58" } },
        { memcmp: { offset: 8, bytes: market.address, encoding: "base58" } },
        { memcmp: { offset: 40, bytes: owner, encoding: "base58" } },
      ],
    },
  ]);
  return res.map((x) => decodePosition(x.pubkey, b64(x.account.data[0]))).sort((a, b) => a.option - b.option);
}

// ── Instructions ───────────────────────────────────────────────────────────────────────────────────────────────

const IX = {
  create_market: [103, 226, 97, 235, 200, 188, 251, 254],
  buy: [102, 6, 61, 18, 1, 218, 235, 234],
  sell: [51, 230, 133, 164, 1, 127, 131, 173],
  claim: [62, 198, 214, 193, 213, 159, 108, 210],
  propose: [93, 253, 82, 168, 118, 33, 102, 90],
  settle: [175, 42, 185, 87, 144, 131, 102, 212],
  claim_creator_fees: [0, 23, 125, 234, 156, 118, 134, 89],
};

class Writer {
  bytes: number[] = [];
  raw(b: ArrayLike<number>) { for (let i = 0; i < b.length; i++) this.bytes.push(b[i]); return this; }
  u8(x: number) { this.bytes.push(x & 255); return this; }
  u16(x: number) { return this.raw([x & 255, (x >> 8) & 255]); }
  u32(x: number) { return this.raw([x & 255, (x >> 8) & 255, (x >> 16) & 255, (x >>> 24) & 255]); }
  u64(x: bigint) { return this.raw(u64le(BigInt.asUintN(64, x))); }
  str(s: string) { const b = enc.encode(s); this.u32(b.length); return this.raw(b); }
  out() { return Uint8Array.from(this.bytes); }
}

const W = AccountRole.WRITABLE, R = AccountRole.READONLY, WS = AccountRole.WRITABLE_SIGNER;
const meta = (a: Address, role: AccountRole) => ({ address: a, role });

/** Raise the compute limit: buys search the curve, which can take more than the default 200,000 units. */
export function computeLimit(units = 400_000): Instruction {
  return { programAddress: COMPUTE_BUDGET, accounts: [], data: Uint8Array.of(2, units & 255, (units >> 8) & 255, (units >> 16) & 255, (units >>> 24) & 255) };
}

export type NewMarket = { name: string; optionNames: string[]; expirationTime: number; curve: number; creatorFeeBps: number; promiseBps: number };
export const MAX_NAME_BYTES = 200;
export const MAX_OPTION_BYTES = 32;
export const byteLength = (s: string) => enc.encode(s).length;

/** create_market(MarketParams). The new market's id is the config's current market count. */
export async function createMarketIx(creator: Address, cfg: SolConfig, p: NewMarket): Promise<{ ix: Instruction; market: Address; id: bigint }> {
  const id = cfg.marketCount;
  const market = await marketAddress(id);
  const w = new Writer().raw(IX.create_market).str(p.name).u32(p.optionNames.length);
  p.optionNames.forEach((o) => w.str(o));
  // market type: 0 for a two-outcome market, 1 for more; then curve, creator fee, promise, and "not a protocol market".
  w.u64(BigInt(p.expirationTime)).u8(p.optionNames.length === 2 ? 0 : 1).u8(p.curve).u16(p.creatorFeeBps).u16(p.promiseBps).u8(0);
  return {
    id,
    market,
    ix: {
      programAddress: PROGRAM_ID,
      accounts: [meta(await configAddress(), W), meta(market, W), meta(creator, WS), meta(cfg.treasury, W), meta(await vaultAddress(), W), meta(SYSTEM_PROGRAM, R)],
      data: w.out(),
    },
  };
}

/** buy(option, amount, limit, exact_in = true): spend exactly `lamports` (fees included), get at least `minShares`. */
export async function buyIx(buyer: Address, m: SolMarket, treasury: Address, option: number, lamports: bigint, minShares: bigint): Promise<Instruction> {
  return {
    programAddress: PROGRAM_ID,
    accounts: [
      meta(await configAddress(), R), meta(m.address, W), meta(await positionAddress(m.address, buyer, option), W), meta(buyer, WS),
      meta(treasury, W), meta(await vaultAddress(), W), meta(SYSTEM_PROGRAM, R),
    ],
    data: new Writer().raw(IX.buy).u8(option).u64(lamports).u64(minShares).u8(1).out(),
  };
}

export async function sellIx(seller: Address, m: SolMarket, treasury: Address, option: number, shares: bigint, minLamports: bigint): Promise<Instruction> {
  return {
    programAddress: PROGRAM_ID,
    accounts: [
      meta(await configAddress(), R), meta(m.address, W), meta(await positionAddress(m.address, seller, option), W), meta(seller, WS),
      meta(treasury, W), meta(await vaultAddress(), W),
    ],
    data: new Writer().raw(IX.sell).u8(option).u64(shares).u64(minLamports).out(),
  };
}

/** Collect a settled position (winnings, a refund, or just its rent back) and close it. */
export async function claimIx(owner: Address, m: SolMarket, option: number): Promise<Instruction> {
  return {
    programAddress: PROGRAM_ID,
    accounts: [meta(m.address, W), meta(await positionAddress(m.address, owner, option), W), meta(owner, WS)],
    data: new Writer().raw(IX.claim).u8(option).out(),
  };
}

/** The creator (once the market has ended), the resolver or the admin proposes the outcome; `INVALID` refunds everyone. */
export async function proposeIx(signer: Address, m: SolMarket, outcome: number): Promise<Instruction> {
  return {
    programAddress: PROGRAM_ID,
    accounts: [meta(await configAddress(), R), meta(m.address, W), meta(signer, AccountRole.READONLY_SIGNER)],
    data: new Writer().raw(IX.propose).u8(outcome).out(),
  };
}

/** Settle: anyone, once the dispute window has passed with no dispute (the proposal wins), or once a market has gone
 * unsettled past the timeout (it's voided). */
export async function settleIx(signer: Address, m: SolMarket, treasury: Address, outcome = 0): Promise<Instruction> {
  const noDispute = m.disputer === SYSTEM_PROGRAM;
  return {
    programAddress: PROGRAM_ID,
    accounts: [meta(await configAddress(), R), meta(m.address, W), meta(signer, AccountRole.READONLY_SIGNER), meta(noDispute ? signer : m.disputer, W), meta(treasury, W)],
    data: new Writer().raw(IX.settle).u8(outcome).out(),
  };
}

/** Anyone can push the creator fees a market owes to its fee recipient. */
export function claimCreatorFeesIx(m: SolMarket): Instruction {
  return { programAddress: PROGRAM_ID, accounts: [meta(m.address, W), meta(m.feeRecipient, W)], data: Uint8Array.from(IX.claim_creator_fees) };
}

// ── The maths (mirror of curve.rs) ─────────────────────────────────────────────────────────────────────────────

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.floor(n.toString(2).length / 2) + 1);
  for (;;) {
    const y = (x + n / x) / 2n;
    if (y >= x) return x;
    x = y;
  }
}
const bitlen = (n: bigint) => BigInt(n.toString(2).length);

/** The area under a curve from 0 to `x` shares, as a fraction [num, den] of basePrice. */
function area(kind: number, s0: bigint, x: bigint): [bigint, bigint] {
  if (kind === 0) return [2n * s0 * x + x * x, 2n * s0];
  if (kind === 1) {
    const n = isqrt(x / s0);
    const s6 = n === 0n ? 0n : 2n * (n - 1n) * n * (2n * n - 1n) + 12n * n * (n - 1n) + 9n * n;
    const k = 2n * n + 1n;
    const w = x - n * n * s0;
    const den = 6n * k * s0;
    return [s6 * s0 * s0 * k + den * (n + 1n) * w + 3n * w * w, den];
  }
  const k = bitlen((s0 + x) / s0) - 1n;
  const pow = 1n << k;
  const seg = s0 * pow;
  const f2 = k === 0n ? 0n : (2n * k - 1n) * pow + 1n;
  const w = x - s0 * (pow - 1n);
  const den = seg * 2n;
  return [f2 * s0 * seg + den * (k + 1n) * w + w * w, den];
}

type Curve = { curve: number; basePrice: bigint; doublingShares: bigint };
export const reserveAt = (c: Curve, supply: bigint) => {
  const [num, den] = area(c.curve, c.doublingShares, supply);
  return (c.basePrice * num) / (den * SHARE);
};
/** Lamports per whole share for the next share. */
export function spotPrice(c: Curve, supply: bigint): bigint {
  const p = c.basePrice, s = c.doublingShares, x = supply;
  if (c.curve === 0) return p + (p * x) / s;
  if (c.curve === 1) {
    const n = isqrt(x / s);
    const w = x - n * n * s;
    return p * (1n + n) + (p * w) / ((2n * n + 1n) * s);
  }
  const k = bitlen((s + x) / s) - 1n;
  const w = x - s * ((1n << k) - 1n);
  return p * (1n + k) + (p * w) / (s << k);
}
export const fee = (amount: bigint, bps: number) => (amount * BigInt(bps)) / BPS;
export const costToBuy = (c: Curve, supply: bigint, t: bigint) => reserveAt(c, supply + t) - reserveAt(c, supply);
export const proceedsFromSell = (c: Curve, supply: bigint, t: bigint) => reserveAt(c, supply) - reserveAt(c, supply - t);

/** The most raw shares `lamports` (fees included) buys. Same answer as the program's search. */
export function sharesForLamports(m: SolMarket, option: number, lamports: bigint): bigint {
  const supply = m.supplies[option];
  let lo = 0n, hi = ((lamports + 2n) * SHARE) / m.basePrice + 1n;
  while (lo < hi) {
    const mid = lo + (hi - lo + 1n) / 2n;
    const raw = costToBuy(m, supply, mid);
    if (raw + fee(raw, m.protocolFeeBps) + fee(raw, m.creatorFeeBps) <= lamports) lo = mid;
    else hi = mid - 1n;
  }
  return lo;
}

/** All the SOL a market holds for its players: every side's reserve plus the winners' pot from sell taxes. */
export const pot = (m: SolMarket) => m.reserves.slice(0, m.optionCount).reduce((a, b) => a + b, m.bonusPot);

/** Each side's chance: its share of the SOL in the sides' reserves (even split when empty). */
export function chances(m: SolMarket): number[] {
  const reserves = m.reserves.slice(0, m.optionCount);
  const total = reserves.reduce((a, b) => a + b, 0n);
  return reserves.map((r) => (total > 0n ? Number((r * 10_000n) / total) / 100 : 100 / m.optionCount));
}

/** What a buy of `lamports` gets: shares, curve cost, fees, and the payout it locks in if its option wins. */
export function quoteBuy(m: SolMarket, option: number, lamports: bigint) {
  const shares = sharesForLamports(m, option, lamports);
  const cost = costToBuy(m, m.supplies[option], shares);
  const protocolFee = fee(cost, m.protocolFeeBps), creatorFee = fee(cost, m.creatorFeeBps);
  const potAfter = pot(m) + cost;
  const supplyAfter = m.supplies[option] + shares;
  let promise = 0n;
  if (supplyAfter > 0n) {
    const share = (potAfter * shares) / supplyAfter;
    const above = share > cost ? share - cost : 0n;
    const want = cost + (above * BigInt(m.promiseBps)) / BPS;
    const room = potAfter - m.promised[option];
    promise = want < room ? want : room;
  }
  return { shares, cost, protocolFee, creatorFee, total: cost + protocolFee + creatorFee, promise };
}

/** What selling `shares` from a position pays, after the sell tax (higher than the minimum only to keep promises). */
export function quoteSell(m: SolMarket, p: SolPosition, shares: bigint) {
  const o = p.option;
  const value = proceedsFromSell(m, m.supplies[o], shares);
  const released = p.shares > 0n ? (p.promise * shares) / p.shares : 0n;
  let need = m.promised[o] - released;
  m.promised.slice(0, m.optionCount).forEach((x, i) => { if (i !== o && x > need) need = x; });
  const P = pot(m);
  const room = P > need ? P - need : 0n;
  const tax = fee(value, m.sellTaxBps);
  let toCreator = fee(tax, m.sellCreatorBps);
  let toProtocol = tax - fee(tax, m.sellPotBps) - toCreator;
  let toSeller = value - tax;
  const leaving = toSeller + toProtocol + toCreator;
  if (leaving > room) {
    let short = leaving - room;
    const cut = short < toSeller ? short : toSeller;
    toSeller -= cut;
    short -= cut;
    if (short > 0n) {
      const both = toProtocol + toCreator;
      const keep = both - short;
      const pr = (toProtocol * keep) / both;
      toCreator = keep - pr;
      toProtocol = pr;
    }
  }
  return { value, toSeller, taxPct: value > 0n ? Number(((value - toSeller) * 10_000n) / value) / 100 : 0 };
}

/** What a position collects now that the market is settled (0 for a losing side). */
export function payoutFor(m: SolMarket, p: SolPosition): bigint {
  if (m.status === 3) {
    if (p.option !== m.winningOption || m.finalSupply === 0n) return 0n;
    return p.promise + ((m.finalPot - m.finalPromised) * p.shares) / m.finalSupply;
  }
  if (m.status === 4) return m.finalCost > 0n ? (m.finalPot * p.cost) / m.finalCost : 0n;
  return 0n;
}

// ── Formatting ─────────────────────────────────────────────────────────────────────────────────────────────────

/** "0.1234" SOL from lamports. */
export function fmtSol(l: bigint, digits = 4): string {
  const neg = l < 0n;
  const v = neg ? -l : l;
  const whole = v / LAMPORTS;
  const frac = (v % LAMPORTS).toString().padStart(9, "0").slice(0, digits).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}
export const fmtShares = (raw: bigint) => (Number(raw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });
/** Parses "0.25" SOL into lamports; null if not a positive number. */
export function parseSol(s: string): bigint | null {
  const m = s.trim().match(/^(\d*)(?:\.(\d{0,9}))?$/);
  if (!m || (!m[1] && !m[2])) return null;
  const v = BigInt(m[1] || "0") * LAMPORTS + BigInt((m[2] || "").padEnd(9, "0") || "0");
  return v > 0n ? v : null;
}
/** Parses "12.5" whole shares into raw units; null if not a positive number. */
export function parseShares(s: string): bigint | null {
  const m = s.trim().match(/^(\d*)(?:\.(\d{0,6}))?$/);
  if (!m || (!m[1] && !m[2])) return null;
  const v = BigInt(m[1] || "0") * SHARE + BigInt((m[2] || "").padEnd(6, "0") || "0");
  return v > 0n ? v : null;
}
/** "2026-12-03 14:00 UTC" from unix seconds. */
export const utc = (s: bigint | number) => new Date(Number(s) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
/** The question, without the setup fingerprint the hosted app appends (" | setup:0x…"). */
export const question = (m: SolMarket) => m.name.split(" | ")[0];
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
