// A market's recent trades, read from the program's own events (Anchor `emit!`, logged as "Program data: <base64>")
// in the market account's transactions. No indexer: getSignaturesForAddress, then getTransaction for each.
import { getAddressDecoder } from "@solana/kit";
import { rawRpc } from "./config";

export type Trade = {
  sig: string;
  /** ms */
  timestamp: number;
  user: string;
  option: number;
  kind: "buy" | "sell" | "claim";
  /** raw share units (1e6 per share); 0 for claims */
  shares: bigint;
  /** lamports paid in (buy, fees included), received (sell) or claimed */
  lamports: bigint;
  /** spot price after the trade, lamports per share (0 for claims) */
  spotPrice: bigint;
};

// Event discriminators, from ../deploy/pfwa_markets.idl.json (sha256("event:<Name>")[0..8]).
const D = {
  bought: "f062450afdeae241", // SharesBought
  sold: "23e70535e49e71fb", // SharesSold
  claimed: "d9c07b486c96f821", // Claimed
  snap: "8c8ec91b535c932d", // PriceSnapshot
};
const addr = getAddressDecoder();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

type Tx = { blockTime?: number | null; meta?: { err: unknown; logMessages?: string[] } | null } | null;

function parseTx(sig: string, tx: Tx, marketId: bigint): Trade[] {
  if (!tx || tx.meta?.err) return [];
  const ts = (tx.blockTime ?? 0) * 1000;
  const out: Trade[] = [];
  const snaps: { option: number; price: bigint }[] = [];
  for (const line of tx.meta?.logMessages ?? []) {
    if (!line.startsWith("Program data: ")) continue;
    let b: Uint8Array;
    try { b = Uint8Array.from(atob(line.slice(14)), (c) => c.charCodeAt(0)); } catch { continue; }
    if (b.length < 17) continue;
    const v = new DataView(b.buffer);
    const u64 = (o: number) => v.getBigUint64(o, true);
    const kind = hex(b.subarray(0, 8));
    if (u64(8) !== marketId) continue;
    const option = b[16];
    if (kind === D.bought && b.length >= 81) {
      // buyer, shares, cost, protocol_fee, creator_fee, promise
      out.push({ sig, timestamp: ts, user: addr.decode(b.subarray(17, 49)), option, kind: "buy", shares: u64(49), lamports: u64(57) + u64(65) + u64(73), spotPrice: 0n });
    } else if (kind === D.sold && b.length >= 73) {
      // seller, shares, value, to_seller, ...
      out.push({ sig, timestamp: ts, user: addr.decode(b.subarray(17, 49)), option, kind: "sell", shares: u64(49), lamports: u64(65), spotPrice: 0n });
    } else if (kind === D.claimed && b.length >= 57) {
      out.push({ sig, timestamp: ts, user: addr.decode(b.subarray(17, 49)), option, kind: "claim", shares: 0n, lamports: u64(49), spotPrice: 0n });
    } else if (kind === D.snap && b.length >= 33) {
      // timestamp (i64), spot_price, supply
      snaps.push({ option, price: u64(25) });
    }
  }
  // Each buy or sell is followed by its option's price snapshot.
  for (const t of out) {
    const s = snaps.find((x) => x.option === t.option);
    if (s) t.spotPrice = s.price;
  }
  return out;
}

/** The market's most recent trades (from its last `limit` transactions), newest first. */
export async function readTrades(market: string, marketId: bigint, limit = 30): Promise<Trade[]> {
  const sigs = (await rawRpc<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [market, { limit }]))
    .filter((s) => !s.err)
    .map((s) => s.signature);
  const trades: Trade[] = [];
  // One getTransaction per signature, 3 at a time: the public RPC rate-limits, and batch requests aren't on every plan.
  for (let i = 0; i < sigs.length; i += 3) {
    const chunk = sigs.slice(i, i + 3);
    const txs = await Promise.all(
      chunk.map((sig) =>
        rawRpc<Tx>("getTransaction", [sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed", encoding: "json" }]).catch(() => null),
      ),
    );
    txs.forEach((tx, j) => trades.push(...parseTx(chunk[j], tx, marketId)));
  }
  return trades.sort((a, b) => b.timestamp - a.timestamp);
}
