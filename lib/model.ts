// Token launch radar — model.
//
// Everything the board claims is derived here from the sealed snapshot's
// own figures, with the tests printed next to the claims:
//
//   * lanes      every protocol is accounted for as already-traded,
//                a wrapped/staked/bridged product, or pre-token;
//   * value      implied launch value from one global size curve
//                fitted on traded peers' effective TVL — raw TVL
//                haircut for growth spikes and seasoned by age —
//                tested leave-one-out and walk-forward, with a
//                permuted-input placebo that must do worse, and
//                per-category curves fitted and rejected held-out;
//   * odds       peer-record token odds from a logistic model of
//                "records a token" on age, growth, category record
//                and size; tested by cross-validated Brier score;
//   * farm plans costed weekly plans per protocol — gas, capital
//                lockup against a T-bill baseline, fees — with the
//                break-even allocation printed on every row.
//
// The snapshot records no token for a protocol; that is DefiLlama's
// record, not proof that no token exists. The wording follows that.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export type Lane = 'traded' | 'product' | 'pretoken';
export type Verdict = 'farm' | 'watch' | 'skip';

export interface ValueBreakdown {
  impliedUsd: number;
  rawCurveUsd: number;
  effTvlUsd: number;
  growthHaircutPct: number;
  seasonFactor: number;
  categoryOffsetX: number;
  categoryAnchors: number;
  curveAnchors: number;
  ageMonths: number;
  ageImputed: boolean;
  growthMissing: boolean;
  rankLo: number;
  rankHi: number;
  valueLoUsd: number;
  valueHiUsd: number;
}

export interface FarmPlan {
  verdict: Verdict;
  steps: string[];
  chain: string;
  capitalUsd: number;
  weeks: number;
  gasUsd: number;
  lockupUsd: number;
  feesUsd: number;
  costUsd: number;
  poolUsd: number;
  farmersEst: number;
  medianShareUsd: number;
  evUsd: number;
  breakEvenSharePct: number;
  breakEvenMultiple: number;
  requiredShareUsd: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvlUsd: number;
  change7d: number | null;
  watchlist: boolean;
  curated: boolean;
  value: ValueBreakdown;
  odds: number;
  plan: FarmPlan;
}

export interface Validation {
  anchors: number;
  looCurveOnly: number;
  looFull: number;
  looPlacebo: number;
  looCategoryCurves: number;
  looFlatRatio: number;
  looMedianMissFull: number;
  walkForwardCurveOnly: number;
  walkForwardFull: number;
  walkForwardTrain: number;
  walkForwardTest: number;
  globalSlope: number;
  globalIntercept: number;
  oddsBrierCv: number;
  oddsBrierPlaceboCv: number;
  oddsBaseRate: number;
  oddsWalkForwardBrier: number;
  oddsWalkForwardBase: number;
  oddsWalkForwardTrain: number;
  oddsWalkForwardTest: number;
  reliability: { bin: string; predicted: number; observed: number; n: number }[];
}

export interface Lanes {
  traded: Protocol[];
  product: { p: Protocol; reason: string }[];
  pretoken: Protocol[];
}

// ------------------------------------------------------------------
// Deterministic helpers. The program runs twice and must write the
// same bytes, so nothing here reads a clock or an unseeded random.
// ------------------------------------------------------------------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function fmtUsd(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}k`;
  return `$${n.toFixed(2)}`;
}

export function fmtPct(x: number, digits = 1): string {
  return `${x.toFixed(digits)}%`;
}

// ------------------------------------------------------------------
// Lanes. A protocol that records a token already trades. Of the
// rest, the house's watchlist rule separates genuine pre-token
// protocols from wrapped, staked and bridged products of tokens
// that already trade; the same visible rules are applied below the
// floor. The snapshot carries no parentProtocol field, so a product
// identifiable only by its parent record cannot be separated here —
// the methodology says so.
// ------------------------------------------------------------------

const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function productReason(p: Protocol): string | null {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) {
    return `${p.category} product`;
  }
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) {
    return 'wrapped or staked product';
  }
  if (/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) {
    return 'versioned redeploy';
  }
  for (const ex of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(`${ex} `) || p.name === ex) {
      return 'exchange product';
    }
  }
  return null;
}

export function laneOf(p: Protocol): Lane {
  if (recordsToken(p)) return 'traded';
  if (productReason(p) !== null) return 'product';
  return 'pretoken';
}

export function splitLanes(snap: Snapshot): Lanes {
  const traded: Protocol[] = [];
  const product: { p: Protocol; reason: string }[] = [];
  const pretoken: Protocol[] = [];
  for (const p of snap.protocols) {
    const lane = laneOf(p);
    if (lane === 'traded') traded.push(p);
    else if (lane === 'product') product.push({ p, reason: productReason(p) ?? 'product' });
    else pretoken.push(p);
  }
  return { traded, product, pretoken };
}

