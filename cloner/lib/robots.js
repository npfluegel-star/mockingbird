// robots.txt compliance — part of the reference-engine guardrails. Before crawling/observing a
// third-party site we fetch its robots.txt and honor the Disallow rules + Crawl-delay for our
// user-agent. This keeps observation polite and within the site's stated automated-access wishes.
// (Not a legal shield, but the right default: respect the box the site puts on the shelf.)

import { request } from "./httpclient.js";

export const UA = "MockingbirdRefBot";

// Parse robots.txt into an allow(path) predicate + crawlDelay (seconds). Standard-ish semantics:
// match the group for our UA (else the `*` group); a path is DISALLOWED if the longest matching
// rule is a Disallow (Allow of equal/greater length wins — longest-match precedence).
export function parseRobots(txt, ua = UA) {
  const groups = []; let cur = null;
  for (let raw of String(txt || "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(); if (!line) continue;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line); if (!m) continue;
    const field = m[1].toLowerCase(), val = m[2].trim();
    if (field === "user-agent") { if (!cur || cur.rules.length || cur.delay != null) { cur = { agents: [], rules: [], delay: null }; groups.push(cur); } cur.agents.push(val.toLowerCase()); }
    else if (!cur) continue;
    else if (field === "disallow") cur.rules.push({ allow: false, path: val });
    else if (field === "allow") cur.rules.push({ allow: true, path: val });
    else if (field === "crawl-delay") cur.delay = parseFloat(val) || null;
  }
  const uaLc = ua.toLowerCase();
  const pick = groups.find((g) => g.agents.some((a) => a !== "*" && uaLc.includes(a))) || groups.find((g) => g.agents.includes("*"));
  const rules = pick ? pick.rules.filter((r) => r.path !== undefined) : [];
  const crawlDelay = pick ? pick.delay : null;
  const match = (rule, path) => { if (rule.path === "") return rule.allow ? false : false; return path.startsWith(rule.path.replace(/\*.*$/, "")); };
  return {
    crawlDelay,
    allow(path) {
      let best = null;
      for (const r of rules) if (match(r, path) && (!best || r.path.length > best.path.length)) best = r;
      return best ? best.allow : true; // no matching rule → allowed
    },
  };
}

export async function loadRobots(base, ua = UA) {
  let txt = "";
  try { const r = await request(base, { path: "/robots.txt", headers: { "User-Agent": ua } }); txt = typeof r.body === "string" ? r.body : ""; } catch { /* no robots → allow all */ }
  const parsed = parseRobots(txt, ua);
  return { ...parsed, present: !!txt };
}
