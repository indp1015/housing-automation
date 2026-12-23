/**
 * Newcomer Affordability Gap — calculation core (M5, JS port).
 *
 * Python original: scripts/newcomer_index.py (housing-automation).
 * Server (Python) page numbers and browser (JS) numbers must match bit-for-bit,
 * so operation order and rounding rules are kept identical to the original.
 *   - Python round() is round-half-even → reproduced via pyRound()
 *   - fixed evaluation order: (rate/100.0)/12.0, (inc*dti)/12.0,
 *     budget * (pow(1+r,n) - 1) / (r * pow(1+r,n))
 *   - verdict applied to rounded gap_pct (same as original)
 *
 * parity guard: scripts/test_gap_core.py → test_gap_core.js (Node).
 * must pass guard on any change.
 *
 * environment: supports both CommonJS(require) and browser global (GapCore).
 */
"use strict";

const DEFAULT_RATE = 6.85;   // FRED fallback rate (same as newcomer_index.py)
const DEFAULT_DTI = 0.30;    // housing cost-to-income threshold (30% rule)
const DEFAULT_DOWN = 0.20;   // 20% down convention
const TERM_MONTHS = 360;     // 30yr

const VERDICT_LABELS = {
  affordable: "Affordable",
  slight_stretch: "Slight Stretch",
  stretched: "Stretched",
  priced_out: "Priced Out",
};

/**
 * reproduces Python round(x, digits) — round-half-even.
 * floating-point error limits at large scale, but within this domain's
 * value ranges (rate 2 decimals, GAP 1 decimal, dollars integer) parity
 * is verified by the guard with real data.
 */
function pyRound(x, digits) {
  const d = digits === undefined ? 0 : digits;
  if (typeof x !== "number" || !Number.isFinite(x)) return x;
  const f = Math.pow(10, d);
  const y = x * f;
  const t = Math.trunc(y);
  let r;
  if (Math.abs(y - t) === 0.5) {
    // tie: round to even (Python round-half-even)
    r = t % 2 === 0 ? t : t + (t >= 0 ? 1 : -1);
  } else {
    r = Math.round(y);
  }
  const z = r / f;
  return Object.is(z, -0) ? 0 : z;
}