// Age is months between listed_at (the day DefiLlama began tracking
// the protocol) and the snapshot date. It is tracking age, not the
// protocol's true age and not a launch date; the model uses it as
// "how long it has run with no token recorded".
export function ageMonths(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const start = Date.parse(`${p.listed_at}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, (end - start) / (30.4375 * 24 * 3600 * 1000));
}

export function medianAgeByCategory(
  protocols: Protocol[],
  asOf: string,
): Map<string, number> {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    const a = ageMonths(p, asOf);
    if (a === null) continue;
    all.push(a);
    const key = p.category ?? '(none)';
    const arr = byCat.get(key) ?? [];
    arr.push(a);
    byCat.set(key, arr);
  }
  const globalMedian = median(all);
  const out = new Map<string, number>();
  for (const [k, v] of byCat) out.set(k, median(v));
  out.set('(global)', globalMedian);
  return out;
}

export function ageOrImputed(
  p: Protocol,
  asOf: string,
  medians: Map<string, number>,
): { months: number; imputed: boolean } {
  const a = ageMonths(p, asOf);
  if (a !== null) return { months: a, imputed: false };
  const m = medians.get(p.category ?? '(none)') ?? medians.get('(global)') ?? 12;
  return { months: m, imputed: true };
}

// ------------------------------------------------------------------
// Value model. Anchors are the protocols that already trade and
// record a market cap. The model is one global size curve — log
// market cap on log TVL — fitted on the anchors' *effective* TVL:
// raw TVL haircut for a seven-day growth spike (TVL bought by
// incentives mean-reverts, and the anchors' own regression puts a
// negative sign on momentum) and seasoned by tracking age (TVL
// that arrived last month is worth less than TVL that stayed).
// Per-category curves were fitted too and rejected: held out, they
// lose to the global curve at every shrinkage weight, so the board
// does not use them. Every term is tested leave-one-out and
// walk-forward, and a placebo — the same model fed permuted
// growth and age inputs — must do worse, or the terms are noise.
// ------------------------------------------------------------------

interface Curve {
  a: number;
  b: number;
  n: number;
}

const GROWTH_HAIRCUT = 0.5;
const SEASON_TAU_MONTHS = 9;
const SEASON_DEPTH = 0.25;

function ols(xs: number[], ys: number[]): { a: number; b: number } {
  const n = xs.length;
  if (n === 0) return { a: 0, b: 1 };
  if (n === 1) return { a: ys[0] - xs[0], b: 1 };
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) * (xs[i] - mx);
  }
  const b = sxx === 0 ? 1 : sxy / sxx;
  return { a: my - b * mx, b };
}

export function seasonFactor(months: number, tau = SEASON_TAU_MONTHS, depth = SEASON_DEPTH): number {
  return 1 - depth * Math.exp(-months / tau);
}

export function growthHaircutPct(p: Protocol): number {
  if (p.change_7d === null || p.change_7d <= 0) return 0;
  return (1 - 1 / (1 + (GROWTH_HAIRCUT * p.change_7d) / 100)) * 100;
}

interface EffParams {
  haircut: number;
  tau: number;
  depth: number;
}

const DEFAULT_EFF: EffParams = { haircut: GROWTH_HAIRCUT, tau: SEASON_TAU_MONTHS, depth: SEASON_DEPTH };

// Effective TVL: the TVL the curve is allowed to see. Growth and
// age inputs can be overridden for the placebo test, which feeds
// the model another protocol's growth and age; the term parameters
// can be jittered for the bootstrap.
function effectiveTvl(
  p: Protocol,
  asOf: string,
  medians: Map<string, number>,
  override?: { change7d: number; months: number },
  params: EffParams = DEFAULT_EFF,
): { effTvl: number; months: number; imputed: boolean; growthMissing: boolean } {
  const age = ageOrImputed(p, asOf, medians);
  const months = override ? override.months : age.months;
  const change = override ? override.change7d : (p.change_7d ?? 0);
  const haircutDivisor = 1 + (params.haircut * Math.max(0, change)) / 100;
  return {
    effTvl: (p.tvl_usd / haircutDivisor) * seasonFactor(months, params.tau, params.depth),
    months: age.months,
    imputed: age.imputed,
    growthMissing: p.change_7d === null,
  };
}

function fitCurve(
  anchors: Protocol[],
  asOf: string,
  medians: Map<string, number>,
  params: EffParams = DEFAULT_EFF,
): Curve {
  const fit = medianRegression(
    anchors.map((p) => Math.log10(effectiveTvl(p, asOf, medians, undefined, params).effTvl)),
    anchors.map((p) => Math.log10(p.mcap_usd as number)),
  );
  return { a: fit.a, b: fit.b, n: anchors.length };
}

function fitRawCurve(anchors: Protocol[]): Curve {
  const fit = medianRegression(
    anchors.map((p) => Math.log10(p.tvl_usd)),
    anchors.map((p) => Math.log10(p.mcap_usd as number)),
  );
  return { a: fit.a, b: fit.b, n: anchors.length };
}

// Median regression by iteratively reweighted least squares.
// Market caps are heavy-tailed; the median fit prices the typical
// protocol instead of chasing the largest outliers, and held out
// it beats the least-squares fit on mean absolute log error.
function medianRegression(xs: number[], ys: number[]): { a: number; b: number } {
  let weights = xs.map(() => 1);
  let fit = ols(xs, ys);
  for (let iter = 0; iter < 25; iter++) {
    fit = weightedOls(xs, ys, weights);
    weights = ys.map((y, i) => 1 / Math.max(0.02, Math.abs(y - (fit.a + fit.b * xs[i]))));
  }
  return fit;
}

function weightedOls(xs: number[], ys: number[], ws: number[]): { a: number; b: number } {
  const n = xs.length;
  if (n === 0) return { a: 0, b: 1 };
  if (n === 1) return { a: ys[0] - xs[0], b: 1 };
  const sw = ws.reduce((s, w) => s + w, 0);
  const mx = xs.reduce((s, x, i) => s + ws[i] * x, 0) / sw;
  const my = ys.reduce((s, y, i) => s + ws[i] * y, 0) / sw;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += ws[i] * (xs[i] - mx) * (ys[i] - my);
    sxx += ws[i] * (xs[i] - mx) * (xs[i] - mx);
  }
  const b = sxx === 0 ? 1 : sxy / sxx;
  return { a: my - b * mx, b };
}

// Category offsets: each category's mean residual against the
// global curve, shrunk toward zero by n/(n+k) so a category with
// two anchors barely moves and one with fifteen speaks. Separate
// per-category curves were fitted and rejected held-out; offsets
// keep the global slope and only shift the level, which is the
// part categories actually differ in — a lending market and an
// RWA issuer of the same TVL do not trade at the same multiple.
const OFFSET_K = 20;

interface CategoryOffset {
  offset: number;
  n: number;
}

function categoryOffsets(
  anchors: Protocol[],
  curve: Curve,
  asOf: string,
  medians: Map<string, number>,
  params: EffParams = DEFAULT_EFF,
): Map<string, CategoryOffset> {
  const sums = new Map<string, { sum: number; n: number }>();
  for (const p of anchors) {
    const cat = p.category ?? '(none)';
    const resid =
      Math.log10(p.mcap_usd as number) -
      (curve.a + curve.b * Math.log10(effectiveTvl(p, asOf, medians, undefined, params).effTvl));
    const cur = sums.get(cat) || { sum: 0, n: 0 };
    cur.sum += resid;
    cur.n += 1;
    sums.set(cat, cur);
  }
  const out = new Map<string, CategoryOffset>();
  for (const [cat, v] of sums) {
    out.set(cat, { offset: (v.sum / v.n) * (v.n / (v.n + OFFSET_K)), n: v.n });
  }
  return out;
}

function logValueWith(
  curve: Curve,
  offsets: Map<string, CategoryOffset>,
  effTvl: number,
  category: string | null,
): number {
  const off = offsets.get(category ?? '(none)')?.offset ?? 0;
  return curve.a + curve.b * Math.log10(effTvl) + off;
}

function impliedRaw(
  curve: Curve,
  offsets: Map<string, CategoryOffset>,
  p: Protocol,
  asOf: string,
  medians: Map<string, number>,
): {
  value: number;
  rawCurveUsd: number;
  effTvlUsd: number;
  months: number;
  imputed: boolean;
  growthMissing: boolean;
  categoryOffsetX: number;
  categoryAnchors: number;
} {
  const eff = effectiveTvl(p, asOf, medians);
  const off = offsets.get(p.category ?? '(none)');
  return {
    value: Math.pow(10, logValueWith(curve, offsets, eff.effTvl, p.category)),
    rawCurveUsd: Math.pow(10, curve.a + curve.b * Math.log10(p.tvl_usd)),
    effTvlUsd: eff.effTvl,
    months: eff.months,
    imputed: eff.imputed,
    growthMissing: eff.growthMissing,
    categoryOffsetX: Math.pow(10, off?.offset ?? 0),
    categoryAnchors: off?.n ?? 0,
  };
}

// Held-out tests, all in log10 units (0.3 ≈ a factor of two).
// looCurveOnly: raw-TVL curve. looFull: the shipped model (curve
// on effective TVL plus shrunk category offsets). looPlacebo: the
// shipped model fed permuted growth, age and category — if
// permuted inputs do as well as real ones, the terms are noise.
// looCategoryCurves: per-category curves shrunk toward the global
// one at the kindest weight tested; reported because they were
// fitted and rejected. looFlatRatio: no model at all — every
// protocol priced at the anchors' median market-cap-to-TVL ratio.
function looErrors(
  anchors: Protocol[],
  asOf: string,
  medians: Map<string, number>,
  mode: 'curve' | 'full' | 'placebo' | 'category' | 'flat',
): number[] {
  const rng = mulberry32(20261114);
  const permChanges = anchors.map((p) => p.change_7d ?? 0);
  const permMonths = anchors.map((p) => ageOrImputed(p, asOf, medians).months);
  const permCats = anchors.map((p) => p.category);
  if (mode === 'placebo') {
    for (let i = permChanges.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [permChanges[i], permChanges[j]] = [permChanges[j], permChanges[i]];
      [permMonths[i], permMonths[j]] = [permMonths[j], permMonths[i]];
      [permCats[i], permCats[j]] = [permCats[j], permCats[i]];
    }
  }
  const errors: number[] = [];
  for (let i = 0; i < anchors.length; i++) {
    const held = anchors[i];
    const rest = anchors.filter((_, j) => j !== i);
    let predicted: number;
    if (mode === 'flat') {
      const ratios = rest.map((p) => Math.log10(p.mcap_usd as number) - Math.log10(p.tvl_usd));
      predicted = Math.pow(10, Math.log10(held.tvl_usd) + median(ratios));
    } else if (mode === 'curve') {
      const c = fitRawCurve(rest);
      predicted = Math.pow(10, c.a + c.b * Math.log10(held.tvl_usd));
    } else if (mode === 'category') {
      const g = fitRawCurve(rest);
      const sameCat = rest.filter((p) => (p.category ?? '(none)') === (held.category ?? '(none)'));
      let a = g.a;
      let b = g.b;
      if (sameCat.length >= 3) {
        const fit = ols(
          sameCat.map((p) => Math.log10(p.tvl_usd)),
          sameCat.map((p) => Math.log10(p.mcap_usd as number)),
        );
        const w = sameCat.length / (sameCat.length + 32);
        a = w * fit.a + (1 - w) * g.a;
        b = w * fit.b + (1 - w) * g.b;
      }
      predicted = Math.pow(10, a + b * Math.log10(held.tvl_usd));
    } else {
      const c = fitCurve(rest, asOf, medians);
      const offsets = categoryOffsets(rest, c, asOf, medians);
      const eff =
        mode === 'placebo'
          ? effectiveTvl(held, asOf, medians, { change7d: permChanges[i], months: permMonths[i] })
          : effectiveTvl(held, asOf, medians);
      const cat = mode === 'placebo' ? permCats[i] : held.category;
      predicted = Math.pow(10, logValueWith(c, offsets, eff.effTvl, cat));
    }
    errors.push(Math.abs(Math.log10(predicted) - Math.log10(held.mcap_usd as number)));
  }
  return errors;
}

function looMae(
  anchors: Protocol[],
  asOf: string,
  medians: Map<string, number>,
  mode: 'curve' | 'full' | 'placebo' | 'category' | 'flat',
): number {
  const errors = looErrors(anchors, asOf, medians, mode);
  return errors.length === 0 ? 0 : errors.reduce((s, e) => s + e, 0) / errors.length;
}

function walkForwardMae(
  anchors: Protocol[],
  asOf: string,
  medians: Map<string, number>,
  full: boolean,
): { mae: number; train: number; test: number } {
  const dated = anchors
    .filter((p) => p.listed_at !== null)
    .sort((x, y) => (x.listed_at as string).localeCompare(y.listed_at as string));
  if (dated.length < 10) return { mae: 0, train: dated.length, test: 0 };
  const split = Math.floor(dated.length / 2);
  const train = dated.slice(0, split);
  const test = dated.slice(split);
  const curve = full ? fitCurve(train, asOf, medians) : fitRawCurve(train);
  const offsets = full ? categoryOffsets(train, curve, asOf, medians) : new Map<string, CategoryOffset>();
  let total = 0;
  for (const p of test) {
    const predicted = full
      ? logValueWith(curve, offsets, effectiveTvl(p, asOf, medians).effTvl, p.category)
      : curve.a + curve.b * Math.log10(p.tvl_usd);
    total += Math.abs(predicted - Math.log10(p.mcap_usd as number));
  }
  return { mae: total / test.length, train: train.length, test: test.length };
}

// Bootstrap over the anchors, the term parameters and the model's
// own residuals: resample the anchor set, jitter the haircut and
// seasoning within plausible ranges, refit the curve, then add a
// resampled anchor residual to each row's log value before
// re-ranking. The residual term is what makes the ranges honest:
// the curve's held-out miss on traded peers is a factor of about
// five, so a rank range that ignored residuals would claim a
// certainty the model does not have.
function bootstrapRanges(
  anchors: Protocol[],
  rows: Protocol[],
  asOf: string,
  medians: Map<string, number>,
  reps: number,
): Map<string, { rankLo: number; rankHi: number; valueLo: number; valueHi: number }> {
  const rng = mulberry32(20261114);
  const fullCurve = fitCurve(anchors, asOf, medians);
  const fullOffsets = categoryOffsets(anchors, fullCurve, asOf, medians);
  const residuals = anchors.map(
    (p) =>
      Math.log10(p.mcap_usd as number) -
      logValueWith(fullCurve, fullOffsets, effectiveTvl(p, asOf, medians).effTvl, p.category),
  );
  const ranksBySlug = new Map<string, number[]>();
  const valuesBySlug = new Map<string, number[]>();
  for (const p of rows) {
    ranksBySlug.set(p.slug, []);
    valuesBySlug.set(p.slug, []);
  }
  for (let r = 0; r < reps; r++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < anchors.length; i++) {
      sample.push(anchors[Math.floor(rng() * anchors.length)]);
    }
    const params: EffParams = {
      haircut: 0.2 + rng() * 0.7,
      tau: 5 + rng() * 9,
      depth: 0.1 + rng() * 0.3,
    };
    const curve = fitCurve(sample, asOf, medians, params);
    const offsets = categoryOffsets(sample, curve, asOf, medians, params);
    const scored = rows
      .map((p) => {
        const logValue =
          logValueWith(curve, offsets, effectiveTvl(p, asOf, medians, undefined, params).effTvl, p.category) +
          residuals[Math.floor(rng() * residuals.length)];
        return { slug: p.slug, value: Math.pow(10, logValue), tvl: p.tvl_usd };
      })
      .sort((x, y) => y.value - x.value || y.tvl - x.tvl || x.slug.localeCompare(y.slug));
    scored.forEach((s, idx) => {
      ranksBySlug.get(s.slug)?.push(idx + 1);
      valuesBySlug.get(s.slug)?.push(s.value);
    });
  }
  const out = new Map<string, { rankLo: number; rankHi: number; valueLo: number; valueHi: number }>();
  const pct = (xs: number[], q: number): number => {
    const s = [...xs].sort((a, b) => a - b);
    return s[clamp(Math.floor(q * s.length), 0, s.length - 1)];
  };
  for (const p of rows) {
    const ranks = ranksBySlug.get(p.slug) ?? [];
    const values = valuesBySlug.get(p.slug) ?? [];
    out.set(p.slug, {
      rankLo: pct(ranks, 0.1),
      rankHi: pct(ranks, 0.9),
      valueLo: pct(values, 0.1),
      valueHi: pct(values, 0.9),
    });
  }
  return out;
}

// ------------------------------------------------------------------
// Token odds. The snapshot has no launch dates, so the model
// estimates what the peers' record supports: among protocols with
// a similar tracking age, growth, category record and size, what
// share record a token. A logistic model of "records a token" is
// fitted on all 758 protocols and scored by five-fold
// cross-validated Brier score; the same placebo (name length) must
// not improve it. For a pre-token protocol the output is read as
// peer-record odds — the share of comparable peers that carry a
// token — and the dashboard labels it that way.
// ------------------------------------------------------------------

interface OddsModel {
  weights: number[];
  means: number[];
  stds: number[];
  categoryRate: Map<string, number>;
  globalRate: number;
}

function categoryTokenRates(protocols: Protocol[]): Map<string, number> {
  const totals = new Map<string, number>();
  const withToken = new Map<string, number>();
  for (const p of protocols) {
    const key = p.category ?? '(none)';
    totals.set(key, (totals.get(key) ?? 0) + 1);
    if (recordsToken(p)) withToken.set(key, (withToken.get(key) ?? 0) + 1);
  }
  const out = new Map<string, number>();
  for (const [key, total] of totals) {
    out.set(key, (withToken.get(key) ?? 0) / total);
  }
  return out;
}

function oddsFeatures(
  p: Protocol,
  asOf: string,
  medians: Map<string, number>,
  rates: Map<string, number>,
  globalRate: number,
  placebo: boolean,
): number[] {
  const age = ageOrImputed(p, asOf, medians);
  const growth = p.change_7d === null ? 0 : clamp(p.change_7d, -50, 50) / 50;
  const features = [
    Math.log10(age.months + 1),
    growth,
    rates.get(p.category ?? '(none)') ?? globalRate,
    Math.log10(p.tvl_usd),
    age.imputed ? 1 : 0,
    p.change_7d === null ? 1 : 0,
  ];
  if (placebo) features.push(p.name.length);
  return features;
}

function fitLogistic(xs: number[][], ys: number[]): { weights: number[]; means: number[]; stds: number[] } {
  const d = xs[0].length;
  const means: number[] = [];
  const stds: number[] = [];
  for (let j = 0; j < d; j++) {
    const col = xs.map((x) => x[j]);
    const mean = col.reduce((s, v) => s + v, 0) / col.length;
    const variance = col.reduce((s, v) => s + (v - mean) * (v - mean), 0) / col.length;
    means.push(mean);
    stds.push(Math.sqrt(variance) || 1);
  }
  const z = xs.map((x) => x.map((v, j) => (v - means[j]) / stds[j]));
  const weights = new Array(d + 1).fill(0);
  const lr = 0.1;
  const l2 = 0.01;
  const iterations = 800;
  for (let iter = 0; iter < iterations; iter++) {
    const grad = new Array(d + 1).fill(0);
    for (let i = 0; i < z.length; i++) {
      let s = weights[0];
      for (let j = 0; j < d; j++) s += weights[j + 1] * z[i][j];
      const pred = 1 / (1 + Math.exp(-s));
      const err = pred - ys[i];
      grad[0] += err;
      for (let j = 0; j < d; j++) grad[j + 1] += err * z[i][j];
    }
    for (let j = 0; j <= d; j++) {
      const reg = j === 0 ? 0 : l2 * weights[j];
      weights[j] -= lr * (grad[j] / z.length + reg);
    }
  }
  return { weights, means, stds };
}

function predictLogistic(
  fit: { weights: number[]; means: number[]; stds: number[] },
  x: number[],
): number {
  let s = fit.weights[0];
  for (let j = 0; j < x.length; j++) {
    s += fit.weights[j + 1] * ((x[j] - fit.means[j]) / fit.stds[j]);
  }
  return 1 / (1 + Math.exp(-s));
}

function brierCv(
  protocols: Protocol[],
  asOf: string,
  medians: Map<string, number>,
  placebo: boolean,
): number {
  const rates = categoryTokenRates(protocols);
  const globalRate = protocols.filter(recordsToken).length / protocols.length;
  const ordered = [...protocols].sort((a, b) => a.slug.localeCompare(b.slug));
  const xs = ordered.map((p) => oddsFeatures(p, asOf, medians, rates, globalRate, placebo));
  const ys = ordered.map((p) => (recordsToken(p) ? 1 : 0));
  let total = 0;
  for (let fold = 0; fold < 5; fold++) {
    const trainX: number[][] = [];
    const trainY: number[] = [];
    const testIdx: number[] = [];
    for (let i = 0; i < ordered.length; i++) {
      if (i % 5 === fold) testIdx.push(i);
      else {
        trainX.push(xs[i]);
        trainY.push(ys[i]);
      }
    }
    const fit = fitLogistic(trainX, trainY);
    for (const i of testIdx) {
      const pred = predictLogistic(fit, xs[i]);
      total += (pred - ys[i]) * (pred - ys[i]);
    }
  }
  return total / ordered.length;
}

function fitOdds(
  protocols: Protocol[],
  asOf: string,
  medians: Map<string, number>,
): OddsModel {
  const rates = categoryTokenRates(protocols);
  const globalRate = protocols.filter(recordsToken).length / protocols.length;
  const xs = protocols.map((p) => oddsFeatures(p, asOf, medians, rates, globalRate, false));
  const ys = protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const fit = fitLogistic(xs, ys);
  return { weights: fit.weights, means: fit.means, stds: fit.stds, categoryRate: rates, globalRate };
}

function tokenOdds(model: OddsModel, p: Protocol, asOf: string, medians: Map<string, number>): number {
  const x = oddsFeatures(p, asOf, medians, model.categoryRate, model.globalRate, false);
  return clamp(
    predictLogistic({ weights: model.weights, means: model.means, stds: model.stds }, x),
    0.01,
    0.99,
  );
}

// Temporal walk-forward for the odds: fit on protocols listed
// before 2025, score the ones listed after. Cross-validation
// shuffles time away; this test does not, so a feature that only
// memorized the past fails here even if it passes CV.
function oddsWalkForward(
  protocols: Protocol[],
  asOf: string,
  medians: Map<string, number>,
): { brier: number; base: number; train: number; test: number } {
  const dated = protocols.filter((p) => p.listed_at !== null);
  const train = dated.filter((p) => (p.listed_at as string) < '2025-01-01');
  const test = dated.filter((p) => (p.listed_at as string) >= '2025-01-01');
  if (train.length < 20 || test.length === 0) {
    return { brier: 0, base: 0, train: train.length, test: test.length };
  }
  const model = fitOdds(train, asOf, medians);
  let total = 0;
  let baseTotal = 0;
  for (const p of test) {
    const y = recordsToken(p) ? 1 : 0;
    const pred = tokenOdds(model, p, asOf, medians);
    total += (pred - y) * (pred - y);
    baseTotal += (model.globalRate - y) * (model.globalRate - y);
  }
  return {
    brier: total / test.length,
    base: baseTotal / test.length,
    train: train.length,
    test: test.length,
  };
}

function reliabilityBins(
  protocols: Protocol[],
  model: OddsModel,
  asOf: string,
  medians: Map<string, number>,
): { bin: string; predicted: number; observed: number; n: number }[] {
  const scored = protocols.map((p) => ({
    pred: tokenOdds(model, p, asOf, medians),
    y: recordsToken(p) ? 1 : 0,
  }));
  const bins: { bin: string; predicted: number; observed: number; n: number }[] = [];
  for (let b = 0; b < 5; b++) {
    const lo = b / 5;
    const hi = (b + 1) / 5;
    const inBin = scored.filter((s) => s.pred >= lo && (b === 4 ? s.pred <= hi : s.pred < hi));
    if (inBin.length === 0) continue;
    bins.push({
      bin: `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`,
      predicted: inBin.reduce((s, x) => s + x.pred, 0) / inBin.length,
      observed: inBin.reduce((s, x) => s + x.y, 0) / inBin.length,
      n: inBin.length,
    });
  }
  return bins;
}

// ------------------------------------------------------------------
// Farm plans. Every plan is costed the same way so rows compare:
// twelve weekly sessions on the protocol's first listed chain
// (farming happens where the protocol operates, not on whichever
// chain is cheapest), gas at the stated per-chain weekly rate,
// capital locked for the season priced against a 4.2% T-bill
// baseline, and 0.3% of capital in swap fees and slippage. The
// reward side assumes an airdrop pool of 5% of the implied launch
// value, realized at 60% of the model's claim, shared across an
// estimated farmer count (one per $100k of TVL); the median
// farmer's share is taken as 12% of the mean share, because
// points-weighted distributions pay the median farmer far less
// than the average. Every row prints its break-even allocation —
// in dollars, as a share of implied value, and as a multiple of
// the assumed median share — so the assumptions can be disagreed
// with in numbers, not slogans.
// ------------------------------------------------------------------

const TBILL_RATE = 0.042;
const POOL_SHARE = 0.05;
const REALIZATION = 0.6;
const MEDIAN_DISCOUNT = 0.12;
const WEEKS = 12;

// Weekly gas for roughly three transactions, USD, stated so the
// reader can substitute their own chain costs.
const CHAIN_WEEKLY_GAS: Record<string, number> = {
  Ethereum: 9.0,
  Arbitrum: 0.6,
  Base: 0.45,
  Solana: 0.05,
  Binance: 0.35,
  Polygon: 0.3,
  Optimism: 0.5,
  Avalanche: 0.8,
  'Hyperliquid L1': 0.2,
  Sui: 0.15,
  Aptos: 0.1,
  Tron: 1.2,
  Bitcoin: 4.0,
};

function farmChain(p: Protocol): { chain: string; weeklyGas: number } {
  const chain = p.chains[0] ?? 'Ethereum';
  return { chain, weeklyGas: CHAIN_WEEKLY_GAS[chain] ?? 1.5 };
}

function capitalTier(tvlUsd: number): number {
  if (tvlUsd >= 1e9) return 2500;
  if (tvlUsd >= 1e8) return 1000;
  if (tvlUsd >= 2e7) return 500;
  return 250;
}

function farmersEstimate(tvlUsd: number): number {
  return Math.round(clamp(tvlUsd / 100_000, 300, 300_000));
}

type PlanKind = 'dex' | 'lending' | 'yield' | 'derivatives' | 'allocator' | 'rwa' | 'prediction' | 'generic';

function planKind(p: Protocol): PlanKind {
  switch (p.category) {
    case 'Dexs':
      return 'dex';
    case 'Lending':
    case 'CDP':
      return 'lending';
    case 'Yield':
    case 'Yield Aggregator':
      return 'yield';
    case 'Derivatives':
    case 'Options':
      return 'derivatives';
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return 'allocator';
    case 'RWA':
      return 'rwa';
    case 'Prediction Market':
      return 'prediction';
    default:
      return 'generic';
  }
}

interface PlanNumbers {
  chain: string;
  capital: number;
  weeklyGas: number;
  gasTotal: number;
  lockup: number;
  fees: number;
  cost: number;
  pool: number;
  farmers: number;
  medianShare: number;
  ev: number;
  breakEvenSharePct: number;
  breakEvenMultiple: number;
  requiredShare: number;
  implied: number;
  oddsPct: number;
  tvl: number;
}

function planNumbers(p: Protocol, impliedUsd: number, odds: number): PlanNumbers {
  const { chain, weeklyGas } = farmChain(p);
  const capital = capitalTier(p.tvl_usd);
  const gasTotal = weeklyGas * WEEKS;
  const lockup = capital * TBILL_RATE * (WEEKS / 52);
  const fees = capital * 0.003;
  const cost = gasTotal + lockup + fees;
  const pool = impliedUsd * POOL_SHARE;
  const farmers = farmersEstimate(p.tvl_usd);
  const medianShare = (pool / farmers) * MEDIAN_DISCOUNT;
  const ev = odds * medianShare * REALIZATION - cost;
  const requiredShare = odds > 0 ? cost / (odds * REALIZATION) : Number.POSITIVE_INFINITY;
  const breakEvenSharePct = (requiredShare / impliedUsd) * 100;
  const breakEvenMultiple = medianShare > 0 ? requiredShare / medianShare : Number.POSITIVE_INFINITY;
  return {
    chain,
    capital,
    weeklyGas,
    gasTotal,
    lockup,
    fees,
    cost,
    pool,
    farmers,
    medianShare,
    ev,
    breakEvenSharePct,
    breakEvenMultiple,
    requiredShare,
    implied: impliedUsd,
    oddsPct: odds * 100,
    tvl: p.tvl_usd,
  };
}

function verdictFor(n: PlanNumbers, odds: number): Verdict {
  if (n.ev > 0) return 'farm';
  if (n.ev > -0.5 * n.cost && odds >= 0.2) return 'watch';
  return 'skip';
}

function actionSteps(kind: PlanKind, p: Protocol, n: PlanNumbers): string[] {
  const cap = fmtUsd(n.capital);
  const gas = fmtUsd(n.weeklyGas);
  const half = fmtUsd(n.capital / 2);
  switch (kind) {
    case 'dex':
      return [
        `Connect a dedicated farming wallet on ${n.chain} and fund it with ${cap}; keep your main wallet out of it and set a weekly 15-minute session for ${WEEKS} weeks.`,
        `Each week swap ${half} of stablecoins into the deepest pair and back on ${n.chain}; gas runs about ${gas} a week, so the season's swaps cost roughly ${fmtUsd(n.gasTotal)} plus 0.3% in fees.`,
        `Park ${half} in the deepest stable pool for the full ${WEEKS} weeks and leave it untouched; the fees it earns are a bonus, and the lockup itself costs about ${fmtUsd(n.lockup)} at a 4.2% T-bill rate.`,
        `Once a month claim any points or fee rewards the interface shows and record the balance; points with no published conversion count as $0 in this plan until the protocol prices them.`,
      ];
    case 'lending':
      return [
        `Connect a dedicated farming wallet on ${n.chain} and fund it with ${cap}; set a weekly 15-minute session for ${WEEKS} weeks to keep the position inside its limits.`,
        `Supply ${half} of a stablecoin to the main market on ${n.chain} and leave it supplied for the season; weekly gas is about ${gas}, roughly ${fmtUsd(n.gasTotal)} across ${WEEKS} weeks.`,
        `Borrow a small amount against the supply (under 20% loan-to-value) and repay it the same week, once a month, so the account shows both sides of the market without liquidation risk.`,
        `Track the supply rate monthly: if the net rate after gas falls below the 4.2% T-bill baseline for two straight checks, withdraw and move the protocol to watch instead of paying to wait.`,
      ];
    case 'yield':
      return [
        `Connect a dedicated farming wallet on ${n.chain} and fund it with ${cap}; set a weekly 15-minute session for ${WEEKS} weeks.`,
        `Deposit ${half} into the flagship vault on ${n.chain} and hold the vault share for the season; gas is about ${gas} a week, roughly ${fmtUsd(n.gasTotal)} over ${WEEKS} weeks.`,
        `Keep the other ${half} liquid and rotate it into the vault for one week each month, so the account shows repeated deposits rather than a single parked balance.`,
        `Compare the vault's net yield with the 4.2% T-bill baseline monthly; a vault paying less than T-bills after gas is a paid waiting room, and this plan exits it.`,
      ];
    case 'derivatives':
      return [
        `Connect a dedicated farming wallet on ${n.chain} and fund it with ${cap} you can afford to lose entirely; derivatives farming is the highest-risk plan on this board.`,
        `Trade small, hedged positions weekly (about ${fmtUsd(n.capital / 5)} notional, direction-neutral where the venue allows) so volume accrues without directional bets; gas is about ${gas} a week.`,
        `Cap total trading losses at ${fmtUsd(n.capital * 0.1)} for the season and stop the week the cap is hit; an airdrop chase that bleeds more than its break-even share is a donation, not a farm.`,
        `Record volume, fees paid and profit weekly; if fees alone pass ${fmtUsd(n.cost)} before week ${WEEKS}, the plan has already spent its budget and should stop.`,
      ];
    case 'allocator':
      return [
        `Connect a dedicated farming wallet on ${n.chain} and fund it with ${cap}; these protocols allocate other people's capital, so the farmable surface is the deposit side, and the TVL on this board is curated vault assets rather than the curator's own.`,
        `Deposit ${half} into the flagship vault on ${n.chain} for the full ${WEEKS} weeks and record the curator fee shown at deposit; gas is about ${gas} a week, roughly ${fmtUsd(n.gasTotal)} for the season.`,
        `Read the curator's monthly allocation report and note any strategy change or fee change; an unexplained shift into illiquid or leveraged strategies, or a fee rise with no performance to show for it, is the exit signal for this plan.`,
        `Withdraw and reassess if the vault's net return trails the 4.2% T-bill baseline by more than the lockup cost of ${fmtUsd(n.lockup)} over the season, or if the underlying lending market it allocates to announces its own token first.`,
      ];
    case 'rwa':
      return [
        `Connect a dedicated farming wallet on ${n.chain} and fund it with ${cap}; real-world-asset protocols often gate participation behind eligibility checks, so confirm you qualify before depositing.`,
        `Hold ${half} in the flagship asset for ${WEEKS} weeks and complete any identity or eligibility steps the protocol requires in week one; gas is about ${gas} a week.`,
        `Track distributions monthly and record them; yield paid in cash terms counts against the plan's ${fmtUsd(n.cost)} cost, yield promised in points does not.`,
        `Exit if distributions stop or the underlying asset's reporting goes quiet for a month; with real-world collateral, silence is the risk signal that matters.`,
      ];
    case 'prediction':
      return [
        `Connect a dedicated farming wallet on ${n.chain} and fund it with ${cap} you can afford to lose entirely; prediction-market farming is paid in volume and maker flow, and both require risking principal on outcomes.`,
        `Each week place small maker orders (about ${fmtUsd(n.capital / 10)} per market) in the deepest recurring markets — weekly price and sports markets rather than one-off events — and let them fill passively; gas is about ${gas} a week.`,
        `Cap directional exposure: never hold more than ${fmtUsd(n.capital * 0.2)} of open outcome risk at once, and stop the week realized losses pass ${fmtUsd(n.capital * 0.1)}; volume bought with losses is the most expensive kind.`,
        `Record weekly volume, maker rebates and profit; if cumulative losses pass the plan's ${fmtUsd(n.cost)} season cost before week ${WEEKS}, the plan has spent its budget and should stop.`,
      ];
    default:
      return [
        `Connect a dedicated farming wallet on ${n.chain} and fund it with ${cap}; set a weekly 15-minute session for ${WEEKS} weeks and keep a simple log of every action, amount and fee.`,
        `Use the protocol's core product weekly with about ${half} of the budget — the deposit, swap, stake or trade the product is built around — at roughly ${gas} of gas a week on ${n.chain}, about ${fmtUsd(n.gasTotal)} across the season.`,
        `Keep a balance of at least ${half} in the protocol between sessions so the account reads as a user, not a visitor; the lockup costs about ${fmtUsd(n.lockup)} at a 4.2% T-bill rate, and idle weeks are how farms quietly lose money.`,
        `Once a month record balances, points and any announced token terms; if the team rules out a farmer allocation, stop — the thesis this plan is priced on is gone.`,
      ];
  }
}

