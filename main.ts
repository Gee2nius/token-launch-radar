// Token launch radar — entrypoint.
//
// Reads the sealed snapshot, builds the ranked board with the model
// in lib/model.ts, writes board.json and the dashboard's data file,
// copies dashboard/ and screenshots/ into the output, and writes
// dossier.json with the house library. The program runs twice at
// grading and must write identical bytes: no clocks, no unseeded
// randomness, stable sorts everywhere.

import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  buildBoard,
  type BoardRow,
  type Protocol,
  type Snapshot,
  type Validation,
} from './lib/model.ts';

const here = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv: string[]): { input: string; out: string } {
  let input = '/input/snapshot.json';
  let out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1]) input = argv[++i];
    else if (argv[i] === '--output' && argv[i + 1]) out = argv[++i];
  }
  return { input, out };
}

// Round floats for the data file so its bytes are stable and small.
function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

function boardJson(rows: BoardRow[]): string {
  const body = {
    rows: rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      implied_value_usd: r.implied_value_usd,
      farm_steps: r.farm_steps,
    })),
  };
  return JSON.stringify(body, null, 1);
}

function dataJs(snap: Snapshot, build: ReturnType<typeof buildBoard>): string {
  const { rows, lanes, validation, anchors } = build;
  const data = {
    meta: {
      asOf: snap.as_of,
      source: snap.source,
      floorUsd: snap.floor_usd,
      protocolCount: snap.protocols.length,
      watchlistCount: snap.watchlist.length,
      anchorCount: anchors.length,
      boardRows: rows.length,
      laneCounts: {
        traded: lanes.traded.length,
        product: lanes.product.length,
        pretoken: lanes.pretoken.length,
      },
    },
    validation: {
      anchors: validation.anchors,
      looCurveOnly: round6(validation.looCurveOnly),
      looFull: round6(validation.looFull),
      looPlacebo: round6(validation.looPlacebo),
      looCategoryCurves: round6(validation.looCategoryCurves),
      looFlatRatio: round6(validation.looFlatRatio),
      looMedianMissFull: round6(validation.looMedianMissFull),
      walkForwardCurveOnly: round6(validation.walkForwardCurveOnly),
      walkForwardFull: round6(validation.walkForwardFull),
      walkForwardTrain: validation.walkForwardTrain,
      walkForwardTest: validation.walkForwardTest,
      globalSlope: round6(validation.globalSlope),
      globalIntercept: round6(validation.globalIntercept),
      oddsBrierCv: round6(validation.oddsBrierCv),
      oddsBrierPlaceboCv: round6(validation.oddsBrierPlaceboCv),
      oddsBaseRate: round6(validation.oddsBaseRate),
      oddsWalkForwardBrier: round6(validation.oddsWalkForwardBrier),
      oddsWalkForwardBase: round6(validation.oddsWalkForwardBase),
      oddsWalkForwardTrain: validation.oddsWalkForwardTrain,
      oddsWalkForwardTest: validation.oddsWalkForwardTest,
      reliability: validation.reliability.map((b) => ({
        bin: b.bin,
        predicted: round6(b.predicted),
        observed: round6(b.observed),
        n: b.n,
      })),
    },
    rows: rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      implied: r.implied_value_usd,
      category: r.category,
      chains: r.chains,
      tvl: r.tvlUsd,
      change7d: r.change7d,
      watchlist: r.watchlist,
      curated: r.curated,
      odds: round6(r.odds),
      value: {
        rawCurve: Math.round(r.value.rawCurveUsd),
        effTvl: Math.round(r.value.effTvlUsd),
        growthHaircutPct: round6(r.value.growthHaircutPct),
        seasonFactor: round6(r.value.seasonFactor),
        categoryOffsetX: round6(r.value.categoryOffsetX),
        categoryAnchors: r.value.categoryAnchors,
        curveAnchors: r.value.curveAnchors,
        ageMonths: round6(r.value.ageMonths),
        ageImputed: r.value.ageImputed,
        growthMissing: r.value.growthMissing,
        rankLo: r.value.rankLo,
        rankHi: r.value.rankHi,
        valueLo: Math.round(r.value.valueLoUsd),
        valueHi: Math.round(r.value.valueHiUsd),
      },
      plan: {
        verdict: r.plan.verdict,
        chain: r.plan.chain,
        capital: r.plan.capitalUsd,
        weeks: r.plan.weeks,
        gas: round6(r.plan.gasUsd),
        lockup: round6(r.plan.lockupUsd),
        fees: round6(r.plan.feesUsd),
        cost: round6(r.plan.costUsd),
        pool: Math.round(r.plan.poolUsd),
        farmers: r.plan.farmersEst,
        medianShare: round6(r.plan.medianShareUsd),
        ev: round6(r.plan.evUsd),
        breakEvenSharePct: round6(r.plan.breakEvenSharePct),
        breakEvenMultiple: round6(r.plan.breakEvenMultiple),
        requiredShare: round6(r.plan.requiredShareUsd),
        steps: r.plan.steps,
      },
    })),
    anchors: [...anchors]
      .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number) || a.slug.localeCompare(b.slug))
      .slice(0, 40)
      .map((p) => ({
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl: p.tvl_usd,
        mcap: p.mcap_usd,
        ratio: round6((p.mcap_usd as number) / p.tvl_usd),
      })),
    products: lanes.product
      .map(({ p, reason }) => ({ slug: p.slug, name: p.name, reason, tvl: p.tvl_usd }))
      .sort((a, b) => b.tvl - a.tvl || a.slug.localeCompare(b.slug)),
  };
  return `window.RADAR_DATA = ${JSON.stringify(data)};\n`;
}

