# Build brief: clone of `fixture-contacts`

Fidelity bar: **pixel-faithful**. Reproduce observed functionality, workflows, and data model. Regenerate styling to match the recovered stylesheet. Do not copy any branding/logos verbatim — match structure and behavior.

This spec was recovered purely by observing the running app from the outside. Build a working clone that satisfies every screen, endpoint, and conformance probe below. The Conformance Checker will replay the probes against your build and grade structural + visual + behavioral match against the captured originals.

## Data model

### Contact
Source: GET /api/contacts/:id; GET /api/contacts (list)
- `id`: number
- `name`: string
- `email`: string<email>
- `company`: string
- `status`: string
- `notes`: string
- `createdAt`: string<iso-datetime>
- `updatedAt`: string<iso-datetime>

## API contract

**GET /api/contacts/:id**
- 200: `{ id: number, name: string, email: string<email>, company: string, status: string, notes: string, createdAt: string<iso-datetime>, updatedAt: string<iso-datetime> }`

**GET /api/contacts** (query: status)
- 200: `{ contacts: { id: number, name: string, email: string<email>, company: string, status: string, notes: string, createdAt: string<iso-datetime>, updatedAt: string<iso-datetime> }[], total: number }`

**POST /api/contacts**
- request: `{ name: string, email: string, company: string, status: string, notes: string }`
- 422: `{ errors: { name: string, email: string } }`

## Screens

### Contacts list (default)  (`/`)
- reference screenshot: `reference/list-default.png`
- component tree: `trees/list-default.json`
- API calls on load: GET /api/contacts -> 200

### Contacts list filtered to Active  (`/?status=Active`)
- reference screenshot: `reference/list-filter-active.png`
- component tree: `trees/list-filter-active.json`
- API calls on load: GET /api/contacts -> 200, GET /api/contacts?status=Active -> 200
- interactions: select #filter-status = Active

### Contact detail (id 1)  (`/contact/1`)
- reference screenshot: `reference/detail-1.png`
- component tree: `trees/detail-1.json`
- API calls on load: GET /api/contacts/1 -> 200

### New contact form  (`/new`)
- reference screenshot: `reference/form-new.png`
- component tree: `trees/form-new.json`

### Edit contact form (id 1)  (`/contact/1/edit`)
- reference screenshot: `reference/form-edit-1.png`
- component tree: `trees/form-edit-1.json`
- API calls on load: GET /api/contacts/1 -> 200

### Form shows validation errors on bad input  (`/new`)
- reference screenshot: `reference/form-validation-error.png`
- component tree: `trees/form-validation-error.json`
- API calls on load: POST /api/contacts -> 422
- interactions: fill #f-name; fill #f-email; click #contact-form button[type=submit]

## Design tokens
- colors (by frequency): rgb(27, 34, 48), rgb(255, 255, 255), rgb(91, 102, 117), rgb(227, 230, 234), rgb(214, 51, 108), rgb(59, 91, 219), rgb(246, 247, 249), rgb(47, 158, 68), rgb(240, 140, 0), rgb(134, 142, 150)
- font sizes: 13px, 15px, 20px, 28px
- font family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif
- spacing scale: 2px, 4px, 7.5px, 8px, 12px, 12px 16px, 15px, 16px, 24px, 32px
- radii: 6px, 10px, 999px
- shadows: rgba(20, 30, 50, 0.06) 0px 1px 2px 0px, rgba(20, 30, 50, 0.05) 0px 4px 12px 0px

The full recovered selector->style stylesheet is in `stylesheet.json` (35 rules). Use it to reproduce pixel-faithful CSS.

## Known gaps (not observed — implement sensibly, do not block)
- DELETE /api/contacts/:id not exercised by any probe.
- No successful update (PUT) observed.
- Server-side business rules only partially observed: only inputs the probes actually sent were tested.
