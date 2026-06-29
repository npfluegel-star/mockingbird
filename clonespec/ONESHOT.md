# ONE-SHOT build brief — clone of `auto-explored`

Recreate this app in a SINGLE pass from this brief alone. Everything the grader
checks is inlined below. Regenerate ALL content as PLACEHOLDER (generic titles,
lorem text) — `{{text}}`/`{{href}}` mark where placeholder content goes. Reproduce
STRUCTURE, STYLING, and the API CONTRACT exactly.

CRITICAL fidelity rules (these are what the structural/style layers check):
- Use the EXACT tag shown for every element. `<select>`, `<textarea>`, `<input>`,
  `<option>`, `<button>`, `<a>` are NOT interchangeable — a dropdown is a real
  `<select>` containing `<option>`s; a multiline field is a real `<textarea>`. Never
  substitute one tag for another, and match each element's class list exactly.
- Apply the Compiled CSS to every selector VERBATIM — do not add, drop, or change
  any padding/margin/color. If a selector is in the CSS, your element must match it.
- Reproduce repeated-element COUNTS exactly (the `repeat ×N` markers).
- Emit EXACTLY the skeleton's element set — no MORE, no fewer. Do NOT wrap list
  rows/cells in extra `<a>` links, do NOT add `.error`/error elements to fields the
  skeleton doesn't show one on, do NOT add wrapper `<div>`s. Your element multiset
  must equal the skeleton's. Match each screen's state to its skeleton (a screen
  whose skeleton shows N rows must render N rows for that scenario).

## Runnability
- One file `server.js`, runnable as `PORT=<n> node server.js`, zero-dependency Node
  stdlib `http` (add `package.json` `{"private":true}` if CommonJS).
- Serve the SPA routes (static HTML from the skeletons below) AND a mock API that
  answers the calls each screen makes, in the recovered response SHAPES.

## How you are graded (5 layers — optimize for these)
1. **structural** — your DOM's tag + class-name shape and repeated-element counts
   must match the HTML skeletons. (Text content is NOT graded — use placeholders.)
2. **style-token** — each selector's resolved computed styles must match. Use the
   compiled CSS below VERBATIM.
3. **behavioral** — each screen must make the same API calls (same method/path) and
   your mock API must return the same response SHAPES.
4. **pixel-visual / region-visual** — expected to DIVERGE (placeholder content); not
   a target. Just keep layout sane.

## Routes
- `/` → screen `screen-root` — fires: GET /api/contacts -> 200
- `/?status=Lead` → screen `screen-root--select-lead` — fires: GET /api/contacts -> 200, GET /api/contacts?status=Lead -> 200
- `/new` → screen `screen-new`
- `/new` → screen `screen-new--select-active`
- `/new` → screen `screen-new--validation` — fires: POST /api/contacts -> 422
- `/contact/1` → screen `screen-contact-id` — fires: GET /api/contacts/1 -> 200
- `/contact/1/edit` → screen `screen-contact-id-edit` — fires: GET /api/contacts/1 -> 200
- `/contact/1/edit` → screen `screen-contact-id-edit--select-lead` — fires: GET /api/contacts/1 -> 200
- `/contact/1/edit` → screen `screen-contact-id-edit--validation` — fires: GET /api/contacts/1 -> 200, PUT /api/contacts/1 -> 422
- `/contact/5` → screen `screen-new--create` — fires: POST /api/contacts -> 201, GET /api/contacts/5 -> 200
- `/` → screen `screen-contact-id--delete` — fires: GET /api/contacts/1 -> 200, DELETE /api/contacts/1 -> 200, GET /api/contacts -> 200
- `/contact/1` → screen `screen-contact-id-edit--update` — fires: GET /api/contacts/1 -> 200, PUT /api/contacts/1 -> 200, GET /api/contacts/1 -> 200

## Data model

**Contact** (DELETE /api/contacts/:id)
- `deleted`: number
- `id`: number
- `name`: string
- `email`: string<email>
- `company`: string
- `status`: string
- `notes`: string
- `createdAt`: string<iso-datetime>
- `updatedAt`: string<iso-datetime>

