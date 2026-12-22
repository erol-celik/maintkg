/* Details sayfasını görünmez Chrome'da gerçek tıklamayla dener.
   Kullanım: python demo.py --no-open  (ayrı pencerede)  sonra  node tests/browser_test.js [ekran-goruntusu-klasoru]
   Konsol hatası, dış adrese istek ya da yatay taşma varsa test başarısız olur. */
const { BASE, assert, fs, path, wait, withChrome } = require("./harness");
const SHOTS = process.argv[2];

withChrome(async ({ send, js, until, size, click }) => {
    const shot = async (name) => {
      if (!SHOTS) return;
      const { contentSize } = await send("Page.getLayoutMetrics");
      const data = (await send("Page.captureScreenshot", { captureBeyondViewport: true, clip: { x: 0, y: 0, width: contentSize.width, height: contentSize.height, scale: 1 } })).data;
      fs.writeFileSync(path.join(SHOTS, name + ".png"), Buffer.from(data, "base64"));
    };
    const fits = async (label) => {
      const bad = await js(`(() => {
        const out = [], d = document.documentElement;
        if (d.scrollWidth > innerWidth + 1) out.push("page scrolls sideways");
        for (const e of document.querySelectorAll("button, dd, .card, .kpis div, .facts div, .bars li")) {
          if (e.offsetParent && e.clientWidth && e.scrollWidth > e.clientWidth + 1 && !e.querySelector(".scroll, .ann-host")) out.push("overflow " + (e.id || e.className || e.tagName) + " " + e.textContent.slice(0, 30));
        }
        for (const s of document.querySelectorAll(".ego svg")) { const vb = s.viewBox.baseVal; for (const g of s.querySelectorAll(".node")) { const b = g.getBBox(), m = g.transform.baseVal.consolidate().matrix; if (m.e < -1 || m.f < -1 || m.e + b.width > vb.width + 1 || m.f + b.height > vb.height + 1) out.push("ego node outside " + g.textContent); } }
        return out;
      })()`);
      assert.deepStrictEqual(bad, [], label);
    };

    for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 640]]) {
      await size(w, h);
      await send("Page.navigate", { url: BASE + "details.html" });
      await until("document.querySelectorAll('#kpis div').length === 4 && document.querySelector('#ego svg') && document.querySelector('#example svg')", 15000, "page render");
      await wait(400);
      const s = await js(`({
        kpis: document.querySelectorAll('#kpis div').length,
        rows: document.querySelectorAll('#results-table tbody tr').length,
        charts: ['#chart-entities', '#chart-relations', '#chart-f1', '#chart-curve', '#chart-errors'].every(q => document.querySelector(q + ' svg')),
        matrix: document.querySelectorAll('#type-matrix tbody tr').length,
        chips: document.querySelectorAll('#top-objects button').length,
        arcs: document.querySelectorAll('#example svg path').length,
        takeaways: document.querySelectorAll('#takeaways div').length,
      })`);
      assert.strictEqual(s.kpis, 4); assert(s.rows >= 4, "results rows " + s.rows); assert(s.charts, "charts");
      assert.strictEqual(s.matrix, 5); assert(s.chips >= 10); assert(s.arcs >= 3, "example arcs"); assert.strictEqual(s.takeaways, 3);
      await fits(`layout ${w}x${h}`);
      if (w === 1920) await shot("01-full-1920");
    }

    // example cycling
    const before = await js("document.querySelector('#example').innerText");
    await click("#next-example");
    assert.notStrictEqual(await js("document.querySelector('#example').innerText"), before, "next example");

    // graph: chip click, node click, search
    await click('#top-objects button[data-o="engine"]');
    assert.match(await js("document.querySelector('#ego-title').textContent"), /^engine/);
    assert.strictEqual(await js(`document.querySelector('#top-objects button[data-o="engine"]').getAttribute('aria-pressed')`), "true");
    const linked = await js("(() => { const n = document.querySelector('#ego .node.link'); return n ? n.getAttribute('aria-label').replace('Show ', '') : null; })()");
    if (linked) { await click("#ego .node.link"); assert.match(await js("document.querySelector('#ego-title').textContent"), new RegExp("^" + linked)); }
    await js("(() => { const i = document.querySelector('#object-search'); i.value = 'pump'; i.dispatchEvent(new Event('change')); })()");
    assert.match(await js("document.querySelector('#ego-title').textContent"), /^pump/);
    await fits("graph");

    // try: example chip -> four steps
    await until("fetch('/api/status').then(r => r.json()).then(s => s.silver)", 120000, "silver model ready");
    assert(await js("document.querySelectorAll('#try-examples button').length") >= 6, "example chips");
    await click("#try-examples button");
    await until("document.querySelectorAll('#try-out .step').length === 4 && document.querySelector('#try-ego svg')", 10000, "try steps");
    const t = await js(`({ triples: document.querySelectorAll('#try-triples li').length, mine: document.querySelectorAll('#try-ego .node.mine').length,
      history: document.querySelector('#try-history').innerText, similar: document.querySelectorAll('#try-similar li').length,
      main: document.querySelector('#try-out .step-head .muted').textContent })`);
    assert(t.triples >= 2 && t.mine >= 2 && t.similar >= 3, JSON.stringify(t));
    assert.match(t.history, /reported in \d+ records/);
    assert.match(t.main, /silver/);
    await fits("try example");

    // try: own text, then compare all methods (LLM included when running)
    await js("document.querySelector('#try-input').value = ''");
    await click("#try-input");
    await send("Input.insertText", { text: "engine oil leak, replaced gasket" });
    await click('#try-form button[type=submit]');
    await until("document.querySelector('#try-input').value === 'engine oil leak, replaced gasket' && document.querySelectorAll('#try-out .step').length === 4 && document.querySelector('#try-triples li')", 10000, "own text");
    await click("#try-compare summary");
    await until("document.querySelectorAll('#compare-out .out-row').length === 4 && !document.querySelector('#compare-out .loading')", 90000, "compare");
    const free = await js("[...document.querySelectorAll('#compare-out .out-row')].map(r => r.querySelectorAll('.ann svg').length)");
    const llm = await js("document.querySelector('#status').className");
    assert(free[0] && free[1] && free[2], "classic methods drew output: " + free);
    if (llm.includes("ok")) assert(free[3], "LLM output drawn");
    await fits("compare");

    // a test record: compare shows the expert annotation and scores
    await js("document.querySelector('#try-input').value = 'repair cracked baffle in hydraulic tank'");
    await click('#try-form button[type=submit]');
    await until("document.querySelector('#try-compare summary')?.textContent.includes('expert')", 10000, "test record");
    await click("#try-compare summary");
    await until("document.querySelectorAll('#compare-out .out-row.gold').length === 1 && !document.querySelector('#compare-out .loading')", 90000, "gold compare");
    assert(await js("document.querySelectorAll('#compare-out .score b').length >= 8"), "scores");
    await size(1366, 768);
    await wait(300);
    await shot("02-full-1366");

    if (SHOTS) {  // sunum için bölüm görüntüleri (2x)
      await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 900, deviceScaleFactor: 2, mobile: false });
      await wait(400);
      const el = async (sel, name) => {
        const r = await js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.x + scrollX, y: b.y + scrollY, w: b.width, h: b.height }; })()`);
        const data = (await send("Page.captureScreenshot", { captureBeyondViewport: true, clip: { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 12), width: r.w + 32, height: r.h + 24, scale: 1 } })).data;
        fs.writeFileSync(path.join(SHOTS, name + ".png"), Buffer.from(data, "base64"));
      };
      await js("document.querySelector('.bar').style.position = 'static'");
      if (!(await js("document.querySelector('#try-compare').open"))) await click("#try-compare summary");  // yeniden boyutlanınca sonuç yeniden çizilir
      await until("document.querySelectorAll('#compare-out .out-row.gold').length === 1 && !document.querySelector('#compare-out .loading')", 90000, "gold compare (shot)");
      await wait(300);
      await el("#compare-out", "el-compare");
      await click('#top-objects button[data-o="hose"]');
      await el(".example-card", "el-example");
      await el("#graph .ego", "el-ego");
      await js("document.querySelector('#try-input').value = 'hydraulic hose blown on loader, replaced'");
      await click('#try-form button[type=submit]');
      await until("document.querySelector('#try-triples li') && document.querySelector('#try-input').value.startsWith('hydraulic')", 10000, "showcase try");
      await wait(400);
    }

    // offline copy: double-clicked index.html (file://), examples still work
    await size(1366, 768);
    await send("Page.navigate", { url: "file:///" + path.resolve(__dirname, "../web/details.html").replace(/\\/g, "/") });
    await until("document.querySelectorAll('#kpis div').length === 4 && document.querySelector('#try-examples button')", 15000, "file:// render");
    assert.match(await js("document.querySelector('#status').innerText"), /Static/);
    await click("#try-examples button");
    await until("document.querySelectorAll('#try-out .step').length === 4 && document.querySelector('#try-ego svg')", 5000, "file:// example");
    await click("#try-compare summary");
    await until("document.querySelectorAll('#compare-out .out-row').length === 4", 5000, "file:// compare");
    await fits("file://");
    console.log("browser test OK", llm.includes("ok") ? "(with local model)" : "(local model offline)");
}).catch((e) => { console.error(e.message || e); process.exit(1); });
