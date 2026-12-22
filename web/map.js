/* MaintKG map — plain JS, canvas, no dependencies.
   Adres ekleri: ?skip açılışı atlar, ?fast animasyon sürelerini sıfırlar (testler için). */
"use strict";

const $ = (s) => document.querySelector(s);
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const C = { O: css("--O"), S: css("--S"), A: css("--A"), accent: css("--accent"), ink: css("--ink") };
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const params = new URLSearchParams(location.search);
const FAST = params.has("fast") || matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, FAST ? 0 : ms));
const CHIPS = ["hydraulic hose blown on loader, replaced", "engine overheating, investigate", "bucket tooth missing, replace", "radiator hose leaking, change out"];
const KIND = { PhysicalObject: "O", State: "S", Process: "S", Property: "S", Activity: "A" };

const canvas = $("#map"), ctx = canvas.getContext("2d"), cardsEl = $("#cards");
let map, graph, examples, nodes = [], links = [], byName = new Map(), server = false;
let W = 0, H = 0, cam = { x: 0, y: 0, k: 1, my: 0 }, focus = null, cards = [], busy = false, run = 0;
let intro = null, particles = [], hover = null, flight = null, looping = false;

// Oturumda eklenen notlar: sayılar "grup|ekipman|ad" anahtarıyla. Sayfa yenilenince ya da Reset ile sıfırlanır.
const freshSession = () => ({ notes: 0, node: new Map(), count: new Map(), fix: new Map(), links: [], created: [] });
let session = freshSession();
const plus = (m, k) => m.set(k, (m.get(k) || 0) + 1);
const total = (group, name, label, base) => base + (session.count.get(`${group}|${name}|${label}`) || 0);

async function getJSON(name) {
  if (location.protocol === "file:") {  // çift tıklayarak açıldı: gömülü veri
    if (window.MAINTKG_DATA && window.MAINTKG_DATA[name]) return window.MAINTKG_DATA[name];
    throw new Error(name);
  }
  const r = await fetch("data/" + name);
  if (!r.ok) throw new Error(name);
  return r.json();
}

/* ---------- camera ---------- */
const TOP = 76;
const radius = (n) => 2.2 + 0.95 * Math.sqrt(n);
const inMap = () => document.body.dataset.mode === "map";
const textTop = () => $("#dock").offsetTop + 34;  // yakın planda kartlar cevap satırının üstünde kalır
const mapBottom = () => (inMap() ? $("#form").getBoundingClientRect().top - 16 : H - 20);  // genel görünüm giriş kutusuna kadar iner
const toScreen = (p) => ({ x: (p.x - cam.x) * cam.k + W / 2, y: (p.y - cam.y) * cam.k + cam.my });
function overview() {
  const h = mapBottom() - TOP, k = Math.min((W - 80) / width, (h - 44) / map.height);
  return { x: width / 2, y: map.height / 2, k, my: TOP + h / 2 - 8 };
}
const closeUp = (n) => ({ x: n.x, y: n.y, k: ((textTop() - TOP) / map.height) * 3, my: (TOP + textTop()) / 2 });
let width = 1600;
function stretch() {  // harita ekranın en-boy oranına uyar, yanlarda boşluk kalmaz
  const h = H - TOP - 130, next = map.height * Math.max(0.6, Math.min(3, (W - 80) / h));
  for (const n of nodes) n.x *= next / width;
  if (focus) focus = byName.get(focus.name);
  width = next;
}

function fly(to, ms) {
  if (FAST) { cam = to; flight = null; draw(); return Promise.resolve(); }
  const from = { ...cam }, far = (Math.hypot(to.x - from.x, to.y - from.y) * Math.min(from.k, to.k)) / Math.max(W, 1);
  return new Promise((done) => { flight = { from, to, start: performance.now(), ms, dip: Math.min(0.5, far * 0.4), done }; wake(); });
}
function stepFlight(now) {
  if (!flight) return;
  const { from, to, start, ms, dip, done } = flight, t = Math.max(0, Math.min(1, (now - start) / ms)), e = ease(t);
  cam = {
    x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, my: from.my + (to.my - from.my) * e,
    k: Math.exp(Math.log(from.k) + (Math.log(to.k) - Math.log(from.k)) * e) * (1 - dip * Math.sin(Math.PI * t)),
  };
  if (t === 1) { flight = null; done(); }
}

