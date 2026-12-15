// CoinGecko API: coin search, live prices with 7-day lines, and the price at a market's deadline.
//
// The browser never sees the API key. Calls go to /cg on the dev or preview server, which forwards them to CoinGecko
// with the key from COINGECKO_API_KEY (a paid key, pro-api.coingecko.com) or COINGECKO_DEMO_API_KEY (a free Demo key,
// api.coingecko.com). See vite.config.ts. With neither set, /cg answers 503 and the app works without CoinGecko data.
//
// A coin market carries its own rules in its onchain name, after the question: "<question> | cg:<coin id>:above:<usd>".
// The market resolves YES if CoinGecko's last USD price for that coin at or before the deadline is above the target.
// Anyone can read the rule from the chain and check the outcome against CoinGecko's public price history.

export type Coin = { id: string; symbol: string; name: string; image: string };
export type CoinQuote = Coin & { price: number; change24h: number | null; sparkline: number[]; fdv: number | null };
export type CoinRule = { coinId: string; target: number };
/**
 * What decides a market, in CoinGecko terms. "above": YES if the coin's price at the deadline is above the target.
 * "highest": the outcome whose coin has the highest price at the deadline wins (outcomes in coinIds order).
 * "mcap": YES if the coin's market cap (FDV) reaches the target before the deadline (pfwa.fun markets only).
 * via "onchain": the rule is in the market's onchain name and the creator proposes the outcome here.
 * via "pfwa": the market was made on pfwa.fun, which keeps its setup and whose resolver settles it.
 */
export type MarketRule =
  | { kind: "above"; coinIds: [string]; target: number; via: "onchain" | "pfwa" }
  | { kind: "highest"; coinIds: string[]; via: "pfwa" }
  | { kind: "mcap"; coinIds: [string]; target: number; via: "pfwa"; network: string; address: string };

/** One GET on the CoinGecko API through this server's /cg forwarder. */
async function cg<T>(path: string): Promise<T> {
  const res = await fetch(`/cg${path}`);
  if (res.status === 503) throw new Error("No CoinGecko key on this server: set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY and restart");
  if (res.status === 429) throw new Error("CoinGecko rate limit: try again in a minute");
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  return res.json() as Promise<T>;
}

const cache = new Map<string, { at: number; value: Promise<unknown> }>();
/** Caches each path for `ttl` ms, so re-renders and repeat visits don't spend API calls. */
function cached<T>(path: string, ttl: number): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>;
  const value = cg<T>(path).catch((e) => { cache.delete(path); throw e; });
  cache.set(path, { at: Date.now(), value });
  return value;
}

/** Coins matching a name or ticker, CoinGecko's own ranking (GET /search). */
export async function searchCoins(query: string): Promise<Coin[]> {
  const q = query.trim();
  if (!q) return [];
  const r = await cached<{ coins: { id: string; symbol: string; name: string; large?: string; thumb?: string }[] }>(`/search?query=${encodeURIComponent(q)}`, 5 * 60_000);
  return r.coins.slice(0, 8).map((c) => ({ id: c.id, symbol: c.symbol, name: c.name, image: c.large || c.thumb || "" }));
}

/** CoinGecko's trending coins (GET /search/trending), as suggestions before anything is typed. */
export async function trendingCoins(): Promise<Coin[]> {
  const r = await cached<{ coins: { item: { id: string; symbol: string; name: string; large?: string; thumb?: string } }[] }>("/search/trending", 10 * 60_000);
  return r.coins.slice(0, 8).map(({ item: c }) => ({ id: c.id, symbol: c.symbol, name: c.name, image: c.large || c.thumb || "" }));
}

/** Live USD price, 24h change and 7-day line for each coin (GET /coins/markets with sparkline). */
export async function quotes(ids: string[]): Promise<Record<string, CoinQuote>> {
  const list = [...new Set(ids)].filter(Boolean).sort();
  if (!list.length) return {};
  const rows = await cached<{ id: string; symbol: string; name: string; image: string; current_price: number; price_change_percentage_24h: number | null; fully_diluted_valuation?: number | null; sparkline_in_7d?: { price: number[] } }[]>(
    `/coins/markets?vs_currency=usd&ids=${list.map(encodeURIComponent).join(",")}&sparkline=true&price_change_percentage=24h`,
    60_000,
  );
  return Object.fromEntries(
    rows.map((r) => [r.id, { id: r.id, symbol: r.symbol, name: r.name, image: r.image, price: r.current_price, change24h: r.price_change_percentage_24h, sparkline: r.sparkline_in_7d?.price ?? [], fdv: r.fully_diluted_valuation ?? null }]),
  );
}

/**
 * CoinGecko's last USD price for a coin at or before `atSec` (GET /coins/{id}/market_chart/range over the two hours
 * before it). Null if CoinGecko has no point in that window yet, e.g. right after the deadline.
 */
export async function priceAt(coinId: string, atSec: number): Promise<{ price: number; at: number } | null> {
  const r = await cached<{ prices: [number, number][] }>(
    `/coins/${encodeURIComponent(coinId)}/market_chart/range?vs_currency=usd&from=${atSec - 7200}&to=${atSec}`,
    5 * 60_000,
  );
  const before = r.prices.filter(([t]) => t <= atSec * 1000);
  const last = before[before.length - 1];
  return last ? { at: Math.floor(last[0] / 1000), price: last[1] } : null;
}

