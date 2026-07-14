// Reference-engine guardrails. The tool is a REVERSE-ENGINEERING reference — like a painter's
// reference photo or the picture on a puzzle box: it observes a site's STRUCTURE + BEHAVIOR to
// help you build your OWN IP-clean implementation. It never copies protected expression (source,
// design assets, verbatim content), never takes data, and never writes to a site you don't own.
// These helpers enforce that posture and record it per run.

import fs from "node:fs";
import path from "node:path";

export const MIN_THROTTLE_MS = 400; // politeness floor for third-party hosts (raised by Crawl-delay)

// A host is OWNED (safe to mutate / probe deeply) only if it's local, an isolated --target-cmd
// instance, or the operator explicitly asserts ownership/authorization. Everything else is a
// third party → READ-ONLY, observation only.
export function isOwnedHost(host, { owned = false, authorized = false, targetCmd = false } = {}) {
  if (owned || authorized || targetCmd) return true;
  if (!host) return false;
  const h = host.replace(/:\d+$/, "");
  return h === "localhost" || h === "::1" || h === "[::1]" || /^127\./.test(h) || /^0\.0\.0\.0$/.test(h) || /\.local$/i.test(h);
}

// The IP-clean contract the capture/emit pipeline upholds, recorded so every run is auditable.
export const IP_CLEAN_CONTRACT = [
  "Recovers STRUCTURE (tags/classes/hierarchy), BEHAVIOR (API contract, validation & business rules), and STYLE TOKENS only.",
  "Regenerates all text as placeholder — never stores the site's verbatim copy/content.",
  "Does NOT copy the site's source code, design asset binaries (images/fonts/logos), or branding.",
  "Does NOT collect or reproduce the site's DATA (rows/records) — only shapes/contracts.",
  "Third-party hosts are READ-ONLY: no writes/mutations, ever (deep write-probing runs only on instances you own).",
  "Respects robots.txt Disallow + Crawl-delay and a politeness rate-limit floor.",
];

// Write a per-run SAFETY manifest so the posture of every run is explicit and auditable.
export function writeSafetyManifest(dir, { base, host, mode, robots, throttleMs, owned }) {
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    target: base, host,
    mode, // "read-only-observation" (third party) | "owned-deep-probe" (your instance)
    owned: !!owned,
    robots: robots ? { present: robots.present, crawlDelay: robots.crawlDelay } : { present: false },
    throttleMs,
    ipCleanContract: IP_CLEAN_CONTRACT,
    generatedAt: null, // stamped by the caller if desired (Date.* is avoided in some contexts)
  };
  fs.writeFileSync(path.join(dir, "SAFETY.json"), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, "SAFETY.md"), `# Reference-engine run — safety posture\n\n- Target: ${base}\n- Mode: **${mode}**${owned ? " (owned/authorized)" : " (third party → read-only)"}\n- robots.txt: ${robots && robots.present ? "present, honored" : "none"}${robots && robots.crawlDelay ? ` (crawl-delay ${robots.crawlDelay}s)` : ""}\n- Rate-limit: ${throttleMs}ms between requests\n\n## IP-clean contract\n${IP_CLEAN_CONTRACT.map((l) => "- " + l).join("\n")}\n`);
  return manifest;
}
