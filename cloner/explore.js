#!/usr/bin/env node
// M5 auto-explorer. Crawl an app from a seed URL and emit a capture plan automatically
// (the same format capture.js consumes), so probe plans no longer have to be hand-written.
//
//   node explore.js --base http://localhost:4173 --out plans/fixture-auto.json
//        [--auth <storageState.json>] [--max-states 25] [--throttle 0]
//
// Read-mostly by design: it follows navigation and exercises filters, and submits forms
// ONLY with invalid data to surface validation (a 422, not a mutation). Successful
// create/update/delete are intentionally NOT performed here (that is the gated, isolated
// "safe mutation probes" work — see docs/limitations-plan.md).

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { settleContent, scrollToLoad } from "./lib/recorder.js";
import { loadRobots, UA } from "./lib/robots.js";
import { MIN_THROTTLE_MS, writeSafetyManifest, isOwnedHost } from "./lib/guardrails.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let scrollMode = false; // set from --scroll; trigger lazy/infinite-scroll loading on each visit

function parseArgs(argv) {
  const a = { base: "http://localhost:4173", out: path.join(__dirname, "plans", "auto.json"), auth: null, maxStates: 25, throttle: 0, allowMutations: false, allowDelete: false, seed: "/", clickNav: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--base") a.base = argv[++i];
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--auth") a.auth = argv[++i];
    else if (k === "--max-states") a.maxStates = Number(argv[++i]);
    else if (k === "--throttle") a.throttle = Number(argv[++i]);
    else if (k === "--allow-mutations") a.allowMutations = true;
    else if (k === "--allow-delete") {
      a.allowMutations = true;
      a.allowDelete = true;
    } else if (k === "--seed") a.seed = argv[++i];
    else if (k === "--click-nav") a.clickNav = true;
    else if (k === "--scroll") a.scroll = true;
  }
  return a;
}

// ---- in-page probes (serialized into the browser) ----