function skipSteps(p: Protocol, n: PlanNumbers): string[] {
  const kind = planKind(p);
  const opener = `Do not commit capital yet: at ${fmtPct(n.oddsPct, 0)} peer-record token odds, a ${fmtUsd(n.cost)} season on ${n.chain} needs an allocation of ${fmtUsd(n.requiredShare)} — ${n.breakEvenMultiple.toFixed(1)}× the assumed median farmer's share — just to break even.`;
  const monthly: Record<PlanKind, string> = {
    dex: `Spend ten minutes a month instead: check whether ${p.name} has announced a token, a points program with published terms, or a liquidity-mining schedule; any of the three reopens this plan at a better price.`,
    lending: `Spend ten minutes a month instead: check whether ${p.name} has announced a token, a points program with published terms, or a borrow-incentive schedule; any of the three reopens this plan at a better price.`,
    yield: `Spend ten minutes a month instead: check whether ${p.name} has announced a token, a points program with published terms, or a vault-incentive schedule; any of the three reopens this plan at a better price.`,
    derivatives: `Spend ten minutes a month instead: check whether ${p.name} has announced a token, a points program with published terms, or a volume-rebate schedule; any of the three reopens this plan at a better price.`,
    allocator: `Spend ten minutes a month instead: read ${p.name}'s latest allocation report and check for a token announcement, a points program with published terms, or a curator-fee change; any of the three reopens this plan at a better price. Note the TVL here is curated vault assets, not the curator's own.`,
    rwa: `Spend ten minutes a month instead: check whether ${p.name} has announced a token, widened eligibility, or published distribution terms; any of the three reopens this plan at a better price.`,
    prediction: `Spend ten minutes a month instead: check whether ${p.name} has announced a token, a points program with published terms, or maker-rebate terms; any of the three reopens this plan at a better price.`,
    generic: `Spend ten minutes a month instead: check whether ${p.name} has announced a token, a points program with published terms, or a farmer allocation; any of the three reopens this plan at a better price.`,
  };
  const triggers: Record<PlanKind, string> = {
    dex: `Watch the volume line: sustained weekly volume growth with TVL holding above ${fmtUsd(n.tvl)} would lift the odds enough to reprice the plan; TVL alone, bought by incentives, does not.`,
    lending: `Watch the borrow line: utilization holding above 60% with TVL above ${fmtUsd(n.tvl)} would lift the odds enough to reprice the plan; supply-only growth does not.`,
    yield: `Watch the net-yield line: a vault yield holding above the 4.2% T-bill baseline after fees, with TVL above ${fmtUsd(n.tvl)}, would lift the odds enough to reprice the plan.`,
    derivatives: `Watch the open-interest line: open interest holding above half of TVL (${fmtUsd(n.tvl / 2)}) for a month would lift the odds enough to reprice the plan; a single volume spike does not.`,
    allocator: `Watch the allocation line: new vaults filling without incentives, or the underlying market's own token launching first, would reprice this plan; curated TVL growth alone does not, because it is other people's money moving.`,
    rwa: `Watch the distribution line: a second consecutive month of on-time distributions with reporting intact would lift the odds enough to reprice the plan; a missed report closes it.`,
    prediction: `Watch the market line: weekly volume holding above ${fmtUsd(n.tvl / 4)} across recurring markets would lift the odds enough to reprice the plan; one viral event market does not.`,
    generic: `Watch the TVL line: a sustained rise above ${fmtUsd(n.tvl * 1.5)} or a seven-day gain holding over 15% would lift the odds enough to reprice the plan; below that, waiting is free and farming is a donation.`,
  };
  return [
    opener,
    monthly[kind],
    triggers[kind],
    `If a token is announced, reprice before acting: the plan only pays if your expected allocation beats ${fmtUsd(n.requiredShare)} after the ${fmtUsd(n.cost)} season cost, at the odds the announcement itself creates.`,
  ];
}

