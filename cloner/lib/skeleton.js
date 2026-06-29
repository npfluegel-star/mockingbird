// Render a recovered component tree (pruneTree output) as an HTML skeleton: the exact
// tag + class + identifying-attribute structure the structural conformance layer checks,
// with text replaced by {{placeholder}} markers (never the original content). Large
// repeated sibling runs collapse to one block + a "repeat ×N" marker so the structural
// shape AND element counts are reproducible without bloating the brief.

function classesOf(node) {
  // pruneTree's selector is "." + sorted classes, or just the tag
  if (node.selector && node.selector.startsWith(".")) return node.selector.slice(1).split(".").filter(Boolean);
  return [];
}

function openTag(node) {
  const a = [];
  const cls = classesOf(node);
  if (cls.length) a.push(`class="${cls.join(" ")}"`);
  if (node.id) a.push(`id="${node.id}"`);
  if (node.testid) a.push(`data-testid="${node.testid}"`);
  if (node.role) a.push(`role="${node.role}"`);
  if (node.type) a.push(`type="${node.type}"`);
  if (node.name) a.push(`name="${node.name}"`);
  if (node.href) a.push(`href="${node.href === "#" ? "#" : "{{href}}"}"`);
  // validation wiring (surfaces the exact error element + field mapping to the builder)
  if (node.dataError) a.push(`data-error="${node.dataError}"`);
  if (node.ariaInvalid) a.push(`aria-invalid="${node.ariaInvalid}"`);
  if (node.noValidate) a.push("novalidate");
  return `<${node.tag}${a.length ? " " + a.join(" ") : ""}>`;
}

const VOID = new Set(["img", "input", "br", "hr", "meta", "link", "source", "area"]);

// shallow signature (tag + class shape) — identity of a single element
function sig(node) {
  return node.tag + "|" + classesOf(node).slice().sort().join(".");
}
// DEEP structural signature (tag + classes, recursively, ignoring text) — two nodes share it
// only if their whole subtrees have the same shape. Collapsing repeats must use THIS, not the
// shallow sig: siblings can share a top-level tag but hold completely different subtrees, and
// collapsing those would DROP content (e.g. a tr wrapping a 30-row table vs an empty spacer tr).
const _deepCache = new WeakMap();
function deepSig(node) {
  if (_deepCache.has(node)) return _deepCache.get(node);
  const kids = node.children || [];
  const s = sig(node) + (kids.length ? "(" + kids.map(deepSig).join(",") + ")" : "");
  _deepCache.set(node, s);
  return s;
}

const MAX_PERIOD = 8; // largest repeating group size we detect

// Are the p-element blocks starting at a and b STRUCTURALLY identical (deep signature)?
function blockEq(kids, a, b, p) {
  for (let t = 0; t < p; t++) if (deepSig(kids[a + t]) !== deepSig(kids[b + t])) return false;
  return true;
}
// How many consecutive identical p-blocks start at i (>=1).
function periodRun(kids, i, p) {
  if (i + p > kids.length) return 0;
  let blocks = 1;
  while (i + (blocks + 1) * p <= kids.length && blockEq(kids, i, i + blocks * p, p)) blocks++;
  return blocks;
}

export function treeToSkeleton(node, depth = 0) {
  const pad = "  ".repeat(depth);
  const open = openTag(node);
  if (VOID.has(node.tag)) return `${pad}${open}`;

  const kids = node.children || [];
  const text = node.text ? "{{text}}" : "";
  if (!kids.length) return `${pad}${open}${text}</${node.tag}>`;

  // Collapse repeated siblings — not just consecutive identical elements (period 1) but a
  // repeating GROUP of P elements (period P), e.g. a table whose rows cycle
  // [story, subtext, spacer] × N. Without this, alternating/nested tables are under-conveyed
  // and the clone under-builds them. Showing the group ONCE + a count also bounds the brief.
  const cpad = "  ".repeat(depth + 1);
  const lines = [];
  let i = 0;
  while (i < kids.length) {
    // pick the period (1..MAX) that covers the most elements with >=2 repeats (>=3 for p=1)
    let best = { p: 1, blocks: 1, coverage: 1 };
    for (let p = 1; p <= MAX_PERIOD && i + p <= kids.length; p++) {
      const blocks = periodRun(kids, i, p);
      const coverage = blocks * p;
      const enough = p === 1 ? blocks >= 3 : blocks >= 2 && coverage >= 3;
      if (enough && coverage > best.coverage) best = { p, blocks, coverage };
    }
    if (best.coverage >= 3 && (best.p > 1 || best.blocks >= 3)) {
      const label = best.p === 1 ? `the next block ×${best.blocks}` : `the next ${best.p} elements as a group ×${best.blocks}`;
      lines.push(`${cpad}<!-- repeat ${label} -->`);
      for (let t = 0; t < best.p; t++) lines.push(treeToSkeleton(kids[i + t], depth + 1));
      i += best.blocks * best.p;
    } else {
      lines.push(treeToSkeleton(kids[i], depth + 1));
      i += 1;
    }
  }
  const inner = (text ? `${cpad}${text}\n` : "") + lines.join("\n");
  return `${pad}${open}\n${inner}\n${pad}</${node.tag}>`;
}