/* ---------- drawing ---------- */
function wake() { if (!looping) { looping = true; requestAnimationFrame(loop); } }
function loop(now) {
  stepFlight(now);
  stepIntro(now);
  draw(now);
  if (flight || intro || cards.some((c) => c.born && now - c.born < 700)) requestAnimationFrame(loop); else looping = false;
}
function seen(n) {  // ekipmanın not sayısı; açılışta o ana kadar okunanlar
  if (!intro) return n.n + (session.node.get(n.name) || 0);
  const k = intro.notes;
  return k <= n.first ? 0 : Math.max(1, (n.n * (k - n.first)) / (map.notes - n.first));
}
function draw(now = performance.now()) {
  document.body.classList.toggle("close", !!focus);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!map || document.body.dataset.mode === "start") return;
  const z = Math.pow(cam.k, 0.8);
  for (const n of nodes) { const s = toScreen(n); n.sx = s.x; n.sy = s.y; n.c = seen(n); n.r = n.c ? radius(n.c) * z : 0; }
  ctx.lineCap = "round";
  ctx.strokeStyle = "#9fb3c8";
  for (const [a, b, w] of links) {
    if (!a.r || !b.r) continue;
    ctx.globalAlpha = Math.min(0.6, 0.16 + w * 0.012) * (focus ? 0.25 : 1);
    ctx.lineWidth = Math.min(4, 0.6 + Math.sqrt(w) * 0.3);
    ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
  }
  for (const n of nodes) {
    if (!n.r || n.sx < -60 || n.sx > W + 60 || n.sy < -60 || n.sy > H + 60) continue;
    const touched = session.node.has(n.name);
    ctx.globalAlpha = focus ? (n === focus ? 1 : touched ? 0.4 : 0.2) : touched || n === hover ? 1 : 0.45 + Math.min(0.5, n.c / 160);
    ctx.fillStyle = C.O;
    ctx.beginPath(); ctx.arc(n.sx, n.sy, n.r, 0, 7); ctx.fill();
    if (touched) { ctx.strokeStyle = C.accent; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(n.sx, n.sy, n.r + 4, 0, 7); ctx.stroke(); }
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = C.accent; ctx.lineWidth = 3; ctx.setLineDash([9, 7]);
  for (const l of focus ? [] : session.links) { ctx.beginPath(); ctx.moveTo(l.a.sx, l.a.sy); ctx.lineTo(l.b.sx, l.b.sy); ctx.stroke(); }
  ctx.setLineDash([]);
  if (!focus) labels();
  drawParticles(now);
  placeCards(now);
  ctx.globalAlpha = 1;
}
function labels() {
  const boxes = [], must = (n) => session.node.has(n.name) || n === hover;
  const list = nodes.filter((n) => n.r > 0 && (must(n) || n.r > 8.5)).sort((a, b) => must(b) - must(a) || b.c - a.c);
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round"; ctx.globalAlpha = 1;
  for (const n of list) {
    if (n.sx < 0 || n.sx > W || n.sy < TOP || n.sy > H) continue;
    const size = Math.max(14, Math.min(24, 8 + n.r * 0.62));
    ctx.font = `600 ${size}px "IBM Plex Sans", sans-serif`;
    const w = ctx.measureText(n.name).width + 8, y = n.sy + n.r + size * 0.75;
    const b = [n.sx - w / 2, y - size * 0.65, n.sx + w / 2, y + size * 0.65];
    if (!must(n) && boxes.some((o) => b[0] < o[2] && o[0] < b[2] && b[1] < o[3] && o[1] < b[3])) continue;
    boxes.push(b);
    ctx.strokeStyle = "rgba(250,250,248,.92)"; ctx.lineWidth = 5; ctx.strokeText(n.name, n.sx, y);
    ctx.fillStyle = C.ink; ctx.fillText(n.name, n.sx, y);
  }
}