// A state's identity: route with ids collapsed + a hash of the DOM tag/class skeleton.
function pageStateInPage() {
  // route identity: the hash for SPA hash routing, else the pathname for history routing
  const hash = location.hash || "";
  const route = (hash ? hash.replace(/^#/, "") : location.pathname) || "/";
  // structural skeleton
  const parts = [];
  const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "META", "HEAD"]);
  (function walk(el) {
    if (SKIP.has(el.tagName)) return;
    const cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean).sort().join(".") : "";
    parts.push(el.tagName.toLowerCase() + (cls ? "." + cls : ""));
    for (const c of el.children) walk(c);
  })(document.body);
  let h = 5381;
  const skeleton = parts.join(">");
  for (let i = 0; i < skeleton.length; i++) h = ((h << 5) + h + skeleton.charCodeAt(i)) | 0;
  const structuralSig = (h >>> 0).toString(36);

  // discovery: all SAME-ORIGIN links (hash SPA routes AND history/path routes).
  // `nav` is the concrete thing to navigate to; `routeKey` is its route identity.
  const links = [...document.querySelectorAll("a[href]")]
    .map((a) => {
      try {
        const u = new URL(a.getAttribute("href"), location.href);
        if (u.origin !== location.origin) return null;
        // skip bare-fragment in-page anchors (#section, #carousel tabs) — not routes;
        // hash ROUTES ("#/...") and real path links are kept.
        if (u.hash && !u.hash.startsWith("#/") && u.pathname === location.pathname && u.search === location.search) return null;
        return { nav: u.pathname + u.search + u.hash, routeKey: u.hash ? u.hash.replace(/^#/, "") : u.pathname };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  const hasRows = !!document.querySelector("tbody tr");
  const firstRowId = (() => {
    const tr = document.querySelector("tbody tr[data-id]");
    return tr ? tr.getAttribute("data-id") : null;
  })();
  const selects = [...document.querySelectorAll("select")].map((s) => ({
    selector: cssPath(s),
    options: [...s.options].map((o) => o.value),
    value: s.value,
  }));
  const forms = [...document.querySelectorAll("form")].map((f) => ({
    selector: f.id ? "#" + f.id : "form",
    textInputs: [...f.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=submit]), textarea')].map((i) => cssPath(i)),
    emailInputs: [...f.querySelectorAll('input[type=email], input[name*=email], input[id*=email]')].map((i) => cssPath(i)),
    isLogin: !!f.querySelector("input[type=password]"), // login forms belong to login.js
    submit: (() => {
      const b = f.querySelector('button[type=submit], button:not([type]), input[type=submit]');
      return b ? cssPath(b) : null;
    })(),
  }));
  const hasPassword = !!document.querySelector("input[type=password]"); // logged-out signal
  // action buttons OUTSIDE forms (e.g. a detail-screen Delete button), with their text
  const actionButtons = [...document.querySelectorAll("button")]
    .filter((b) => !b.closest("form"))
    .map((b) => ({ selector: cssPath(b), text: (b.textContent || "").trim().toLowerCase() }));

  // click-nav candidates: likely-navigational elements that AREN'T standard hrefs (SPAs
  // that navigate via JS onclick / router). Sampled one-per-component-signature, with a
  // destructive denylist (esp. logout, to protect an auth session) and a hard cap.
  const DENY = /\b(logout|log\s?out|sign\s?out|signout|delete|remove|destroy|reset|deactivate)\b/i;
  const clsOf = (el) => (typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean) : []);
  const candSignature = (el) => {
    const c = clsOf(el).sort().join(".");
    const ch = el.firstElementChild;
    const chSig = ch ? ch.tagName.toLowerCase() + (clsOf(ch).length ? "." + clsOf(ch).sort().join(".") : "") : "";
    return el.tagName.toLowerCase() + (c ? "." + c : "") + ">" + chSig;
  };
  const candEls = [...document.querySelectorAll('a[href="#"], a:not([href]), a[href^="javascript:"], [role=link], [role=button], [onclick], button:not([type=submit])')]
    .filter((el) => !el.closest("form")) // form buttons are handled by the form probes
    .filter((el) => !DENY.test((el.textContent || "") + " " + (el.getAttribute("data-test") || "") + " " + (el.id || "")))
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  const candSeen = new Set();
  const clickCandidates = [];
  for (const el of candEls) {
    const sig = candSignature(el);
    if (candSeen.has(sig)) continue; // sample one per component signature
    candSeen.add(sig);
    clickCandidates.push({ selector: cssPath(el), signature: sig });
    if (clickCandidates.length >= 6) break; // cap per page (click-probes are expensive on live sites)
  }

  const stableSelector = ["[data-testid]", "table tbody tr", ".detail-grid", "form", ".card", "main"].find((s) => document.querySelector(s)) || "body";

  function cssPath(el) {
    if (el.id) return "#" + el.id;
    const cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean) : [];
    if (cls.length) return el.tagName.toLowerCase() + "." + cls.join(".");
    return el.tagName.toLowerCase();
  }

  return { route, structuralSig, links, hasRows, firstRowId, selects, forms, actionButtons, clickCandidates, hasPassword, stableSelector };
}

// ---- crawl ----

async function gotoPath(page, base, p) {
  const url = base.replace(/\/$/, "") + (p.startsWith("#") ? "/" + p : p);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
  await settleContent(page); // wait for async-loaded content (SPAs fetch after networkidle)
  if (scrollMode) await scrollToLoad(page); // trigger lazy/infinite-scroll loading
}

async function main() {
  const args = parseArgs(process.argv);
  scrollMode = !!args.scroll;
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1100, height: 900 },
    deviceScaleFactor: 1,
    ...(args.auth ? { storageState: args.auth } : {}),
  });

  // GUARDRAILS: honor robots.txt + a Crawl-delay-aware politeness floor when crawling a third party.
  const robots = await loadRobots(args.base, UA);
  const crawlThrottle = Math.max(args.throttle, robots.crawlDelay ? robots.crawlDelay * 1000 : 0, robots.present ? MIN_THROTTLE_MS : args.throttle);
  if (robots.present) console.log(`  guardrails: robots.txt honored${robots.crawlDelay ? ` (crawl-delay ${robots.crawlDelay}s)` : ""} | crawl throttle ${crawlThrottle}ms`);
  try {
    const host = new URL(args.base).host;
    const owned = isOwnedHost(host, { owned: args.allowMutations || args.allowDelete });
    writeSafetyManifest(path.dirname(args.out), { base: args.base, host, mode: owned ? "owned-deep" : "read-only-observation", robots, throttleMs: crawlThrottle, owned });
  } catch {}

  const seen = new Set(); // route TEMPLATE keys already captured
  let clickProbes = 0; // global click-probe budget (each is a live page load — keep bounded)
  const CLICK_BUDGET = 16;
  let selectProbes = 0; // cap select-interaction probes (avoid widget-select noise)
  const SELECT_BUDGET = 4;
  const seenStateSigs = new Set(); // structural sigs of non-URL states already captured (modals)
  const seenFormSigs = new Set(); // form sigs KNOWN to not surface validation (dedup search boxes)
  const probes = [];
  const transitions = [];
  const skipped = [];
  // seed at the (possibly post-login) landing path
  const seedRouteKey = args.seed.includes("#") ? args.seed.split("#")[1] : args.seed.split("?")[0];
  const queue = [{ path: args.seed, key: templateKey(seedRouteKey), from: "seed" }];

  // budget counts distinct SCREENS, not probes — interaction probes (selects/forms) must
  // not starve real route discovery (demoblaze: junk selects consumed the budget before
  // the product-detail route was ever visited).
  while (queue.length && seen.size < args.maxStates) {
    const item = queue.shift();
    // robots gate: skip any path the site disallows for automated agents
    const rp = (() => { try { return new URL(item.path, args.base).pathname; } catch { return item.path; } })();
    if (!robots.allow(rp)) { skipped.push({ path: item.path, reason: "disallowed by robots.txt" }); continue; }
    // fresh page per visit so each goto is a full load (avoids same-document hash races)
    const page = await context.newPage();
    let st;
    try {
      await gotoPath(page, args.base, item.path);
      if (crawlThrottle) await page.waitForTimeout(crawlThrottle);
      st = await page.evaluate(pageStateInPage);
    } catch (e) {
      skipped.push({ path: item.path, reason: "evaluate failed: " + e.message });
      await page.close();
      continue;
    } finally {
      // page closed after we extract state below (kept open until evaluate done)
    }
    // H1: stale/invalid auth session — if we expected to be logged in but landed on a
    // login form, fail loudly (seed) or skip (mid-crawl) rather than capturing junk.
    if (args.auth && st.hasPassword) {
      await page.close();
      if (item.from === "seed") {
        await context.close();
        await browser.close();
        console.error(`\n✗ session invalid: seeded ${item.path} but landed on a login form (route ${st.route}).`);
        console.error(`  The auth session is missing or expired — re-run login.js to refresh it, then retry.`);
        process.exit(2);
      }
      skipped.push({ path: item.path, reason: `landed on a login form (session may have dropped) — skipped` });
      continue;
    }

    // dedup by route TEMPLATE so instance pages (1000 book details, page-2..N) collapse
    const tkey = templateKey(st.route);
    if (seen.has(tkey)) {
      await page.close();
      continue;
    }
    seen.add(tkey);

    // emit a navigation probe for this distinct screen
    const id = routeId(tkey);
    probes.push({
      id,
      name: screenName(tkey),
      _discovery: { via: item.from },
      steps: [{ action: "goto", path: item.path }, { action: "waitForSelector", selector: st.stableSelector }],
    });
    if (item.from !== "seed") transitions.push({ from: item.from, to: id });

    // discover outgoing routes (hash SPA routes and history/path routes alike)
    recordSiblings(st.route);
    for (const link of st.links) recordSiblings(link.routeKey); // populate id-slot cardinality first
    for (const link of st.links) {
      const lk = templateKey(link.routeKey);
      if (!seen.has(lk) && !queuedKey(queue, lk)) queue.push({ path: link.nav, key: lk, from: id });
    }
    // list -> detail: discover the row-click route template (hash-routed apps)
    if (st.hasRows && st.firstRowId) {
      const nav = `/#/contact/${st.firstRowId}`;
      const lk = templateKey(`/contact/${st.firstRowId}`);
      if (!seen.has(lk) && !queuedKey(queue, lk)) queue.push({ path: nav, key: lk, from: id });
    }

    // click-driven navigation discovery (opt-in) — for SPAs that navigate via JS onclick
    // rather than href. Click each sampled candidate; if it lands on a new addressable
    // route, enqueue that route as a normal goto probe.
    if (args.clickNav) {
      for (const cand of st.clickCandidates) {
        if (clickProbes >= CLICK_BUDGET) break;
        clickProbes++;
        const r = await probeClick(browser, context, args.base, item.path, cand.selector, args.auth, st.structuralSig);
        if (r.navigated) {
          const lk = templateKey(r.routeKey);
          if (!seen.has(lk) && !queuedKey(queue, lk)) {
            queue.push({ path: r.navPath, key: lk, from: id });
            transitions.push({ from: id, to: routeId(lk), via: "click", trigger: cand.selector });
          }
        } else if (r.stateChanged && r.appeared && !seenStateSigs.has(r.sig)) {
          // non-URL state (a modal/dialog) — capture it as a replayable click-path probe
          seenStateSigs.add(r.sig);
          probes.push({
            id: `${id}--modal-${slug(r.appeared)}`,
            name: `${screenName(tkey)} — modal ${r.appeared}`,
            _discovery: { via: id, kind: "modal" },
            steps: [
              { action: "goto", path: item.path },
              { action: "click", selector: cand.selector },
              { action: "waitForSelector", selector: r.appeared },
            ],
          });
          transitions.push({ from: id, to: `${id}--modal`, via: "click-state", trigger: cand.selector });
        }
      }
    }

    // interaction: exercise a filter <select> (surfaces a filtered sub-state)
    for (const sel of st.selects) {
      const alt = sel.options.find((o) => o && o !== sel.value);
      if (!alt) continue;
      // skip non-app widget selects (style/color pickers) whose options are CSS values,
      // and cap total select probes so a junk widget can't flood the plan
      const cssish = sel.options.filter(
        (o) => /^#?[0-9a-f]{3,6}$/i.test(o) || /^[\d.]+(px|em|rem|%)?$/.test(o) || /,/.test(o) || /^(raised|inset|outset|groove|ridge|solid|dashed|dotted|none|monospace|serif|sans-serif|cursive|bold|italic|normal)/i.test(o)
      ).length;
      if (cssish >= Math.ceil(sel.options.length / 2)) continue;
      if (selectProbes >= SELECT_BUDGET) break;
      selectProbes++;
      probes.push({
        id: `${id}--select-${slug(alt)}`,
        name: `${screenName(tkey)} — ${sel.selector} = ${alt}`,
        _discovery: { via: id, kind: "select" },
        steps: [
          { action: "goto", path: item.path },
          { action: "waitForSelector", selector: sel.selector },
          { action: "select", selector: sel.selector, value: alt },
          { action: "waitForSelector", selector: st.stableSelector },
        ],
      });
    }

    // interaction: submit a form with INVALID data to surface server validation (no mutation)
    for (const form of st.forms) {
      if (!form.submit) continue;
      if (form.isLogin) continue; // login forms belong to login.js, not validation probes
      // skip a form we've ALREADY found doesn't surface validation (e.g. a site-wide
      // search box repeated on every page) — but keep probing distinct forms that DO
      // validate, even if structurally identical (e.g. new vs edit submit to POST vs PUT).
      const formSig = form.selector + "|" + form.textInputs.concat(form.emailInputs).sort().join(",");
      if (seenFormSigs.has(formSig)) continue;
      const steps = [
        { action: "goto", path: item.path },
        { action: "waitForSelector", selector: form.selector },
      ];
      for (const ti of form.textInputs) steps.push({ action: "fill", selector: ti, value: "" });
      for (const ei of form.emailInputs) steps.push({ action: "fill", selector: ei, value: "not-an-email" });
      steps.push({ action: "click", selector: form.submit });
      steps.push({ action: "waitForSelector", selector: "[data-error]:not(:empty), .error:not(:empty), [aria-invalid=true]" });
      // verify the probe actually reaches a validation state before committing it
      const ok = await tryProbe(context, args.base, steps);
      if (ok) probes.push({ id: `${id}--validation`, name: `${screenName(tkey)} — validation errors`, _discovery: { via: id, kind: "form-validation" }, steps });
      else {
        seenFormSigs.add(formSig); // remember it doesn't validate, so we don't re-attempt it per page
        skipped.push({ path: item.path, reason: `form ${form.selector} did not surface validation — won't re-probe it` });
      }
    }

    // safe MUTATION probes (opt-in). These create/update/delete, so they are tagged
    // mutates:true and run against a fresh, isolated target at capture/check time. Not
    // live-verified here (that would pollute the shared exploration server).
    if (args.allowMutations) {
      for (const form of st.forms) {
        if (!form.submit || form.isLogin) continue; // never auto-submit a login form as a mutation
        const isEdit = /(:id|\/\d+|edit)/.test(tkey);
        const emailSet = new Set(form.emailInputs);
        const fills = [];
        for (const ti of form.textInputs) {
          if (emailSet.has(ti)) continue;
          fills.push({ action: "fill", selector: ti, value: isEdit ? "Mockingbird Updated" : "Mockingbird Probe" });
        }
        for (const ei of form.emailInputs) fills.push({ action: "fill", selector: ei, value: "probe@example.com" });
        probes.push({
          id: `${id}--${isEdit ? "update" : "create"}`,
          name: `${screenName(tkey)} — ${isEdit ? "update (PUT)" : "create (POST)"}`,
          mutates: true,
          _discovery: { via: id, kind: isEdit ? "update" : "create" },
          steps: [
            { action: "goto", path: item.path },
            { action: "waitForSelector", selector: form.selector },
            ...fills,
            { action: "click", selector: form.submit },
            { action: "waitForSelector", selector: form.selector, state: "detached" }, // success navigates away
          ],
        });
      }
      // DELETE only behind the explicit extra gate; destructive-keyword match required.
      if (args.allowDelete) {
        const del = st.actionButtons.find((b) => /\b(delete|remove|destroy)\b/.test(b.text));
        if (del) {
          probes.push({
            id: `${id}--delete`,
            name: `${screenName(tkey)} — delete (DELETE)`,
            mutates: true,
            _discovery: { via: id, kind: "delete" },
            steps: [
              { action: "goto", path: item.path },
              { action: "waitForSelector", selector: del.selector },
              { action: "click", selector: del.selector },
              // wait for the LIST to actually render (not the detail page's always-present
              // <main>, which would let the snapshot race the post-delete navigation)
              { action: "waitForSelector", selector: "table tbody tr, .empty" },
            ],
          });
        }
      }
    }

    await page.close();
  }

  if (queue.length) skipped.push({ reason: `budget reached (max-states ${args.maxStates}); ${queue.length} paths left unexplored` });

  await context.close();
  await browser.close();

  const plan = {
    target: "auto-explored",
    baseURL: args.base.replace(/\/$/, ""),
    description: `Auto-generated by explore.js. ${probes.length} probes across ${seen.size} distinct screens.`,
    generatedBy: "explore.js",
    exploration: { screens: [...seen], transitions, skipped },
    probes: probes.map(({ _discovery, ...p }) => p),
  };
  await fs.mkdir(path.dirname(args.out), { recursive: true });
  await fs.writeFile(args.out, JSON.stringify(plan, null, 2));

  console.log(`Auto-explore: ${seen.size} screens, ${probes.length} probes -> ${args.out}`);
  for (const p of probes) console.log(`  • ${p.id}`);
  if (skipped.length) {
    console.log(`\nskipped / notes:`);
    for (const s of skipped) console.log(`  - ${s.reason}`);
  }
}

