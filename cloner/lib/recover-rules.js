// DEEP MODE — the shared rule-recovery engine used by BOTH deep-crack.js (rules-only clone) and
// fuse-clone.js (read surface + write rules). Recovers a site's business RULES from its CLIENT via
// up to 5 read-only signals and fuses them: published schema (OpenAPI/GraphQL introspection), HTML
// form constraints, behavioral JS validation (blur/change, no submit), shipped JS-bundle schemas,
// and — opt-in — invalid-submit→422 server rules. Never sends a valid write.

import { chromium } from "playwright";
import { request } from "./httpclient.js";
import { harvestConstraints } from "./constraints.js";
import { attachNetworkCollector } from "./recorder.js";
import { probeFormValidation, probeConditionals, submitInvalidProbe, serverRulesFrom422 } from "./client-validate.js";
import { extractJsRules, rulesToForms } from "./js-rules.js";
import { fetchSchema, schemaToForms } from "../schema-probe.js";
import { fuseForms } from "./deep-map.js";

// opts: { url?, base, auth?, graphql?, submit?, robots, schemaUrl?, maxResources? }.
// Returns { sources, forms, provenance }.
export async function recoverClientRules({ url, base, auth, graphql = "/graphql", submit = false, robots, schemaUrl, maxResources, headers = {} } = {}, log = () => {}) {
  const sources = [];

  // (schema) published contract — the jackpot when present. `headers` carries any auth (Bearer/API-key)
  // so a token-gated OpenAPI/GraphQL introspection can be fetched (read-only).
  try {
    const found = await fetchSchema(base, { graphqlPath: graphql, robots, schemaUrl, headers });
    if (found) { let f = schemaToForms(found); if (maxResources) f = f.filter((x) => x.fields.length).slice(0, maxResources); sources.push({ name: found.kind, forms: f }); log(`  ✓ ${found.kind} schema at ${found.source} (${f.length}${maxResources ? " of " + schemaToForms(found).length + " resources, capped" : ""})`); }
  } catch { /* none */ }

  // (browser) HTML constraints + behavioral validation + JS bundle (+ opt-in server-422)
  if (url && (!robots || robots.allow(new URL(url).pathname))) {
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext(auth ? { storageState: auth } : {});
      const page = await ctx.newPage();
      const netEntries = attachNetworkCollector(page);
      await page.goto(url, { waitUntil: "networkidle" }).catch(() => page.goto(url));

      const htmlForms = await harvestConstraints(page, { base });
      if (htmlForms.length) { sources.push({ name: "html-constraints", forms: htmlForms }); log(`  ✓ HTML constraints: ${htmlForms.length} form(s)`); }

      const behavioral = [];
      for (const form of htmlForms) {
        try {
          const bf = await probeFormValidation(page, form, { base });
          const cond = await probeConditionals(page, form).catch(() => []);
          if (cond.length) bf.conditionals = cond;
          if (bf.conditionals || bf.fields.some((f) => f.required || f.format || f.enum || [f.minLength, f.maxLength, f.min, f.max].some((x) => x != null))) behavioral.push(bf);
        } catch { /* skip */ }
      }
      if (behavioral.length) { sources.push({ name: "behavioral", forms: behavioral }); log(`  ✓ behavioral validation: ${behavioral.length} form(s)`); }

      if (submit) {
        const serverForms = [];
        for (const form of htmlForms) {
          const resp = await submitInvalidProbe(page, form, netEntries).catch(() => null);
          if (!resp) continue;
          if (resp.status >= 200 && resp.status < 300) { log(`  ⚠ ${form.path}: server ACCEPTED invalid data (permissive) — a row may have been created; not repeating`); continue; }
          const sf = serverRulesFrom422(resp, { resource: form.resource, path: form.path });
          if (sf) serverForms.push(sf);
        }
        if (serverForms.length) { sources.push({ name: "server-422", forms: serverForms }); log(`  ✓ server-422 rules: ${serverForms.length} form(s)`); }
      }

      const scripts = await page.evaluate(() => ({ srcs: [...document.scripts].map((s) => s.src).filter(Boolean), inline: [...document.scripts].filter((s) => !s.src).map((s) => s.textContent).join("\n") }));
      let js = scripts.inline || "";
      for (const src of scripts.srcs.slice(0, 12)) { try { const u = new URL(src); const r = await request(u.origin, { path: u.pathname + u.search }); if (typeof r.body === "string") js += "\n" + r.body; } catch { /* skip */ } }
      const schemas = extractJsRules(js);
      if (schemas.length) { sources.push({ name: "js-bundle", forms: rulesToForms(schemas, { resource: htmlForms[0]?.resource || "resource", path: htmlForms[0]?.path }) }); log(`  ✓ JS-bundle schemas: ${schemas.length}`); }
    } finally { await browser.close(); }
  }

  const { forms, provenance } = fuseForms(sources);
  return { sources, forms, provenance };
}
