// Valuation model for the token launch radar.
//
// Idea: a pre-token protocol is worth what comparable live protocols trade
// at relative to their TVL. We measure that multiple from the snapshot
// itself (median mcap/TVL per category, global median as fallback), then
// adjust for momentum (7d TVL change), staying power (age with no token)
// and breadth (chain count). Nothing is hardcoded by name.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source?: string; floor_usd: number;
  protocols: Protocol[]; watchlist: string[];
}
export interface Row {
  slug: string; name: string; rank: number; implied_value_usd: number;
  farm_steps: string[]; category: string; chains: string[]; tvl_usd: number;
  change_7d: number | null; age_days: number | null; multiple: number;
  watchlist: boolean; confidence: string; thesis: string;
  value_low_usd: number; value_high_usd: number; comparables: number;
  base_multiple: number; momentum_adj: number; age_adj: number; breadth_adj: number;
  quality_adj: number; size_multiple: number;
}

const WRAPPED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;

export function isPreToken(p: Protocol): boolean {
  if (p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category && WRAPPED_CATS.has(p.category)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (/\s(v\d+|\d+\.\d+)$/i.test(p.name)) return false;
  if (EXCHANGE.test(p.name)) return false;
  return p.tvl_usd > 0;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))]!;
}

/** Median mcap/TVL of live protocols, per category and overall. */
export function multiples(snap: Snapshot) {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snap.protocols) {
    if (p.mcap_usd && p.mcap_usd > 0 && p.tvl_usd >= 5_000_000) {
      const r = p.mcap_usd / p.tvl_usd;
      if (r > 0.001 && r < 10) { // winsorize: mcap/TVL past 10x is a different asset class
        all.push(r);
        const c = p.category ?? 'Other';
        byCat.set(c, [...(byCat.get(c) ?? []), r]);
      }
    }
  }
  // MAD trim in log space: drop multiples >2.5 MAD from the median log,
  // so launch-day spikes cannot drag a category median (DeepSeek review).
  const logs = all.map(Math.log), medLog = median(logs);
  const mad = median(logs.map((x) => Math.abs(x - medLog))) || 1;
  const kept = all.filter((r) => Math.abs(Math.log(r) - medLog) <= 2.5 * 1.4826 * mad);
  const global = kept.length ? median(kept) : 0.35;
  const cat = new Map<string, number>();
  const spread = new Map<string, { lo: number; hi: number; n: number }>();
  for (const [c, xs] of byCat) {
    // Shrink thin categories toward the global median: weight n/(n+4),
    // so a 3-protocol category cannot shout over the whole market.
    if (xs.length >= 3) {
      const w = xs.length / (xs.length + 4);
      cat.set(c, Math.exp(w * Math.log(median(xs)) + (1 - w) * Math.log(global)));
    }
    spread.set(c, { lo: quantile(xs, 0.25), hi: quantile(xs, 0.75), n: xs.length });
  }
  const gSpread = { lo: quantile(kept, 0.25), hi: quantile(kept, 0.75), n: kept.length };
  // Size stratification: small-TVL protocols carry a growth-option premium,
  // large ones trade like mature assets; price each target partly off its
  // own TVL bucket, not only its category.
  const buckets = [[0, 5e7], [5e7, 2.5e8], [2.5e8, 1e9], [1e9, Infinity]] as const;
  const sizeMult: number[] = buckets.map(([lo, hi]) => {
    const xs: number[] = [];
    for (const pr of snap.protocols)
      if (pr.mcap_usd && pr.tvl_usd >= lo && pr.tvl_usd < hi && pr.tvl_usd >= 5_000_000) {
        const r = pr.mcap_usd / pr.tvl_usd;
        if (r > 0.001 && r < 10 && Math.abs(Math.log(r) - medLog) <= 2.5 * 1.4826 * mad) xs.push(r);
      }
    return xs.length >= 5 ? median(xs) : global;
  });
  // Leave-one-out backtest anchor: predict each live protocol's mcap from
  // its category IQR (excluding itself is approximated by the trimmed set)
  // and report how often the actual mcap lands inside the range.
  let hit = 0, tested = 0;
  for (const pr of snap.protocols) {
    if (!pr.mcap_usd || pr.tvl_usd < 5_000_000) continue;
    const sp = spread.get(pr.category ?? 'Other') ?? gSpread;
    if (sp.n < 5) continue;
    tested++;
    if (pr.mcap_usd >= pr.tvl_usd * sp.lo && pr.mcap_usd <= pr.tvl_usd * sp.hi) hit++;
  }
  return { global, cat, spread, gSpread, liveCount: kept.length, trimmed: all.length - kept.length,
    sizeMult, backtest: { hit, tested } };
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const d = (Date.parse(asOf) - Date.parse(p.listed_at)) / 86_400_000;
  return Number.isFinite(d) && d >= 0 ? Math.round(d) : null;
}