/* ---------- cards around the focused equipment ---------- */
function setCards(list) {
  cardsEl.innerHTML = "";
  cards = list.map((c) => {
    const el = document.createElement("div");
    el.className = `card ${c.kind}${c.hidden ? " hide" : ""}`;
    el.dataset.group = c.group;
    el.dataset.name = c.name;
    el.innerHTML = `${esc(c.name)}<small></small>`;
    cardsEl.appendChild(el);
    return { ...c, el };
  });
  cards.forEach((c) => showNumber(c));
}
function showNumber(c, up = false) {
  const tag = c.fresh ? '<span class="tag">new</span>' : "", n = Math.round(c.from);
  c.el.querySelector("small").innerHTML = up
    ? (c.fresh ? tag : `${fmt(n)} → <b>${fmt(n + 1)}</b> notes`)
    : (c.fresh ? tag : `${fmt(n)} ${n === 1 ? "note" : "notes"}`);
}
function placeCards(now) {
  if (!focus || !cards.length) return;
  const o = toScreen(focus), top = TOP + 34, bottom = textTop() - 20, dx = Math.min(W * 0.3, 400), span = bottom - top;
  for (const g of ["near", "problems", "work", "center"]) {
    const list = cards.filter((c) => c.group === g);
    list.forEach((c, i) => {
      const at = i - (list.length - 1) / 2;
      c.x = o.x; c.y = o.y;
      if (g === "near") { c.x += at * Math.min(240, W / 5); c.y -= span * 0.4; }
      else if (g !== "center") { c.x += (g === "work" ? 1 : -1) * dx; c.y += at * Math.min(88, span / Math.max(2, list.length)); }
      c.el.style.left = c.x + "px";
      c.el.style.top = c.y + "px";
      if (g === "center" || c.hidden) return;
      const t = FAST || !c.born ? 1 : ease(Math.min(1, (now - c.born) / 600));
      ctx.strokeStyle = c.mine ? C.accent : C[c.kind];
      ctx.globalAlpha = c.mine ? 1 : 0.5;
      ctx.lineWidth = c.mine ? 4 : Math.min(8, 1.5 + Math.sqrt(c.from) * 0.5);
      ctx.setLineDash(c.fresh ? [10, 8] : []);
      ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x + (c.x - o.x) * t, o.y + (c.y - o.y) * t); ctx.stroke();
      ctx.setLineDash([]);
    });
  }
}
function say(html, note = false) {
  const a = $("#answer");
  a.className = note ? "note" : "";
  a.innerHTML = html;
  if (html) { void a.offsetWidth; a.classList.add("in"); }
}

function explore(n) {
  if (busy) return;
  focus = n; hover = null;
  $("#whole").hidden = false;
  const o = graph.objects[n.name] || {};
  const rows = (group, k) => {
    const all = new Map(o[group] || []);
    for (const key of session.count.keys()) { const [g, on, label] = key.split("|"); if (g === group && on === n.name && !all.has(label)) all.set(label, 0); }
    return [...all].map(([l, c]) => [l, total(group, n.name, l, c)]).sort((a, b) => b[1] - a[1]).slice(0, k);
  };
  const problems = rows("problems", 4), work = rows("work", 4), near = rows("parts", 3);
  $("#sentence").textContent = "";
  say(`<em class="O">${esc(n.name)}</em>: ${fmt(seen(n))} notes.`
    + (problems.length ? ` Most common problem: <em class="S">${esc(problems[0][0])}</em>.` : "")
    + (work.length ? ` Most common work: <em class="A">${esc(work[0][0])}</em>.` : ""));
  setCards([{ group: "center", kind: "center", name: n.name, from: seen(n) },
    ...problems.map(([name, from]) => ({ group: "problems", kind: "S", name, from })),
    ...work.map(([name, from]) => ({ group: "work", kind: "A", name, from })),
    ...near.map(([name, from]) => ({ group: "near", kind: "O", name, from }))]);
  fly(closeUp(n), 900);
}
function leave() {
  if (busy) return;
  focus = null;
  setCards([]);
  say("");
  $("#sentence").textContent = "";
  $("#whole").hidden = true;
  fly(overview(), 1000);
}

