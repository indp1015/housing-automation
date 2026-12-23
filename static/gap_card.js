/**
 * Newcomer Affordability Gap Card — one-tag embed card widget (M5 Phase 4).
 *
 * Audience: external publishers (blogs, media, real-estate sites). One-tag snippet:
 *   <div class="gap-card" data-county="travis-county-texas"
 *        data-income="90000" data-theme="dark"></div>
 *   <script async src="https://housing.dataindp.com/static/gap_card.js"></script>
 *
 * Single-source principle:
 *   - Never reimplement the math; dynamically load the housing-hosted gap_core.js and
 *     (core verified against Python newcomer_index.py by the parity guard).
 *   - Data is also single-sourced from housing.dataindp.com/data/gap_counties.json.
 *
 * Behavior: scans all .gap-card elements on the page and renders each (multi-card).
 *   - data-county : county slug (required). Shows a notice if missing/unfound.
 *   - data-income : user annual income (optional). Adds a "my gap" row when set.
 *   - data-theme  : "dark" (optional). Dark theme.
 *
 * Attribution: publishers must keep the source link (Data in DP) at the card bottom.
 */
(function () {
  "use strict";

  var CORE_URL = "https://housing.dataindp.com/static/gap_core.js";
  var DATA_URL = "https://housing.dataindp.com/data/gap_counties.json";
  var CALC_URL = "https://dataindp.com/calculator.html";
  var SITE_URL = "https://housing.dataindp.com";

  var VERDICT_COLORS = {
    affordable: "#16a34a",
    slight_stretch: "#d97706",
    stretched: "#ea580c",
    priced_out: "#dc2626",
  };

  var dataPromise = null;

  /* ── Styles (injected once, isolated via the gapcard- prefix) ─────────── */

  function injectStyles() {
    if (document.getElementById("gapcard-style")) return;
    var css = [
      ".gap-card{max-width:420px;box-sizing:border-box;font-family:inherit;",
      "line-height:1.45;background:#f8fafc;border:1px solid #e2e8f0;",
      "border-radius:12px;padding:16px 18px;margin:16px 0;",
      "color:#0f172a;}",
      ".gap-card.gapcard-dark{background:#0f172a;border-color:#334155;color:#e2e8f0;}",
      ".gapcard-ind{font-size:.72rem;letter-spacing:.04em;text-transform:uppercase;",
      "color:#64748b;font-weight:700;}",
      ".gapcard-title{font-size:1.05rem;font-weight:700;margin:4px 0 10px;}",
      ".gapcard-badge{display:inline-block;padding:6px 14px;border-radius:999px;",
      "color:#fff;font-weight:700;font-size:1.1rem;}",
      ".gapcard-rows{margin-top:12px;border-top:1px solid #e2e8f0;}",
      ".gapcard-row{display:flex;justify-content:space-between;gap:10px;",
      "padding:7px 0;border-bottom:1px solid #e2e8f0;font-size:.9rem;}",
      ".gapcard-row .k{color:#64748b;}",
      ".gapcard-row .v{font-weight:700;text-align:right;}",
      ".gapcard-mine{margin-top:10px;padding:9px 12px;border-radius:8px;",
      "background:#fff;border:1px solid #e2e8f0;font-size:.9rem;",
      "display:flex;justify-content:space-between;gap:10px;align-items:center;}",
      ".gapcard-cta{margin-top:12px;font-size:.92rem;}",
      ".gapcard-cta a{color:#2563eb;font-weight:600;text-decoration:none;}",
      ".gapcard-cta a:hover{text-decoration:underline;}",
      ".gapcard-attr{margin-top:10px;font-size:.72rem;color:#64748b;}",
      ".gapcard-attr a{color:#64748b;}",
      ".gapcard-err{padding:10px 12px;border-radius:8px;background:#fef2f2;",
      "color:#b91c1c;font-size:.85rem;}",
      ".gapcard-wait{color:#64748b;font-size:.9rem;}",
    ].join("");
    var el = document.createElement("style");
    el.id = "gapcard-style";
    el.textContent = css;
    document.head.appendChild(el);
  }

  /* ── Utils ───────────────────────────────────────────────────── */

  function h(tag, attrs, text) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        el.setAttribute(k, attrs[k]);
      });
    }
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }

  function gapText(g) {
    var n = Number(g);
    if (!Number.isFinite(n)) return "—";
    return (n > 0 ? "+" : "") + n.toFixed(1) + "%";
  }

  /** Dynamically loads gap_core.js — delegates to the single core (never reimplement math). */
  function ensureCore(cb) {
    if (window.GapCore && typeof window.GapCore.computeNewcomerGap
      === "function") {
      cb();
      return;
    }
    var existing = document.querySelector('script[data-gapcore-loader="1"]');
    if (existing) {
      existing.addEventListener("load", cb);
      existing.addEventListener("error", cb);
      return;
    }
    var s = document.createElement("script");
    s.src = CORE_URL;
    s.async = true;
    s.setAttribute("data-gapcore-loader", "1");
    s.addEventListener("load", cb);
    s.addEventListener("error", cb);
    document.head.appendChild(s);
  }

  /** Shared data load — one fetch per page, reused across any number of cards. */
  function getData() {
    if (dataPromise) return dataPromise;
    dataPromise = fetch(DATA_URL).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
    return dataPromise;
  }

  /* ── Card render ───────────────────────────────────────────────── */

  function showError(root, msg) {
    root.innerHTML = "";
    root.appendChild(h("div", { class: "gapcard-err" }, msg));
  }

  function row(k, v, vColor) {
    var r = h("div", { class: "gapcard-row" });
    r.appendChild(h("span", { class: "k" }, k));
    var val = h("span", { class: "v" }, v);
    if (vColor) val.style.color = vColor;
    r.appendChild(val);
    return r;
  }

  function renderCard(root, county, meta, incomeAttr) {
    var GapCore = window.GapCore;
    var rate = meta && meta.rate_pct;

    /* Mover household: raw data value (g) + buying power recomputed by the core */
    var moverModel = GapCore.computeNewcomerGap(county.i, county.v, rate);
    if (!moverModel) {
      showError(root,
        "Data unavailable for this county right now.");
      return;
    }
    var verdict = GapCore.verdictFor(county.g);
    var color = VERDICT_COLORS[verdict] || "#64748b";
    var label = GapCore.VERDICT_LABELS[verdict] || "";

    root.innerHTML = "";

    root.appendChild(h("div", { class: "gapcard-ind" },
      "Newcomer Affordability Gap \u00b7 Census ACS + IRS"));
    root.appendChild(h("div", { class: "gapcard-title" }, county.n));

    var badge = h("span", { class: "gapcard-badge" },
      gapText(county.g) + " \u2014 " + label);
    badge.style.background = color;
    root.appendChild(badge);

    var rows = h("div", { class: "gapcard-rows" });
    rows.appendChild(row("Median home value",
      GapCore.formatUSD(county.v)));
    rows.appendChild(row("Typical newcomer household (IRS "
      + (meta && meta.irs_year ? meta.irs_year : "") + ")",
      GapCore.formatUSD(county.i)));
    rows.appendChild(row("Home that income affords here",
      GapCore.formatUSD(moverModel.buying_power)));
    root.appendChild(rows);

    /* User income option (data-income) */
    var inc = GapCore.toNum(incomeAttr);
    if (inc !== null && inc > 0) {
      var mine = GapCore.computeNewcomerGap(inc, county.v, rate);
      if (mine) {
        var mineBox = h("div", { class: "gapcard-mine" });
        mineBox.appendChild(h("span", null,
          "At your " + GapCore.formatUSD(inc) + " income:"));
        var mineB = h("strong", null,
          gapText(mine.gap_pct) + " " + mine.verdict_label);
        mineB.style.color = VERDICT_COLORS[mine.verdict] || "#334155";
        mineBox.appendChild(mineB);
        root.appendChild(mineBox);
      }
    }

    var cta = h("div", { class: "gapcard-cta" });
    cta.appendChild(h("a", {
      href: CALC_URL, target: "_blank", rel: "noopener",
    }, "Calculate your own gap \u2192"));
    root.appendChild(cta);

    var attr = h("div", { class: "gapcard-attr" });
    attr.appendChild(h("span", null,
      "Data: "));
    attr.appendChild(h("a", {
      href: SITE_URL, target: "_blank", rel: "noopener",
    }, "Data in DP"));
    if (meta && meta.rate_pct) {
      attr.appendChild(h("span", null,
        " \u00b7 30-yr fixed " + meta.rate_pct + "% (as of "
        + (meta.as_of || "N/A") + "), 20% down, 30% DTI"));
    }
    root.appendChild(attr);
  }

  function initCard(root) {
    if (root.getAttribute("data-gapcard-ready") === "1") return;
    root.setAttribute("data-gapcard-ready", "1");
    injectStyles();

    var slug = (root.getAttribute("data-county") || "").trim();
    var incomeAttr = root.getAttribute("data-income");
    if (root.getAttribute("data-theme") === "dark") {
      root.classList.add("gapcard-dark");
    }

    if (!window.GapCore || typeof window.GapCore.computeNewcomerGap
      !== "function") {
      showError(root,
        "Failed to load the calculation engine. Please refresh the page.");
      return;
    }

    root.innerHTML = "";
    root.appendChild(h("div", { class: "gapcard-wait" },
      "Loading affordability data\u2026"));

    getData().then(function (doc) {
      var counties = doc.counties || [];
      var found = null;
      for (var i = 0; i < counties.length; i++) {
        if (counties[i].s === slug) { found = counties[i]; break; }
      }
      if (!found) {
        showError(root,
          "gap-card: county \"" + (slug || "(data-county missing)")
          + "\" not found. Use a county slug such as "
          + "travis-county-texas \u2014 see "
          + "https://housing.dataindp.com/embed.html for the guide.");
        return;
      }
      renderCard(root, found, doc.meta || {}, incomeAttr);
    }).catch(function () {
      showError(root,
        "Could not load county data. Please refresh and try again.");
    });
  }

  function initAll() {
    var cards = document.querySelectorAll(".gap-card");
    Array.prototype.forEach.call(cards, initCard);
  }

  /* ── Boot ────────────────────────────────────────────────────── */

  /* Wait for the core to load, then init cards — the core is the single calc source. */
  function boot() {
    ensureCore(initAll);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