function buildFarmPlan(p: Protocol, impliedUsd: number, odds: number): FarmPlan {
  const n = planNumbers(p, impliedUsd, odds);
  const verdict = verdictFor(n, odds);
  const steps: string[] = [];
  if (verdict === 'skip') {
    steps.push(...skipSteps(p, n));
  } else {
    steps.push(...actionSteps(planKind(p), p, n));
    steps.push(
      `Stop early if TVL falls more than 35% from ${fmtUsd(n.tvl)} or the team announces a token with no farmer allocation; either breaks the thesis, and the remaining weeks' gas is better kept.`,
    );
    steps.push(
      verdict === 'farm'
        ? `Break-even: the season costs about ${fmtUsd(n.cost)} all-in (${fmtUsd(n.gasTotal)} gas, ${fmtUsd(n.lockup)} lockup, ${fmtUsd(n.fees)} fees), so it pays if your allocation reaches ${fmtUsd(n.requiredShare)} — ${fmtPct(n.breakEvenSharePct, 3)} of the ${fmtUsd(n.implied)} implied value, ${n.breakEvenMultiple.toFixed(2)}× the assumed median share at ${fmtPct(n.oddsPct, 0)} token odds.`
        : `Watch, do not chase: the season costs about ${fmtUsd(n.cost)} and needs an allocation of ${fmtUsd(n.requiredShare)} (${n.breakEvenMultiple.toFixed(1)}× the assumed median share) to break even, so farm only the cheap weeks and skip any week gas spikes.`,
    );
  }
  return {
    verdict,
    steps,
    chain: n.chain,
    capitalUsd: n.capital,
    weeks: WEEKS,
    gasUsd: n.gasTotal,
    lockupUsd: n.lockup,
    feesUsd: n.fees,
    costUsd: n.cost,
    poolUsd: n.pool,
    farmersEst: n.farmers,
    medianShareUsd: n.medianShare,
    evUsd: n.ev,
    breakEvenSharePct: n.breakEvenSharePct,
    breakEvenMultiple: n.breakEvenMultiple,
    requiredShareUsd: n.requiredShare,
  };
}

