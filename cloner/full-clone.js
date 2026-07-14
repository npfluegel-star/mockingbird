#!/usr/bin/env node
// FULL CLONE — the end-to-end capstone. Fuses the READ surface + WRITE rules (via fuse-clone) into a
// deployable backend, then wires a UI on top so the result LOOKS, READS, and VALIDATES like the
// original: one server, one command. The UI is either (a) a real stitched frontend clone passed with
// --clone, or (b) a generic resource UI scaffolded from the recovered read shape + write rules
// (list table per resource + a create form whose fields/validation are the recovered ones). All
// read-only + IP-clean (never a valid write during recovery).
//
//   node cloner/full-clone.js --base <api> --paths /a,/b [--url <page>] [--api-submit] \
//        [--clone <stitched-frontend-dir>] --out <dir>

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { cacheKey, cacheDirFor, isFresh, copyDir, saveToCache } from "./lib/cache.js";
import { themeFor } from "./lib/theme.js";
import { generateDemoScript } from "./lib/demo-script.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const a = { out: null, clone: null, cache: false, prewarm: false, passthrough: [] };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--out") a.out = argv[++i];
    else if (k === "--clone") a.clone = argv[++i];
    else if (k === "--cache") a.cache = true;
    else if (k === "--prewarm") { a.cache = true; a.prewarm = true; }
    else a.passthrough.push(k, ...(k.startsWith("--") && argv[i + 1] && !argv[i + 1].startsWith("--") ? [argv[++i]] : []));
  }
  return a;
}

