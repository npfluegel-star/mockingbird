// Shared-shell extraction: across a multi-page site, the header/nav/footer/sidebar repeat on
// every page. Diff the per-screen DOM trees to factor that shared SHELL out once, leaving each
// page's unique body — so a multi-page clone builds the shell once + a body per route, instead
// of duplicating the chrome in every screen.

import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeSignature, extractSharedShell, pageBody } from "../cloner/lib/layout.js";

// three screens that share a header + footer, each with a different main region
const mkScreen = (mainSel) => ({
  tag: "body", selector: ".app", children: [
    { tag: "header", selector: ".site-header", children: [{ tag: "nav", selector: ".nav", children: [] }] },
    { tag: "main", selector: mainSel, children: [{ tag: "div", selector: ".content", children: [] }] },
    { tag: "footer", selector: ".site-footer", children: [] },
  ],
});
const trees = [mkScreen(".home"), mkScreen(".listing"), mkScreen(".detail")];

test("identical subtrees produce identical signatures; differing ones differ", () => {
  const a = mkScreen(".home"), b = mkScreen(".home"), c = mkScreen(".other");
  assert.equal(nodeSignature(a.children[0]), nodeSignature(b.children[0])); // header same
  assert.notEqual(nodeSignature(a.children[1]), nodeSignature(c.children[1])); // main differs
});

test("extracts the header+footer as the shared shell, leaves main per-page", () => {
  const shell = extractSharedShell(trees);
  const roles = shell.shellRegions.map((r) => r.role).sort();
  assert.deepEqual(roles, ["footer", "header"], `shell should be header+footer, got ${roles}`);
  assert.equal(shell.screens, 3);
  // the per-page body of screen 0 is its unique <main>, NOT the shared chrome
  const body = pageBody(trees[0], shell);
  assert.equal(body.length, 1);
  assert.equal(body[0].tag, "main");
  assert.equal(body[0].selector, ".home");
});

test("a single screen has no shared shell (nothing repeats)", () => {
  const shell = extractSharedShell([mkScreen(".only")]);
  assert.equal(shell.shellRegions.length, 0);
});
