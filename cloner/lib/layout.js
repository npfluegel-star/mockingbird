// Shared-shell extraction for multi-page orchestration. On a multi-page site the chrome
// (header/nav/footer/sidebar) repeats on every route; the build should reproduce it ONCE and
// give each route only its unique body. We diff the per-screen DOM trees structurally: a
// body-level region whose structural signature recurs across enough screens IS the shared shell;
// what's left per screen is that page's body. (Trees are `{tag, selector, id, children}` —
// `selector` is the node's local `.class` selector, so identical chrome → identical signature.)

// Structural signature of a subtree: tag + local selector + ordered child signatures. Content/
// ids are ignored — two headers with the same structure + classes match even if text differs.
export function nodeSignature(node) {
  if (!node) return "";
  // works on both tree formats: pruned trees carry a `.selector`; raw capture trees carry a
  // `classes` array — derive the same class-based identity from either.
  const sel = node.selector || (node.classes && node.classes.length ? "." + [...node.classes].sort().join(".") : "");
  const kids = (node.children || []).map(nodeSignature).join(",");
  return `${node.tag || "?"}${sel}(${kids})`;
}

function roleOf(node) {
  const t = (node.tag || "").toLowerCase();
  if (["header", "nav", "footer", "aside"].includes(t)) return t;
  const sel = (node.selector || "").toLowerCase();
  if (/header|masthead|topbar/.test(sel)) return "header";
  if (/nav|menu|sidebar/.test(sel)) return "nav";
  if (/footer/.test(sel)) return "footer";
  return "region";
}

const bodyOf = (tree) => (tree && tree.tag === "body" ? tree : tree);

// Find the body-level regions that recur (by signature) across >= threshold screens.
export function extractSharedShell(trees, { minScreens } = {}) {
  const screens = (trees || []).filter(Boolean);
  const N = screens.length;
  const threshold = minScreens || Math.max(2, Math.ceil(N / 2));
  const tally = new Map(); // signature -> { count, sample, role }
  for (const tree of screens) {
    const regions = (bodyOf(tree).children) || [];
    const seenThisScreen = new Set();
    for (const r of regions) {
      const sig = nodeSignature(r);
      if (seenThisScreen.has(sig)) continue; // count a region once per screen
      seenThisScreen.add(sig);
      if (!tally.has(sig)) tally.set(sig, { signature: sig, count: 0, sample: r, role: roleOf(r) });
      tally.get(sig).count++;
    }
  }
  const shellRegions = [...tally.values()]
    .filter((e) => N >= 2 && e.count >= threshold)
    .map((e) => ({ role: e.role, signature: e.signature, sample: e.sample }));
  return { shellRegions, sharedSignatures: new Set(shellRegions.map((r) => r.signature)), screens: N, threshold };
}

// A screen's unique body = its body-level regions whose signature is NOT part of the shared shell.
export function pageBody(tree, shell) {
  const shared = shell && shell.sharedSignatures ? shell.sharedSignatures : new Set();
  return ((bodyOf(tree).children) || []).filter((r) => !shared.has(nodeSignature(r)));
}