// ---- generic CRUD UI scaffolded from the compiled rules (list + create/edit/delete per resource,
// FK fields as dropdowns of the parent's records) -----------------------------------------------
const INPUT_TYPE = (f) => (f.format === "email" ? "email" : f.format === "url" ? "url" : String(f.type).startsWith("number") ? "number" : "text");
export function scaffoldUI(rules, theme) {
  theme = theme || { title: "Mockingbird clone", primary: "#4f46e5", header: "#111827", accent: "#4f46e5" };
  const resList = rules.resources || [];
  const tableToPath = Object.fromEntries(resList.map((r) => [r.name, r.path]));
  const labelOf = (r) => (r.fields.find((f) => /^(name|title|label|slug|login|username)$/i.test(f.name)) || {}).name || r.primaryKey || "id";
  const tableToLabel = Object.fromEntries(resList.map((r) => [r.name, labelOf(r)]));
  const resources = resList.map((r) => ({
    name: r.name, path: r.path,
    label: labelOf(r),
    fields: r.fields.filter((f) => !f.server && !f.computed).map((f) => ({
      name: f.name, type: INPUT_TYPE(f), required: !!f.required, enum: f.enum || null, writeOnly: !!f.writeOnly,
      fk: f.foreignKey ? { path: tableToPath[f.foreignKey.resource] || null, label: tableToLabel[f.foreignKey.resource] || "id", res: f.foreignKey.resource } : null,
    })),
  }));
  const title = theme.title;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>
:root{--bd:#e5e7eb;--mut:#6b7280;--pri:${theme.primary};--acc:${theme.accent}}*{box-sizing:border-box}
body{font:14px/1.5 system-ui,sans-serif;margin:0;color:#111;background:#f8fafc}
header{background:${theme.header};color:#fff;padding:.8rem 1.2rem;display:flex;align-items:center;gap:.6rem}
header b{font-size:15px}header span{color:#cbd5e1;font-size:12px}
.tools{display:flex;gap:.5rem;align-items:center;margin:.2rem 0 .6rem}.tools input{padding:.4rem .6rem;border:1px solid var(--bd);border-radius:6px;min-width:220px}.pg{display:flex;gap:.4rem;align-items:center;margin:.5rem 0;font-size:12px;color:var(--mut)}a.fk{color:var(--pri);cursor:pointer;text-decoration:underline}
.layout{display:flex;min-height:calc(100vh - 48px)}
nav{width:210px;background:#fff;border-right:1px solid var(--bd);padding:.6rem}
nav a{display:block;padding:.4rem .6rem;border-radius:6px;color:#374151;text-decoration:none;cursor:pointer;font-size:13px}
nav a.active{background:var(--pri);color:#fff}nav a:hover:not(.active){background:#f3f4f6}
main{flex:1;padding:1.2rem 1.6rem;max-width:1000px}
h2{margin:.2rem 0 1rem;text-transform:capitalize}
table{border-collapse:collapse;width:100%;background:#fff;border:1px solid var(--bd);border-radius:8px;overflow:hidden;font-size:12px}
th,td{padding:.45rem .6rem;text-align:left;border-bottom:1px solid var(--bd)}th{background:#f9fafb;color:var(--mut);font-weight:600}
tr:last-child td{border-bottom:0}.acts button{margin-right:.3rem}
.card{background:#fff;border:1px solid var(--bd);border-radius:8px;padding:1rem;margin-top:1rem;max-width:440px}
.card h3{margin:.1rem 0 .6rem;font-size:13px;color:var(--mut)}
form{display:grid;gap:.55rem}label{font-size:12px;color:#374151;display:grid;gap:.2rem}label b{font-weight:500}
input,select{padding:.45rem;border:1px solid var(--bd);border-radius:6px;font:inherit}
.row{display:flex;gap:.5rem;align-items:center}
button{padding:.45rem .9rem;border:0;border-radius:6px;background:var(--pri);color:#fff;cursor:pointer;font:inherit}
button.ghost{background:#f3f4f6;color:#374151}button.danger{background:#fee2e2;color:#b91c1c}
.msg{font-size:12px;margin-top:.2rem}.msg.err{color:#b91c1c}.msg.ok{color:#059669}.mut{color:var(--mut);font-size:12px}
</style></head><body>
<header><b>${title}</b><span id="sub"></span><span style="margin-left:auto;font-size:11px;color:#94a3b8">recovered read-only · IP-clean</span></header>
<div class="layout"><nav id="nav"></nav><main id="main">loading…</main></div>
<script>window.__RESOURCES__=${JSON.stringify(resources)}</script>
<script src="/app.js"></script></body></html>`;
  const appjs = `// generic CRUD UI — reads from the recovered backend, writes enforced by its recovered rules
const RES = window.__RESOURCES__;
const nav = document.getElementById('nav'), main = document.getElementById('main');
document.getElementById('sub').textContent = RES.length + ' resources recovered';
let active = RES[0], editId = null, fkCache = {}, page = 0, q = '', currentAll = [];
const PAGE = 10;
const byName = Object.fromEntries(RES.map(r=>[r.name,r]));
const wrap = (b) => (Array.isArray(b) ? b : b && typeof b === 'object' ? (Object.values(b).find(Array.isArray) || []) : []);
const cell = (v) => v==null ? '' : (typeof v==='object' ? JSON.stringify(v) : String(v));
const goto = (res) => { active=res; editId=null; page=0; q=''; render(); };

nav.innerHTML = RES.map((r,i)=>'<a data-i="'+i+'">'+r.name+'</a>').join('');
nav.addEventListener('click', e => { const a=e.target.closest('a'); if(!a) return; goto(RES[+a.dataset.i]); });

async function fkOptions(fk){ if(!fk||!fk.path) return []; if(fkCache[fk.path]) return fkCache[fk.path];
  try{ const rows = wrap(await (await fetch(fk.path)).json()); return fkCache[fk.path] = rows.slice(0,50).map(x=>({v:x.id, t:(x[fk.label]!=null?x[fk.label]:x.id)+''})); }catch(_){ return []; } }

function renderList(){
  const r = active, list = document.getElementById('list'); if(!list) return;
  const rows = q ? currentAll.filter(row=>JSON.stringify(row).toLowerCase().includes(q.toLowerCase())) : currentAll;
  const fkByField = Object.fromEntries(r.fields.filter(f=>f.fk).map(f=>[f.name,f.fk]));
  const pages = Math.max(1, Math.ceil(rows.length/PAGE)); page = Math.min(Math.max(0,page), pages-1);
  const shown = rows.slice(page*PAGE, page*PAGE+PAGE);
  const tools = '<div class=tools><input id=search placeholder="search '+r.name+'…" value="'+q.replace(/"/g,'&quot;')+'"><span class=mut>'+rows.length+' of '+currentAll.length+'</span></div>';
  if(shown.length){ const cols = Object.keys(currentAll[0]).slice(0,7);
    list.className='';
    list.innerHTML = tools + '<table><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'<th></th></tr></thead><tbody>'+
      shown.map(row=>'<tr>'+cols.map(c=> fkByField[c] ? '<td><a class=fk data-fk="'+fkByField[c].res+'">'+cell(row[c])+'</a></td>' : '<td>'+cell(row[c]).slice(0,40)+'</td>').join('')+
        '<td class=acts><button class=ghost data-edit="'+row.id+'">Edit</button><button class=danger data-del="'+row.id+'">Delete</button></td></tr>').join('')+'</tbody></table>'+
      '<div class=pg><button class=ghost id=prev'+(page<=0?' disabled':'')+'>‹ Prev</button><span>page '+(page+1)+' / '+pages+'</span><button class=ghost id=next'+(page>=pages-1?' disabled':'')+'>Next ›</button></div>';
    const s=document.getElementById('search'); s.oninput=()=>{ q=s.value; page=0; renderList(); s.focus(); };
    const prev=document.getElementById('prev'), next=document.getElementById('next');
    if(prev) prev.onclick=()=>{ page--; renderList(); }; if(next) next.onclick=()=>{ page++; renderList(); };
    list.querySelectorAll('[data-fk]').forEach(el=>el.onclick=()=>{ const t=byName[el.dataset.fk]; if(t) goto(t); });
    list.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{ editId=b.dataset.edit; render(); });
    list.querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{ await fetch(r.path+'/'+b.dataset.del,{method:'DELETE'}); fkCache={}; render(); });
  } else { list.innerHTML = tools + '<div class=mut>no records'+(q?' matching "'+q+'"':' yet — create one below')+'</div>';
    const s=document.getElementById('search'); if(s) s.oninput=()=>{ q=s.value; page=0; renderList(); s.focus(); }; }
}

async function render(){
  [...nav.children].forEach((a,i)=>a.classList.toggle('active', RES[i]===active));
  const r = active; main.innerHTML = '<h2>'+r.name+'</h2><div id=list class=mut>loading…</div><div id=formcard></div>';
  try{ currentAll = wrap(await (await fetch(r.path)).json()); }catch(_){ currentAll=[]; }
  renderList();
  const editing = editId!=null ? currentAll.find(x=>String(x.id)===String(editId)) : null;
  // form
  const opts = {}; for(const f of r.fields) if(f.fk) opts[f.name] = await fkOptions(f.fk);
  const card = document.getElementById('formcard');
  card.innerHTML = '<div class=card><h3>'+(editing?'Edit '+r.name+' #'+editId:'Create '+r.name)+'</h3><form novalidate>'+
    r.fields.map(f=>{ const val = editing&&editing[f.name]!=null?String(editing[f.name]):'';
      let ctrl;
      if(f.fk) ctrl = '<select name="'+f.name+'"><option value="">— select '+f.name+' —</option>'+opts[f.name].map(o=>'<option value="'+o.v+'"'+(val==o.v?' selected':'')+'>'+o.t+'</option>').join('')+'</select>';
      else if(f.enum) ctrl = '<select name="'+f.name+'"><option value=""></option>'+f.enum.map(o=>'<option'+(val==o?' selected':'')+'>'+o+'</option>').join('')+'</select>';
      else ctrl = '<input name="'+f.name+'" type="'+f.type+'" value="'+val.replace(/"/g,'&quot;')+'">';
      return '<label><b>'+f.name+(f.required?' *':'')+(f.fk?' → '+(f.fk.path||''):'')+(f.writeOnly?' (write-only)':'')+'</b>'+ctrl+'</label>'; }).join('')+
    '<div class=row><button>'+(editing?'Save':'Create')+'</button>'+(editing?'<button type=button class=ghost id=cancel>Cancel</button>':'')+'<span class=msg></span></div></form></div>';
  const form = card.querySelector('form');
  form.addEventListener('submit', async e=>{ e.preventDefault();
    const body={}; new FormData(form).forEach((v,k)=>{ if(v!=='') body[k]=v; });
    const res = await fetch(r.path+(editing?'/'+editId:''), {method:editing?'PUT':'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)});
    const msg = form.querySelector('.msg');
    if(res.ok){ editId=null; fkCache={}; render(); }
    else { const j=await res.json().catch(()=>({})); const errs=j.errors||j.error||j; msg.className='msg err'; msg.textContent=res.status+': '+(typeof errs==='object'?Object.entries(errs).map(([k,v])=>k+' '+v).join('; '):errs); }
  });
  const cancel = document.getElementById('cancel'); if(cancel) cancel.onclick=()=>{ editId=null; render(); };
}
render();`;
  return { html, appjs };
}

// ---- combined server: static UI + the fused backend at /api/* (one process, one port) ----------
const FULL_SERVER = `#!/usr/bin/env node
// Full clone: serves the UI + the rule-enforcing backend in ONE process.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./clone-api/backend-runtime.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const schemaSql = fs.readFileSync(path.join(dir, "clone-api", "schema.sql"), "utf8");
const rules = JSON.parse(fs.readFileSync(path.join(dir, "clone-api", "rules.json"), "utf8"));
rules.__schemaSql = schemaSql;
// PERSISTENT by default (a file in the clone dir) so a demo's data survives restarts; seed only when
// uninitialised. Set MOCKINGBIRD_DB=:memory: for an ephemeral run, or POST /__reset to reseed.
const dbPath = process.env.MOCKINGBIRD_DB || path.join(dir, "data.db");
const db = new DatabaseSync(dbPath);
const initialised = dbPath !== ":memory:" && db.prepare("SELECT name FROM sqlite_master WHERE type='table' LIMIT 1").get();
if (!initialised) db.exec(schemaSql);
const api = createApp(db, rules);

const UI = path.join(dir, "ui");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json" };
const API_PREFIXES = ${JSON.stringify([])}; // resource paths (filled below)

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (rules.resources.some((r) => url.pathname === r.path || url.pathname.startsWith(r.path + "/")) || url.pathname === "/__reset") return api(req, res);
  let f = path.normalize(path.join(UI, url.pathname === "/" ? "index.html" : url.pathname));
  if (!f.startsWith(UI)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, buf) => { if (e) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("Not found"); } res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "text/plain" }); res.end(buf); });
});
const PORT = process.env.PORT || 4300;
server.listen(PORT, () => console.log("full clone (UI + enforcing backend) on http://localhost:" + PORT));
`;

async function main() {
  const a = parseArgs(process.argv);
  if (!a.out) { console.error("usage: full-clone.js --base <api> --paths /a,/b [--url <page>] [--api-submit] [--clone <dir>] [--cache|--prewarm] --out <dir>"); process.exit(2); }
  fs.mkdirSync(a.out, { recursive: true });

  // PRE-WARM CACHE: the "instant demo" path. If a fresh cached deployable exists for these exact args,
  // copy it into --out and skip the (slow) recovery entirely — the live command just boots.
  const key = a.cache ? cacheKey(a.passthrough) : null;
  if (a.cache && !a.prewarm && isFresh(cacheDirFor(key))) {
    copyDir(cacheDirFor(key), a.out);
    console.log(`⚡ from cache (${key}) — recovery skipped. node ${path.join(a.out, "server.js")} → http://localhost:4300`);
    return;
  }

  // 1) build the enforcing backend. With --paths → fuse the observed read surface + write rules
  // (fuse-clone). Without --paths (pure published-schema target) → deep-crack (schema → rules +
  // realistic seed from examples). Both write clone-api/ + clonespec/api-suite into --out.
  const engine = a.passthrough.includes("--paths") ? "fuse-clone.js" : "deep-crack.js";
  console.log(`[1/2] build enforcing backend (${engine === "fuse-clone.js" ? "read surface + write rules" : "published schema → rules + example seed"})`);
  execFileSync("node", [path.join(__dirname, engine), ...a.passthrough, "--out", a.out], { stdio: "inherit" });

  // 2) UI: a real stitched clone (--clone) OR a scaffold from the recovered rules
  console.log("\n[2/2] wire UI");
  const uiDir = path.join(a.out, "ui");
  fs.mkdirSync(uiDir, { recursive: true });
  if (a.clone && fs.existsSync(a.clone)) {
    for (const f of fs.readdirSync(a.clone)) fs.cpSync(path.join(a.clone, f), path.join(uiDir, f), { recursive: true });
    console.log(`  ✓ using stitched frontend clone: ${a.clone}`);
  } else {
    const rules = JSON.parse(fs.readFileSync(path.join(a.out, "clone-api", "rules.json"), "utf8"));
    let target = ""; try { target = JSON.parse(fs.readFileSync(path.join(a.out, "clonespec.json"), "utf8")).target || ""; } catch { /* none */ }
    const theme = themeFor(target);
    const { html, appjs } = scaffoldUI(rules, theme);
    fs.writeFileSync(path.join(uiDir, "index.html"), html);
    fs.writeFileSync(path.join(uiDir, "app.js"), appjs);
    console.log(`  ✓ scaffolded a UI (${theme.title}) for ${rules.resources.length} resource(s) from the recovered shape + rules`);
  }
  fs.writeFileSync(path.join(a.out, "server.js"), FULL_SERVER);
  // a rehearsable demo script from the recovered rules
  try {
    const rules = JSON.parse(fs.readFileSync(path.join(a.out, "clone-api", "rules.json"), "utf8"));
    let target = ""; try { target = JSON.parse(fs.readFileSync(path.join(a.out, "clonespec.json"), "utf8")).target || ""; } catch { /* none */ }
    fs.writeFileSync(path.join(a.out, "DEMO.md"), generateDemoScript(rules, { target, title: themeFor(target).title, port: 4300 }));
  } catch { /* skip */ }

  if (a.cache) { const dir = saveToCache(a.out, key); console.log(`  ✓ cached → ${dir} (future runs are instant with --cache)`); }
  if (a.prewarm) { console.log(`\nprewarmed ${key} — live run: full-clone <same args> --cache --out <dir> → instant`); return; }

  console.log(`\nfull-clone → ${a.out}`);
  console.log(`ONE deployable (UI + reads + enforced writes): node ${path.join(a.out, "server.js")}  → http://localhost:4300`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