## API contract (serve these from your mock API)

**DELETE /api/contacts/:id**
- 200: `{ deleted: number }`

**GET /api/contacts/:id**
- 200: `{ id: number, name: string, email: string<email>, company: string, status: string, notes: string, createdAt: string<iso-datetime>, updatedAt: string<iso-datetime> }`

**PUT /api/contacts/:id**
- request: `{ name: string, email: string | string<email>, company: string, status: string, notes: string }`
- 200: `{ id: number, name: string, email: string<email>, company: string, status: string, notes: string, createdAt: string<iso-datetime>, updatedAt: string<iso-datetime> }`
- 422: `{ errors: { name: string, email: string } }`

**GET /api/contacts** (query: status)
- 200: `{ contacts: { id: number, name: string, email: string<email>, company: string, status: string, notes: string, createdAt: string<iso-datetime>, updatedAt: string<iso-datetime> }[], total: number }`

**POST /api/contacts**
- request: `{ name: string, email: string | string<email>, company: string, status: string, notes: string }`
- 201: `{ id: number, name: string, email: string<email>, company: string, status: string, notes: string, createdAt: string<iso-datetime>, updatedAt: string<iso-datetime> }`
- 422: `{ errors: { name: string, email: string } }`

## Conformance probes (each screen is tested with EXACTLY these steps — build to them)
Each probe navigates, performs the steps, and the grader snapshots the result. Make
every selector below resolve and every waited-for element appear.
- **screen-root**: goto `/` → wait for `[data-testid]`
- **screen-root--select-lead**: goto `/` → wait for `#filter-status` → select `#filter-status` = "Lead" → wait for `[data-testid]`
- **screen-new**: goto `/#/new` → wait for `[data-testid]`
- **screen-new--select-active**: goto `/#/new` → wait for `#f-status` → select `#f-status` = "Active" → wait for `[data-testid]`
- **screen-new--validation**: goto `/#/new` → wait for `#contact-form` → fill `#f-name` = "" → fill `#f-email` = "" → fill `#f-company` = "" → fill `#f-notes` = "" → fill `#f-email` = "not-an-email" → click `button.btn.btn-primary` → wait for `[data-error]:not(:empty), .error:not(:empty), [aria-invalid=true]`
- **screen-contact-id**: goto `/#/contact/1` → wait for `[data-testid]`
- **screen-contact-id-edit**: goto `/#/contact/1/edit` → wait for `[data-testid]`
- **screen-contact-id-edit--select-lead**: goto `/#/contact/1/edit` → wait for `#f-status` → select `#f-status` = "Lead" → wait for `[data-testid]`
- **screen-contact-id-edit--validation**: goto `/#/contact/1/edit` → wait for `#contact-form` → fill `#f-name` = "" → fill `#f-email` = "" → fill `#f-company` = "" → fill `#f-notes` = "" → fill `#f-email` = "not-an-email" → click `button.btn.btn-primary` → wait for `[data-error]:not(:empty), .error:not(:empty), [aria-invalid=true]`
- **screen-new--create** *(mutates — runs on a fresh instance)*: goto `/#/new` → wait for `#contact-form` → fill `#f-name` = "Mockingbird Probe" → fill `#f-company` = "Mockingbird Probe" → fill `#f-notes` = "Mockingbird Probe" → fill `#f-email` = "probe@example.com" → click `button.btn.btn-primary` → wait for `#contact-form` (detached)
- **screen-contact-id--delete** *(mutates — runs on a fresh instance)*: goto `/#/contact/1` → wait for `#delete-btn` → click `#delete-btn` → wait for `table tbody tr, .empty`
- **screen-contact-id-edit--update** *(mutates — runs on a fresh instance)*: goto `/#/contact/1/edit` → wait for `#contact-form` → fill `#f-name` = "Mockingbird Updated" → fill `#f-company` = "Mockingbird Updated" → fill `#f-notes` = "Mockingbird Updated" → fill `#f-email` = "probe@example.com" → click `button.btn.btn-primary` → wait for `#contact-form` (detached)

