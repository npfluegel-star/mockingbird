// Intra-page sectioner — the second decomposition axis. When ONE route's body is too big for a
// single bounded agent (a huge article/doc page), split it into ordered SECTION units. Real
// pages nest the content deep (Wikipedia: body > div > div > .mw-parser-output > [many sections]),
// so we first DESCEND to the container that actually holds the many section-children, section
// THAT container's children into byte-bounded groups (preferring heading boundaries), and emit a
// small "page" wrapper skeleton (the nesting path down to the container, with a <!--SECTIONS-->
// marker where the sections remount). Each group becomes its own tiny unit.

import { treeToSkeleton } from "./skeleton.js";
import { SECTION_MARKER } from "./fragments.js";

const HEADINGS = new Set(["h1", "h2", "h3", "h4"]);
const skelLen = (n) => treeToSkeleton(n).length;

// navigational/chrome containers that can be byte-heavy (a language-links dropdown, a TOC, a
// toolbar) but are NOT the main content — and are often hidden. The descent must not mistake one
// for the content container, or sections mount where the conformance probes can't see them.
const NAV_RE = /\b(nav|menu|dropdown|lang|interlanguage|interwiki|toc|sidebar|footer|header|banner|tools?|search|p-lang|vector-menu|vector-toc|portal|panel)\b/i;
const navish = (n) => NAV_RE.test((n.selector || "") + " " + (n.id || "") + " " + (n.role || ""));
// content weight: bytes, but a nav/chrome subtree is heavily discounted so real prose wins.
const contentWeight = (n) => skelLen(n) * (navish(n) ? 0.05 : 1);

// Descend through single-dominant-child wrappers to the container that holds the section list.
// Returns { container, path } where path = child indices from `region` to `container`.
export function findContentContainer(region) {
  let cur = region;
  const path = [];
  // descend through pure SINGLE-child wrappers (div>div>…) to the first BRANCH point — the level
  // where the content and its sibling chrome (a language dropdown, a toolbar) actually split into
  // multiple children we can section. We deliberately do NOT chase the byte-dominant child past a
  // branch, or sections would mount deep inside a (often hidden) nav subtree.
  for (let guard = 0; guard < 60; guard++) {
    const kids = cur.children || [];
    if (kids.length === 1 && (kids[0].children || []).length) { path.push(0); cur = kids[0]; continue; }
    break;
  }
  return { container: cur, path };
}

// Group a container's direct children into byte-bounded sections, preferring heading boundaries.
export function sectionize(container, { maxBytes = 40000 } = {}) {
  const kids = (container && container.children) || [];
  const sections = [];
  let cur = [], curBytes = 0;
  const flush = () => { if (cur.length) { sections.push({ anchor: sections.length, children: cur }); cur = []; curBytes = 0; } };
  for (const k of kids) {
    const kb = skelLen(k);
    const isHeading = HEADINGS.has(k.tag);
    if (cur.length && (curBytes + kb > maxBytes || (isHeading && curBytes > maxBytes * 0.4))) flush();
    cur.push(k);
    curBytes += kb;
  }
  flush();
  return sections;
}

// The "page" wrapper skeleton: the body region rendered down to the content container, with the
// container's children replaced by the SECTION_MARKER (small — just the nesting + marker).
export function wrapperWithMount(region, path) {
  const clone = structuredClone(region);
  let node = clone;
  for (const i of path) node = node.children[i];
  node.children = [{ tag: "__sections__", selector: "", children: [] }];
  return treeToSkeleton(clone).replace(/<__sections__[^>]*>\s*<\/__sections__>/g, SECTION_MARKER);
}

// open/close tag skeleton for a node (its own tag + attrs, no children).
function openClose(node) {
  const one = treeToSkeleton({ ...node, children: [] }).replace(/^\s+/, "");
  const m = one.match(/^(<[^>]+>)(<\/[^>]+>)$/);
  return m ? { open: m[1], close: m[2] } : { open: one, close: "" }; // void element → no close
}

// RECURSIVE tree partition — the general sectioner for arbitrarily deep/uneven pages. Walk the
// tree replacing bounded child-groups with numbered `<!--SECTION:n-->` markers; an oversized
// single child is RECURSED INTO (its structure stays in the wrapper, its own children sectioned),
// so every emitted unit — the wrapper AND each section — is ≤ maxBytes regardless of nesting.
export function partitionTree(root, { maxBytes = 40000 } = {}) {
  const sections = [];
  function cut(node) {
    const kids = node.children || [];
    if (!kids.length) return treeToSkeleton(node);
    const { open, close } = openClose(node);
    const parts = [];
    let group = [], gb = 0;
    const flush = () => {
      if (!group.length) return;
      if (group.length === 1 && skelLen(group[0]) > maxBytes && (group[0].children || []).length) {
        parts.push(cut(group[0])); // recurse into the one oversized child
      } else {
        const n = sections.length;
        sections.push({ anchor: n, skeleton: group.map((c) => treeToSkeleton(c)).join("\n") });
        parts.push(`<!--SECTION:${n}-->`);
      }
      group = []; gb = 0;
    };
    for (const k of kids) {
      const kb = skelLen(k);
      if (group.length && gb + kb > maxBytes) flush();
      group.push(k); gb += kb;
    }
    flush();
    return `${open}\n${parts.join("\n")}\n${close}`;
  }
  return { wrapper: cut(root), sections };
}

// Top-level: section ONE route body region if it exceeds the budget, else return it whole.
//   returns { single: region }  OR  { wrapperSkeleton, sections:[{anchor, skeleton}] }
export function sectionizeRoute(region, { maxBytes = 40000 } = {}) {
  if (skelLen(region) <= maxBytes) return { single: region };
  const { wrapper, sections } = partitionTree(region, { maxBytes });
  if (sections.length <= 1) return { single: region };
  return { wrapperSkeleton: wrapper, sections };
}
