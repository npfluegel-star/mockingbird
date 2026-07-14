// EXTERNAL $REF RESOLUTION — many real specs are MULTI-FILE: the main document's operations/schemas
// live in `$ref: 'resources/….yml'` files (DigitalOcean, and countless others). Recovery only sees an
// empty shell unless we fetch + inline those files. resolveExternalRefs walks the doc, fetches each
// external file (relative to its referrer's URL), self-resolves that file's own internal `#` refs, and
// inlines the result — bounded, cached, concurrency-friendly, cycle-guarded, and graceful on failure.
import { request } from "./httpclient.js";
import { UA } from "./robots.js";

const isExternal = (ref) => typeof ref === "string" && ref.length > 0 && !ref.startsWith("#");

// does the doc contain ANY external file ref? (a cheap gate so single-file specs skip all of this)
export function hasExternalRefs(node, seen = new Set()) {
  if (!node || typeof node !== "object" || seen.has(node)) return false;
  seen.add(node);
  if (isExternal(node.$ref)) return true;
  for (const v of Object.values(node)) if (hasExternalRefs(v, seen)) return true;
  return false;
}

// navigate a JSON-pointer fragment (#/a/b) within a fetched file
function atFragment(root, frag) {
  if (!frag) return root;
  let node = root;
  for (const seg of frag.split("/").filter(Boolean)) node = node && node[decodeURIComponent(seg).replace(/~1/g, "/").replace(/~0/g, "~")];
  return node;
}

// Fetch + inline external refs. `parse` (asDoc) parses a fetched body; `deref` resolves a file's own
// internal refs. The MAIN doc's internal (#) refs are left alone (openApiToForms derefs them lazily);
// only refs inside INLINED external content are resolved (they'd dangle against the main doc).
export async function resolveExternalRefs(doc, docUrl, { parse, deref, maxFetches = 400, headers = {} } = {}) {
  const cache = new Map(); // absUrl → Promise<parsedDoc|null>
  const resolving = new Set(); // cycle guard
  let fetches = 0;

  async function fetchDoc(absUrl) {
    if (cache.has(absUrl)) return cache.get(absUrl);
    if (fetches >= maxFetches) return Promise.resolve(null);
    fetches++;
    const p = (async () => {
      try {
        const u = new URL(absUrl);
        const r = await request(u.origin, { method: "GET", path: u.pathname + u.search, headers: { "User-Agent": UA, ...headers } }); // carry auth to gated ref files
        if (!r || r.status >= 400) return null;
        return parse(typeof r.body === "string" ? r.body : JSON.stringify(r.body));
      } catch { return null; }
    })();
    cache.set(absUrl, p);
    return p;
  }

  // walk a node; baseUrl = URL of the file this node came from; localRoot = that file's root (for its
  // internal refs); isMain = true only for the original document (leave its internal refs untouched).
  async function walk(node, baseUrl, depth, localRoot, isMain) {
    if (!node || typeof node !== "object" || depth > 12) return node;
    if (typeof node.$ref === "string") {
      if (isExternal(node.$ref)) {
        const [file, frag] = node.$ref.split("#");
        let absUrl; try { absUrl = new URL(file, baseUrl).href; } catch { return node; }
        const key = absUrl + "#" + (frag || "");
        if (resolving.has(key)) return { $ref: node.$ref }; // cycle → leave a marker
        resolving.add(key);
        try {
          const fetched = await fetchDoc(absUrl);
          const target = fetched && atFragment(fetched, frag);
          if (target == null) return node; // graceful: unresolved ref left in place
          return await walk(target, absUrl, depth + 1, fetched, false); // inline, resolving ITS refs
        } finally { resolving.delete(key); }
      }
      if (isMain) return node; // main-doc internal ref: openApiToForms will deref it lazily
      const t = deref ? deref(node, localRoot) : node; // inlined content's internal ref → resolve here
      return await walk(t, baseUrl, depth + 1, localRoot, false);
    }
    if (Array.isArray(node)) { const out = []; for (const v of node) out.push(await walk(v, baseUrl, depth, localRoot, isMain)); return out; }
    const out = {}; for (const [k, v] of Object.entries(node)) out[k] = await walk(v, baseUrl, depth, localRoot, isMain);
    return out;
  }

  const resolved = await walk(doc, docUrl, 0, doc, true);
  for (const k of Object.keys(doc)) delete doc[k]; // mutate in place so the caller's ref stays valid
  Object.assign(doc, resolved);
  return doc;
}