## Behavior & state details (pin these down — don't improvise)
- **Seed the mock data EXACTLY as observed** (these counts/ids drive the list,
  filter, and create-id probes — match them precisely):
  - `/api/contacts`: seed **4** item(s), ids 1..4 so the next created id is **5**. Field distribution — status: 2×Active, 1×Lead, 1×Archived.
    - `?status=Lead` must return exactly **1** item(s).
- **Validation (422) — reproduce this flow exactly, or the validation probes can't run:**
  - `POST /api/contacts` with invalid input returns **422** `{ errors: { name, email } }` (fields: name, email).
  - `PUT /api/contacts/1` with invalid input returns **422** `{ errors: { name, email } }` (fields: name, email).
  - Render each field's message into its `[data-error]` element (one per field: `data-error="name"`, `data-error="email"`, `data-error="company"`). Each starts EMPTY and becomes non-empty only on a 422.
  - Forms submit to the SERVER (no client-side validation block; the form is `novalidate`). On HTTP 422 the returned field-error map is rendered into the matching `[data-error]` element per field, making it non-empty (an error element starts EMPTY and is populated only on a 422).
- Positional style rules (`:last-child`, `tr:last-child td`) appear in the Compiled CSS
  where a sibling/last-row differs (e.g. a table's last row dropping its bottom border)
  — apply them as written.

## Compiled CSS (use verbatim — guarantees the style-token layer)
```css
.toolbar input {
  display: block;
  font-family: Arial;
}

.toolbar option {
  font-family: Arial;
}

.toolbar select {
  display: block;
  font-family: Arial;
}

a {
  display: inline;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 20px;
  font-weight: 700;
  line-height: 30px;
  letter-spacing: -0.2px;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

a.btn.btn-primary {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 8px;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(59, 91, 219);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgba(0, 0, 0, 0);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgba(0, 0, 0, 0);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 600;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 16px;
  padding-bottom: 8px;
  padding-left: 16px;
  margin-top: 0px;
}

a.btn.btn-secondary {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 8px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 600;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 16px;
  padding-bottom: 8px;
  padding-left: 16px;
  margin-top: 0px;
}

body {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(246, 247, 249);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

button.btn.btn-danger {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 8px;
  grid-template-columns: none;
  color: rgb(214, 51, 108);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: Arial;
  font-size: 15px;
  font-weight: 600;
  line-height: normal;
  letter-spacing: normal;
  text-align: center;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 16px;
  padding-bottom: 8px;
  padding-left: 16px;
  margin-top: 0px;
}

button.btn.btn-primary {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 8px;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(59, 91, 219);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgba(0, 0, 0, 0);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgba(0, 0, 0, 0);
  border-radius: 6px;
  box-shadow: none;
  font-family: Arial;
  font-size: 15px;
  font-weight: 600;
  line-height: normal;
  letter-spacing: normal;
  text-align: center;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 16px;
  padding-bottom: 8px;
  padding-left: 16px;
  margin-top: 0px;
}

dd {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

dd.cell-muted {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(91, 102, 117);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(91, 102, 117);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(91, 102, 117);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

div.card {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 10px;
  box-shadow: rgba(20, 30, 50, 0.06) 0px 1px 2px 0px, rgba(20, 30, 50, 0.05) 0px 4px 12px 0px;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

div.detail-actions {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: 12px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 24px;
  padding-bottom: 24px;
  padding-left: 24px;
  margin-top: 0px;
}

div.error {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(214, 51, 108);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(214, 51, 108);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(214, 51, 108);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 400;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 4px;
}

div.field {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

div.form-actions {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: 12px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 24px;
}

div.page-head {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

div.toolbar {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: 12px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

dl.detail-grid {
  display: grid;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: 12px 16px;
  grid-template-columns: 140px 610px;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 24px;
  padding-right: 24px;
  padding-bottom: 24px;
  padding-left: 24px;
  margin-top: 15px;
}

dt {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(91, 102, 117);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(91, 102, 117);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(91, 102, 117);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 400;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

form.card {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 10px;
  box-shadow: rgba(20, 30, 50, 0.06) 0px 1px 2px 0px, rgba(20, 30, 50, 0.05) 0px 4px 12px 0px;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 24px;
  padding-right: 24px;
  padding-bottom: 24px;
  padding-left: 24px;
  margin-top: 0px;
}

h1 {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 20px;
  font-weight: 700;
  line-height: 30px;
  letter-spacing: -0.2px;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

h2 {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 28px;
  font-weight: 700;
  line-height: 42px;
  letter-spacing: -0.56px;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

header.topbar {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 16px;
  padding-right: 32px;
  padding-bottom: 16px;
  padding-left: 32px;
  margin-top: 0px;
}

input {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 12px;
  padding-bottom: 8px;
  padding-left: 12px;
  margin-top: 0px;
}

input:first-child {
  display: block;
  font-family: Arial;
}

label {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

main.container {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 32px;
  padding-right: 32px;
  padding-bottom: 32px;
  padding-left: 32px;
  margin-top: 0px;
}

option {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 7.5px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 2px;
  padding-bottom: 1px;
  padding-left: 2px;
  margin-top: 0px;
}

select {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 12px;
  padding-bottom: 8px;
  padding-left: 12px;
  margin-top: 0px;
}

span.badge.badge-Active {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(47, 158, 68);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(255, 255, 255);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(255, 255, 255);
  border-radius: 999px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 2px;
  padding-right: 12px;
  padding-bottom: 2px;
  padding-left: 12px;
  margin-top: 0px;
}

span.badge.badge-Archived {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(134, 142, 150);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(255, 255, 255);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(255, 255, 255);
  border-radius: 999px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 2px;
  padding-right: 12px;
  padding-bottom: 2px;
  padding-left: 12px;
  margin-top: 0px;
}

span.badge.badge-Lead {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(240, 140, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(255, 255, 255);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(255, 255, 255);
  border-radius: 999px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 2px;
  padding-right: 12px;
  padding-bottom: 2px;
  padding-left: 12px;
  margin-top: 0px;
}

table {
  display: table;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

tbody {
  display: table-row-group;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

td {
  display: table-cell;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 12px;
  padding-right: 16px;
  padding-bottom: 12px;
  padding-left: 16px;
  margin-top: 0px;
}

td.cell-muted {
  display: table-cell;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(91, 102, 117);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(91, 102, 117);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 12px;
  padding-right: 16px;
  padding-bottom: 12px;
  padding-left: 16px;
  margin-top: 0px;
}

td.cell-name {
  display: table-cell;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 600;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 12px;
  padding-right: 16px;
  padding-bottom: 12px;
  padding-left: 16px;
  margin-top: 0px;
}

textarea {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 12px;
  padding-bottom: 8px;
  padding-left: 12px;
  margin-top: 0px;
}

th {
  display: table-cell;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(91, 102, 117);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(91, 102, 117);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 700;
  line-height: 19.5px;
  letter-spacing: 0.52px;
  text-align: left;
  text-transform: uppercase;
  text-decoration-line: none;
  padding-top: 12px;
  padding-right: 16px;
  padding-bottom: 12px;
  padding-left: 16px;
  margin-top: 0px;
}

thead {
  display: table-header-group;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

tr {
  display: table-row;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

tr:last-child td {
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
}

tr:last-child td.cell-muted {
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(91, 102, 117);
}

tr:last-child td.cell-name {
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
}
```

## Per-screen HTML skeletons (reproduce this structure; {{…}} = placeholder)

### `/`  (screen `screen-root`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-primary" href="{{href}}">{{text}}</a>
    </div>
    <div class="toolbar">
      <input id="search" type="search">
      <select id="filter-status">
        <!-- repeat the next block ×4 -->
        <option>{{text}}</option>
      </select>
    </div>
    <div class="card">
      <table>
        <thead>
          <tr>
            <!-- repeat the next block ×4 -->
            <th>{{text}}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="cell-name">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td>
              <span class="badge badge-Active">{{text}}</span>
            </td>
          </tr>
          <tr>
            <td class="cell-name">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td>
              <span class="badge badge-Lead">{{text}}</span>
            </td>
          </tr>
          <tr>
            <td class="cell-name">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td>
              <span class="badge badge-Active">{{text}}</span>
            </td>
          </tr>
          <tr>
            <td class="cell-name">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td>
              <span class="badge badge-Archived">{{text}}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </main>
</body>
```

### `/?status=Lead`  (screen `screen-root--select-lead`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-primary" href="{{href}}">{{text}}</a>
    </div>
    <div class="toolbar">
      <input id="search" type="search">
      <select id="filter-status">
        <!-- repeat the next block ×4 -->
        <option>{{text}}</option>
      </select>
    </div>
    <div class="card">
      <table>
        <thead>
          <tr>
            <!-- repeat the next block ×4 -->
            <th>{{text}}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="cell-name">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td>
              <span class="badge badge-Lead">{{text}}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </main>
</body>
```

### `/new`  (screen `screen-new`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <form class="card" id="contact-form" novalidate>
      <!-- repeat the next block ×3 -->
      <div class="field">
        <label>{{text}}</label>
        <input id="f-name" type="text" name="name">
        <div class="error" data-error="name"></div>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <select id="f-status" name="status">
          <!-- repeat the next block ×3 -->
          <option>{{text}}</option>
        </select>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <textarea id="f-notes" name="notes"></textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">{{text}}</button>
        <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
      </div>
    </form>
  </main>
</body>
```

### `/new`  (screen `screen-new--select-active`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <form class="card" id="contact-form" novalidate>
      <!-- repeat the next block ×3 -->
      <div class="field">
        <label>{{text}}</label>
        <input id="f-name" type="text" name="name">
        <div class="error" data-error="name"></div>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <select id="f-status" name="status">
          <!-- repeat the next block ×3 -->
          <option>{{text}}</option>
        </select>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <textarea id="f-notes" name="notes"></textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">{{text}}</button>
        <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
      </div>
    </form>
  </main>
</body>
```

### `/new`  (screen `screen-new--validation`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <form class="card" id="contact-form" novalidate>
      <!-- repeat the next block ×3 -->
      <div class="field">
        <label>{{text}}</label>
        <input id="f-name" type="text" name="name">
        <div class="error" data-error="name">{{text}}</div>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <select id="f-status" name="status">
          <!-- repeat the next block ×3 -->
          <option>{{text}}</option>
        </select>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <textarea id="f-notes" name="notes"></textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">{{text}}</button>
        <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
      </div>
    </form>
  </main>
</body>
```

### `/contact/1`  (screen `screen-contact-id`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <div class="card">
      <dl class="detail-grid">
        <dt>{{text}}</dt>
        <dd>
          <span class="badge badge-Active">{{text}}</span>
        </dd>
        <!-- repeat the next 2 elements as a group ×3 -->
        <dt>{{text}}</dt>
        <dd>{{text}}</dd>
        <dt>{{text}}</dt>
        <dd class="cell-muted">{{text}}</dd>
      </dl>
      <div class="detail-actions">
        <a class="btn btn-primary" href="{{href}}">{{text}}</a>
        <button class="btn btn-danger" id="delete-btn">{{text}}</button>
      </div>
    </div>
  </main>
</body>
```

### `/contact/1/edit`  (screen `screen-contact-id-edit`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <form class="card" id="contact-form" novalidate>
      <!-- repeat the next block ×3 -->
      <div class="field">
        <label>{{text}}</label>
        <input id="f-name" type="text" name="name">
        <div class="error" data-error="name"></div>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <select id="f-status" name="status">
          <!-- repeat the next block ×3 -->
          <option>{{text}}</option>
        </select>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <textarea id="f-notes" name="notes">{{text}}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">{{text}}</button>
        <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
      </div>
    </form>
  </main>
</body>
```

### `/contact/1/edit`  (screen `screen-contact-id-edit--select-lead`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <form class="card" id="contact-form" novalidate>
      <!-- repeat the next block ×3 -->
      <div class="field">
        <label>{{text}}</label>
        <input id="f-name" type="text" name="name">
        <div class="error" data-error="name"></div>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <select id="f-status" name="status">
          <!-- repeat the next block ×3 -->
          <option>{{text}}</option>
        </select>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <textarea id="f-notes" name="notes">{{text}}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">{{text}}</button>
        <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
      </div>
    </form>
  </main>
</body>
```

### `/contact/1/edit`  (screen `screen-contact-id-edit--validation`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <form class="card" id="contact-form" novalidate>
      <!-- repeat the next block ×3 -->
      <div class="field">
        <label>{{text}}</label>
        <input id="f-name" type="text" name="name">
        <div class="error" data-error="name">{{text}}</div>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <select id="f-status" name="status">
          <!-- repeat the next block ×3 -->
          <option>{{text}}</option>
        </select>
      </div>
      <div class="field">
        <label>{{text}}</label>
        <textarea id="f-notes" name="notes">{{text}}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">{{text}}</button>
        <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
      </div>
    </form>
  </main>
</body>
```

### `/contact/5`  (screen `screen-new--create`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <div class="card">
      <dl class="detail-grid">
        <dt>{{text}}</dt>
        <dd>
          <span class="badge badge-Lead">{{text}}</span>
        </dd>
        <!-- repeat the next 2 elements as a group ×3 -->
        <dt>{{text}}</dt>
        <dd>{{text}}</dd>
        <dt>{{text}}</dt>
        <dd class="cell-muted">{{text}}</dd>
      </dl>
      <div class="detail-actions">
        <a class="btn btn-primary" href="{{href}}">{{text}}</a>
        <button class="btn btn-danger" id="delete-btn">{{text}}</button>
      </div>
    </div>
  </main>
</body>
```

### `/`  (screen `screen-contact-id--delete`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-primary" href="{{href}}">{{text}}</a>
    </div>
    <div class="toolbar">
      <input id="search" type="search">
      <select id="filter-status">
        <!-- repeat the next block ×4 -->
        <option>{{text}}</option>
      </select>
    </div>
    <div class="card">
      <table>
        <thead>
          <tr>
            <!-- repeat the next block ×4 -->
            <th>{{text}}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="cell-name">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td>
              <span class="badge badge-Lead">{{text}}</span>
            </td>
          </tr>
          <tr>
            <td class="cell-name">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td>
              <span class="badge badge-Active">{{text}}</span>
            </td>
          </tr>
          <tr>
            <td class="cell-name">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td class="cell-muted">{{text}}</td>
            <td>
              <span class="badge badge-Archived">{{text}}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </main>
</body>
```

### `/contact/1`  (screen `screen-contact-id-edit--update`)
```html
<body>
  <header class="topbar">
    <h1>
      <a href="{{href}}">{{text}}</a>
    </h1>
    <a class="btn btn-primary" data-testid="new-contact" href="{{href}}">{{text}}</a>
  </header>
  <main class="container" id="app">
    <div class="page-head">
      <h2>{{text}}</h2>
      <a class="btn btn-secondary" href="{{href}}">{{text}}</a>
    </div>
    <div class="card">
      <dl class="detail-grid">
        <dt>{{text}}</dt>
        <dd>
          <span class="badge badge-Active">{{text}}</span>
        </dd>
        <!-- repeat the next 2 elements as a group ×3 -->
        <dt>{{text}}</dt>
        <dd>{{text}}</dd>
        <dt>{{text}}</dt>
        <dd class="cell-muted">{{text}}</dd>
      </dl>
      <div class="detail-actions">
        <a class="btn btn-primary" href="{{href}}">{{text}}</a>
        <button class="btn btn-danger" id="delete-btn">{{text}}</button>
      </div>
    </div>
  </main>
</body>
```
