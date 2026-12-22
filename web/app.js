/* MaintKG demo — plain JS, no dependencies */
"use strict";

const TYPES = ["PhysicalObject", "State", "Process", "Activity", "Property"];
const LETTER = { PhysicalObject: "O", State: "S", Process: "P", Activity: "A", Property: "R" };
const NAMES = { dictionary: "Dictionary + rules", logistic: "Logistic regression", logistic_silver: "Logistic regression + silver", llm: "Local LLM (Qwen3 8B)" };
const SUBS = { dictionary: "longest match on a lexicon learned from train", logistic: "BIO tagger + pair classifier", logistic_silver: "same model, + 7,000 silver records", llm: "8 similar examples in the prompt" };
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const color = (t, v = "") => css(`--${LETTER[t]}${v}`);
const $ = (s, el = document) => el.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const fmt = (n) => Number(n).toLocaleString("en-US");
const f1 = (n) => Number(n).toFixed(1);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function svg(tag, attrs = {}, parent) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (parent) parent.appendChild(el);
  return el;
}

const state = { data: null, results: null, graph: null, examples: null, server: false, exampleIndex: 0, lastTry: null };

async function getJSON(url) {
  const name = url.split("/").pop();
  if (location.protocol === "file:") {  // çift tıklayarak açıldı: gömülü veri
    if (window.MAINTKG_DATA && window.MAINTKG_DATA[name]) return window.MAINTKG_DATA[name];
    throw new Error(url);
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(url);
  return r.json();
}

/* ---------- annotation view: tokens, entity brackets below, relation arcs above ---------- */
function annotate(host, tokens, entities, relations, gold = null) {
  host.innerHTML = "";
  if (!tokens.length) { host.innerHTML = '<p class="ann-empty">Nothing to show.</p>'; return; }
  const wrap = document.createElement("div");
  wrap.className = "ann";
  const row = document.createElement("div");
  row.className = "toks";
  tokens.forEach((t) => {
    const s = document.createElement("span");
    s.className = "tok" + (t.startsWith("<") ? " id" : "");
    s.textContent = t;
    row.appendChild(s);
  });
  wrap.appendChild(row);
  host.appendChild(wrap);
  const ent = (e) => e.slice(0, 3).join(",");
  const relKey = (ents, r) => (ents[r[0]] && ents[r[1]] ? `${ents[r[0]].slice(0, 2)}|${ents[r[1]].slice(0, 2)}|${r[2]}` : null);
  const goldEnts = gold ? new Set(gold.entities.map(ent)) : null;
  const goldRels = gold ? new Set(gold.relations.map((r) => relKey(gold.entities, r))) : null;
  const predEnts = new Set(entities.map(ent));
  const predRels = new Set(relations.map((r) => relKey(entities, r)));
  const items = entities.map((e) => ({ e, status: goldEnts ? (goldEnts.has(ent(e)) ? "ok" : "bad") : "ok" }));
  if (gold) gold.entities.forEach((e) => { if (!predEnts.has(ent(e))) items.push({ e, status: "miss" }); });
  const rels = relations.map((r) => ({ a: entities[r[0]], b: entities[r[1]], rel: r[2], status: goldRels ? (goldRels.has(relKey(entities, r)) ? "ok" : "bad") : "ok" }))
    .filter((r) => r.a && r.b);
  if (gold) gold.relations.forEach((r) => { if (!predRels.has(relKey(gold.entities, r))) rels.push({ a: gold.entities[r[0]], b: gold.entities[r[1]], rel: r[2], status: "miss" }); });

  requestAnimationFrame(() => draw(wrap, row, items, rels));
}

function draw(wrap, row, items, rels) {
  const toks = [...row.children];
  const box = (i) => ({ x: toks[i].offsetLeft, w: toks[i].offsetWidth });
  const spanX = (e) => { const a = box(e[0]), b = box(e[1] - 1); return [a.x, b.x + b.w]; };
  // entity levels: longer spans first so nested ones sit lower
  const levels = [];
  const sorted = [...items].sort((p, q) => (q.e[1] - q.e[0]) - (p.e[1] - p.e[0]) || p.e[0] - q.e[0]);
  sorted.forEach((it) => {
    let lv = 0;
    while ((levels[lv] || []).some((o) => o.e[0] < it.e[1] && it.e[0] < o.e[1])) lv++;
    (levels[lv] = levels[lv] || []).push(it);
    it.level = lv;
  });
  // relation levels: short arcs low, long arcs high
  const center = (e) => { const [a, b] = spanX(e); return (a + b) / 2; };
  rels.forEach((r) => { r.x1 = center(r.a); r.x2 = center(r.b); r.lo = Math.min(r.x1, r.x2); r.hi = Math.max(r.x1, r.x2); });
  rels.sort((p, q) => (p.hi - p.lo) - (q.hi - q.lo));
  const rLevels = [];
  rels.forEach((r) => {
    let lv = 0;
    while ((rLevels[lv] || []).some((o) => o.lo < r.hi + 40 && r.lo < o.hi + 40)) lv++;
    (rLevels[lv] = rLevels[lv] || []).push(r);
    r.level = lv;
  });
  const arcH = 30, top = rels.length ? (rLevels.length * arcH + 18) : 6;
  const tokH = row.offsetHeight, entH = 22;
  const height = top + tokH + 8 + levels.length * entH + 4;
  row.style.marginTop = top + "px";
  wrap.style.height = height + "px";
  const width = Math.max(row.scrollWidth, wrap.clientWidth);
  const s = svg("svg", { width, height, "aria-hidden": "true" });
  wrap.prepend(s);
  const defs = svg("defs", {}, s);
  [["ok", css("--ink")], ["bad", css("--bad")], ["miss", css("--ink-3")]].forEach(([k, c]) => {
    const m = svg("marker", { id: `ah-${k}-${uid}`, viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: "auto" }, defs);
    svg("path", { d: "M0,0 L8,4 L0,8 z", fill: c }, m);
  });
  // entity brackets
  const yBase = top + tokH + 6;
  items.forEach((it) => {
    const [x1, x2] = spanX(it.e);
    const y = yBase + it.level * entH;
    const c = color(it.e[2]);
    const g = svg("g", {}, s);
    const dash = it.status === "miss" ? "3 3" : it.status === "bad" ? "6 3" : null;
    const stroke = it.status === "miss" ? css("--ink-3") : c;
    const line = svg("path", { d: `M${x1},${y} L${x1},${y + 5} L${x2},${y + 5} L${x2},${y}`, fill: "none", stroke, "stroke-width": it.status === "ok" ? 3 : 2 }, g);
    if (dash) line.setAttribute("stroke-dasharray", dash);
    const tx = x1, ty = y + 9;
    svg("rect", { x: tx, y: ty, width: 14, height: 12, rx: 2, fill: it.status === "miss" ? css("--ink-3") : color(it.e[2], "-t") }, g);
    const t = svg("text", { x: tx + 7, y: ty + 9.5, "text-anchor": "middle", "font-size": 9, "font-weight": 600, fill: "#fff" }, g);
    t.textContent = LETTER[it.e[2]];
    if (it.status !== "ok") {
      const m = svg("text", { x: tx + 18, y: ty + 9.5, "font-size": 10, fill: it.status === "miss" ? css("--ink-3") : css("--bad") }, g);
      m.textContent = it.status === "miss" ? "missed" : "wrong";
    }
  });
  // relation arcs
  rels.forEach((r) => {
    const y0 = top - 2, h = (r.level + 1) * arcH;
    const k = r.status;
    const stroke = k === "ok" ? css("--ink") : k === "bad" ? css("--bad") : css("--ink-3");
    const x1 = r.x1 + (r.x2 > r.x1 ? 4 : -4), x2 = r.x2 + (r.x2 > r.x1 ? -4 : 4);
    const p = svg("path", { d: `M${x1},${y0} C${x1},${y0 - h} ${x2},${y0 - h} ${x2},${y0}`, fill: "none", stroke, "stroke-width": 1.4, "marker-end": `url(#ah-${k}-${uid})` }, s);
    if (k !== "ok") p.setAttribute("stroke-dasharray", k === "miss" ? "3 3" : "6 3");
    const mx = (x1 + x2) / 2, my = y0 - h * 0.75;
    const label = r.rel;
    const tw = label.length * 6.6 + 8;
    svg("rect", { x: mx - tw / 2, y: my - 8, width: tw, height: 15, rx: 3, fill: "#fff" }, s);
    const t = svg("text", { x: mx, y: my + 3.5, "text-anchor": "middle", "font-size": 11, fill: stroke }, s);
    t.textContent = label;
  });
  uid++;
}
let uid = 0;

/* ---------- small SVG charts ---------- */
function hbars(host, rows, { max, fmtv = fmt, labelW = 120, barH = 22, colorOf } = {}) {
  host.innerHTML = "";
  const W = 520, gap = 8, H = rows.length * (barH + gap);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": rows.map((r) => `${r.label}: ${fmtv(r.value)}`).join(", ") }, host);
  const m = max || Math.max(...rows.map((r) => r.value));
  rows.forEach((r, i) => {
    const y = i * (barH + gap), w = Math.max(2, (W - labelW - 60) * (r.value / m));
    const l = svg("text", { x: 0, y: y + barH / 2 + 4, class: "lbl" }, s); l.textContent = r.label;
    svg("rect", { x: labelW, y, width: w, height: barH, rx: 2, fill: colorOf ? colorOf(r) : css("--ink") }, s);
    const v = svg("text", { x: labelW + w + 6, y: y + barH / 2 + 4, class: "val" }, s); v.textContent = fmtv(r.value);
  });
}

function table(host, head, rows, cls = "mini") {
  host.innerHTML = `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/* ---------- hero + data ---------- */
function renderHero() {
  const d = state.data, res = state.results;
  const best = res ? res.methods.reduce((a, b) => (b.relation.f1 > a.relation.f1 ? b : a)) : null;
  const k = [
    [fmt(d.gold + d.silver), "work orders in the graph"],
    [fmt(d.gold), "annotated by experts"],
    ["3", "extraction methods compared"],
    [best ? f1(best.entity.f1) : "–", best ? `best entity F1 (${best.name.replace(/ \(.*/, "")})` : "best entity F1"],
  ];
  $("#kpis").innerHTML = k.map(([v, l]) => `<div><dd>${v}</dd><dt>${l}</dt></div>`).join("");
}

function renderData() {
  const d = state.data;
  $("#legend").innerHTML = TYPES.map((t) => `<li><span class="tag ${LETTER[t]}">${LETTER[t]}</span>${t}</li>`).join("") +
    '<li class="muted">arcs above = relations (head → tail)</li>';
  const facts = [
    [fmt(d.gold), "gold records", "expert annotated"],
    [fmt(d.silver), "silver records", "model labelled, expert checked"],
    [`${d.split.train} / ${d.split.dev} / ${d.split.test}`, "train / dev / test", "published split"],
    [d.fine_classes, "entity classes", `grouped into ${TYPES.length} types`],
    [Object.keys(d.relations).length, "relation types", ""],
    [d.tokens_per_record, "words per record", `${d.entities_per_record} entities`],
    [fmt(d.nested_entities), "nested entities", "e.g. filters in air filters"],
    [fmt(Object.values(d.entities).reduce((a, b) => a + b, 0)), "gold entities", ""],
  ];
  $("#facts").innerHTML = facts.map(([v, l, s]) => `<div><dt>${l}</dt><dd>${v}${s ? ` <small>${s}</small>` : ""}</dd></div>`).join("");
  hbars($("#chart-entities"), TYPES.map((t) => ({ label: t, value: d.entities[t] || 0, t })), { colorOf: (r) => color(r.t) });
  hbars($("#chart-relations"), Object.entries(d.relations).map(([label, value]) => ({ label, value })));
  showExample(0);
  $("#next-example").addEventListener("click", () => showExample(state.exampleIndex + 1));
}

function showExample(i) {
  const ex = state.data.examples;
  state.exampleIndex = i % ex.length;
  const r = ex[state.exampleIndex];
  annotate($("#example"), r.tokens, r.entities, r.relations);
}

/* ---------- benchmark ---------- */
const METHOD_COLORS = { dictionary: "#9aa1ab", logistic: "#14171c", logistic_silver: "#4b5361", llm: "#1f4bd8" };

function renderBenchmark() {
  const res = state.results;
  if (!res) { $("#results-table").innerHTML = "<tr><td>Run python experiments.py first.</td></tr>"; return; }
  const ms = res.methods;
  const bestE = Math.max(...ms.map((m) => m.entity.f1)), bestR = Math.max(...ms.map((m) => m.relation.f1));
  const rows = ms.map((m) => `<tr><td>${esc(m.name)}<span class="sub">${esc(m.trained_on)}</span></td>
    <td>${f1(m.entity.p)}</td><td>${f1(m.entity.r)}</td><td class="f1 ${m.entity.f1 === bestE ? "best" : ""}">${f1(m.entity.f1)}</td>
    <td>${f1(m.relation.p)}</td><td>${f1(m.relation.r)}</td><td class="f1 ${m.relation.f1 === bestR ? "best" : ""}">${f1(m.relation.f1)}</td>
    <td>${m.exact_records} / ${m.records}</td><td>${m.ms_per_record < 1 ? "<1" : fmt(Math.round(m.ms_per_record))}</td></tr>`).join("");
  $("#results-table").innerHTML = `<thead><tr class="group"><th></th><th colspan="3">Entities</th><th colspan="3">Relations</th><th></th><th></th></tr>
    <tr><th>Method</th><th>P</th><th>R</th><th>F1</th><th>P</th><th>R</th><th>F1</th><th>Fully correct</th><th>ms / record</th></tr></thead><tbody>${rows}</tbody>`;
  $("#results-note").textContent = `Test set: ${res.split.test} records. P = precision, R = recall. Fully correct = every entity and relation in the record matches the experts. LLM time is measured without the cache on this laptop (RTX 4070).`;

  // grouped F1 bars
  const series = [...ms.map((m) => ({ key: m.key, name: m.name, e: m.entity.f1, r: m.relation.f1, c: METHOD_COLORS[m.key] || "#14171c" }))];
  groupedBars($("#chart-f1"), series);
  table($("#table-f1"), ["Method", "Entity F1", "Relation F1"], series.map((s) => [esc(s.name), f1(s.e), f1(s.r)]));

  lineChart($("#chart-curve"), res.learning_curve, ms.find((m) => m.key === "logistic_silver"));
  table($("#table-curve"), ["Training records", "Entity F1", "Relation F1", "Runs averaged"], res.learning_curve.map((p) => [fmt(p.train_records), f1(p.entity_f1), f1(p.relation_f1), p.runs]));

  // per-type matrix
  const shown = ms.filter((m) => m.key !== "logistic_silver");
  const cell = (v, n) => {
    const a = Math.max(0, Math.min(1, (v - 40) / 60));
    return `<td style="background:rgba(31,75,216,${(0.06 + a * 0.8).toFixed(2)});color:${a > 0.55 ? "#fff" : "var(--ink)"}" title="${n} gold entities">${f1(v)}</td>`;
  };
  const counts = state.data.entities;
  $("#type-matrix").innerHTML = `<table class="matrix mini"><thead><tr><th>Type</th>${shown.map((m) => `<th>${esc(NAMES[m.key] || m.name).replace(" (Qwen3 8B)", "")}</th>`).join("")}</tr></thead><tbody>${
    TYPES.map((t) => `<tr><td><span class="tag ${LETTER[t]}">${LETTER[t]}</span> ${t} <span class="muted small">${fmt(counts[t] || 0)}</span></td>${shown.map((m) => cell((m.entity_by_type[t] || { f1: 0 }).f1, counts[t])).join("")}</tr>`).join("")
  }</tbody></table><p class="note">Numbers after each type: how often it appears in the whole gold set. Process and Property have only 6 test examples each, so one mistake moves their score a lot.</p>`;

  // error breakdown
  const kinds = ["missed", "spurious", "wrong boundary", "wrong type", "wrong boundary and type"];
  const shades = ["#14171c", "#6b7280", "#1f4bd8", "#d55e00", "#c9ced6"];
  stacked($("#chart-errors"), shown.map((m) => ({ name: NAMES[m.key] || m.name, parts: kinds.map((k) => m.errors[k] || 0) })), kinds, shades);
  table($("#table-errors"), ["Method", ...kinds], shown.map((m) => [esc(m.name), ...kinds.map((k) => m.errors[k] || 0)]));
  renderTakeaways();
}

function groupedBars(host, series) {
  host.innerHTML = "";
  const W = 520, labelW = 170, bh = 12, gap = 18, H = series.length * (bh * 2 + 4 + gap);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H + 18}`, class: "chart", role: "img", "aria-label": "F1 per method" }, host);
  const scale = (v) => ((W - labelW - 50) * v) / 100;
  [0, 25, 50, 75, 100].forEach((v) => {
    svg("line", { x1: labelW + scale(v), x2: labelW + scale(v), y1: 0, y2: H, class: "grid-line" }, s);
    const t = svg("text", { x: labelW + scale(v), y: H + 14, "text-anchor": "middle" }, s); t.textContent = v;
  });
  series.forEach((d, i) => {
    const y = i * (bh * 2 + 4 + gap);
    const l = svg("text", { x: 0, y: y + bh + 6, class: "lbl" }, s); l.textContent = d.name.replace(" (Qwen3 8B, 8-shot)", " (Qwen3 8B)");
    [["e", 0, 1], ["r", bh + 4, 0.55]].forEach(([k, dy, op]) => {
      const r = svg("rect", { x: labelW, y: y + dy, width: scale(d[k]), height: bh, rx: 2, fill: d.c, "fill-opacity": op }, s);
      if (d.ref) { r.setAttribute("stroke", "#9aa1ab"); r.setAttribute("stroke-dasharray", "3 2"); r.setAttribute("fill-opacity", 0.5); }
      const v = svg("text", { x: labelW + scale(d[k]) + 5, y: y + dy + bh - 2, class: "val" }, s); v.textContent = f1(d[k]);
    });
  });
  const lg = document.createElement("div");
  lg.className = "chart-legend";
  lg.innerHTML = '<span><i style="background:#14171c"></i>Entity F1 (upper bar)</span><span><i style="background:#14171c;opacity:.55"></i>Relation F1 (lower bar)</span>';
  host.appendChild(lg);
}

function lineChart(host, pts, silver) {
  host.innerHTML = "";
  const W = 520, H = 250, L = 40, R = 20, T = 14, B = 34;
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": "Learning curve" }, host);
  const xs = pts.map((p) => p.train_records);
  const maxX = silver ? 7860 : Math.max(...xs);
  const x = (v) => L + ((W - L - R) * Math.log(v / xs[0])) / Math.log(maxX / xs[0]);
  const y = (v) => T + (H - T - B) * (1 - v / 100);
  [0, 20, 40, 60, 80, 100].forEach((v) => {
    svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid-line" }, s);
    const t = svg("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, s); t.textContent = v;
  });
  [...xs, ...(silver ? [7860] : [])].forEach((v) => {
    const t = svg("text", { x: x(v), y: H - 14, "text-anchor": "middle" }, s); t.textContent = fmt(v);
  });
  const cap = svg("text", { x: (L + W - R) / 2, y: H - 1, "text-anchor": "middle" }, s); cap.textContent = "training records (log scale)";
  [["entity_f1", "#14171c", null], ["relation_f1", "#1f4bd8", null]].forEach(([k, c]) => {
    svg("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${x(p.train_records)},${y(p[k])}`).join(" "), fill: "none", stroke: c, "stroke-width": 2 }, s);
    pts.forEach((p) => svg("circle", { cx: x(p.train_records), cy: y(p[k]), r: 3.5, fill: c }, s));
    const last = pts[pts.length - 1];
    if (silver) {
      const sv = k === "entity_f1" ? silver.entity.f1 : silver.relation.f1;
      svg("path", { d: `M${x(last.train_records)},${y(last[k])} L${x(7860)},${y(sv)}`, stroke: c, "stroke-dasharray": "4 3", "stroke-width": 1.5, fill: "none" }, s);
      svg("circle", { cx: x(7860), cy: y(sv), r: 4, fill: "#fff", stroke: c, "stroke-width": 2 }, s);
      const t = svg("text", { x: x(7860) - 8, y: y(sv) - 8, "text-anchor": "end", class: "val" }, s); t.textContent = f1(sv);
    }
  });
  const lg = document.createElement("div");
  lg.className = "chart-legend";
  lg.innerHTML = `<span><i style="background:#14171c"></i>Entity F1</span><span><i style="background:#1f4bd8"></i>Relation F1</span>${silver ? '<span><i class="dash"></i>+ 7,000 silver records</span>' : ""}<span>Points below 860 average 3 random samples.</span>`;
  host.appendChild(lg);
}

