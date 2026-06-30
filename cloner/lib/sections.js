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

// Descend through single-dominant-child wrappers to the container that holds the section list.
// Returns { container, path } where path = child indices from `region` to `container`.
export function findContentContainer(region) {
  let cur = region;
  const path = [];
  for (let guard = 0; guard < 60; guard++) {
    const kids = cur.children || [];
    if (!kids.length) break;
    const total = skelLen(cur) || 1;
    let bi = -1, bb = -1;
    kids.forEach((c, i) => { const b = skelLen(c); if (b > bb) { bb = b; bi = i; } });
    // descend into a single DOMINANT child (it holds the bulk) — including single-child wrappers
    // like div>table>tbody — until the children are BALANCED enough to section here.
    if (bb > total * 0.7 && (kids[bi].children || []).length >= 1) { path.push(bi); cur = kids[bi]; continue; }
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

// Top-level: section ONE route body region if it exceeds the budget, else return it whole.
//   returns { single: region }  OR  { wrapperSkeleton, sections:[{anchor, children}] }
export function sectionizeRoute(region, { maxBytes = 40000 } = {}) {
  if (skelLen(region) <= maxBytes) return { single: region };
  const { container, path } = findContentContainer(region);
  const sections = sectionize(container, { maxBytes });
  if (sections.length <= 1) return { single: region }; // couldn't split usefully — keep whole
  return { wrapperSkeleton: wrapperWithMount(region, path), sections };
}