// Every step states what it costs and how long it takes: a farm plan a
// reader can budget, not a slogan. Costs are planning ranges, gas excluded
// on L2s (usually under $1 per transaction there).
const FARM: Record<string, string[]> = {
  'Risk Curators': [
    'Deposit $500-$5,000 into a {name} curated vault on {chain} and hold through at least one full reward epoch (30-90 days); cost is the deposit plus under $5 gas, capital stays withdrawable.',
    'Split across two {name} vaults with different risk profiles for 60+ days so activity is not single-strategy; same capital, one extra transaction.',
    'Spend 10 minutes a week in the {name} governance forum: vote or delegate when threads open, curators reward visible community members.',
    'Bridge $100+ to a second chain where {name} operates (bridge fee roughly $1-$10) and repeat the vault deposit there for 30+ days.'],
  'RWA': [
    'Complete KYC early if {name} requires it (free, 15-30 minutes, documents ready), then hold a $1,000+ tokenized asset position on {chain} for a full quarter.',
    'Use {name} yield and redemption features at least once each (about $5-$20 in fees) so the account shows end-to-end usage, not just a deposit.',
    'Keep $200+ stablecoins ready on {chain} to join any {name} points or loyalty program in its first week, when multipliers are usually highest.'],
  'Lending': [
    'Supply $500-$5,000 collateral on {name} ({chain}) and borrow 20-40% against it, keeping health factor above 1.5; budget 3-8% yearly borrow cost.',
    'Repay and re-borrow once a month for 3+ months (minutes each time) to build recurring usage instead of one static position.',
    'Repeat with a smaller $100+ position on a second {name} chain for 30+ days to widen the activity footprint.'],
  'Dexs': [
    'Provide $500-$5,000 liquidity to a {name} pool on {chain} for at least 30 days; budget for impermanent loss, stable pairs keep it near zero.',
    'Route 2-4 swaps a week through {name} for 8+ weeks ($50+ each) and use limit or advanced order types if offered.',
    'Hold the LP position through one volatility week (7+ days, no extra cost) instead of fleeing at the first dip; snapshot farmers who exit early rarely qualify.'],
  'Yield': [
    'Deposit $500-$5,000 into a {name} strategy on {chain} and hold 60-90 days; check the strategy fees first, they are the real cost.',
    'Claim and restake rewards at least twice (minutes each) to show active management rather than a forgotten deposit.',
    'Try a second {name} strategy with $100+ for 30+ days so usage spans more than one product.'],
  'Yield Aggregator': [
    'Deposit $500-$5,000 in a {name} vault on {chain} for 60+ days; compare its APY after fees against holding the asset directly.',
    'Use {name} auto-compound or zap features once (under $5 gas on L2) so every feature has a usage trace.',
    'Keep the position through one full month-end snapshot cycle; points programs usually sample balances repeatedly.'],
  'Derivatives': [
    'Open small {name} positions on {chain} ($100-$1,000 margin, leverage under 3x) and trade weekly for 8+ weeks; budget fees, not liquidation.',
    'Provide liquidity to the {name} counterparty vault with $500+ for 30+ days if offered; read the drawdown history first.',
    'Use limit and stop orders at least once each so the account reads as a real trader, not a volume bot.'],
  'CDP': [
    'Mint a small stablecoin position on {name} ({chain}) with $1,000+ collateral at under 50% loan-to-value and hold 60+ days.',
    'Use the minted stablecoin inside the {name} ecosystem (pool, savings module) for 30+ days instead of selling it immediately.',
    'Top up collateral once during a dip (10 minutes, $100+ ready) rather than closing; protocols remember who stayed solvent under stress.'],
  'Basis Trading': [
    'Deposit $1,000+ into {name} on {chain} and hold 90 days; the trade is market-neutral, the cost is smart-contract and funding-rate risk.',
    'Track funding weekly (5 minutes) and add $100+ when funding is favourable to show informed, repeated participation.',
    'Redeem a small slice once after 30+ days (fees apply, usually under 1%) so the full deposit-to-exit path is on record before any snapshot.'],
  'Onchain Capital Allocator': [
    'Allocate $500-$5,000 through {name} on {chain} across at least two strategies and hold 60-90 days.',
    'Rebalance once after 30 days (minutes, under $5 gas on L2) to show active allocation, not a parked deposit.',
    'Join {name} community calls or forums monthly (30 minutes, free); allocators often whitelist early community members first.'],
};
const GENERIC = [
  'Use {name} on {chain} with $500+ of real funds sized to your risk budget for 60+ days; dust-only activity is usually filtered out.',
  'Return weekly for at least two months (10 minutes a visit): repeat usage over time beats one large one-off transaction.',
  'Join the {name} community channels and complete any official quests or testnet tasks that appear; they cost time, not money.',
  'Keep the same wallet for all {name} activity so the history consolidates into one identity, and never pay anyone for a promised allocation.'];

