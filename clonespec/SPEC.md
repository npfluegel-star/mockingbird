# Build brief: clone of `auto-explored`

Fidelity bar: **pixel-faithful**. Reproduce observed functionality, workflows, and data model. Regenerate styling to match the recovered stylesheet. Do not copy any branding/logos verbatim — match structure and behavior.

This spec was recovered purely by observing the running app from the outside. Build a working clone that satisfies every screen, endpoint, and conformance probe below. The Conformance Checker will replay the probes against your build and grade structural + visual + behavioral match against the captured originals.

## Data model

### Contact
Source: DELETE /api/contacts/:id; GET /api/contacts/:id; PUT /api/contacts/:id; GET /api/contacts (list); POST /api/contacts
- `deleted`: number
- `id`: number
- `name`: string
- `email`: string<email>
- `company`: string
- `status`: string
- `notes`: string
- `createdAt`: string<iso-datetime>
- `updatedAt`: string<iso-datetime>

## API contract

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

## Screens

### Root screen  (`/`)
- reference screenshot: `reference/screen-root.png`
- component tree: `trees/screen-root.json`
- API calls on load: GET /api/contacts -> 200

### Root screen — #filter-status = Lead  (`/?status=Lead`)
- reference screenshot: `reference/screen-root--select-lead.png`
- component tree: `trees/screen-root--select-lead.json`
- API calls on load: GET /api/contacts -> 200, GET /api/contacts?status=Lead -> 200
- interactions: select #filter-status = Lead

### Screen /new  (`/new`)
- reference screenshot: `reference/screen-new.png`
- component tree: `trees/screen-new.json`

### Screen /new — #f-status = Active  (`/new`)
- reference screenshot: `reference/screen-new--select-active.png`
- component tree: `trees/screen-new--select-active.json`
- interactions: select #f-status = Active

### Screen /new — validation errors  (`/new`)
- reference screenshot: `reference/screen-new--validation.png`
- component tree: `trees/screen-new--validation.json`
- API calls on load: POST /api/contacts -> 422
- interactions: fill #f-name; fill #f-email; fill #f-company; fill #f-notes; fill #f-email; click button.btn.btn-primary

### Screen /contact/:id  (`/contact/1`)
- reference screenshot: `reference/screen-contact-id.png`
- component tree: `trees/screen-contact-id.json`
- API calls on load: GET /api/contacts/1 -> 200

### Screen /contact/:id/edit  (`/contact/1/edit`)
- reference screenshot: `reference/screen-contact-id-edit.png`
- component tree: `trees/screen-contact-id-edit.json`
- API calls on load: GET /api/contacts/1 -> 200

### Screen /contact/:id/edit — #f-status = Lead  (`/contact/1/edit`)
- reference screenshot: `reference/screen-contact-id-edit--select-lead.png`
- component tree: `trees/screen-contact-id-edit--select-lead.json`
- API calls on load: GET /api/contacts/1 -> 200
- interactions: select #f-status = Lead

### Screen /contact/:id/edit — validation errors  (`/contact/1/edit`)
- reference screenshot: `reference/screen-contact-id-edit--validation.png`
- component tree: `trees/screen-contact-id-edit--validation.json`
- API calls on load: GET /api/contacts/1 -> 200, PUT /api/contacts/1 -> 422
- interactions: fill #f-name; fill #f-email; fill #f-company; fill #f-notes; fill #f-email; click button.btn.btn-primary

### Screen /new — create (POST)  (`/contact/5`)
- reference screenshot: `reference/screen-new--create.png`
- component tree: `trees/screen-new--create.json`
- API calls on load: POST /api/contacts -> 201, GET /api/contacts/5 -> 200
- interactions: fill #f-name; fill #f-company; fill #f-notes; fill #f-email; click button.btn.btn-primary

### Screen /contact/:id — delete (DELETE)  (`/`)
- reference screenshot: `reference/screen-contact-id--delete.png`
- component tree: `trees/screen-contact-id--delete.json`
- API calls on load: GET /api/contacts/1 -> 200, DELETE /api/contacts/1 -> 200, GET /api/contacts -> 200
- interactions: click #delete-btn

### Screen /contact/:id/edit — update (PUT)  (`/contact/1`)
- reference screenshot: `reference/screen-contact-id-edit--update.png`
- component tree: `trees/screen-contact-id-edit--update.json`
- API calls on load: GET /api/contacts/1 -> 200, PUT /api/contacts/1 -> 200, GET /api/contacts/1 -> 200
- interactions: fill #f-name; fill #f-company; fill #f-notes; fill #f-email; click button.btn.btn-primary

## Design tokens
- colors (by frequency): rgb(27, 34, 48), rgb(255, 255, 255), rgb(91, 102, 117), rgb(227, 230, 234), rgb(214, 51, 108), rgb(59, 91, 219), rgb(246, 247, 249), rgb(47, 158, 68), rgb(240, 140, 0), rgb(134, 142, 150)
- font sizes: 13px, 15px, 20px, 28px
- font family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif
- spacing scale: 2px, 4px, 7.5px, 8px, 12px, 12px 16px, 15px, 16px, 24px, 32px
- radii: 6px, 10px, 999px
- shadows: rgba(20, 30, 50, 0.06) 0px 1px 2px 0px, rgba(20, 30, 50, 0.05) 0px 4px 12px 0px

The full recovered selector->style stylesheet is in `stylesheet.json` (35 rules). Use it to reproduce pixel-faithful CSS.

## Known gaps (not observed — implement sensibly, do not block)
- Server-side business rules only partially observed: only inputs the probes actually sent were tested.
