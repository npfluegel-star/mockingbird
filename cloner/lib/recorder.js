// Core capture: run one probe (a sequence of steps) against a baseURL and record the
// four synchronized streams — DOM+computed styles, screenshot, network, and the
// step list that produced the state — to an output directory.
//
// Target-agnostic by design: the same probe runs against the ORIGINAL and later the
// CLONE. That is what makes the capture double as a ConformanceSuite.

import fs from "node:fs/promises";
import path from "node:path";
import { STYLE_PROPS } from "./styleProps.js";

// Walks the live DOM inside the page, returning a structural tree where every node
// carries its tag, identifying attributes, direct text, layout rect, and the curated
// computed styles. Serves both component-tree inference (M1) and pixel diffing (M3).
function buildDomTreeInPage(styleProps) {
  const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "META", "HEAD"]);
  function directText(el) {
    let t = "";
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue;
    return t.trim();
  }
  function walk(el) {
    if (SKIP.has(el.tagName)) return null;
    const cs = getComputedStyle(el);
    const styles = {};
    for (const p of styleProps) styles[p] = cs[p];
    const rect = el.getBoundingClientRect();
    const node = {
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      classes: el.className && typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean) : [],
      testid: el.getAttribute("data-testid") || null,
      role: el.getAttribute("role") || null,
      type: el.getAttribute("type") || null,
      href: el.getAttribute("href") || null,
      name: el.getAttribute("name") || null,
      // form-control VALUE so a cloned <select>/<option> carries the real option values a
      // behavioral selectOption-by-value probe drives (else the probe times out). Limited to
      // option values + submit/button labels — never text-input content (IP hygiene).
      value:
        el.tagName === "OPTION"
          ? el.getAttribute("value") ?? ((el.textContent || "").trim() || null)
          : el.tagName === "INPUT" && /^(submit|button)$/i.test(el.type || "")
            ? el.getAttribute("value") || null
            : null,
      // validation/error wiring: which field an error element targets, the invalid flag,
      // and whether a form opts out of client-side validation (submits to the server). These
      // pin the 422 render flow that otherwise makes the validation probes capture-fail.
      dataError: el.getAttribute("data-error") || null,
      ariaInvalid: el.getAttribute("aria-invalid") || null,
      noValidate: el.tagName === "FORM" && el.hasAttribute("novalidate") ? true : null,
      text: directText(el),
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
      styles,
      children: [],
    };
    for (const child of el.children) {
      const c = walk(child);
      if (c) node.children.push(c);
    }
    return node;
  }
  return walk(document.body);
}

// Attaches a network collector to a page; returns an array that fills with one entry
// per response (request method/url/body + response status/contentType/body).
export function attachNetworkCollector(page) {
  const entries = [];
  page.on("response", async (response) => {
    try {
      const req = response.request();
      const url = req.url();
      // only application traffic — skip the document, styles, scripts, images
      const rt = req.resourceType();
      if (!["xhr", "fetch"].includes(rt)) return;
      const ct = response.headers()["content-type"] || "";
      let responseBody = null;
      if (ct.includes("application/json")) {
        try {
          responseBody = await response.json();
        } catch {
          responseBody = null;
        }
      }
      let requestBody = null;
      const post = req.postData();
      if (post) {
        try {
          requestBody = JSON.parse(post);
        } catch {
          requestBody = post;
        }
      }
      entries.push({
        method: req.method(),
        url: new URL(url).pathname + new URL(url).search,
        host: new URL(url).host,
        status: response.status(),
        contentType: ct.split(";")[0],
        requestBody,
        responseBody,
      });
    } catch {
      /* ignore individual response capture failures */
    }
  });
  return entries;
}

async function applyStep(page, baseURL, step) {
  switch (step.action) {
    case "goto":
      // domcontentloaded (fast + reliable) — NOT networkidle, which hangs forever on sites with
      // persistent network activity (analytics, web fonts, long-poll). networkidle is then
      // best-effort below + settleContent catches SPA data fetches.
      await page.goto(baseURL + (step.path || "/"), { waitUntil: "domcontentloaded", timeout: 30000 });
      break;
    case "click":
      await page.click(step.selector);
      break;
    case "fill":
      await page.fill(step.selector, step.value ?? "");
      break;
    case "select":
      await page.selectOption(step.selector, step.value);
      break;
    case "waitForSelector":
      // generous default — a very large/slow page (e.g. a huge Wikipedia article) can take >5s
      // to render its wait-target; a timeout here yields an EMPTY capture (0 screens), far worse
      // than a slightly slower capture.
      await page.waitForSelector(step.selector, { timeout: step.timeout || 15000, state: step.state || "visible" });
      break;
    case "waitForTimeout":
      await page.waitForTimeout(step.ms || 250);
      break;
    default:
      throw new Error(`unknown step action: ${step.action}`);
  }
}