function stacked(host, rows, kinds, shades) {
  host.innerHTML = "";
  const W = 520, labelW = 150, bh = 24, gap = 14, H = rows.length * (bh + gap);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": "Entity errors per method" }, host);
  const max = Math.max(...rows.map((r) => r.parts.reduce((a, b) => a + b, 0)));
  rows.forEach((r, i) => {
    const y = i * (bh + gap);
    const l = svg("text", { x: 0, y: y + bh / 2 + 4, class: "lbl" }, s); l.textContent = r.name.replace(" (Qwen3 8B)", "");
    let x0 = labelW;
    r.parts.forEach((v, k) => {
      const w = ((W - labelW - 40) * v) / max;
      svg("rect", { x: x0, y, width: w, height: bh, fill: shades[k] }, s);
      if (w > 22) { const t = svg("text", { x: x0 + w / 2, y: y + bh / 2 + 4, "text-anchor": "middle", style: `fill:${k === 4 ? "#14171c" : "#fff"};font-size:11px` }, s); t.textContent = v; }
      x0 += w;
    });
    const t = svg("text", { x: x0 + 6, y: y + bh / 2 + 4, class: "val" }, s); t.textContent = r.parts.reduce((a, b) => a + b, 0);
  });
  const lg = document.createElement("div");
  lg.className = "chart-legend";
  lg.innerHTML = kinds.map((k, i) => `<span><i style="background:${shades[i]}"></i>${k}</span>`).join("");
  host.appendChild(lg);
}

