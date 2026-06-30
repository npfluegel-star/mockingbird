// The per-unit FRAGMENT CONTRACT for accrete-&-stitch builds. A bounded build agent produces
// one of these per unit, written to `clone/units/<id>.js` as CommonJS:
//
//   module.exports = {
//     id:    "u-home",                 // unique
//     kind:  "shell" | "page" | "section",
//     route: "/catalogue/:item",       // page/section only — the route it mounts on (may template)
//     anchor: 0,                        // section ordering within a route (default 0)
//     html:  "<section ...>...</section>",   // shell html carries a <!--BODY--> mount marker
//     api:   [{ method:"GET", path:"/api/x", handler:(req,res,url)=>{...} }],  // optional, live fns
//   };
//
// The deterministic stitcher (stitch.js) never needs to READ these — it writes a runtime
// bootstrap that require()s them, composes each route (shell with its section fragments mounted
// in anchor order), and serves with the global CSS embedded once. This validator is used by the
// build loop to reject a malformed fragment before stitching, and by the runtime to skip one.

export const BODY_MARKER = "<!--BODY-->";       // shell: where a route's page content mounts
export const SECTION_MARKER = "<!--SECTIONS-->"; // a sectioned page's wrapper: where its sections mount
const KINDS = new Set(["shell", "page", "section"]);

export function validateFragment(frag) {
  const errs = [];
  if (!frag || typeof frag !== "object") return ["fragment is not an object"];
  if (!frag.id || typeof frag.id !== "string") errs.push("missing string `id`");
  if (!KINDS.has(frag.kind)) errs.push(`kind must be one of ${[...KINDS].join("|")}`);
  if (typeof frag.html !== "string" || !frag.html.length) errs.push("missing string `html`");
  if (frag.kind === "shell") {
    if (typeof frag.html === "string" && !frag.html.includes(BODY_MARKER)) errs.push(`shell html must contain the ${BODY_MARKER} mount marker`);
  } else {
    if (!frag.route || typeof frag.route !== "string") errs.push("page/section needs a string `route`");
    if (frag.anchor !== undefined && typeof frag.anchor !== "number") errs.push("`anchor` must be a number");
  }
  for (const a of frag.api || []) {
    if (!a || typeof a.method !== "string" || typeof a.path !== "string" || typeof a.handler !== "function") {
      errs.push("each api entry needs {method:string, path:string, handler:function}");
      break;
    }
  }
  return errs;
}

export const isValidFragment = (frag) => validateFragment(frag).length === 0;