/* ---------- adding a note ---------- */
async function analyze(text) {
  const stored = examples[text];
  if (server) {
    try {
      const r = await fetch("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      if (r.ok) {
        const res = await r.json();
        if (!stored || res.main.key === "logistic_silver") return res;  // büyük model hazır değilken örnekler hazır çıktıdan gelir
      }
    } catch { /* sunucu kapandıysa hazır örnek kullanılır */ }
  }
  return stored ? stored.analyze : null;
}
function paintSentence(res) {
  const ents = res.main.entities;
  const outer = ents.filter((a) => !ents.some((b) => b[0] <= a[0] && a[1] <= b[1] && b[1] - b[0] > a[1] - a[0]));
  let html = "";
  for (let i = 0; i < res.tokens.length;) {
    const e = outer.find((x) => x[0] === i), end = e ? e[1] : i + 1, word = res.tokens.slice(i, end).join(" ");
    html += (html && !/^[,.;:]$/.test(word) ? " " : "") + `<span class="w" data-k="${e ? KIND[e[2]] : ""}">${esc(word)}</span>`;
    i = end;
  }
  $("#sentence").innerHTML = html;
}
function nodeFor(name) {  // haritada olmayan ekipman, odağın yakınında yeni nokta olur
  if (byName.has(name)) return byName.get(name);
  const a = session.created.length * 2.4 - 0.9;
  const n = { name, n: 0, x: focus.x + Math.cos(a) * 70, y: focus.y + Math.sin(a) * 70, first: 0, r: 0 };
  nodes.push(n);
  byName.set(name, n);
  session.created.push(n);
  return n;
}
function verdict(p, problem, before, added) {
  const on = `<em class="O">${esc(p.focus)}</em>`;
  if (!problem) {
    const w = (p.usual_work || [])[0];
    return `${on} appears in ${fmt(before)} earlier notes.` + (w ? ` Most common work: <em class="A">${esc(w[0])}</em>.` : "");
  }
  const pr = `<em class="S">${esc(problem.name)}</em>`;
  if (!problem.before) return `First note about ${pr} on ${on}. Now the map knows it.`;
  const old = p.history_of === p.focus ? (p.history || []).find((h) => h.problem === problem.name) : null;
  const fix = new Map(old ? old.work : []);
  for (const [k, v] of session.fix) {
    const [o, q, w] = k.split("|"), n = v - (added.includes(k) ? 1 : 0);
    if (o === p.focus && q === problem.name && n) fix.set(w, (fix.get(w) || 0) + n);
  }
  const top = [...fix].sort((a, b) => b[1] - a[1]);
  let end = "";
  if (top.length && top[0][1] > 1 && (top.length === 1 || top[0][1] > top[1][1])) end = ` Most common work: <em class="A">${esc(top[0][0])}</em>.`;
  else if (top.length) end = ` Work noted: ${top.slice(0, 3).map(([w]) => `<em class="A">${esc(w)}</em>`).join(", ")}.`;
  return `${pr} on ${on}: seen ${problem.before === 1 ? "once" : fmt(problem.before) + " times"} before.${end}`;
}
const alike = (a, b) => a.slice(0, 4) === b.slice(0, 4);
function launch(word, card) {  // kelime cümleden kopup kartına uçar
  if (FAST) return;
  const r = word.getBoundingClientRect(), el = document.createElement("span");
  el.className = `fly ${card.kind}`;
  el.textContent = word.textContent;
  document.body.appendChild(el);
  const b = el.getBoundingClientRect(), x = card.x - b.width / 2, y = card.y - b.height / 2;
  el.animate([
    { transform: `translate(${r.left}px,${r.top}px)` },
    { transform: `translate(${(r.left + x) / 2}px,${Math.min(r.top, y) - 20}px) scale(1.2)`, offset: 0.55 },
    { transform: `translate(${x}px,${y}px)` },
  ], { duration: 850, easing: "cubic-bezier(.4,0,.2,1)", fill: "both" });
  setTimeout(() => el.remove(), 870);
}

