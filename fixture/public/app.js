// Contacts SPA — hash-routed, fetch-driven. Three screens:
//   #/                list
//   #/contact/:id     detail
//   #/new, #/contact/:id/edit   form
// Deliberately a "nice UI over a CRUD API" — the archetype Mockingbird targets.

const app = document.getElementById("app");
const STATUSES = ["Lead", "Active", "Archived"];

async function api(path, opts) {
  const res = await fetch("/api" + path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  const body = res.status === 204 ? null : await res.json();
  return { ok: res.ok, status: res.status, body };
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

function badge(status) {
  return `<span class="badge badge-${esc(status)}">${esc(status)}</span>`;
}

// ---- screens ----------------------------------------------------------------

async function renderList() {
  app.innerHTML = `<div class="loading">Loading…</div>`;
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const status = params.get("status") || "";
  const q = params.get("q") || "";
  const query = new URLSearchParams();
  if (status) query.set("status", status);
  if (q) query.set("q", q);
  const { body } = await api("/contacts" + (query.toString() ? "?" + query : ""));

  const rows = body.contacts
    .map(
      (c) => `
      <tr data-id="${c.id}">
        <td class="cell-name">${esc(c.name)}</td>
        <td class="cell-muted">${esc(c.email)}</td>
        <td class="cell-muted">${esc(c.company)}</td>
        <td>${badge(c.status)}</td>
      </tr>`
    )
    .join("");

  app.innerHTML = `
    <div class="page-head">
      <h2>Contacts</h2>
      <a class="btn btn-primary" href="#/new">+ New contact</a>
    </div>
    <div class="toolbar">
      <input id="search" type="search" placeholder="Search name, email, company…" value="${esc(q)}" />
      <select id="filter-status">
        <option value="">All statuses</option>
        ${STATUSES.map((s) => `<option value="${s}" ${s === status ? "selected" : ""}>${s}</option>`).join("")}
      </select>
    </div>
    <div class="card">
      ${
        body.contacts.length
          ? `<table>
               <thead><tr><th>Name</th><th>Email</th><th>Company</th><th>Status</th></tr></thead>
               <tbody>${rows}</tbody>
             </table>`
          : `<div class="empty">No contacts match.</div>`
      }
    </div>`;

  app.querySelectorAll("tbody tr").forEach((tr) => {
    tr.addEventListener("click", () => (location.hash = `#/contact/${tr.dataset.id}`));
  });
  const apply = () => {
    const p = new URLSearchParams();
    const sv = app.querySelector("#search").value.trim();
    const fv = app.querySelector("#filter-status").value;
    if (sv) p.set("q", sv);
    if (fv) p.set("status", fv);
    location.hash = "#/" + (p.toString() ? "?" + p : "");
  };
  app.querySelector("#filter-status").addEventListener("change", apply);
  app.querySelector("#search").addEventListener("change", apply);
}

async function renderDetail(id) {
  app.innerHTML = `<div class="loading">Loading…</div>`;
  const { ok, body } = await api(`/contacts/${id}`);
  if (!ok) {
    app.innerHTML = `<div class="empty">Contact not found. <a href="#/">Back to list</a></div>`;
    return;
  }
  app.innerHTML = `
    <div class="page-head">
      <h2>${esc(body.name)}</h2>
      <a class="btn btn-secondary" href="#/">← Back</a>
    </div>
    <div class="card">
      <dl class="detail-grid">
        <dt>Status</dt><dd>${badge(body.status)}</dd>
        <dt>Email</dt><dd>${esc(body.email)}</dd>
        <dt>Company</dt><dd>${esc(body.company) || "<span class='cell-muted'>—</span>"}</dd>
        <dt>Notes</dt><dd>${esc(body.notes) || "<span class='cell-muted'>—</span>"}</dd>
        <dt>Updated</dt><dd class="cell-muted">${esc(body.updatedAt)}</dd>
      </dl>
      <div class="detail-actions">
        <a class="btn btn-primary" href="#/contact/${id}/edit">Edit</a>
        <button class="btn btn-danger" id="delete-btn">Delete</button>
      </div>
    </div>`;
  app.querySelector("#delete-btn").addEventListener("click", async () => {
    await api(`/contacts/${id}`, { method: "DELETE" });
    location.hash = "#/";
  });
}

async function renderForm(id) {
  app.innerHTML = `<div class="loading">Loading…</div>`;
  let data = { name: "", email: "", company: "", status: "Lead", notes: "" };
  if (id) {
    const { ok, body } = await api(`/contacts/${id}`);
    if (!ok) {
      app.innerHTML = `<div class="empty">Contact not found. <a href="#/">Back</a></div>`;
      return;
    }
    data = body;
  }
  const field = (name, label, value, type = "text") => `
    <div class="field">
      <label for="f-${name}">${label}</label>
      <input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" />
      <div class="error" data-error="${name}"></div>
    </div>`;

  app.innerHTML = `
    <div class="page-head">
      <h2>${id ? "Edit contact" : "New contact"}</h2>
      <a class="btn btn-secondary" href="${id ? `#/contact/${id}` : "#/"}">Cancel</a>
    </div>
    <form class="card" id="contact-form" novalidate>
      ${field("name", "Name", data.name)}
      ${field("email", "Email", data.email, "email")}
      ${field("company", "Company", data.company)}
      <div class="field">
        <label for="f-status">Status</label>
        <select id="f-status" name="status">
          ${STATUSES.map((s) => `<option value="${s}" ${s === data.status ? "selected" : ""}>${s}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label for="f-notes">Notes</label>
        <textarea id="f-notes" name="notes">${esc(data.notes)}</textarea>
      </div>
      <div class="form-actions">
        <button class="btn btn-primary" type="submit">${id ? "Save changes" : "Create contact"}</button>
        <a class="btn btn-secondary" href="${id ? `#/contact/${id}` : "#/"}">Cancel</a>
      </div>
    </form>`;

  app.querySelector("#contact-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    app.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
    const payload = {
      name: app.querySelector("#f-name").value,
      email: app.querySelector("#f-email").value,
      company: app.querySelector("#f-company").value,
      status: app.querySelector("#f-status").value,
      notes: app.querySelector("#f-notes").value,
    };
    const { ok, status, body } = await api(id ? `/contacts/${id}` : "/contacts", {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    if (ok) {
      location.hash = `#/contact/${id || body.id}`;
    } else if (status === 422) {
      for (const [k, msg] of Object.entries(body.errors || {})) {
        const el = app.querySelector(`[data-error="${k}"]`);
        if (el) el.textContent = msg;
      }
    }
  });
}

// ---- router -----------------------------------------------------------------

function router() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const path = hash.split("?")[0];
  let m;
  if (path === "/" || path === "") return renderList();
  if (path === "/new") return renderForm(null);
  if ((m = path.match(/^\/contact\/(\d+)\/edit$/))) return renderForm(m[1]);
  if ((m = path.match(/^\/contact\/(\d+)$/))) return renderDetail(m[1]);
  app.innerHTML = `<div class="empty">Page not found. <a href="#/">Back to list</a></div>`;
}

window.addEventListener("hashchange", router);
window.addEventListener("load", router);
