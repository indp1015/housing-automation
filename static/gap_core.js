/**
 * Newcomer Affordability Gap — 계산 코어 (M5, JS 이식본).
 *
 * Python 원본: scripts/newcomer_index.py (housing-automation).
 * 서버(Python)가 만든 페이지 수치와 브라우저(JS) 수치가 비트 수준까지
 * 같아야 하므로, 연산 순서와 반올림 규칙을 원본과 동일하게 유지한다.
 *   - Python round()는 round-half-even → pyRound()로 재현
 *   - 평가 순서 고정: (rate/100.0)/12.0, (inc*dti)/12.0,
 *     budget * (pow(1+r,n) - 1) / (r * pow(1+r,n))
 *   - verdict는 반올림된 gap_pct에 적용 (원본과 동일)
 *
 * 패리티 가드: scripts/test_gap_core.py → test_gap_core.js (Node).
 * 변경 시 반드시 가드를 통과시킬 것.
 *
 * 환경: CommonJS(require)와 브라우저 전역(GapCore) 양쪽 지원.
 */
"use strict";

const DEFAULT_RATE = 6.85;   // FRED 폴백 금리 (newcomer_index.py와 동일)
const DEFAULT_DTI = 0.30;    // 주거비 소득 비중 기준 (30% rule)
const DEFAULT_DOWN = 0.20;   // 20% down convention
const TERM_MONTHS = 360;     // 30yr

const VERDICT_LABELS = {
  affordable: "Affordable",
  slight_stretch: "Slight Stretch",
  stretched: "Stretched",
  priced_out: "Priced Out",
};

/**
 * Python round(x, digits) 재현 — round-half-even.
 * 큰 스케일에서의 부동소수점 오차 한계는 있으나, 본 도메인 값 범위
 * (금리 2자리, GAP 1자리, 달러 정수)에서는 원본과 일치함을
 * 패리티 가드가 실데이터로 검증한다.
 */
function pyRound(x, digits) {
  const d = digits === undefined ? 0 : digits;
  if (typeof x !== "number" || !Number.isFinite(x)) return x;
  const f = Math.pow(10, d);
  const y = x * f;
  const t = Math.trunc(y);
  let r;
  if (Math.abs(y - t) === 0.5) {
    // tie: 짝수 쪽으로 (Python round-half-even)
    r = t % 2 === 0 ? t : t + (t >= 0 ? 1 : -1);
  } else {
    r = Math.round(y);
  }
  const z = r / f;
  return Object.is(z, -0) ? 0 : z;
}

/** Python _num() 재현 — 숫자로 변환 가능하면 number, 아니면 null. */
function toNum(v) {
  if (v === null || v === undefined || typeof v === "boolean") return null;
  if (typeof v === "number") return Number.isNaN(v) ? null : v;
  const f = Number(v);
  return Number.isNaN(f) ? null : f;
}

/**
 * 연 소득이 30% DTI로 감당 가능한 최대 주택가격 (20% down, 30yr).
 * 소득 결손 → null. 금리 결손/0 이하 → DEFAULT_RATE 폴백.
 * 반환은 정수 (Python int(round(...)) 대응).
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

/** GAP% → 등급 키. null → null. (원본 verdict_for와 동일 임계값) */
function verdictFor(gapPct) {
  const g = toNum(gapPct);
  if (g === null) return null;
  if (g <= 0) return "affordable";
  if (g <= 25) return "slight_stretch";
  if (g <= 60) return "stretched";
  return "priced_out";
}

/**
 * 카운티 신규 유입 부담 지표 계산.
 * 반환: {income, home_value, rate_pct, buying_power, gap_pct,
 *        verdict, verdict_label} — 소득·주택가 하나라도 결손이면 null.
 * 키 이름은 Python 원본 dict와 동일 (JSON 페이로드 호환).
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
 * 카운티 검색 (계산기 자동완성). 대소문자 무시, 이름·슬러그 대상.
 * prefix 매치를 우선하고, 동순위는 입력 순서 유지(슬러그 정렬 = 안정).
 * 빈 쿼리 → []. 반환은 원본 객체 참조 배열 (복사 없음).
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
 * 달러 표시 — "$407,162". 정수 반올림(pyRound), 음수는 "-$5,000",
 * 결손은 "—" (Python _usd의 JS 표시 대응, 표시 전용 헬퍼).
 */
function formatUSD(v) {
  const n = toNum(v);
  if (n === null || !Number.isFinite(n)) return "—";
  const i = pyRound(n);
  const s = Math.abs(i).toLocaleString("en-US");
  return i < 0 ? "-$" + s : "$" + s;
}

/* ── 위젯용 파생 헬퍼 (JS 표시 전용, 단위 테스트됨) ─────────────── */

const HOUSING_COUNTY_URL = "https://housing.dataindp.com/counties/";
const MORTGAGE_COUNTY_URL = "https://mortgage.dataindp.com/counties/";

/** 카운티 페이지 크로스링크 (네트워크 URL 규칙 — 슬러그 기반). */
function countyUrls(slug) {
  return {
    housing: HOUSING_COUNTY_URL + slug + ".html",
    mortgage: MORTGAGE_COUNTY_URL + slug + ".html",
  };
}

/**
 * 계산기 결과 렌더 모델 — 사용자 소득 기준 GAP + 이주 가구 비교 원본값.
 * county: gap_counties.json 행 {s,n,v,i,g}. 결손 → null.
 * 수치는 computeNewcomerGap(서버 패리티 보장)에서 그대로 온다.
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

/* UMD-lite: Node(CommonJS)와 브라우저 전역 양쪽 지원 */
if (typeof module === "object" && module.exports) {
  module.exports = GapCore;
} else {
  const root = typeof self !== "undefined" ? self : window;
  root.GapCore = GapCore;
}
