/* Harita sayfasını görünmez Chrome'da gerçek fare ve klavyeyle dener.
   Kullanım: python demo.py --no-open  (ayrı pencerede)  sonra  node tests/map_test.js [ekran-goruntusu-klasoru] */
const { BASE, assert, fs, path, wait, withChrome } = require("./harness");
const SHOTS = process.argv[2];
const HOSE = "hydraulic hose blown on loader, replaced";

withChrome(async ({ send, js, until, size, click }) => {
  const shot = async (name) => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, name + ".png"), Buffer.from((await send("Page.captureScreenshot")).data, "base64")); };
  const open = async (url) => { await send("Page.navigate", { url }); await until("document.body && document.body.dataset.ready === '1'", 15000, "page ready"); };
  const idle = () => until("!busy && !flight && !intro && document.body.dataset.mode === 'map'", 15000, "idle");
  const text = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).innerText`);
  const cards = () => js("cards.map((c) => ({ group: c.group, name: c.name, text: c.el.querySelector('small').innerText, hidden: c.el.classList.contains('hide') }))");
  const key = async (k, code) => { for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: code, ...(type === "keyDown" && k === "Enter" ? { text: "\r" } : {}) }); await wait(60); };
  const write = async (note) => { await click("#note"); await js("document.querySelector('#note').select()"); await send("Input.insertText", { text: note }); await key("Enter", 13); };
  const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, ...extra });
  const fits = async (label) => {
    const bad = await js(`(() => {
      const out = [], box = (e) => e.getBoundingClientRect(), vis = (e) => e.offsetParent !== null && getComputedStyle(e).visibility !== "hidden";
      if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight) out.push("page scrolls");
      const els = [...document.querySelectorAll(".card, header > *, nav > *, #sentence, #answer, #form, #chips button, #start h1, #start button")].filter(vis);
      for (const e of els) { const b = box(e); if (b.width && (b.left < -1 || b.top < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1)) out.push("outside: " + e.textContent.slice(0, 30)); }
      const over = (p, q) => { const a = box(p), b = box(q); return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1; };
      const c = [...document.querySelectorAll(".card")], fixed = [document.querySelector(".count"), document.querySelector("nav"), document.querySelector("#form"), document.querySelector("#answer"), document.querySelector("#sentence")].filter((e) => vis(e) && e.textContent.trim());
      c.forEach((p, i) => { c.slice(i + 1).forEach((q) => { if (over(p, q)) out.push("cards overlap: " + p.textContent + " / " + q.textContent); }); fixed.forEach((q) => { if (over(p, q)) out.push("card on " + (q.id || q.className || q.tagName) + ": " + p.textContent); }); });
      return out;
    })()`);
    assert.deepStrictEqual(bad, [], label);
  };

  // 1) açılış: Start -> sayaç artar, harita dolar, sonunda 8,076
  await size(1366, 768);
  await open(BASE);
  await fits("start screen");
  await shot("1-start");
  await click("#play");
  await wait(5000);
  const mid = await js("({ mode: document.body.dataset.mode, n: intro && intro.notes, shown: nodes.filter((x) => x.r > 0).length })");
  assert(mid.mode === "play" && mid.n > 300 && mid.n < 6000 && mid.shown > 50 && mid.shown < 733, "opening runs " + JSON.stringify(mid));
  await shot("2-opening");
  await until("document.body.dataset.mode === 'map'", 15000, "opening ends by itself");
  await idle();
  assert.match(await text("#count"), /^8,076$/);
  assert.strictEqual(await js("nodes.filter((x) => x.r > 0).length"), 733);
  await shot("3-map");

  // 2) animasyonlu ekleme (gerçek süre): kelimeler uçar, sayılar artar, cümle çıkar
  await until("fetch('/api/status').then((r) => r.json()).then((s) => s.silver)", 120000, "model ready");
  await write(HOSE);
  await wait(300);
  assert.strictEqual(await js("document.querySelector('#add').disabled"), true, "locked while running");
  await until("document.querySelectorAll('.fly').length >= 3", 5000, "words fly");
  await wait(380);
  await shot("4-words");
  await idle();
  await shot("5-answer");
  const hose = await cards();
  const find = (list, name) => list.find((c) => c.name === name) || {};
  assert.match(find(hose, "hydraulic hose").text, /40 → 41 notes/);
  assert.match(find(hose, "blown").text, /10 → 11 notes/);
  assert.match(find(hose, "replace").text, /17 → 18 notes/);
  assert.match(find(hose, "loader").text, /new/);
  assert(hose.every((c) => !c.hidden), "all cards visible");
  assert.match(await text("#answer"), /blown on hydraulic hose: seen 10 times before\. Most common work: replace\./);
  assert.match(await text("#count"), /^8,077$/);
  assert.match(await text("#added"), /^\+1$/);
  assert.strictEqual(await js("document.activeElement.id"), "note", "ready for the next note");
  await click("#whole");
  await idle();
  assert.strictEqual(await js("session.links.length"), 1);
  await shot("6-grown");

  // 3) ikinci kez aynı not: harita hatırlar
  await open(BASE + "?skip&fast");
  await write(HOSE); await idle();
  await write(HOSE); await idle();
  const again = await cards();
  assert.match(find(again, "blown").text, /11 → 12 notes/);
  assert.match(find(again, "loader").text, /1 → 2 notes/);
  assert.match(await text("#answer"), /seen 11 times before/);

  // 4) Reset her şeyi geri alır
  await click("#reset"); await idle();
  assert.deepStrictEqual(await js("[session.notes, session.links.length, nodes.length, cards.length, document.querySelector('#count').innerText, document.querySelector('#answer').innerText]"), [0, 0, 733, 0, "8,076", ""]);
  await write(HOSE); await idle();
  assert.match(find(await cards(), "blown").text, /10 → 11 notes/);
  await click("#reset"); await idle();

  // 5) hazır notlar, üç ekran boyutu; taşma ve üst üste binme yok
  for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 640], [1024, 768]]) {
    await size(w, h);
    await open(BASE + "?skip&fast");
    for (const note of await js("CHIPS")) {
      if (await js("getComputedStyle(document.querySelector('#chips')).display !== 'none'")) await js(`[...document.querySelectorAll('#chips button')].find((b) => b.textContent === ${JSON.stringify(note)}).click()`);
      else await write(note);
      await idle(); await wait(500);
      assert((await text("#answer")).length > 20, "answer for " + note);
      assert((await cards()).length >= 3, "cards for " + note);
      await fits(`${w}x${h} ${note}`);
    }
    if (w === 1920) await shot("7-wide");
    if (h === 640) await shot("8-small");
  }

  // 6) serbest notlar: boş, anlamsız, yeni arıza, HTML, noktalama
  await size(1366, 768);
  await open(BASE + "?skip&fast");
  await write("   "); await wait(150);
  assert.strictEqual(await js("session.notes"), 0, "empty note ignored");
  await write("the weather is nice today"); await idle();
  assert.strictEqual(await js("session.notes"), await js("focus ? 1 : 0"), "counter only moves when the map changes");
  await write("<img src=x onerror=alert(1)> pump leaking"); await idle();
  assert.strictEqual(await js("document.querySelectorAll('#sentence img, #answer img, .card img').length"), 0, "no HTML injection");
  await write("wheel bolts loose, tighten"); await idle();
  assert(!(await cards()).some((c) => !/[a-z0-9]/i.test(c.name)), "punctuation is never equipment");
  await write("conveyor belt torn, repair"); await idle();
  assert.match(await text("#answer"), /First note about torn on belt/);
  await fits("free text");

  // 7) Reset çalışma sırasında basılırsa yarım kalan not iz bırakmaz
  await open(BASE + "?skip");
  await idle();
  await write(HOSE); await idle();
  await write("engine overheating, investigate"); await wait(1500);
  await click("#reset"); await wait(4500); await idle();
  assert.deepStrictEqual(await js("[session.notes, cards.length, document.querySelectorAll('.fly').length, busy]"), [0, 0, 0, false], "reset while running");

  // 8) haritayı gezmek: ekipmana tıkla, boşluğa tıkla, yakınlaştır, sürükle, Escape
  await open(BASE + "?skip&fast");
  const at = await js("(() => { const n = byName.get('engine'); return { x: n.sx, y: n.sy }; })()");
  await mouse("mouseMoved", at.x, at.y);
  for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, at.x, at.y, { button: "left", clickCount: 1 });
  await idle(); await wait(400);
  assert.match(await text("#answer"), /^engine: 283 notes\. Most common problem: leak\. Most common work: repair\./);
  await fits("explore");
  await shot("9-explore");
  await key("Escape", 27); await idle();
  assert.strictEqual(await js("focus === null && cards.length === 0"), true, "escape returns");
  const k0 = await js("cam.k");
  await mouse("mouseWheel", 700, 350, { deltaX: 0, deltaY: -600 }); await wait(150);
  const zoom = await js("({ k: cam.k, x: cam.x })");
  assert(zoom.k > k0 * 1.5, "wheel zooms");
  await mouse("mousePressed", 700, 350, { button: "left", clickCount: 1 });
  await mouse("mouseMoved", 600, 350, { button: "left", buttons: 1 });
  await mouse("mouseReleased", 600, 350, { button: "left", clickCount: 1 });
  assert((await js("cam.x")) > zoom.x, "drag pans");
  await click("#whole"); await idle();
  assert(Math.abs((await js("cam.k")) - k0) < 1e-6, "whole map resets the view");

  // 9) Details'e gidiş dönüş
  await click("header a");
  await until("location.pathname.endsWith('details.html') && document.querySelectorAll('#results-table tbody tr').length === 4", 15000, "details page");
  await click(".brand");
  await until("document.body.dataset.ready === '1' && !!document.querySelector('#play')", 15000, "back to map");

  // 10) telefon genişliği
  await size(390, 800);
  await open(BASE + "?skip&fast");
  await write(HOSE); await idle(); await wait(400);
  assert.strictEqual(await js("document.documentElement.scrollWidth <= innerWidth"), true, "no sideways scroll on a phone");

  // 11) Python'suz kopya: dosyaya çift tıklama
  await size(1366, 768);
  await open("file:///" + path.resolve(__dirname, "../web/index.html").split(path.sep).join("/") + "?skip&fast");
  await write(HOSE); await idle();
  assert.match(await text("#answer"), /seen 10 times before/);
  await write("my own note about a pump"); await idle();
  assert.match(await text("#answer"), /only knows the example notes/);
  assert.strictEqual(await js("session.notes"), 1);
  console.log("map test OK");
}).catch((e) => { console.error(e.message || e); process.exit(1); });
