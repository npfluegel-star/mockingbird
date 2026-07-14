// Mockingbird DEEP-MODE controlled target. The business RULES live ENTIRELY in the CLIENT (the HTML
// form's constraint attributes) — the server here is PERMISSIVE: it accepts anything (200). This
// proves deep mode recovers rules from the client WITHOUT any server-side rule to lean on and without
// a successful write ever being required. Ground-truth rules (for recall grading):
//   name:    required, minLength 2,  maxLength 50
//   email:   required, format=email
//   age:     number,   min 18, max 120
//   status:  enum [Active, Lead, Archived]
//   website: format=url (optional)
//   zip:     pattern ^[0-9]{5}$
// Zero-dep, in-memory, honors PORT.

const http = require("http");
const PORT = process.env.PORT || 4288;

const FORM = `<!doctype html><html><head><meta charset="utf-8"><title>Contacts</title></head><body>
<h1>New contact</h1>
<form id="contact-form" action="/api/contacts" method="post">
  <input name="name" type="text" required minlength="2" maxlength="50" placeholder="Name">
  <input name="email" type="email" required placeholder="Email">
  <input name="age" type="number" min="18" max="120" placeholder="Age">
  <select name="status">
    <option value="">--</option>
    <option value="Active">Active</option>
    <option value="Lead">Lead</option>
    <option value="Archived">Archived</option>
  </select>
  <input name="website" type="url" placeholder="Website">
  <input name="zip" type="text" pattern="^[0-9]{5}$" placeholder="ZIP">
  <input name="phone" placeholder="Phone">
  <button type="submit">Save</button>
</form>
<script src="/app.js"></script>
</body></html>`;

// A shipped JS bundle carrying the client-side validation schema (zod). It adds a `phone` regex rule
// that the HTML form doesn't declare — so deep mode must FUSE HTML + JS to recover the full rule set.
const APP_JS = `const contactSchema = z.object({
  name: z.string().min(2).max(50),
  email: z.string().email(),
  phone: z.string().regex(/^\\+?[0-9]{10,15}$/),
});
export default contactSchema;`;

// A JS-ONLY validation form: NO HTML constraint attributes. Rules are enforced purely by runtime JS
// that renders an inline error on blur. Ground truth (recoverable only behaviorally / from messages):
//   username: required, minLength 8    email: required, format=email
const SIGNUP = `<!doctype html><html><head><meta charset="utf-8"><title>Sign up</title></head><body>
<form id="signup-form" action="/api/users">
  <div><input name="username" placeholder="Username"><span class="error"></span></div>
  <div><input name="email" placeholder="Email"><span class="error"></span></div>
  <button type="submit">Sign up</button>
</form>
<script>
  document.querySelectorAll('#signup-form input').forEach(function(el){
    el.addEventListener('blur', function(){
      var msg = '';
      if (el.name === 'username') { if (!el.value) msg = 'Username is required'; else if (el.value.length < 8) msg = 'Must be at least 8 characters'; }
      if (el.name === 'email') { if (!el.value) msg = 'Email is required'; else if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(el.value)) msg = 'Please enter a valid email address'; }
      el.parentElement.querySelector('.error').textContent = msg;
    });
  });
</script>
</body></html>`;

// A form with NO client-side validation, posting (via fetch, so it's observable) to a server that
// DOES validate. These rules are recoverable ONLY by submitting invalid data and reading the 422 —
// they're in neither the HTML, the JS behavior, the bundle, nor a published schema.
const ACCOUNT = `<!doctype html><html><head><meta charset="utf-8"><title>Account</title></head><body>
<form id="account-form" action="/api/accounts">
  <input name="name" placeholder="Name">
  <input name="email" placeholder="Email">
  <button type="submit">Create</button>
</form>
<script>
  document.getElementById('account-form').addEventListener('submit', async function(e){
    e.preventDefault(); // no client validation — always reaches the server
    var fd = new FormData(e.target), body = {}; fd.forEach(function(v,k){ body[k]=v; });
    await fetch('/api/accounts', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(body) });
  });
</script>
</body></html>`;

function sendJson(res, code, body) { const p = JSON.stringify(body); res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(p) }); res.end(p); }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === "/" || url.pathname === "/contacts/new") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(FORM); }
  if (url.pathname === "/app.js") { res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" }); return res.end(APP_JS); }
  if (url.pathname === "/signup") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(SIGNUP); }
  if (url.pathname === "/account") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(ACCOUNT); }
  if (url.pathname === "/api/accounts" && req.method === "POST") { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { const i = safeParse(b), e = {}; if (!i.name || !String(i.name).trim()) e.name = "Name is required"; if (!i.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(i.email)) e.email = "Please enter a valid email address"; if (Object.keys(e).length) return sendJson(res, 422, { errors: e }); sendJson(res, 201, { id: 1, ...i }); }); return; }
  if (url.pathname === "/api/contacts" && req.method === "GET") return sendJson(res, 200, { contacts: [{ id: 1, name: "A", email: "a@x.com", age: 30, status: "Active", website: "https://a.com", zip: "12345" }], total: 1 });
  // PERMISSIVE server: accepts ANY payload (no server-side rules). Rules are recovered from the client.
  if (url.pathname === "/api/contacts" && req.method === "POST") { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => sendJson(res, 201, { id: 2, ...safeParse(b) })); return; }
  return sendJson(res, 404, { error: "Not found" });
});
function safeParse(s) { try { return JSON.parse(s || "{}"); } catch { return {}; } }
server.listen(PORT, () => console.log(`Mockingbird fixture-deep (client-side rules) on http://localhost:${PORT}`));