function renderTakeaways() {
  const ms = Object.fromEntries(state.results.methods.map((m) => [m.key, m]));
  const curve = state.results.learning_curve;
  const out = [];
  if (ms.dictionary && ms.logistic) out.push(["A lexicon is precise but blind", `The dictionary is right ${f1(ms.dictionary.entity.p)}% of the time it fires, but finds only ${f1(ms.dictionary.entity.r)}% of entities. Learning from word features lifts recall to ${f1(ms.logistic.entity.r)}%.`]);
  if (ms.logistic) out.push(["Relations depend on entities", `Relation F1 is far below entity F1 for every method: one wrong span breaks every relation that touches it. With 25 records, relation F1 is ${f1(curve[0].relation_f1)}; with 860 it is ${f1(curve[curve.length - 1].relation_f1)}.`]);
  if (ms.llm && ms.logistic_silver) out.push(["A small model with more data keeps up", `Qwen3 8B with 8 retrieved examples and no training reaches ${f1(ms.llm.entity.f1)} / ${f1(ms.llm.relation.f1)} (entity / relation F1) at ~${(ms.llm.ms_per_record / 1000).toFixed(1)} s per record. Logistic regression with 7,000 extra silver records reaches ${f1(ms.logistic_silver.entity.f1)} / ${f1(ms.logistic_silver.relation.f1)} in about a millisecond.`]);
  else if (ms.logistic_silver) out.push(["More data helps", `Adding 7,000 silver records moves logistic regression from ${f1(ms.logistic.relation.f1)} to ${f1(ms.logistic_silver.relation.f1)} relation F1.`]);
  $("#takeaways").innerHTML = out.map(([h, p]) => `<div><h3>${h}</h3><p>${p}</p></div>`).join("");
}

