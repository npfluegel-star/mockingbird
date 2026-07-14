// Server-derived-field transform library, shared by computed-field DETECTION (apicoverage.js),
// build-time SEEDING (schema.js), and the runtime DERIVE phase (backend-runtime.js). Zero imports
// so it can be copied verbatim into a self-contained clone-api/ alongside backend-runtime.js.
export const TRANSFORMS = {
  slugify: (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
  lower: (s) => String(s).toLowerCase(),
  upper: (s) => String(s).toUpperCase(),
  trim: (s) => String(s).trim(),
  digitsOnly: (s) => String(s).replace(/\D/g, ""),   // lossy normalization: phone = digitsOnly(input)
  alnum: (s) => String(s).replace(/[^a-zA-Z0-9]/g, ""),
  round2: (s) => Math.round(Number(s) * 100) / 100,  // store-side numeric quantization: weight = round2(input)
  round1: (s) => Math.round(Number(s) * 10) / 10,
  round0: (s) => Math.round(Number(s)),
  collapseWs: (s) => String(s).replace(/\s+/g, " "),  // collapse internal runs of whitespace to one space
  capitalize: (s) => { const x = String(s); return x.charAt(0).toUpperCase() + x.slice(1); },
};
