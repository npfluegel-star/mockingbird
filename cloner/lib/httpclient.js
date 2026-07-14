// Raw Node HTTP(S) client for actively probing a site's API (the repo otherwise only captures
// via Playwright). Deliberately tiny: one request, no redirects, no keep-alive pooling.
//
//   request(baseURL, { method, path, headers, body }) -> { status, contentType, body }
//
// Body handling mirrors the Playwright recorder so the api-suite and the page captures agree:
// object bodies are JSON-encoded; STRING bodies are sent raw (so a deliberately malformed
// payload reaches the server as-is to exercise a 400); responses are JSON-decoded only when
// the content-type is application/json, else returned as the raw string.

import http from "node:http";
import https from "node:https";

export function request(baseURL, { method = "GET", path = "/", headers = {}, body } = {}, _depth = 0) {
  // JOIN base + path preserving the base's own path prefix (real APIs live under /api/v2, etc.).
  // `new URL("/x", "https://h/api/v2")` would WRONGLY drop /api/v2 (absolute path replaces it).
  const url = new URL(String(baseURL).replace(/\/+$/, "") + "/" + String(path).replace(/^\/+/, ""));
  const lib = url.protocol === "https:" ? https : http;

  let payload = null;
  const hdrs = { Accept: "application/json", ...headers };
  if (body !== undefined && body !== null) {
    if (typeof body === "string") {
      payload = body; // raw — used to exercise malformed-JSON handling
      if (!("Content-Type" in hdrs) && !("content-type" in hdrs)) hdrs["Content-Type"] = "application/json";
    } else {
      payload = JSON.stringify(body);
      hdrs["Content-Type"] = "application/json";
    }
    hdrs["Content-Length"] = Buffer.byteLength(payload);
  }

  return new Promise((resolve, reject) => {
    const req = lib.request(
      { protocol: url.protocol, hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers: hdrs },
      (res) => {
        const ct = (res.headers["content-type"] || "").split(";")[0].trim();
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          // follow redirects on safe (GET/HEAD) requests — real APIs 301 http→https or to a
          // trailing slash (e.g. gutendex /books → /books/). Bounded to avoid loops.
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && _depth < 5 && (method === "GET" || method === "HEAD")) {
            const loc = new URL(res.headers.location, url).toString();
            return resolve(request(loc, { method, headers, body }, _depth + 1));
          }
          let parsed = raw;
          if (ct.includes("application/json")) {
            try {
              parsed = raw.length ? JSON.parse(raw) : null;
            } catch {
              parsed = raw; // server claimed JSON but sent garbage — keep the raw text
            }
          }
          resolve({ status: res.statusCode, contentType: ct, body: parsed });
        });
      }
    );
    req.on("error", reject);
    if (payload != null) req.write(payload);
    req.end();
  });
}