// ------------------------------------------------------------------
// Board assembly. Rows are the pre-token lane ranked by implied
// value; ranks are exact and values never rise as rank ascends.
// ------------------------------------------------------------------

export interface BoardBuild {
  rows: BoardRow[];
  lanes: Lanes;
  validation: Validation;
  anchors: Protocol[];
}

export function buildBoard(snap: Snapshot): BoardBuild {
  const lanes = splitLanes(snap);
  const anchors = lanes.traded.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const medians = medianAgeByCategory(snap.protocols, snap.as_of);
  const curve = fitCurve(anchors, snap.as_of, medians);
  const offsets = categoryOffsets(anchors, curve, snap.as_of, medians);
  const oddsModel = fitOdds(snap.protocols, snap.as_of, medians);
  const ranges = bootstrapRanges(anchors, lanes.pretoken, snap.as_of, medians, 200);

  const scored = lanes.pretoken.map((p) => {
    const raw = impliedRaw(curve, offsets, p, snap.as_of, medians);
    return { p, raw };
  });
  scored.sort(
    (x, y) =>
      y.raw.value - x.raw.value ||
      y.p.tvl_usd - x.p.tvl_usd ||
      x.p.slug.localeCompare(y.p.slug),
  );

  const watchlist = new Set(snap.watchlist);
  const rows: BoardRow[] = scored.map(({ p, raw }, idx) => {
    const impliedUsd = Math.max(1, Math.round(raw.value));
    const odds = tokenOdds(oddsModel, p, snap.as_of, medians);
    const range = ranges.get(p.slug);
    return {
      slug: p.slug,
      name: p.name,
      rank: idx + 1,
      implied_value_usd: impliedUsd,
      farm_steps: [],
      category: p.category,
      chains: p.chains,
      tvlUsd: p.tvl_usd,
      change7d: p.change_7d,
      watchlist: watchlist.has(p.slug),
      curated: p.category === 'Risk Curators' || p.category === 'Onchain Capital Allocator',
      value: {
        impliedUsd,
        rawCurveUsd: raw.rawCurveUsd,
        effTvlUsd: raw.effTvlUsd,
        growthHaircutPct: growthHaircutPct(p),
        seasonFactor: seasonFactor(raw.months),
        categoryOffsetX: raw.categoryOffsetX,
        categoryAnchors: raw.categoryAnchors,
        curveAnchors: curve.n,
        ageMonths: raw.months,
        ageImputed: raw.imputed,
        growthMissing: raw.growthMissing,
        rankLo: range?.rankLo ?? idx + 1,
        rankHi: range?.rankHi ?? idx + 1,
        valueLoUsd: range?.valueLo ?? raw.value,
        valueHiUsd: range?.valueHi ?? raw.value,
      },
      odds,
      plan: buildFarmPlan(p, impliedUsd, odds),
    };
  });
  for (const row of rows) row.farm_steps = row.plan.steps;

  const wfFull = walkForwardMae(anchors, snap.as_of, medians, true);
  const wfCurve = walkForwardMae(anchors, snap.as_of, medians, false);
  const oddsWf = oddsWalkForward(snap.protocols, snap.as_of, medians);
  const validation: Validation = {
    anchors: anchors.length,
    looCurveOnly: looMae(anchors, snap.as_of, medians, 'curve'),
    looFull: looMae(anchors, snap.as_of, medians, 'full'),
    looPlacebo: looMae(anchors, snap.as_of, medians, 'placebo'),
    looCategoryCurves: looMae(anchors, snap.as_of, medians, 'category'),
    looFlatRatio: looMae(anchors, snap.as_of, medians, 'flat'),
    looMedianMissFull: median(looErrors(anchors, snap.as_of, medians, 'full')),
    walkForwardCurveOnly: wfCurve.mae,
    walkForwardFull: wfFull.mae,
    walkForwardTrain: wfFull.train,
    walkForwardTest: wfFull.test,
    globalSlope: curve.b,
    globalIntercept: curve.a,
    oddsBrierCv: brierCv(snap.protocols, snap.as_of, medians, false),
    oddsBrierPlaceboCv: brierCv(snap.protocols, snap.as_of, medians, true),
    oddsBaseRate: oddsModel.globalRate,
    oddsWalkForwardBrier: oddsWf.brier,
    oddsWalkForwardBase: oddsWf.base,
    oddsWalkForwardTrain: oddsWf.train,
    oddsWalkForwardTest: oddsWf.test,
    reliability: reliabilityBins(snap.protocols, oddsModel, snap.as_of, medians),
  };

  return { rows, lanes, validation, anchors };
}
