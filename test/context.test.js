// Ancestor-CLASS context recovery: the same selector can resolve differently under
// different ancestors (text is white inside a dark `.banner`, gray in the body). A single
// modal rule can't express that; recovery must emit a contextual descendant rule
// (`.banner p { color: white }`) alongside the base (`p { color: gray }`) so a builder can
// reproduce per-context values and the position-aware grader stops flagging them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { recoverStylesheet } from "../cloner/lib/styles.js";

const n = (tag, classes, styles, children = []) => ({ tag, classes, styles, children });
const gray = { color: "rgb(55, 58, 60)" };
const white = { color: "rgb(255, 255, 255)" };

test("emits a contextual rule when a selector differs under a classed ancestor", () => {
  // body has gray <p>s; a .banner section has white <p>s (the dark hero)
  const banner = n("div", ["banner"], {}, [n("p", [], white), n("p", [], white)]);
  const body = n("div", ["container"], {}, [n("p", [], gray), n("p", [], gray), n("p", [], gray)]);
  const tree = n("body", [], {}, [banner, body]);

  const sheet = recoverStylesheet([tree]);
  const bySel = new Map(sheet.map((r) => [r.selector, r]));

  // base p = the modal (gray, the majority)
  assert.equal(bySel.get("p").styles.color, "rgb(55, 58, 60)");
  // contextual rule expresses the banner's white text
  const ctx = bySel.get(".banner p");
  assert.ok(ctx, `expected a ".banner p" contextual rule, got ${[...bySel.keys()].filter((k) => k.includes("p")).join(", ")}`);
  assert.equal(ctx.styles.color, "rgb(255, 255, 255)");
  // only the differing prop is carried
  assert.equal(Object.keys(ctx.styles).length, 1);
});

test("no contextual rule when the selector is uniform across contexts", () => {
  const banner = n("div", ["banner"], {}, [n("p", [], gray)]);
  const body = n("div", ["container"], {}, [n("p", [], gray), n("p", [], gray)]);
  const sheet = recoverStylesheet([n("body", [], {}, [banner, body])]);
  assert.equal(sheet.filter((r) => / /.test(r.selector) && /p$/.test(r.selector)).length, 0);
});
