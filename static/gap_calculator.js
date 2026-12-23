/**
 * Newcomer Affordability Gap Calculator — shared embed widget (M5).
 *
 * Used by: dataindp.com/calculator.html, mortgage.dataindp.com/gap-calculator.html
 * Required scripts (in order): gap_core.js → gap_calculator.js
 * Mount point: <div id="gap-calculator-root"></div>
 *
 * Data: https://housing.dataindp.com/data/gap_counties.json (single source, 3,134 counties)
 * Calculation: GapCore (parity-guarded against Python newcomer_index.py)
 *
 * Features: county autocomplete, income input, instant GAP calc, typical mover
 * household comparison, housing/mortgage county crosslinks, ?county= deep link.
 */
(function () {
  "use strict";

  var DATA_URL = "https://housing.dataindp.com/data/gap_counties.json";
  var REPORT_URL = "https://dataindp.com/report.html";

  var VERDICT_COLORS = {
    affordable: "#16a34a",
    slight_stretch: "#d97706",
    stretched: "#ea580c",
    priced_out: "#dc2626",
  };

  var state = {
    counties: [],
    meta: null,
    selected: null,
    activeIndex: -1,
    matches: [],
  };

  function mountPoint() {
    return document.getElementById("gap-calculator-root");
  }

  /* ── Styles (injected once, isolated via the gapcalc- prefix) ─────────── */

  function injectStyles() {
    if (document.getElementById("gapcalc-style")) return;
    var css = [
      ".gapcalc{max-width:640px;margin:0 auto;font-family:inherit;line-height:1.5;",
      "background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;}",
      ".gapcalc-head{font-size:.9rem;color:#475569;margin-bottom:8px;}",
      ".gapcalc label{display:block;font-weight:600;font-size:.9rem;margin:14px 0 6px;color:#334155;}",
      ".gapcalc input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #cbd5e1;",
      "border-radius:8px;font-size:1rem;background:#fff;}",
      ".gapcalc input:focus{outline:2px solid #2563eb;outline-offset:0;border-color:#2563eb;}",
      ".gapcalc-list{border:1px solid #cbd5e1;border-radius:8px;background:#fff;",
      "max-height:260px;overflow-y:auto;margin-top:4px;box-shadow:0 4px 12px rgba(0,0,0,.08);}",
      ".gapcalc-item{padding:9px 12px;cursor:pointer;font-size:.95rem;}",
      ".gapcalc-item:hover,.gapcalc-item.active{background:#eff6ff;}",
      ".gapcalc-btn{margin-top:16px;width:100%;padding:12px;font-size:1rem;font-weight:700;",
      "color:#fff;background:#2563eb;border:none;border-radius:8px;cursor:pointer;}",
      ".gapcalc-btn:hover{background:#1d4ed8;}",
      ".gapcalc-out{margin-top:18px;display:none;}",
      ".gapcalc-badge{display:inline-block;padding:6px 14px;border-radius:999px;color:#fff;",
      "font-weight:700;font-size:1.05rem;}",
      ".gapcalc-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px;}",
      ".gapcalc-cell{background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;}",
      ".gapcalc-cell .k{font-size:.78rem;color:#64748b;}",
      ".gapcalc-cell .v{font-weight:700;font-size:1.05rem;color:#0f172a;}",
      ".gapcalc-mover{margin-top:12px;padding:12px;border-radius:8px;background:#fff;",
      "border:1px solid #e2e8f0;font-size:.92rem;color:#334155;}",
      ".gapcalc-links{margin-top:14px;font-size:.9rem;}",
      ".gapcalc-links a{color:#2563eb;}",
      ".gapcalc-assump{margin-top:12px;font-size:.78rem;color:#64748b;}",
      ".gapcalc-err{margin-top:14px;padding:12px;border-radius:8px;background:#fef2f2;",
      "color:#b91c1c;font-size:.92rem;}",
      "@media (max-width:480px){.gapcalc-grid{grid-template-columns:1fr;}}",
    ].join("");
    var el = document.createElement("style");
    el.id = "gapcalc-style";
    el.textContent = css;
    document.head.appendChild(el);
  }

  /* ── DOM construction ────────────────────────────────────────────────── */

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

  function esc(s) {
    return String(s === null || s === undefined ? "" : s);
  }

  function buildUI(root) {
    root.classList.add("gapcalc");
    root.innerHTML = "";

    var labelC = h("label", { for: "gapcalc-county" }, "County");
    var search = h("input", {
      id: "gapcalc-county",
      type: "text",
      autocomplete: "off",
      placeholder: "Type a county \u2014 e.g., Travis County, Texas",
    });
    var list = h("div", { class: "gapcalc-list", role: "listbox" });
    list.style.display = "none";

    var labelI = h("label", { for: "gapcalc-income" },
      "Annual household income");
    var incWrap = h("div");
    var income = h("input", {
      id: "gapcalc-income",
      type: "number",
      min: "1000",
      step: "1000",
      value: "80000",
    });
    incWrap.appendChild(income);

    var btn = h("button", { class: "gapcalc-btn", type: "button" },
      "Calculate my affordability gap");
    var out = h("div", { class: "gapcalc-out" });

    root.appendChild(labelC);
    root.appendChild(search);
    root.appendChild(list);
    root.appendChild(labelI);
    root.appendChild(incWrap);
    root.appendChild(btn);
    root.appendChild(out);

    /* events */
    search.addEventListener("input", function () {
      onSearch(search, list);
    });
    search.addEventListener("keydown", function (e) {
      onKeydown(e, search, list);
    });
    document.addEventListener("click", function (e) {
      if (!list.contains(e.target) && e.target !== search) {
        list.style.display = "none";
      }
    });
    income.addEventListener("input", function () {
      if (state.selected) render(out);
    });
    btn.addEventListener("click", function () {
      if (!state.selected) {
        showError(out, "Pick a county first \u2014 start typing and select "
          + "one from the list.");
        return;
      }
      render(out);
    });
  }

  /* ── Autocomplete ────────────────────────────────────────────────── */

  function onSearch(search, list) {
    var q = search.value;
    state.matches = window.GapCore.searchCounties(state.counties, q, 8);
    state.activeIndex = -1;
    list.innerHTML = "";
    if (!q.trim() || state.matches.length === 0) {
      list.style.display = "none";
      return;
    }
    state.matches.forEach(function (c) {
      var item = h("div", { class: "gapcalc-item", role: "option" }, c.n);
      item.addEventListener("mousedown", function (e) {
        e.preventDefault();
        selectCounty(c, search, list);
      });
      list.appendChild(item);
    });
    list.style.display = "block";
  }

  function onKeydown(e, search, list) {
    if (list.style.display === "none" || state.matches.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      var delta = e.key === "ArrowDown" ? 1 : -1;
      state.activeIndex = (state.activeIndex + delta + state.matches.length)
        % state.matches.length;
      Array.prototype.forEach.call(list.children, function (el, i) {
        el.classList.toggle("active", i === state.activeIndex);
      });
    } else if (e.key === "Enter") {
      e.preventDefault();
      var idx = state.activeIndex >= 0 ? state.activeIndex : 0;
      selectCounty(state.matches[idx], search, list);
    } else if (e.key === "Escape") {
      list.style.display = "none";
    }
  }

  function selectCounty(c, search, list) {
    state.selected = c;
    search.value = c.n;
    list.style.display = "none";
    try {
      var url = new URL(window.location.href);
      url.searchParams.set("county", c.s);
      window.history.replaceState({}, "", url);
    } catch (err) { /* ignore environments where replaceState fails, e.g. file:// */ }
    var out = mountPoint().querySelector(".gapcalc-out");
    if (out) render(out);
  }

  /* ── Result render ───────────────────────────────────────────────── */

  function showError(out, msg) {
    out.style.display = "block";
    out.innerHTML = "";
    out.appendChild(h("div", { class: "gapcalc-err" }, msg));
  }

  function gapBadgeText(g) {
    var n = Number(g);
    if (!Number.isFinite(n)) return "—";
    return (n > 0 ? "+" : "") + n.toFixed(1) + "%";
  }

  function render(out) {
    var rate = state.meta && state.meta.rate_pct;
    var model = window.GapCore.resultModel(
      document.getElementById("gapcalc-income").value,
      state.selected,
      rate,
    );
    if (!model) {
      showError(out, "Enter a valid annual income (at least $1,000).");
      return;
    }
    var color = VERDICT_COLORS[model.verdict] || "#64748b";
    var urls = window.GapCore.countyUrls(state.selected.s);
    var diffWord = model.medianVsPower > 0
      ? window.GapCore.formatUSD(model.medianVsPower) + " above your budget"
      : window.GapCore.formatUSD(-model.medianVsPower) + " under your budget";

    out.style.display = "block";
    out.innerHTML = "";

    var badge = h("span", { class: "gapcalc-badge" },
      gapBadgeText(model.gapPct) + " \u2014 " + model.verdictLabel);
    badge.style.background = color;

    var headline = h("div");
    headline.appendChild(h("div", { class: "gapcalc-head" },
      "Your affordability gap in " + state.selected.n));
    headline.appendChild(badge);
    out.appendChild(headline);

    var grid = h("div", { class: "gapcalc-grid" });
    grid.appendChild(cell("Max home you can afford",
      window.GapCore.formatUSD(model.buyingPower)));
    grid.appendChild(cell("Median home value here",
      window.GapCore.formatUSD(model.medianValue)));
    grid.appendChild(cell("Monthly housing budget (30%)",
      window.GapCore.formatUSD(model.monthlyBudget) + "/mo"));
    grid.appendChild(cell("Price vs. your budget", diffWord));
    out.appendChild(grid);

    var mover = h("div", { class: "gapcalc-mover" });
    mover.appendChild(h("span", null,
      "Typical household moving here (IRS): "));
    mover.appendChild(h("strong", null,
      window.GapCore.formatUSD(model.moverIncome)));
    mover.appendChild(h("span", null, " \u2192 their gap: "));
    var moverB = h("strong", null, gapBadgeText(model.moverGap));
    moverB.style.color = VERDICT_COLORS[
      window.GapCore.verdictFor(model.moverGap)] || "#334155";
    mover.appendChild(moverB);
    out.appendChild(mover);

    var links = h("div", { class: "gapcalc-links" });
    var a1 = h("a", { href: urls.housing, target: "_blank", rel: "noopener" },
      "Full housing data for this county \u2192");
    var a2 = h("a", {
      href: urls.mortgage, target: "_blank", rel: "noopener",
      style: "margin-left:14px;",
    }, "Mortgage rates & loan limits \u2192");
    links.appendChild(a1);
    links.appendChild(a2);
    out.appendChild(links);

    var meta = state.meta || {};
    var assump = h("div", { class: "gapcalc-assump" });
    assump.appendChild(h("span", null,
      "Assumes a 30-year fixed mortgage at " + esc(meta.rate_pct) + "% "
      + "(as of " + esc(meta.as_of) + "), 20% down, and a 30% housing "
      + "budget. Mover income: IRS " + esc(meta.irs_year) + ". "));
    assump.appendChild(h("a", {
      href: REPORT_URL, target: "_blank", rel: "noopener",
    }, "Methodology & full report \u2192"));
    out.appendChild(assump);
  }

  function cell(k, v) {
    var c = h("div", { class: "gapcalc-cell" });
    c.appendChild(h("div", { class: "k" }, k));
    c.appendChild(h("div", { class: "v" }, v));
    return c;
  }

  /* ── Boot ────────────────────────────────────────────────────── */

  function boot(root) {
    injectStyles();
    buildUI(root);

    if (!window.GapCore || typeof window.GapCore.computeNewcomerGap
      !== "function") {
      showError(root.querySelector(".gapcalc-out"),
        "Failed to load the calculation engine. Please refresh the page.");
      return;
    }
    fetch(DATA_URL)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (doc) {
        state.counties = doc.counties || [];
        state.meta = doc.meta || {};
        var params = new URLSearchParams(window.location.search);
        var slug = params.get("county");
        if (slug) {
          var found = state.counties.filter(function (c) {
            return c.s === slug;
          })[0];
          if (found) {
            var search = document.getElementById("gapcalc-county");
            selectCounty(found, search,
              root.querySelector(".gapcalc-list"));
          }
        }
      })
      .catch(function () {
        showError(root.querySelector(".gapcalc-out"),
          "Could not load county data. Please refresh and try again.");
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      var root = mountPoint();
      if (root) boot(root);
    });
  } else {
    var root = mountPoint();
    if (root) boot(root);
  }
})();