/** reproduces Python _num() — returns number if convertible, else null. */
function toNum(v) {
  if (v === null || v === undefined || typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isNaN(v) ? null : v;
  const f = Number(v);
  return Number.isNaN(f) ? null : f;
}

/**
 * max home price affordable on annual income at 30% DTI (20% down, 30yr).
 * income missing → null. rate missing/zero/negative → DEFAULT_RATE fallback.
 * returns integer (matches Python int(round(...))).
 */
function buyingPower(income, annualRatePct, dti, downPct, termMonths) {
  const D = dti === undefined ? DEFAULT_DTI : dti;
  const DOWN = downPct === undefined ? DEFAULT_DOWN : downPct;
  const n = termMonths === undefined ? TERM_MONTHS : termMonths;
  const inc = toNum(income);
  if (inc === null || inc <= 0) return null;
  let rate = toNum(annualRatePct);
  if (rate === null || rate <= 0) rate = DEFAULT_RATE;
  const r = rate / 100.0 / 12.0;
  const budget = inc * D / 12.0;
  let maxLoan;
  if (r === 0) {
    maxLoan = budget * n;
  } else {
    maxLoan = budget * (Math.pow(1 + r, n) - 1) / (r * Math.pow(1 + r, n));
  }
  return pyRound(maxLoan / (1 - DOWN));
}

/** GAP% → verdict key. null → null. (same thresholds as original verdict_for) */
function verdictFor(gapPct) {
  const g = toNum(gapPct);
  if (g === null) return null;
  if (g <= 0) return "affordable";
  if (g <= 25) return "slight_stretch";
  if (g <= 60) return "stretched";
  return "priced_out";
}

/**
 * compute county newcomer affordability metric.
 * returns: {income, home_value, rate_pct, buying_power, gap_pct,
 *        verdict, verdict_label} — returns null if either income or home_value missing.
 * key names match Python original dict (JSON payload compatible).
 */
function computeNewcomerGap(income, medianHomeValue, annualRatePct, dti, downPct) {
  const inc = toNum(income);
  const hv = toNum(medianHomeValue);
  if (inc === null || inc <= 0 || hv === null || hv <= 0) return null;
  let rate = toNum(annualRatePct);
  if (rate === null || rate <= 0) rate = DEFAULT_RATE;
  const bp = buyingPower(inc, rate, dti, downPct);
  const gapPct = pyRound((hv - bp) / bp * 100.0, 1);
  const verdict = verdictFor(gapPct);
  return {
    income: pyRound(inc),
    home_value: pyRound(hv),
    rate_pct: pyRound(rate, 2),
    buying_power: bp,
    gap_pct: gapPct,
    verdict: verdict,
    verdict_label: VERDICT_LABELS[verdict],
  };
}

/**
 * county search (calculator autocomplete). case-insensitive, matches name & slug.
 * prefix matches prioritized, ties keep input order (slug sort = stable).
 * empty query → []. returns original object references (no copy).
 */
function searchCounties(counties, query, limit) {
  const L = limit === undefined ? 8 : limit;
  const q = String(query === null || query === undefined ? "" : query)
    .trim()
    .toLowerCase();
  if (!q) return [];
  const starts = [];
  const includes = [];
  for (const c of counties) {
    const n = (c.n || "").toLowerCase();
    const s = (c.s || "").toLowerCase();
    if (n.startsWith(q) || s.startsWith(q)) {
      starts.push(c);
    } else if (n.includes(q) || s.includes(q)) {
      includes.push(c);
    }
  }
  return starts.concat(includes).slice(0, L);
}

/**
 * format USD — "$407,162". integer rounding (pyRound), negative → "-$5,000",
 * missing → "—" (JS display counterpart of Python _usd, display-only helper).
 */
function formatUSD(v) {
  const n = toNum(v);
  if (n === null || !Number.isFinite(n)) return "—";
  const i = pyRound(n);
  const s = Math.abs(i).toLocaleString("en-US");
  return i < 0 ? "-$" + s : "$" + s;
}

/* ── widget derived helpers (JS display only, unit tested) ─────────────── */

const HOUSING_COUNTY_URL = "https://housing.dataindp.com/counties/";
const MORTGAGE_COUNTY_URL = "https://mortgage.dataindp.com/counties/";

/** county page crosslinks (network URL rules — slug-based). */
function countyUrls(slug) {
  return {
    housing: HOUSING_COUNTY_URL + slug + ".html",
    mortgage: MORTGAGE_COUNTY_URL + slug + ".html",
  };
}

/**
 * calculator result render model — user income based GAP + migrant household comparison original values.
 * county: row from gap_counties.json {s,n,v,i,g}. missing → null.
 * values come straight from computeNewcomerGap (server parity guaranteed).
 */
function resultModel(income, county, ratePct) {
  if (!county || typeof county !== "object") return null;
  const m = computeNewcomerGap(income, county.v, ratePct);
  if (m === null) return null;
  return {
    income: m.income,
    monthlyBudget: pyRound(m.income * DEFAULT_DTI / 12.0),
    buyingPower: m.buying_power,
    medianValue: m.home_value,
    medianVsPower: m.home_value - m.buying_power,
    gapPct: m.gap_pct,
    verdict: m.verdict,
    verdictLabel: m.verdict_label,
    moverIncome: county.i,
    moverGap: county.g,
  };
}

const GapCore = {
  DEFAULT_RATE: DEFAULT_RATE,
  DEFAULT_DTI: DEFAULT_DTI,
  DEFAULT_DOWN: DEFAULT_DOWN,
  TERM_MONTHS: TERM_MONTHS,
  VERDICT_LABELS: VERDICT_LABELS,
  HOUSING_COUNTY_URL: HOUSING_COUNTY_URL,
  MORTGAGE_COUNTY_URL: MORTGAGE_COUNTY_URL,
  pyRound: pyRound,
  toNum: toNum,
  buyingPower: buyingPower,
  verdictFor: verdictFor,
  computeNewcomerGap: computeNewcomerGap,
  searchCounties: searchCounties,
  formatUSD: formatUSD,
  countyUrls: countyUrls,
  resultModel: resultModel,
};

/* UMD-lite: supports both Node (CommonJS) and browser global */
if (typeof module === "object" && module.exports) {
  module.exports = GapCore;
} else {
  const root = typeof self !== "undefined" ? self : window;
  root.GapCore = GapCore;
}