const RULE = / \| cg:([a-z0-9-]+):above:([0-9.e-]+)$/i;

/** The CoinGecko rule written into a market's name, if it has one. */
export function readRule(name: string): CoinRule | null {
  const m = RULE.exec(name);
  if (!m) return null;
  const target = Number(m[2]);
  return Number.isFinite(target) && target > 0 ? { coinId: m[1], target } : null;
}

/** A market's rule as a MarketRule, from its onchain name. */
export function onchainRule(name: string): MarketRule | null {
  const r = readRule(name);
  return r ? { kind: "above", coinIds: [r.coinId], target: r.target, via: "onchain" } : null;
}

// pfwa.fun network names to CoinGecko asset platform ids.
const PLATFORMS: Record<string, string> = { solana: "solana", eth: "ethereum", base: "base", bsc: "binance-smart-chain", arbitrum: "arbitrum-one" };

/** The CoinGecko coin id for a token contract (GET /coins/{platform}/contract/{address}), or null if CoinGecko doesn't list it. */
export async function coinByContract(network: string, address: string): Promise<string | null> {
  const platform = PLATFORMS[network];
  if (!platform) return null;
  try {
    const r = await cached<{ id: string }>(`/coins/${platform}/contract/${encodeURIComponent(address)}`, 24 * 3600_000);
    return r.id ?? null;
  } catch {
    return null;
  }
}

type PfwaSetup = {
  marketType: string; targetValue: number; tokenAddress: string | null; network: string | null; isVersus: boolean;
  tokenAddress2: string | null; network2: string | null; extraTokens: string | null;
};

/**
 * Rules for markets made on pfwa.fun, which keeps each market's setup on its server (the onchain name ends in its
 * fingerprint, "| setup:0x..."). Read from pfwa.fun's public endpoint through this server's /pfwa forwarder, then each
 * token is matched to its CoinGecko coin. Only price markets whose coins CoinGecko lists get a rule.
 */
export async function pfwaRules(ids: bigint[]): Promise<Record<string, MarketRule>> {
  if (!ids.length) return {};
  const res = await fetch(`/pfwa/api/sol/oracle?ids=${ids.join(",")}`);
  if (!res.ok) return {};
  const { setups } = (await res.json()) as { setups?: Record<string, PfwaSetup> };
  const out: Record<string, MarketRule> = {};
  await Promise.all(
    Object.entries(setups ?? {}).map(async ([id, s]) => {
      if (!s.tokenAddress || !s.network) return;
      if (s.marketType === "MARKET_CAP_UP" && !s.isVersus) {
        const coin = await coinByContract(s.network, s.tokenAddress);
        if (coin && s.targetValue > 0) out[id] = { kind: "mcap", coinIds: [coin], target: s.targetValue, via: "pfwa", network: s.network, address: s.tokenAddress };
        return;
      }
      if (s.marketType !== "PRICE_UP") return;
      if (!s.isVersus) {
        const coin = await coinByContract(s.network, s.tokenAddress);
        if (coin && s.targetValue > 0) out[id] = { kind: "above", coinIds: [coin], target: s.targetValue, via: "pfwa" };
        return;
      }
      let extras: { tokenAddress?: string; network?: string }[] = [];
      try { extras = s.extraTokens ? JSON.parse(s.extraTokens) : []; } catch { return; }
      const tokens = [{ tokenAddress: s.tokenAddress, network: s.network }, { tokenAddress: s.tokenAddress2, network: s.network2 }, ...extras];
      const coins = await Promise.all(tokens.map((t) => (t.tokenAddress && t.network ? coinByContract(t.network, t.tokenAddress) : null)));
      if (coins.every((c): c is string => !!c)) out[id] = { kind: "highest", coinIds: coins, via: "pfwa" };
    }),
  );
  return out;
}

/**
 * A token's onchain price and FDV from its DEX pools (CoinGecko's onchain API, the GeckoTerminal data):
 * GET /onchain/networks/{network}/tokens/{address}. pfwa.fun's market cap markets settle on this FDV,
 * which is for this one contract and can differ a lot from CoinGecko's market cap across chains.
 */
export async function onchainToken(network: string, address: string): Promise<{ price: number | null; fdv: number | null }> {
  const r = await cached<{ data?: { attributes?: { price_usd?: string | null; fdv_usd?: string | null } } }>(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}`,
    60_000,
  );
  const a = r.data?.attributes ?? {};
  const num = (v?: string | null) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
  return { price: num(a.price_usd), fdv: num(a.fdv_usd) };
}

/** The text appended to a market's name to carry its rule onchain. */
export const ruleSuffix = (r: CoinRule) => ` | cg:${r.coinId}:above:${fmtNumber(r.target)}`;

/** A plain decimal, no exponent, enough digits for sub-cent coins. */
export function fmtNumber(n: number): string {
  if (n >= 1) return String(Number(n.toPrecision(8)));
  const digits = Math.min(18, Math.max(2, 1 - Math.floor(Math.log10(n)) + 4));
  return n.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "");
}

/** "$1,234.56", "$0.00001234". */
export function usd(n: number): string {
  if (n >= 1) return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 2 });
  return "$" + fmtNumber(n);
}