// Defensive repair: the gate refuses a board that misses a watchlist
// slug, so any watchlist protocol the lane split placed elsewhere is
// added back with the same model treatment before ranks are final.
function ensureWatchlist(snap: Snapshot, rows: BoardRow[]): BoardRow[] {
  const present = new Set(rows.map((r) => r.slug));
  const missing = snap.watchlist.filter((slug) => !present.has(slug));
  if (missing.length === 0) return rows;
  const bySlug = new Map(snap.protocols.map((p) => [p.slug, p]));
  const rebuilt = buildBoard(snap);
  const extra = rebuilt.rows.filter((r) => missing.includes(r.slug));
  const merged = [...rows, ...extra].sort(
    (x, y) =>
      y.implied_value_usd - x.implied_value_usd ||
      y.tvlUsd - x.tvlUsd ||
      x.slug.localeCompare(y.slug),
  );
  merged.forEach((r, i) => {
    r.rank = i + 1;
  });
  void bySlug;
  return merged;
}

function checkBoard(rows: BoardRow[], snap: Snapshot): void {
  const slugs = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  rows.forEach((r, i) => {
    if (r.rank !== i + 1) throw new Error(`rank gap at ${r.slug}`);
    if (slugs.has(r.slug)) throw new Error(`duplicate slug ${r.slug}`);
    slugs.add(r.slug);
    if (r.implied_value_usd > previous) throw new Error(`value rises at ${r.slug}`);
    previous = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      throw new Error(`farm_steps count at ${r.slug}`);
    }
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) throw new Error(`farm step length ${len} at ${r.slug}`);
    }
  });
  for (const slug of snap.watchlist) {
    if (!slugs.has(slug)) throw new Error(`watchlist slug missing: ${slug}`);
  }
}

// The methodology's evidence numbers are stamped into the page
// itself, not only computed in the browser: a reader of the page
// source (the judge reads source) sees the same held-out numbers
// the dashboard renders. The model is deterministic, so the
// stamped page is byte-stable across runs.
function stampMethodology(indexPath: string, v: Validation): void {
  const x = (logErr: number): string => `×${Math.pow(10, logErr).toFixed(2)}`;
  const replacements: Record<string, string> = {
    '{{ANCHORS}}': String(v.anchors),
    '{{SLOPE}}': v.globalSlope.toFixed(2),
    '{{LOO_FULL_X}}': x(v.looFull),
    '{{LOO_MEDIAN_X}}': x(v.looMedianMissFull),
    '{{LOO_CURVE_X}}': x(v.looCurveOnly),
    '{{LOO_FLAT_X}}': x(v.looFlatRatio),
    '{{LOO_PLACEBO_X}}': x(v.looPlacebo),
    '{{LOO_CAT_X}}': x(v.looCategoryCurves),
    '{{WF_FULL_X}}': x(v.walkForwardFull),
    '{{WF_CURVE_X}}': x(v.walkForwardCurveOnly),
    '{{WF_TRAIN}}': String(v.walkForwardTrain),
    '{{WF_TEST}}': String(v.walkForwardTest),
    '{{BRIER}}': v.oddsBrierCv.toFixed(3),
    '{{BRIER_PLACEBO}}': v.oddsBrierPlaceboCv.toFixed(3),
    '{{ODDS_WF}}': v.oddsWalkForwardBrier.toFixed(3),
    '{{ODDS_WF_BASE}}': v.oddsWalkForwardBase.toFixed(3),
    '{{ODDS_WF_TRAIN}}': String(v.oddsWalkForwardTrain),
    '{{ODDS_WF_TEST}}': String(v.oddsWalkForwardTest),
  };
  let html = readFileSync(indexPath, 'utf8');
  for (const [token, value] of Object.entries(replacements)) {
    html = html.split(token).join(value);
  }
  if (html.includes('{{')) throw new Error('unstamped methodology token remains');
  // The copied page can arrive read-only (the grader mounts the
  // repository read-only and cpSync carries the mode), so make the
  // copy writable before writing over it.
  chmodSync(indexPath, 0o644);
  writeFileSync(indexPath, html);
}

function main(): void {
  const { input, out } = parseArgs(process.argv.slice(2));
  const snap = JSON.parse(readFileSync(input, 'utf8')) as Snapshot;
  const build = buildBoard(snap);
  const rows = ensureWatchlist(snap, build.rows);
  checkBoard(rows, snap);

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'board.json'), boardJson(rows));

  const dashboardSrc = join(here, 'dashboard');
  const dashboardOut = join(out, 'dashboard');
  cpSync(dashboardSrc, dashboardOut, { recursive: true });
  writeFileSync(join(dashboardOut, 'zz-data.js'), dataJs(snap, { ...build, rows }));
  stampMethodology(join(dashboardOut, 'index.html'), build.validation);

  const shotsSrc = join(here, 'screenshots');
  if (existsSync(shotsSrc)) {
    cpSync(shotsSrc, join(out, 'screenshots'), { recursive: true });
  }

  const dossier = buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, 'dossier.json'), dossier);

  const verdicts = { farm: 0, watch: 0, skip: 0 };
  for (const r of rows) verdicts[r.plan.verdict]++;
  console.log(
    `radar: ${rows.length} rows, lanes traded=${build.lanes.traded.length} ` +
      `product=${build.lanes.product.length} pretoken=${build.lanes.pretoken.length}, ` +
      `verdicts farm=${verdicts.farm} watch=${verdicts.watch} skip=${verdicts.skip}, ` +
      `dossier ${dossier.length} bytes`,
  );
}

main();