/* ---------- graph ---------- */
function renderGraphSection() {
  const g = state.graph;
  $("#graph-lead").textContent = `Built from all ${fmt(g.records)} annotated records (${fmt(g.sources.gold)} gold + ${fmt(g.sources.silver)} silver): ${fmt(g.nodes)} nodes, ${fmt(g.edges)} distinct edges. Edge weight = number of records. Pick a piece of equipment.`;
  const names = Object.keys(g.objects);
  $("#object-list").innerHTML = names.map((n) => `<option value="${esc(n)}">`).join("");
  $("#top-objects").innerHTML = names.slice(0, 18).map((n) => `<li><button type="button" data-o="${esc(n)}" aria-pressed="false">${esc(n)}<span class="n">${g.objects[n].records}</span></button></li>`).join("");
  $("#top-objects").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) showObject(b.dataset.o); });
  const input = $("#object-search");
  const go = () => { const v = input.value.trim().toLowerCase(); if (g.objects[v]) showObject(v); };
  input.addEventListener("change", go);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  showObject(g.objects.hose ? "hose" : names[0]);
}

function showObject(name) {
  const o = state.graph.objects[name];
  if (!o) return;
  document.querySelectorAll("#top-objects button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.o === name)));
  $("#object-search").value = name;
  $("#ego-title").textContent = `${name} · mentioned in ${fmt(o.records)} records`;
  ego($("#ego"), name, o);
  const list = (title, items, note = "") => {
    if (!items || !items.length) return "";
    const m = items[0][1];
    return `<section><h3>${title}</h3>${note ? `<p class="small muted">${note}</p>` : ""}<ul class="bars">${items.slice(0, 6).map(([k, n]) => `<li><span class="b" style="--w:${Math.max(4, (100 * n) / m)}%">${esc(k)}</span><span class="n">${n}</span></li>`).join("")}</ul></section>`;
  };
  $("#object-detail").innerHTML =
    list("Problem → work, same record", o.fixes, "What technicians did when this problem was reported.") +
    list("Kinds of " + esc(name), o.kinds) +
    `<section><h3>Example records</h3><ul class="quotes">${(o.examples || []).map((q) => `<li>${esc(q)}</li>`).join("")}</ul></section>`;
}

function ego(host, name, o, hl = null) {
  host.innerHTML = "";
  // hl: bu cümlenin dokunduğu komşular {problems: [[ad, kayıt]], ...}; listede yoksa başa eklenir
  const pick = (key, n) => {
    const base = (o[key] || []).slice();
    const mine = hl && hl[key] ? hl[key] : [];
    mine.forEach(([label, cnt]) => { if (!base.some(([b]) => b === label)) base.unshift([label, cnt]); });
    const marked = new Set(mine.map(([l]) => l));
    const top = base.filter(([l]) => marked.has(l)).concat(base.filter(([l]) => !marked.has(l)));
    return top.slice(0, Math.max(n, marked.size));
  };
  const isMine = (key, label) => !!(hl && hl[key] && hl[key].some(([l]) => l === label));
  const W = 800, H = 460, cx = W / 2, cy = H / 2, SX = 96, TOP = 58;
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Neighbourhood of ${name}` }, host);
  const groups = [
    { key: "problems", title: "problems", items: pick("problems", 6), side: "left", color: css("--S") },
    { key: "work", title: "work done", items: pick("work", 6), side: "right", color: css("--A") },
    { key: "part_of", title: "part of", items: pick("part_of", 3), side: "top", color: css("--O"), link: !hl },
    { key: "parts", title: "has parts", items: pick("parts", 3), side: "bottom", color: css("--O"), link: !hl },
  ];
  const all = groups.flatMap((g) => g.items.map(([, n]) => n));
  const maxN = Math.max(1, ...all);
  const edgesG = svg("g", {}, s), nodesG = svg("g", {}, s);
  const node = (x, y, label, n, cls, g) => {
    const w = Math.min(cls.includes("center") ? 230 : 168, Math.max(70, Math.min(label.length, 18) * 7.6 + (n != null ? 26 + String(n).length * 7.5 : 24))), h = 30;
    const el = svg("g", { class: `node ${cls}`, transform: `translate(${x - w / 2},${y - h / 2})` }, nodesG);
    svg("rect", { width: w, height: h, rx: 4 }, el);
    if (g && !cls.includes("center")) svg("rect", { width: 3, height: h, fill: g.color, stroke: "none" }, el);
    const lim = cls.includes("center") ? 28 : 18;
    const short = label.length > lim ? label.slice(0, lim - 1) + "…" : label;
    const t = svg("text", { x: n != null ? 10 : w / 2, y: 20, "text-anchor": n != null ? "start" : "middle" }, el); t.textContent = short;
    if (n != null) { const c = svg("text", { x: w - 8, y: 20, "text-anchor": "end", class: "cnt" }, el); c.textContent = n; }
    if (label.length > lim) { const tt = svg("title", {}, el); tt.textContent = label; }
    return { el, w, h };
  };
  const center = node(cx, cy, name, null, "center");
  groups.forEach((g) => {
    const n = g.items.length;
    if (!n) return;
    const tl = { left: [SX, 20], right: [W - SX, 20], top: [cx, 20], bottom: [cx, H - 6] }[g.side];
    const gt = svg("text", { x: tl[0], y: tl[1], class: "grp", "text-anchor": "middle" }, nodesG); gt.textContent = g.title;
    g.items.forEach(([label, cnt], i) => {
      let x, y;
      if (g.side === "left" || g.side === "right") {
        x = g.side === "left" ? SX : W - SX;
        y = n === 1 ? cy : TOP + ((H - 2 * TOP) * i) / (n - 1);
      } else {
        x = cx + (i - (n - 1) / 2) * 150;
        y = g.side === "top" ? TOP : H - TOP + 4;
      }
      const sw = 1 + 5 * (cnt / maxN);
      const half = Math.min(168, Math.max(70, Math.min(label.length, 18) * 7.6 + 26 + String(cnt).length * 7.5)) / 2;
      const ex = g.side === "left" ? x + half : g.side === "right" ? x - half : x;
      const ey = g.side === "top" ? y + 14 : g.side === "bottom" ? y - 14 : y;
      const tx = g.side === "left" ? cx - center.w / 2 : g.side === "right" ? cx + center.w / 2 : cx;
      const ty = g.side === "top" ? cy - 14 : g.side === "bottom" ? cy + 14 : cy;
      const mx = (ex + tx) / 2;
      const d = g.side === "left" || g.side === "right" ? `M${ex},${ey} C${mx},${ey} ${mx},${ty} ${tx},${ty}` : `M${ex},${ey} C${ex},${(ey + ty) / 2} ${tx},${(ey + ty) / 2} ${tx},${ty}`;
      const mine = isMine(g.key, label);
      const path = svg("path", { d, class: "edge", stroke: mine ? css("--accent") : g.color, "stroke-opacity": mine ? 1 : hl ? 0.3 : 0.55, "stroke-width": mine ? Math.max(3, sw) : sw }, edgesG);
      if (mine && !cnt) path.setAttribute("stroke-dasharray", "6 4");
      const linkable = g.link && state.graph.objects[label];
      const nd = node(x, y, label, mine && !cnt ? "new" : cnt, (linkable ? "link " : "") + (mine ? "mine" : ""), g);
      if (linkable) {
        nd.el.setAttribute("tabindex", "0");
        nd.el.setAttribute("role", "button");
        nd.el.setAttribute("aria-label", `Show ${label}`);
        nd.el.addEventListener("click", () => showObject(label));
        nd.el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showObject(label); } });
      }
    });
  });
  if (!groups.some((g) => g.items.length)) {
    const t = svg("text", { x: cx, y: cy + 44, "text-anchor": "middle", class: "grp" }, nodesG); t.textContent = "no relations recorded";
  }
  const lg = document.createElement("div");
  lg.className = "chart-legend";
  if (hl) { lg.innerHTML = `<span><i style="background:${css("--accent")}"></i>in this work order</span><span><i class="dash" style="border-color:${css("--accent")}"></i>new link, not seen before</span><span>number = records in the graph</span>`; host.appendChild(lg); return; }
  lg.innerHTML = `<span><i style="background:${css("--S")}"></i>problem (State / Process → hasPatient, hasAgent)</span><span><i style="background:${css("--A")}"></i>work (Activity → hasPatient)</span><span><i style="background:${css("--O")}"></i>hasPart · click to move</span><span>number = records</span>`;
  host.appendChild(lg);
}

/* ---------- try a work order ---------- */
const TRY_EXAMPLES = ["hydraulic hose blown on loader, replaced", "engine overheating, investigate", "air conditioner not cold",
  "replace leaking hydraulic pump seal", "brake pads worn, replace", "repair cracked baffle in hydraulic tank"];

async function post(url, text) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  if (!r.ok) throw new Error(url);
  return r.json();
}

function setupTry() {
  const form = $("#try-form"), input = $("#try-input"), out = $("#try-out");
  const list = state.examples ? Object.keys(state.examples) : TRY_EXAMPLES;
  $("#try-examples").innerHTML = list.map((t) => `<li><button type="button" data-t="${esc(t)}">${esc(t)}</button></li>`).join("");
  $("#try-examples").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { input.value = b.dataset.t; form.requestSubmit(); } });
  $("#try-help").textContent = state.server ? "" : "Offline copy: the examples work; for your own text start the demo with python demo.py.";
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    const stored = state.examples && state.examples[text];
    if (!state.server && !stored) {
      out.innerHTML = '<p class="err">Your own text needs the local server (python demo.py). The example buttons work offline.</p>';
      return;
    }
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = state.server ? await post("/api/analyze", text) : stored.analyze;
      renderTry(res, text);
    } catch {
      if (stored) renderTry(stored.analyze, text); else out.innerHTML = '<p class="err">The server did not answer.</p>';
    } finally { btn.disabled = false; }
  });
}

function sentenceTriples(res) {
  const ents = res.main.entities, name = (i) => res.tokens.slice(ents[i][0], ents[i][1]).join(" ");
  return res.main.relations.filter((r) => ents[r[0]] && ents[r[1]]).map((r) => [name(r[0]), r[2], name(r[1])]);
}

function renderTry(res, text) {
  state.lastTry = { res, text };
  const out = $("#try-out");
  const p = res.place;
  out.innerHTML = `
    <div class="step card"><div class="step-head"><span class="step-n">1</span><h3>What the system understood</h3>
      <span class="small muted">${esc(res.main.name)} · about 1 ms</span></div>
      <div class="ann-host" id="try-ann"></div>
      <ul class="triples" id="try-triples"></ul></div>
    <div class="grid try-grid">
      <figure class="step card"><div class="step-head"><span class="step-n">2</span><h3>Where it sits in the knowledge graph</h3></div>
        <p class="small muted" id="try-place-note"></p><div id="try-ego" class="ego"></div></figure>
      <div class="step card"><div class="step-head"><span class="step-n">3</span><h3>What was done before</h3></div><div id="try-history"></div></div>
    </div>
    <div class="step card"><div class="step-head"><span class="step-n">4</span><h3>Most similar past work orders</h3>
      <span class="small muted">out of ${fmt(state.graph.records)}, by word similarity (TF-IDF)</span></div><ol class="similar" id="try-similar"></ol></div>
    <details class="compare" id="try-compare"><summary>Compare the extraction methods on this sentence${res.is_test_record ? " (expert annotation available)" : ""}</summary><div id="compare-out"></div></details>`;
  annotate($("#try-ann"), res.tokens, res.main.entities, res.main.relations);
  const tr = sentenceTriples(res);
  $("#try-triples").innerHTML = tr.length ? tr.map(([h, r, t]) => `<li><b>${esc(h)}</b> <span class="rel">${esc(r)}</span> <b>${esc(t)}</b></li>`).join("")
    : '<li class="muted">No relations found.</li>';

  if (p.focus && state.graph.objects[p.focus]) {
    const newEdges = p.edges.filter((e) => !e.records).length;
    $("#try-place-note").textContent = `Focus: ${p.focus} (${fmt(p.focus_records)} records). ${p.edges.length - newEdges} of ${p.edges.length} links from this note already exist in the graph${newEdges ? `, ${newEdges} would be new` : ""}.`;
    ego($("#try-ego"), p.focus, state.graph.objects[p.focus], p.groups);
  } else {
    $("#try-place-note").textContent = "No known equipment found in this note, so it cannot be placed in the graph.";
  }

  const bar = (items) => { const m = Math.max(1, ...items.map(([, n]) => n)); return `<ul class="bars">${items.map(([k, n]) => `<li><span class="b" style="--w:${Math.max(4, (100 * n) / m)}%">${esc(k)}</span><span class="n">${n}</span></li>`).join("")}</ul>`; };
  let h = "";
  (p.history || []).forEach((x) => {
    h += `<section><p class="lead-s"><b>${esc(x.problem)}</b> on <b>${esc(p.history_of)}</b>: reported in ${fmt(x.reported)} records.</p>`;
    h += x.work.length ? `<p class="small muted">Work done in the same records</p>${bar(x.work)}<p class="verdict">Most often: <b>${esc(x.work[0][0])}</b></p>`
      : '<p class="small muted">No work recorded together with this problem.</p>';
    h += "</section>";
  });
  if (!(p.history || []).length && p.focus) {
    h += `<section><p class="lead-s">No problem in this note. For <b>${esc(p.focus)}</b> the graph usually records:</p>`;
    if (p.usual_problems.length) h += `<p class="small muted">Problems</p>${bar(p.usual_problems)}`;
    if (p.usual_work.length) h += `<p class="small muted">Work</p>${bar(p.usual_work)}`;
    h += "</section>";
  }
  $("#try-history").innerHTML = h || '<p class="small muted">Nothing to look up.</p>';
  $("#try-similar").innerHTML = (res.similar || []).map((x) => `<li><span>${esc(x.text)}</span><span class="src">${x.source}</span></li>`).join("") || '<li class="muted">No similar records.</li>';

  $("#try-compare").addEventListener("toggle", async (e) => {
    if (!e.target.open || e.target.dataset.loaded) return;
    e.target.dataset.loaded = "1";
    const box = $("#compare-out");
    box.innerHTML = '<p class="loading">Running all methods… the local model takes a few seconds.</p>';
    const stored = state.examples && state.examples[text];
    try {
      const c = state.server ? await post("/api/compare", text) : stored.compare;
      showResult(box, c.tokens, c.methods, c.gold, c.llm_error);
    } catch {
      if (stored) showResult(box, stored.compare.tokens, stored.compare.methods, stored.compare.gold, stored.compare.llm_error);
      else box.innerHTML = '<p class="err">The server did not answer.</p>';
    }
  }, { once: false });
}

function showResult(out, tokens, methods, gold, llmError, caption) {
  out.innerHTML = "";
  if (caption) { const p = document.createElement("p"); p.className = "small muted"; p.style.marginTop = "16px"; p.textContent = caption; out.appendChild(p); }
  const rowEl = (title, sub, cls = "") => {
    const d = document.createElement("div");
    d.className = "out-row " + cls;
    d.innerHTML = `<div><h3>${title}</h3><p class="sub">${sub}</p></div><div class="ann-host"></div><div class="score"></div>`;
    out.appendChild(d);
    return d;
  };
  if (gold) {
    const d = rowEl("Expert annotation", "MaintIE gold set", "gold");
    annotate($(".ann-host", d), tokens, gold.entities, gold.relations);
    $(".score", d).innerHTML = '<span class="lbl">reference</span>';
  }
  ["dictionary", "logistic", "logistic_silver", "llm"].forEach((k) => {
    const m = methods[k];
    const d = rowEl(NAMES[k], SUBS[k]);
    if (!m) { $(".ann-host", d).innerHTML = `<p class="ann-empty">${esc(k === "llm" && llmError ? llmError : "Not available.")}</p>`; return; }
    annotate($(".ann-host", d), tokens, m.entities, m.relations, gold);
    $(".score", d).innerHTML = m.score
      ? `<div><span class="lbl">entities</span> <b>${f1(m.score.entity_f1)}</b></div><div><span class="lbl">relations</span> <b>${f1(m.score.relation_f1)}</b></div>`
      : `<span class="lbl">${m.entities.length} entities · ${m.relations.length} relations</span>`;
  });
  if (gold) {
    const key = document.createElement("div");
    key.className = "key";
    key.innerHTML = `<span><svg width="26" height="8"><path d="M0,4 H26" stroke="#14171c" stroke-width="2"/></svg>matches the experts</span>
      <span><svg width="26" height="8"><path d="M0,4 H26" stroke="#b42318" stroke-width="2" stroke-dasharray="6 3"/></svg>wrong</span>
      <span><svg width="26" height="8"><path d="M0,4 H26" stroke="#6b7280" stroke-width="2" stroke-dasharray="3 3"/></svg>missed</span>
      <span>Scores are F1 for this one record.</span>`;
    out.appendChild(key);
  }
}

/* ---------- nav + status ---------- */
function setupNav() {
  const links = [...document.querySelectorAll(".bar nav a")];
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => { if (en.isIntersecting) links.forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + en.target.id)); });
  }, { rootMargin: "-40% 0px -55% 0px" });
  document.querySelectorAll("main section[id]").forEach((s) => io.observe(s));
}

async function checkServer() {
  const st = $("#status");
  try {
    const r = await getJSON("/api/status");
    state.server = true;
    st.className = "status " + (r.llm ? "ok" : "off");
    $("span", st).textContent = r.llm ? `Local model ready (${r.model})` : "Local model offline · comparison without it";
    if (!r.llm) setTimeout(checkServer, 5000);
  } catch {
    state.server = false;
    st.className = "status off";
    $("span", st).textContent = "Static mode · stored results";
  }
}

async function main() {
  setupNav();
  await checkServer();
  const [data, graph, results, examples] = await Promise.all([
    getJSON("data/dataset.json"), getJSON("data/graph.json"),
    getJSON("data/results.json").catch(() => null), getJSON("data/examples.json").catch(() => null),
  ]);
  Object.assign(state, { data, graph, results, examples });
  renderHero();
  renderData();
  renderBenchmark();
  renderGraphSection();
  setupTry();
  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => { showExample(state.exampleIndex); showObject($("#object-search").value); if (state.lastTry) renderTry(state.lastTry.res, state.lastTry.text); }, 200); });
}

main().catch((e) => { document.body.insertAdjacentHTML("afterbegin", `<p class="err" style="padding:16px">Could not load data (${esc(e.message)}). Start the demo with python demo.py.</p>`); });