async function add(text) {
  if (busy || !text || !inMap()) return;
  busy = true;
  const id = ++run, stopped = () => id !== run;  // Reset ya da Replay yarıda keser
  $("#add").disabled = true;
  say("");
  try {
    const res = await analyze(text);
    if (stopped()) return;
    if (!res) return say("This copy only knows the example notes. Open DEMO.bat to write your own.", true);
    $("#note").value = "";
    paintSentence(res);
    const p = res.place, node = p.focus && byName.get(p.focus);
    await sleep(350);
    if (stopped()) return;
    document.querySelectorAll("#sentence .w").forEach((w) => { if (w.dataset.k) w.classList.add(w.dataset.k); });
    await sleep(750);
    if (stopped()) return;
    if (!node) {
      focus = null;
      setCards([]);
      $("#whole").hidden = true;
      fly(overview(), 800);
      return say("No known equipment in this note, so the map did not change.", true);
    }

    // Önce eski sayılar okunur, not oturuma sonra eklenir.
    focus = node;
    const before = seen(node), list = [{ group: "center", kind: "center", name: p.focus, from: before }];
    for (const [g, kind] of [["problems", "S"], ["work", "A"]]) {
      for (const [name, n] of p.groups[g]) list.push({ group: g, key: g, kind, name, from: total(g, p.focus, name, n) });
    }
    for (const g of ["part_of", "parts"]) {
      for (const [name, n] of p.groups[g]) {
        if (name !== p.focus && !list.some((c) => c.kind === "O" && c.name === name)) list.push({ group: "near", key: g, kind: "O", name, from: total(g, p.focus, name, n) });
      }
    }
    list.forEach((c) => { c.mine = c.hidden = c.group !== "center"; c.fresh = c.mine && !c.from; });
    setCards(list);
    $("#whole").hidden = false;
    await fly(closeUp(node), 1300);
    if (stopped()) return;

    const words = [...document.querySelectorAll("#sentence .w")].filter((w) => w.dataset.k);
    for (const c of cards.filter((x) => x.group !== "center")) {
      const same = words.filter((w) => w.dataset.k === c.kind), w = same.find((x) => alike(x.textContent, c.name)) || (same.length === 1 ? same[0] : null);
      if (w) launch(w, c);
    }
    await sleep(820);
    if (stopped()) return;

    session.notes += 1;
    plus(session.node, p.focus);
    for (const c of cards) {
      c.born = performance.now();
      c.hidden = false;
      c.el.classList.remove("hide");
      if (c.group === "center") continue;
      plus(session.count, `${c.key}|${p.focus}|${c.name}`);
      if (c.group === "near") {
        const other = nodeFor(c.name);
        plus(session.node, c.name);
        if (c.fresh) session.links.push({ a: node, b: other });
      }
    }
    const added = [];
    for (const a of cards.filter((c) => c.group === "problems")) {
      for (const b of cards.filter((c) => c.group === "work")) { const k = `${p.focus}|${a.name}|${b.name}`; plus(session.fix, k); added.push(k); }
    }
    draw();
    wake();
    await sleep(650);
    if (stopped()) return;
    cards.forEach((c) => showNumber(c, true));
    showCount();
    await sleep(350);
    if (stopped()) return;
    const problem = cards.filter((c) => c.group === "problems").map((c) => ({ name: c.name, before: c.from })).sort((a, b) => b.before - a.before)[0];
    say(verdict(p, problem, before, added));
  } finally {
    if (!stopped()) {
      busy = false;
      $("#add").disabled = false;
      draw();
      focusInput();
    }
  }
}
function showCount() {
  $("#count").textContent = fmt(map.notes + session.notes);
  $("#added").hidden = $("#reset").hidden = !session.notes;
  $("#added").textContent = `+${session.notes}`;
}
const focusInput = () => { if (matchMedia("(hover: hover)").matches) $("#note").focus({ preventScroll: true }); };

/* ---------- opening: 8,076 notes build the map ---------- */
const INTRO = 14000;
function play() {
  reset(true);
  if (FAST) return enter();
  document.body.dataset.mode = "play";
  cam = overview();
  intro = { start: performance.now(), notes: 0, next: 0 };
  wake();
}
function stepIntro(now) {
  if (!intro) return;
  const t = Math.max(0, Math.min(1, (now - intro.start) / INTRO));
  intro.notes = map.notes * (0.35 * t + 0.65 * t * t);  // yavaş başlar, hızlanır
  $("#count").textContent = fmt(intro.notes);
  while (intro.next < map.stream.length && map.stream[intro.next][2] <= intro.notes) {
    const [text, name] = map.stream[intro.next++], n = byName.get(name);
    particles.push({ text, n, born: now, lane: intro.next % 4, x: W * (0.18 + 0.64 * ((intro.next * 0.618) % 1)) });
  }
  if (t === 1) enter();
}
function drawParticles(now) {
  if (!particles.length) return;
  const life = 1500;
  particles = particles.filter((p) => now - p.born < life);
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  ctx.font = '500 18px "IBM Plex Mono", monospace';
  for (const p of particles) {
    const t = Math.max(0, (now - p.born) / life), e = ease(Math.max(0, (t - 0.3) / 0.7));
    const y0 = H - 46 - p.lane * 36, x = p.x + (p.n.sx - p.x) * e, y = y0 + (p.n.sy - y0) * e;
    ctx.globalAlpha = Math.max(0, Math.min(1, t * 6, (1 - t) * 4));
    ctx.strokeStyle = "rgba(250,250,248,.95)"; ctx.lineWidth = 6; ctx.strokeText(p.text, x, y);
    ctx.fillStyle = C.ink; ctx.fillText(p.text, x, y);
  }
}
function enter() {
  intro = null;
  particles = [];
  document.body.dataset.mode = "map";
  showCount();
  fly(overview(), 600);
  focusInput();
}
function reset(quiet = false) {
  run++;
  busy = false;
  flight = null;
  $("#add").disabled = false;
  document.querySelectorAll(".fly").forEach((e) => e.remove());
  for (const n of session.created) { nodes.splice(nodes.indexOf(n), 1); byName.delete(n.name); }
  session = freshSession();
  focus = null;
  setCards([]);
  say("");
  $("#sentence").textContent = "";
  $("#whole").hidden = true;
  showCount();
  if (!quiet) fly(overview(), 900);
}