// Wait for the DOM to go quiescent AFTER networkidle — SPAs often fire their data fetch
// just after networkidle settles, leaving an empty shell. Polls a cheap DOM size
// signature until it's stable for `stableMs`, capped at `timeoutMs`.
export async function settleContent(page, { stableMs = 600, timeoutMs = 6000, interval = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    // key on ELEMENT COUNT, not innerHTML length: a carousel/spinner churns classes & text
    // (which would reset stability forever), but element count is stable once content loads.
    const sig = await page.evaluate(() => (document.body ? document.querySelectorAll("*").length : 0)).catch(() => null);
    if (sig === null) return;
    if (sig === last) {
      if (Date.now() - stableSince >= stableMs) return;
    } else {
      last = sig;
      stableSince = Date.now();
    }
    await page.waitForTimeout(interval).catch(() => {});
  }
}

// Trigger lazy/infinite-scroll loading: scroll to the bottom in steps until the page
// height stops growing (bounded), then return to the top for a stable full-page snapshot
// and consistent element rects.
export async function scrollToLoad(page, { maxScrolls = 12, settleMs = 400 } = {}) {
  let lastHeight = 0;
  for (let i = 0; i < maxScrolls; i++) {
    const h = await page
      .evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        return document.body.scrollHeight;
      })
      .catch(() => null);
    if (h === null) return;
    await page.waitForTimeout(settleMs).catch(() => {});
    if (h === lastHeight) break; // height stopped growing — all content loaded
    lastHeight = h;
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
}

// Normalize transient UI state right before snapshotting. The probe steps leave the page in
// an INTERACTED state — the last filled/clicked control is focused (a `:focus` ring) and the
// pointer rests on it (`:hover`). Those transient computed styles otherwise leak into the
// recovered stylesheet and then mis-apply on screens where the element is at rest (e.g. a
// blue focus border on every first input, a hover background on a row). Blur the active
// element and park the pointer in the top-left corner so the snapshot is the RESTING state.
// Applied to both the golden capture and the clone grade (shared runProbe) so they stay
// apples-to-apples.
export async function normalizeTransientState(page) {
  await page
    .evaluate(() => {
      const a = document.activeElement;
      if (a && a !== document.body && typeof a.blur === "function") a.blur();
    })
    .catch(() => {});
  // park the pointer off any just-interacted control; the corner is almost always inert chrome
  await page.mouse.move(0, 0).catch(() => {});
  await page.waitForTimeout(80).catch(() => {}); // let a focus/hover transition finish
}

// Runs one probe end to end and writes artifacts under <outDir>/<probe.id>/.
export async function runProbe(context, baseURL, probe, outDir, opts = {}) {
  const page = await context.newPage();
  const network = attachNetworkCollector(page);
  const probeDir = path.join(outDir, probe.id);
  // clear any prior artifacts so a re-run never leaves stale files (e.g. error.txt)
  await fs.rm(probeDir, { recursive: true, force: true });
  await fs.mkdir(probeDir, { recursive: true });

  try {
    for (const step of probe.steps) {
      await applyStep(page, baseURL, step);
      if (opts.throttleMs) await page.waitForTimeout(opts.throttleMs);
    }
    // let any final XHR settle, then wait for async-loaded content to stabilize
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
    if (opts.scroll) await scrollToLoad(page); // trigger lazy/infinite-scroll loading
    await settleContent(page, { stableMs: opts.settleStableMs, timeoutMs: opts.settleTimeoutMs });

    await normalizeTransientState(page); // blur focus + park pointer so :focus/:hover don't leak

    const domHtml = await page.content();
    const tree = await page.evaluate(buildDomTreeInPage, STYLE_PROPS);
    await page.screenshot({ path: path.join(probeDir, "screenshot.png"), fullPage: true });

    await fs.writeFile(path.join(probeDir, "dom.html"), domHtml);
    await fs.writeFile(path.join(probeDir, "tree.json"), JSON.stringify(tree, null, 2));
    await fs.writeFile(path.join(probeDir, "network.json"), JSON.stringify(network, null, 2));
    await fs.writeFile(
      path.join(probeDir, "meta.json"),
      JSON.stringify(
        { id: probe.id, name: probe.name, mutates: probe.mutates || false, steps: probe.steps, finalUrl: page.url(), capturedAt: new Date().toISOString() },
        null,
        2
      )
    );
    return { id: probe.id, ok: true, requests: network.length, finalUrl: page.url() };
  } catch (e) {
    await fs.writeFile(path.join(probeDir, "error.txt"), String(e && e.stack ? e.stack : e));
    return { id: probe.id, ok: false, error: String(e.message || e) };
  } finally {
    await page.close();
  }
}
