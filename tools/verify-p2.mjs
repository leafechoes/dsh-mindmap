import { puppeteer, browserPath } from './browser.mjs'
import { readFileSync, mkdirSync } from "node:fs";
const ORIGIN = process.env.DSH_ORIGIN || "http://127.0.0.1:" + (process.env.DSH_PORT || "59084");
const H = { "content-type": "application/json", "x-mindmap": "1" };
const post = async (p, body) => (await fetch(ORIGIN + p, {method:"POST", headers:H, body: JSON.stringify(body)})).json();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const created = await post("/dsh-mindmap/api/map/create", {title:"P2 端到端：光合与呼吸"});
const id = created.id;
console.log("map", id);
for (const f of ["光合作用笔记.md","光合作用.docx","细胞呼吸.pptx","photosynthesis.png"]) {
  const data = readFileSync("tools/fixtures/"+f).toString("base64");
  const res = await post("/dsh-mindmap/api/material/import", {id, name:f, data});
  console.log("import", f, res.material ? res.material.kind + "/" + res.material.chars : JSON.stringify(res).slice(0,160));
}
const started = await post("/dsh-mindmap/api/agent/run", {id, instruction:"用表格对比光合作用与细胞呼吸"});
console.log("run", started.runId || JSON.stringify(started));
const t0 = Date.now(); let last = 0;
while (Date.now() - t0 < 300000) {
  await sleep(2000);
  const st = await (await fetch(ORIGIN + "/dsh-mindmap/api/agent/status?id=" + id)).json();
  const run = st.run; if (!run) continue;
  if (run.logs.length > last) { for (const l of run.logs.slice(last)) console.log("  ·", l.message); last = run.logs.length; }
  if (run.done) { console.log("DONE", run.phase, "cards", run.cards, "edges", run.edges, "err", run.error || ""); break; }
}
const doc = (await (await fetch(ORIGIN + "/dsh-mindmap/api/map/read?id=" + id)).json()).doc;
console.log("cards", doc.cards.length, "edges", doc.edges.length, "types", JSON.stringify(doc.cards.map(c=>c.type)));
for (const c of doc.cards) console.log(" -", c.level, c.type, "|", String(c.text).split("\n")[0].slice(0,44));

// 截图
mkdirSync("tools/shots", {recursive:true});
const b = await puppeteer.launch({ executablePath:browserPath(), headless:"new", defaultViewport:{width:1500,height:940}, args:["--no-sandbox"] });
const p = await b.newPage();
p.on("pageerror", e => console.log("PAGEERROR", e.message));
await p.goto(ORIGIN + "/", {waitUntil:"domcontentloaded"});
await p.setContent('<!doctype html><html><head><meta charset=utf-8><style>html,body,#root{height:100%;margin:0;background:#0d0d0f}*{box-sizing:border-box}</style></head><body><div id="root"></div><script src="/dsh-mindmap/static/preview.js"></script></body></html>', {waitUntil:"networkidle0"});
await sleep(1500);
await p.evaluate((mid) => document.querySelector('[data-map-id="'+mid+'"]').click(), id);
await sleep(2200);
await p.screenshot({path:"tools/shots/p2-result.png"});
console.log("shot ok");
await b.close();
