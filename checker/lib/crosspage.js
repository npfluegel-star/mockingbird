// Cross-page consistency grader — the multi-page invariant the per-route 5-layer grader can't
// see. Two checks:
//   1. Shared-shell IDENTITY: every shell region the GOLDEN shares across routes (header/nav/
//      footer) must be structurally present on EVERY clone route. A nav that renders differently
//      on one page is a real multi-page defect even if each page passes its own structural grade.
//   2. Route COVERAGE: every discovered route has a clone screen.
// Built on cloner/lib/layout.js (extractSharedShell / nodeSignature).

import { extractSharedShell, nodeSignature } from "../../cloner/lib/layout.js";

const bodyRegionSigs = (tree) => new Set(((tree && tree.tag === "body" ? tree : tree).children || []).map(nodeSignature));

export function gradeCrossPage(goldenTrees, cloneTrees, { routes = [] } = {}) {
  const failures = [];
  const goldenShell = extractSharedShell(goldenTrees);

  // 1. shell identity: each golden shell region must appear on EVERY clone screen
  const cloneSigSets = cloneTrees.map(bodyRegionSigs);
  for (const region of goldenShell.shellRegions) {
    const presentOn = cloneSigSets.filter((s) => s.has(region.signature)).length;
    if (presentOn < cloneTrees.length) {
      failures.push({ kind: "shell-inconsistent", role: region.role, presentOn, of: cloneTrees.length });
    }
  }

  // 2. route coverage: every discovered route should have a clone screen
  if (routes.length && cloneTrees.length < routes.length) {
    failures.push({ kind: "route-uncovered", routes: routes.length, screens: cloneTrees.length });
  }

  return { pass: failures.length === 0, shellRegions: goldenShell.shellRegions.length, sharedAcross: goldenShell.screens, failures };
}
