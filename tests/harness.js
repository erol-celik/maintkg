/* Tarayıcı testlerinin ortak altyapısı: görünmez Chrome, gerçek tıklama, konsol/ağ denetimi. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const BASE = process.env.DEMO_URL || "http://127.0.0.1:8770/";
const CHROME = process.env.CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(fs.existsSync);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function withChrome(test) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "maintkg-"));
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
  let ws;
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await wait(100);
    await wait(200);
    const port = fs.readFileSync(portFile, "utf8").split("\n")[0];
    const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const pending = new Map(), problems = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p[1](new Error(m.error.message)) : p[0](m.result); return; }
      if (m.method === "Runtime.exceptionThrown") problems.push("error: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") problems.push("console: " + JSON.stringify(m.params.args.map((a) => a.value)));
      if (m.method === "Log.entryAdded" && m.params.entry.level === "error") problems.push("log: " + m.params.entry.text + " " + (m.params.entry.url || ""));
      if (m.method === "Network.requestWillBeSent" && !m.params.request.url.startsWith(BASE) && !/^(data|blob|about|file):/.test(m.params.request.url)) problems.push("external request: " + m.params.request.url);
    };
    const send = (method, params = {}) => new Promise((ok, no) => { pending.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
    const js = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(expression + "\n" + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    };
    const until = async (expr, ms = 10000, label = expr) => { for (let t = 0; t < ms; t += 100) { if (await js(expr)) return; await wait(100); } throw new Error("timeout: " + label + " :: " + await js("JSON.stringify({v: document.querySelector('#try-input')?.value, out: document.querySelector('#try-out')?.innerText.slice(0, 300)})")); };
    const size = (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    const click = async (sel) => {
      const p = await js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: "center", behavior: "instant" }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, ok: r.width > 0 && (e === hit || e.contains(hit)) }; })()`);
      assert(p.ok, sel + " is hidden or covered");
      for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
      await wait(120);
    };
    for (const d of ["Page", "Runtime", "Log", "Network"]) await send(d + ".enable");
    await test({ send, js, until, size, click });
    assert.deepStrictEqual(problems, [], "console / network problems");
  } finally {
    try { ws && ws.close(); } catch {}
    chrome.kill();
  }
}

module.exports = { BASE, assert, fs, path, wait, withChrome };
