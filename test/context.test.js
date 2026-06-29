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

test("picks the DISCRIMINATING ancestor, not the nearest shared one", () => {
  // both white and gray <p> are under a SHARED `.container`; only the white ones are also
  // under `.banner`. The nearest classed ancestor is `.container` (shared, useless) — the
  // recovery must instead pick `.banner`, which cleanly separates white from gray.
  const tree = n("div", ["page"], {}, [
    n("div", ["banner"], {}, [n("div", ["container"], {}, [n("p", [], white), n("p", [], white)])]),
    n("div", ["container"], {}, [n("p", [], gray), n("p", [], gray), n("p", [], gray)]),
  ]);
  const sheet = recoverStylesheet([tree]);
  const sels = sheet.map((r) => r.selector);

  // base p = gray (the majority)
  assert.equal(sheet.find((r) => r.selector === "p").styles.color, "rgb(55, 58, 60)");
  // the contextual rule is scoped to `.banner` (the discriminator), NOT `.container` (shared)
  const banner = sheet.find((r) => r.selector === ".banner p");
  assert.ok(banner, `expected ".banner p", got contextual rules: ${sels.filter((s) => s.includes(" p")).join(", ")}`);
  assert.equal(banner.styles.color, "rgb(255, 255, 255)");
  // must NOT emit `.container p` (would wrongly whiten the gray body content)
  assert.ok(!sels.includes(".container p"), "must not scope the variant to the shared .container");
});

test("rejects an ancestor that is not EXCLUSIVE to the variant (varies per context)", () => {
  // `.navbar` contains a GREEN link AND a DARK link (both non-base) — so `.navbar` does NOT
  // cleanly predict green; no contextual rule should scope green to `.navbar`.
  const green = { color: "rgb(92, 184, 92)" };
  const dark = { color: "rgba(0, 0, 0, 0.55)" };
  const base = { color: "rgba(0, 0, 0, 0.3)" }; // majority elsewhere → base
  const tree = n("div", ["page"], {}, [
    n("nav", ["navbar"], {}, [n("a", ["link"], green), n("a", ["link"], dark)]),
    n("div", ["body"], {}, [n("a", ["link"], base), n("a", ["link"], base), n("a", ["link"], base)]),
  ]);
  const sheet = recoverStylesheet([tree]);
  const sels = sheet.map((r) => r.selector);
  assert.ok(!sels.includes(".navbar a.link"), `.navbar covers both green and dark → not exclusive, got ${sels.filter((s) => s.includes("a.link")).join(", ")}`);
});