// Structural skeleton hash of the live DOM (tag + sorted classes), used to detect a
// non-URL state change (e.g. a modal opening) — mirrors the sig in pageStateInPage.
function structuralSigInPage() {
  const parts = [];
  const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "META", "HEAD"]);
  (function walk(el) {
    if (SKIP.has(el.tagName)) return;
    const cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean).sort().join(".") : "";
    parts.push(el.tagName.toLowerCase() + (cls ? "." + cls : ""));
    for (const c of el.children) walk(c);
  })(document.body);
  let h = 5381;
  const s = parts.join(">");
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// click-nav: navigate to `fromPath`, click `selector`, and report if it moved to a new
// same-origin URL (or opened a modal/dialog). Runs in its OWN throwaway context (seeded
// from the auth session) so a stray logout or state-changing click can't corrupt the crawl.
async function probeClick(browser, context, base, fromPath, selector, authPath, beforeSig) {
  // Isolate in a fresh auth-seeded context ONLY when a session must be protected from a
  // stray logout. Without auth, reuse the main context (a fresh page) — far cheaper on
  // live sites, which matters because click-probes are page loads.
  const ctx = authPath
    ? await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1, storageState: authPath })
    : context;
  const page = await ctx.newPage();
  try {
    await gotoPath(page, base, fromPath);
    const before = page.url();
    await page.click(selector, { timeout: 4000 }).catch(() => {});
    // real navigations change the URL near-instantly; a short wait avoids burning seconds
    // on modal/no-op clicks (×budget that was the demoblaze timeout).
    await page.waitForFunction((u) => location.href !== u, before, { timeout: 1200 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
    const after = page.url();
    if (after === before) {
      // no URL change — detect a non-URL STATE change (a modal/dialog opening)
      const appeared = await page
        .evaluate(() => {
          const m = document.querySelector('[role=dialog], .modal.show, .modal.in, .modal[style*="display: block"], .modal[style*="display:block"]');
          if (!m) return null;
          if (m.id) return "#" + m.id;
          return typeof m.className === "string" && m.className.trim() ? "." + m.className.split(/\s+/).filter(Boolean).join(".") : "[role=dialog]";
        })
        .catch(() => null);
      if (!appeared) return { navigated: false };
      const sig = await page.evaluate(structuralSigInPage).catch(() => null);
      if (sig && sig !== beforeSig) return { navigated: false, stateChanged: true, sig, appeared };
      return { navigated: false };
    }
    let u;
    try {
      u = new URL(after);
    } catch {
      return { navigated: false };
    }
    if (u.origin !== new URL(base).origin) return { navigated: false }; // left the origin
    // same path+query, only the fragment changed: a real route only if it's a hash ROUTE
    // ("#/..."); a bare fragment ("#carousel", "#section") is an in-page anchor/tab/carousel.
    const b = new URL(before);
    if (u.pathname === b.pathname && u.search === b.search && !(u.hash && u.hash.startsWith("#/"))) {
      return { navigated: false };
    }
    return { navigated: true, navPath: u.pathname + u.search + u.hash, routeKey: u.hash ? u.hash.replace(/^#/, "") : u.pathname };
  } finally {
    if (authPath) await ctx.close();
    else await page.close(); // reused main context — just drop the page
  }
}

// run a candidate probe in a throwaway page; true if its final waitForSelector resolves
async function tryProbe(context, base, steps) {
  const page = await context.newPage();
  try {
    for (const s of steps) {
      if (s.action === "goto") await gotoPath(page, base, s.path);
      else if (s.action === "click") await page.click(s.selector, { timeout: 4000 });
      else if (s.action === "fill") await page.fill(s.selector, s.value ?? "", { timeout: 4000 });
      else if (s.action === "select") await page.selectOption(s.selector, s.value, { timeout: 4000 });
      else if (s.action === "waitForSelector") await page.waitForSelector(s.selector, { timeout: 4000, state: s.state || "visible" });
    }
    return true;
  } catch {
    return false;
  } finally {
    await page.close();
  }
}

// ---- helpers ----
// Collapse a route to its TEMPLATE so instance pages map together. Two mechanisms:
//  (1) shape rules — numeric ids, `name_1234` / `foo-12.html` slugs, `page-N` pagination.
//  (2) frequency — if many discovered links differ ONLY at one path position (e.g.
//      /author/Albert-Einstein, /author/Jane-Austen, ...), that position is an id slot.
// (2) catches WORD-slug ids (no digits) that (1) can't. Works for hash and history routes.
const SIBLING_THRESHOLD = 3;
const siblings = new Map(); // wildcarded-path -> Set(distinct values seen at that position)
function normRoute(r) {
  r = r || "/";
  r = r.replace(/\/index\.html?$/i, "/"); // /foo/index.html and /index.html -> directory route
  if (r.length > 1) r = r.replace(/\/+$/, ""); // strip trailing slash so /x and /x/ unify
  return r || "/";
}
function recordSiblings(route) {
  const segs = normRoute(route).split("/");
  for (let i = 0; i < segs.length; i++) {
    if (!segs[i]) continue;
    const key = segs.map((s, j) => (j === i ? "*" : s)).join("/");
    if (!siblings.has(key)) siblings.set(key, new Set());
    siblings.get(key).add(segs[i]);
  }
}
function templateKey(route) {
  const segs = normRoute(route).split("/");
  const out = segs.map((seg, i) => {
    if (!seg) return seg;
    if (/^\d+$/.test(seg)) return ":id";
    if (/^page-\d+(\.html)?$/.test(seg)) return "page-:n";
    if (/[-_]\d+(\.\w+)?$/.test(seg)) return ":item";
    // frequency rule: a high-cardinality position is an id slot — but ONLY below the
    // first path segment (i>=2). Distinct top-level pages (inventory.html, cart.html, …)
    // share position 1 and must NOT collapse; instance ids live under a collection prefix.
    if (i >= 2) {
      const key = segs.map((s, j) => (j === i ? "*" : s)).join("/");
      const set = siblings.get(key);
      if (set && set.size >= SIBLING_THRESHOLD) return ":item";
    }
    return seg;
  });
  return out.join("/") || "/";
}
function queuedKey(queue, key) {
  return queue.some((q) => q.key === key);
}
function routeId(tkey) {
  if (tkey === "/" || tkey === "") return "screen-root";
  return "screen-" + tkey.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
}
function screenName(tkey) {
  return tkey === "/" ? "Root screen" : `Screen ${tkey}`;
}
function slug(s) {
  return String(s).replace(/[^a-z0-9]+/gi, "-").toLowerCase();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
