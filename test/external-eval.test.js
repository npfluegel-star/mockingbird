// The external-validity SCORING must be deterministic + correct — proven on fixtures BEFORE any live
// run. Rebuilt for HONEST metrics: the headline is MECHANISM-EXACT; the "server-controlled" collapse is
// a clearly-labeled SECONDARY view (mechanismBlind), never the headline; confirm/refute precision are
// decomposed and coverage/inconclusive are first-class. No LLM, no judge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchByTypeTarget, proberAgreement } from "../cloner/lib/external-eval.js";

const ANSWER = [
  { id: "a1", type: "transform", target: "slug" },
  { id: "a2", type: "uniqueness", target: "email" },
  { id: "a3", type: "not-returned", target: "password" },
  { id: "a4", type: "ignored-input", target: "id" },
  { id: "a5", type: "un-probeable", target: "-" },
];

test("recall is over the SOURCE's behaviors (incl. un-probeable) — denominator is not ours", () => {
  const preds = [
    { type: "transform", target: "slug" }, { type: "uniqueness", target: "email" },
    { type: "ignored-input", target: "id" }, { type: "transform", target: "name" }, // over-prediction
  ];
  const m = matchByTypeTarget(preds, ANSWER);
  assert.equal(m.answerKeySize, 5);
  assert.equal(m.unprobeableSize, 1);
  assert.equal(m.matched, 3);
  assert.equal(m.recallAll, 0.6, "3 of 5 total source behaviors");
  assert.equal(m.recallProbeable, 0.75, "3 of 4 probe-expressible behaviors");
  assert.equal(m.precisionVsTruth, 0.75, "3 of 4 predictions map to a real source behavior");
});

test("mechanism-exact headline vs labeled mechanism-blind: ignored-input/slug is a strict MISS but a coarse HIT", () => {
  const ak = [{ id: "s1", type: "transform", target: "slug" }, { id: "p1", type: "un-probeable", target: "password" }];
  const m = matchByTypeTarget([{ type: "ignored-input", target: "slug" }, { type: "transform", target: "password" }], ak);
  assert.equal(m.matched, 0, "strict headline: ignored-input/slug ≠ transform/slug");
  assert.equal(m.recallProbeable, 0, "strict headline does not credit the mechanism mismatch");
  assert.equal(m.mechanismBlind.recallProbeable, 1, "mechanism-blind (labeled): both are 'server-controlled/slug'");
  const pw = matchByTypeTarget([{ type: "transform", target: "password" }], ak);
  assert.equal(pw.mechanismBlind.recallAll, 0, "un-probeable/password is NOT server-controlled → the hash prediction stays a miss even coarse");
});

test("a mechanism-MISLABEL is distinguished from a TRUE fabrication", () => {
  const ak = [{ id: "s1", type: "transform", target: "slug" }];
  const a = proberAgreement([{ type: "ignored-input", target: "slug", verdict: "confirmed" }], ak);
  assert.equal(a.trueConfirm, 0, "strict: not a true confirmation (mechanism differs)");
  assert.equal(a.falseConfirm, 1);
  assert.equal(a.mechanismMislabels, 1, "but it IS a server-control behavior on slug → mislabel, not fabrication");
  assert.equal(a.trueFabrications, 0);
});

test("proberAgreement: decomposed precision, coverage, and first-class inconclusive", () => {
  const verdicts = [
    { type: "uniqueness", target: "email", verdict: "confirmed" }, // true (a2)
    { type: "not-returned", target: "password", verdict: "confirmed" }, // true (a3)
    { type: "rejected-value", target: "price", verdict: "confirmed" }, // TRUE fabrication (not server-controlled)
    { type: "transform", target: "slug", verdict: "refuted" }, // false-refute (a1 is real)
    { type: "uniqueness", target: "title", verdict: "refuted" }, // true refute
    { type: "delete-guard", whenField: "status", verdict: "inconclusive" },
  ];
  const p = proberAgreement(verdicts, ANSWER);
  assert.equal(p.ruled, 5);
  assert.equal(p.total, 6, "inconclusive counts toward total (coverage is visible)");
  assert.equal(p.coverage, 0.833, "5 of 6 verdicts ruled");
  assert.equal(p.inconclusiveRate, 0.167);
  assert.equal(p.trueConfirm, 2);
  assert.equal(p.falseConfirm, 1);
  assert.equal(p.trueFabrications, 1, "the fake price cap is a real fabrication (not server-controlled)");
  assert.equal(p.falseRefute, 1);
  assert.equal(p.confirmPrecision, 0.667, "2 of 3 confirmations are real");
  assert.ok(p.cases.some((c) => c.error === "false-confirmation" && c.target === "price"));
});
