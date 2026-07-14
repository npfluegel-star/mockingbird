// Render a recovered component tree (pruneTree output) as an HTML skeleton: the exact
// tag + class + identifying-attribute structure the structural conformance layer checks,
// with text replaced by {{placeholder}} markers (never the original content). Large
// repeated sibling runs collapse to one block + a "repeat ×N" marker so the structural
// shape AND element counts are reproducible without bloating the brief.

function classesOf(node) {
  // pruneTree's selector is "." + sorted classes, or just the tag. Split on "." ONLY at bracket
  // depth 0 — Tailwind arbitrary-value classes contain dots inside brackets (scale-[1.005],
  // px-[0.2em]); a naive split would shred them into `scale-[1` + `005]`.
  if (!node.selector || !node.selector.startsWith(".")) return [];
  const out = [];
  let cur = "", depth = 0;
  for (const ch of node.selector.slice(1)) {
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    if (ch === "." && depth === 0) { if (cur) out.push(cur); cur = ""; }
    else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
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
  // form-control value: a cloned <option>/<input> must carry the real value a behavioral
  // selectOption/fill probe drives, else the probe times out against the clone.
  if (node.value) a.push(`value="${String(node.value).replace(/"/g, "&quot;")}"`);
  if (node.href) a.push(`href="${node.href === "#" ? "#" : "{{href}}"}"`);
  // validation wiring (surfaces the exact error element + field mapping to the builder)
  if (node.dataError) a.push(`data-error="${node.dataError}"`);
  if (node.ariaInvalid) a.push(`aria-invalid="${node.ariaInvalid}"`);
  if (node.noValidate) a.push("novalidate");
  return `<${node.tag}${a.length ? " " + a.join(" ") : ""}>`;
}

const VOID = new Set(["img", "input", "br", "hr", "meta", "link", "source", "area"]);

// Detect BEM-style state/content-modifier families (mirrors the structural grader): a class
// `base-suffix` whose `base` co-occurs on the SAME element (e.g. `flag-icon flag-icon-us`,
// `badge badge-Active`). The suffix encodes content/identity, not structure, so two otherwise
// identical repeated items (250 countries differing only by `flag-icon-XX`) must be treated
// as the same shape for collapse — otherwise nothing collapses and the brief/clone bloat.
function buildStateFamilies(root) {
  const families = new Set();
  (function w(n) {
    const set = new Set(classesOf(n));
    for (const c of set) {
      if (!c.includes("-")) continue;
      const base = c.replace(/-[^-]+$/, "");
      if (set.has(base)) families.add(base);
    }
    for (const ch of n.children || []) w(ch);
  })(root);
  return families;
}
function normClass(c, families) {
  if (!c.includes("-")) return c;
  const base = c.replace(/-[^-]+$/, "");
  return families.has(base) ? base + "-*" : c;
}
// shallow signature (tag + NORMALIZED class shape) — identity of a single element
function sig(node, families) {
  const cls = [...new Set(classesOf(node).map((c) => normClass(c, families)))].sort();
  // a form-control VALUE is load-bearing identity (distinct <option value>s a probe drives) —
  // fold it into the signature so distinct-value controls don't collapse into one representative.
  return node.tag + "|" + cls.join(".") + (node.value ? "|v=" + node.value : "");
}
// DEEP structural signature (tag + classes, recursively, ignoring text) — two nodes share it
// only if their whole subtrees have the same shape. Collapsing repeats must use THIS, not the
// shallow sig: siblings can share a top-level tag but hold completely different subtrees, and
// collapsing those would DROP content (e.g. a tr wrapping a 30-row table vs an empty spacer tr).
function deepSig(node, families, cache) {
  if (cache.has(node)) return cache.get(node);
  const kids = node.children || [];
  const s = sig(node, families) + (kids.length ? "(" + kids.map((k) => deepSig(k, families, cache)).join(",") + ")" : "");
  cache.set(node, s);
  return s;
}

const MAX_PERIOD = 8; // largest repeating group size we detect
const SHALLOW_RUN_BUDGET = 12; // a run this long of same-shallow-sig siblings that didn't
const SHALLOW_RUN_SHOWN = 3; //   collapse exactly is shown as a few reps + a "+N more" count
const LEAF_RUN_BUDGET = 20; // a long run of LEAF siblings (mixed inline elements / code tokens)
const MAX_SHAPE_CLUSTERS = 8; // in a heterogeneous shallow run, show at most this many DISTINCT deep
//                               shapes (one rep each + per-shape count); the rest fold into a tail.
const isLeaf = (node) => !(node.children && node.children.length);

// RARE structural elements: distinctive, uncommon containers whose presence inside ONE sibling
// of a collapsed run means that sibling is NOT "like the above" — dropping it silently loses real
// content (e.g. a Wikipedia article's lone wikitable buried among many prose sections, which then
// fails a `table tbody tr` probe). When collapsing a shallow run we always emit the siblings that
// introduce a rare tag not yet shown, so distinctive content survives the budget.
const RARE_TAGS = new Set(["table", "form", "figure", "video", "audio", "iframe", "fieldset", "blockquote", "pre", "dl", "select", "textarea", "canvas", "math", "map"]);
const _tagMemo = new WeakMap();
function subtreeTags(node) {
  const hit = _tagMemo.get(node);
  if (hit) return hit;
  const s = new Set([node.tag]);
  for (const ch of node.children || []) for (const t of subtreeTags(ch)) s.add(t);
  _tagMemo.set(node, s);
  return s;
}

// Are the p-element blocks starting at a and b STRUCTURALLY identical (deep signature)?
function blockEq(kids, a, b, p, fam, cache) {
  for (let t = 0; t < p; t++) if (deepSig(kids[a + t], fam, cache) !== deepSig(kids[b + t], fam, cache)) return false;
  return true;
}
// How many consecutive identical p-blocks start at i (>=1).
function periodRun(kids, i, p, fam, cache) {
  if (i + p > kids.length) return 0;
  let blocks = 1;
  while (i + (blocks + 1) * p <= kids.length && blockEq(kids, i, i + blocks * p, p, fam, cache)) blocks++;
  return blocks;
}

export function treeToSkeleton(node, depth = 0, fam = null, cache = null) {
  // at the top-level call, derive the state/content-modifier families + a deep-sig cache once
  if (fam === null) fam = buildStateFamilies(node);
  if (cache === null) cache = new Map();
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
      const blocks = periodRun(kids, i, p, fam, cache);
      const coverage = blocks * p;
      const enough = p === 1 ? blocks >= 3 : blocks >= 2 && coverage >= 3;
      if (enough && coverage > best.coverage) best = { p, blocks, coverage };
    }
    if (best.coverage >= 3 && (best.p > 1 || best.blocks >= 3)) {
      const label = best.p === 1 ? `the next block ×${best.blocks}` : `the next ${best.p} elements as a group ×${best.blocks}`;
      lines.push(`${cpad}<!-- repeat ${label} -->`);
      for (let t = 0; t < best.p; t++) lines.push(treeToSkeleton(kids[i + t], depth + 1, fam, cache));
      i += best.blocks * best.p;
    } else {
      // budget a long run of same-SHALLOW-sig siblings that exact collapse couldn't compress
      // (a heterogeneous table whose rows vary in deep structure): show a few representatives
      // + a count, to bound the skeleton. The same-shallow-sig guard keeps this from dropping a
      // lone content-heavy sibling (it isn't part of a long uniform-tag run).
      const ssig = sig(kids[i], fam);
      let j = i + 1;
      while (j < kids.length && sig(kids[j], fam) === ssig) j++;
      let run = j - i;
      let note = `\`${ssig}\` siblings (structure varies row-to-row`;
      let leafRun = false;
      // fallback: a long run of LEAF siblings (code tokens / mixed inline elements) whose
      // CLASSES vary, so they share no shallow sig — bound them too (leaves carry little
      // structure, so a few representatives + a count is faithful enough).
      if (run < SHALLOW_RUN_BUDGET && isLeaf(kids[i])) {
        let jl = i + 1;
        while (jl < kids.length && isLeaf(kids[jl])) jl++;
        if (jl - i >= LEAF_RUN_BUDGET) {
          run = jl - i;
          leafRun = true;
          // cap the SUGGESTED reproduction count: faithfully recreating tens of thousands of
          // inline tokens makes a pathological page (the screenshot capture crashes). For
          // placeholder inline content the exact count isn't a meaningful signal — a bounded
          // sample conveys structure + style.
          const suggest = Math.min(run - SHALLOW_RUN_SHOWN, 30);
          note = `inline/leaf elements (mixed classes — e.g. code tokens; reproduce ~${suggest} like the above, NOT all`;
        }
      }
      if (run >= SHALLOW_RUN_BUDGET && leafRun) {
        // leaf tokens: each distinct class is its own singleton shape — clustering would just list
        // them all, so keep the cheap "a few reps + a count" summary.
        const shown = Math.min(SHALLOW_RUN_SHOWN, run);
        for (let t = 0; t < shown; t++) lines.push(treeToSkeleton(kids[i + t], depth + 1, fam, cache));
        lines.push(`${cpad}<!-- +${run - shown} more ${note} — reproduce ~this many, like the above) -->`);
        i += run;
      } else if (run >= SHALLOW_RUN_BUDGET) {
        // Heterogeneous run of same-shallow-sig siblings whose DEEP shape varies row-to-row (e.g. a
        // Wikipedia References <ol> cycling cite.cs1.journal / .web / .book). Cluster by STRUCTURAL
        // SHAPE — the SET of distinct tag|class signatures in each sibling's subtree — which is
        // multiplicity-insensitive: two journal cites with different author counts share a shape,
        // but journal vs web vs book stay distinct. Show one representative per shape (capped by
        // frequency) with per-shape counts, so the build agent reproduces the right MIX and
        // PROPORTIONS the structural grader counts (cite.cs1.journal ×142 vs .web ×65) — not N
        // copies of whichever shape happened to come first.
        const shapeOf = (node) => {
          const set = new Set();
          (function w(nn) { set.add(sig(nn, fam)); for (const ch of nn.children || []) w(ch); })(node);
          return [...set].sort().join("\n");
        };
        const clusters = new Map(); // shapeKey -> { rep, count, firstIdx }
        for (let k = i; k < i + run; k++) {
          const key = shapeOf(kids[k]);
          const c = clusters.get(key);
          if (c) c.count++;
          else clusters.set(key, { rep: kids[k], count: 1, firstIdx: k });
        }
        // most-frequent shapes first (stable by original position on ties)
        const ordered = [...clusters.values()].sort((a, b) => b.count - a.count || a.firstIdx - b.firstIdx);
        const shownC = ordered.slice(0, MAX_SHAPE_CLUSTERS);
        const shownSet = new Set(shownC);
        const shownTags = new Set();
        // safety net: never let a sibling carrying a RARE structural element (table/form/figure…)
        // fall into the collapsed tail just because its shape is infrequent — promote it.
        for (const c of shownC) for (const tg of subtreeTags(c.rep)) shownTags.add(tg);
        for (const c of ordered.slice(MAX_SHAPE_CLUSTERS)) {
          const tags = subtreeTags(c.rep);
          let rare = false;
          for (const tg of RARE_TAGS) if (tags.has(tg) && !shownTags.has(tg)) { rare = true; break; }
          if (!rare) continue;
          for (const tg of tags) shownTags.add(tg);
          shownSet.add(c);
        }
        for (const c of ordered) {
          if (!shownSet.has(c)) continue;
          lines.push(treeToSkeleton(c.rep, depth + 1, fam, cache));
          if (c.count > 1) lines.push(`${cpad}<!-- +${c.count - 1} more \`${ssig}\` siblings of THIS shape (reproduce ~this many like the one above) -->`);
        }
        const tail = ordered.filter((c) => !shownSet.has(c)).reduce((s, c) => s + c.count, 0);
        if (tail > 0) lines.push(`${cpad}<!-- +${tail} more ${note} — reproduce ~this many, mixing shapes like those above) -->`);
        i += run;
      } else {
        lines.push(treeToSkeleton(kids[i], depth + 1, fam, cache));
        i += 1;
      }
    }
  }
  const inner = (text ? `${cpad}${text}\n` : "") + lines.join("\n");
  return `${pad}${open}\n${inner}\n${pad}</${node.tag}>`;
}