/* ---------- input ---------- */
function resize() {
  W = innerWidth;
  H = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  stretch();
  if (!flight) cam = focus ? closeUp(focus) : overview();
  draw();
}
function nodeAt(x, y) {
  let best = null, d = 14;
  for (const n of nodes) { const k = Math.hypot(n.sx - x, n.sy - y) - n.r; if (n.r && k < d) { d = k; best = n; } }
  return best;
}
function pointer() {
  let down = null;
  const idle = () => !busy && !intro && !flight && inMap();
  canvas.addEventListener("pointerdown", (e) => {
    if (!idle()) return;
    down = { x: e.clientX, y: e.clientY, cam: { ...cam }, moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (down) {
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (Math.hypot(dx, dy) > 5) down.moved = true;
      if (!down.moved || !idle()) return;
      canvas.classList.add("drag");
      cam = { ...cam, x: down.cam.x - dx / cam.k, y: down.cam.y - dy / cam.k };
      $("#whole").hidden = false;
      return draw();
    }
    const h = idle() && !focus ? nodeAt(e.clientX, e.clientY) : null;
    if (h !== hover) { hover = h; canvas.classList.toggle("hit", !!h); if (inMap()) draw(); }
  });
  const up = (e) => {
    const d = down;
    down = null;
    canvas.classList.remove("drag");
    if (e.type === "pointercancel" || !d || d.moved || !idle()) return;
    const n = focus ? null : nodeAt(e.clientX, e.clientY);
    canvas.classList.remove("hit");
    if (n) explore(n); else if (focus) leave();
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (!idle()) return;
    const base = overview().k, k = Math.max(base, Math.min(base * 8, cam.k * Math.exp(-e.deltaY * 0.0012)));
    const wx = (e.clientX - W / 2) / cam.k + cam.x, wy = (e.clientY - cam.my) / cam.k + cam.y;
    cam = { k, x: wx - (e.clientX - W / 2) / k, y: wy - (e.clientY - cam.my) / k, my: cam.my };
    $("#whole").hidden = false;
    draw();
  }, { passive: false });
}

async function findServer() {
  if (location.protocol === "file:") return;
  try { server = (await fetch("/api/status")).ok; } catch { server = false; }
}
async function main() {
  [map, graph, examples] = await Promise.all([getJSON("map.json"), getJSON("graph.json"), getJSON("examples.json").catch(() => ({})), findServer()]);
  nodes = map.nodes.map(([name, n, x, y, first]) => ({ name, n, x, y, first, r: 0 }));
  links = map.links.map(([a, b, w]) => [nodes[a], nodes[b], w]);
  byName = new Map(nodes.map((n) => [n.name, n]));
  $("#chips").innerHTML = CHIPS.filter((t) => server || examples[t]).map((t) => `<li><button type="button">${esc(t)}</button></li>`).join("");
  $("#chips").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) add(b.textContent); });
  $("#form").addEventListener("submit", (e) => { e.preventDefault(); add($("#note").value.trim()); });
  for (const id of ["#play", "#replay"]) $(id).addEventListener("click", play);
  for (const id of ["#skip", "#skip-start"]) $(id).addEventListener("click", enter);
  $("#reset").addEventListener("click", () => reset());
  $("#whole").addEventListener("click", leave);
  addEventListener("keydown", (e) => { if (e.key === "Escape") { if (intro) enter(); else if (inMap()) leave(); } });
  addEventListener("resize", resize);
  pointer();
  await document.fonts.ready;
  resize();
  document.body.dataset.ready = "1";
  if (params.has("skip")) enter();
}
main().catch((e) => { $("#start p").textContent = `Could not load the map data (${e.message}). Open the demo with DEMO.bat.`; });