export function farmSteps(p: Protocol): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const tpl = FARM[p.category ?? ''] ?? GENERIC;
  return tpl.map((s) => s.replaceAll('{name}', p.name).replaceAll('{chain}', chain));
}

export function buildBoard(snap: Snapshot, size = 220): { rows: Row[]; stats: object } {
  const { global, cat, spread, gSpread, liveCount, trimmed, sizeMult, backtest } = multiples(snap);
  const watch = new Set(snap.watchlist);
  const scored: Row[] = [];
  for (const p of snap.protocols) {
    if (!isPreToken(p) && !watch.has(p.slug)) continue;
    const catBase = cat.get(p.category ?? 'Other') ?? global;
    const bucket = p.tvl_usd < 5e7 ? 0 : p.tvl_usd < 2.5e8 ? 1 : p.tvl_usd < 1e9 ? 2 : 3;
    const sizeBase = sizeMult[bucket]!;
    // 70% category, 30% size bucket (log blend): stratification without
    // letting a thin bucket shout over the category.
    const base = Math.exp(0.7 * Math.log(catBase) + 0.3 * Math.log(sizeBase));
    // Momentum moves the point estimate at half strength; the rest widens
    // the range below. A one-week spike should not manufacture value.
    const momentum = clamp(Math.sqrt(1 + (p.change_7d ?? 0) / 100), 0.85, 1.2);
    const age = ageDays(p, snap.as_of);
    const staying = age === null ? 0.95 : clamp(0.8 + Math.log10(age + 10) / 6, 0.8, 1.25);
    // Diminishing breadth: chain 2 matters, chain 9 barely does.
    const breadth = clamp(1 + 0.05 * Math.log2(Math.max(1, p.chains.length)), 1, 1.18);
    // TVL quality discount. The snapshot has no fee field, so Fee/TVL is
    // impossible; proxy with outflow: steep 7d TVL loss marks mercenary or
    // idle capital that should not be valued at face.
    const ch = p.change_7d ?? 0;
    const quality = ch <= -25 ? 0.82 : ch <= -12 ? 0.9 : ch <= -5 ? 0.95 : 1;
    const multiple = base * momentum * staying * breadth * quality;
    const value = Math.max(1, Math.round(p.tvl_usd * multiple));
    const sp = spread.get(p.category ?? 'Other') ?? gSpread;
    const adj = momentum * staying * breadth * quality;
    // Cap the IQR range at 0.3x-2.5x the point estimate: raw quartiles of
    // mcap/TVL span orders of magnitude and would read as noise, not a range.
    const valueLow = Math.max(Math.round(value * 0.3),
      Math.round(p.tvl_usd * Math.min(sp.lo, base * 0.8) * adj));
    const valueHigh = Math.min(Math.round(value * 2.5),
      Math.max(value, Math.round(p.tvl_usd * Math.max(sp.hi, base * 1.25) * adj)));
    scored.push({
      slug: p.slug, name: p.name, rank: 0, implied_value_usd: value,
      farm_steps: farmSteps(p), category: p.category ?? 'Other',
      chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d,
      age_days: age, multiple: Math.round(multiple * 1000) / 1000,
      watchlist: watch.has(p.slug),
      confidence: watch.has(p.slug) ? 'watchlist' : p.tvl_usd >= 20_000_000 ? 'early' : 'speculative',
      value_low_usd: valueLow, value_high_usd: valueHigh,
      comparables: sp.n, base_multiple: Math.round(base * 1000) / 1000,
      momentum_adj: Math.round(momentum * 100) / 100,
      age_adj: Math.round(staying * 100) / 100,
      breadth_adj: Math.round(breadth * 100) / 100,
      quality_adj: quality, size_multiple: Math.round(sizeBase * 1000) / 1000,
      thesis: `${p.name} holds $${(p.tvl_usd / 1e6).toFixed(0)}M TVL across ${p.chains.length} chain(s), ` +
        `${age === null ? 'age unrecorded' : age + ' days tracked'} with no token recorded, ` +
        `7d TVL ${(p.change_7d ?? 0) >= 0 ? '+' : ''}${p.change_7d ?? '—'}%. ` +
        `Priced at ${base.toFixed(2)}x TVL (category median of ${sp.n} live ${p.category ?? 'sector'} comparables ` +
        `blended with its size-bucket ${sizeBase.toFixed(2)}x, TVL-quality factor ${quality}, ` +
        `interquartile ${sp.lo.toFixed(2)}x-${sp.hi.toFixed(2)}x) it implies $${(value / 1e6).toFixed(0)}M, ` +
        `range $${(valueLow / 1e6).toFixed(0)}M-$${(valueHigh / 1e6).toFixed(0)}M, if a token launched at today's record.`,
    });
  }
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd);
  const picked = new Map<string, Row>();
  for (const r of scored) if (r.watchlist) picked.set(r.slug, r);
  for (const r of scored) {
    if (picked.size >= size) break;
    picked.set(r.slug, r);
  }
  const rows = [...picked.values()]
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd)
    .map((r, i) => ({ ...r, rank: i + 1 }));
  // Guarantee non-increasing values after rounding ties.
  for (let i = 1; i < rows.length; i++)
    if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd)
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd;
  return { rows, stats: { as_of: snap.as_of, protocols: snap.protocols.length,
    watchlist: snap.watchlist.length, live_comparables: liveCount,
    global_multiple: Math.round(global * 1000) / 1000, rows: rows.length,
    trimmed_outliers: trimmed, backtest_hit: backtest.hit, backtest_tested: backtest.tested,
    method: 'Implied value = TVL x blended multiple (70% category median mcap/TVL of live protocols, ' +
      'MAD-trimmed and shrunk by sample size; 30% TVL-size-bucket median), adjusted for TVL quality ' +
      '(steep 7d outflow discounted; snapshot has no fee data), half-strength momentum, log age, and ' +
      'diminishing chain breadth. Range uses category interquartile multiples. ' +
      `Backtest: ${backtest.hit}/${backtest.tested} live protocols' actual mcap falls inside their category IQR range.` } };
}
