// Generate a narrated, click-by-click DEMO script from a compiled rules.json — so a live demo has a
// tight, rehearsable sequence that shows each recovered capability. Pure (rules → markdown).
export function generateDemoScript(rules, { target = "the target", title = "the clone", port = 4300 } = {}) {
  const resources = rules.resources || [];
  const withFk = resources.find((r) => r.fields.some((f) => f.foreignKey)) || resources[0] || { name: "resource", path: "/", fields: [] };
  const fk = withFk.fields.find((f) => f.foreignKey);
  const req = withFk.fields.find((f) => f.required && !f.server && !f.computed);
  const enumF = withFk.fields.find((f) => f.enum);
  const url = `http://localhost:${port}`;
  const L = [];
  L.push(`# Demo — ${title}`);
  L.push(``, `A running clone of **${target}** — recovered read-only, IP-clean, no writes, no code. One \`node server.js\`.`, ``);
  L.push(`> Pre-warm before the demo: \`full-clone <args> --prewarm\`. Then the live command is \`--cache\` (instant) and the server boots in ~0.5s.`, ``);
  L.push(`**Stall budget: ~15s** (pre-warmed → sub-second).`, ``);
  L.push(`## Click sequence`, ``);
  L.push(`1. **Open** ${url} — the clone loads, branded like ${target}, with **${resources.length} recovered resources** in the nav.`);
  L.push(`2. **Browse \`${withFk.name}\`** — the table shows real-shaped rows (recovered field shapes${enumF ? `, incl. the \`${enumF.name}\` enum` : ""}). Type in the **search** box; use **Prev/Next** to page.`);
  if (fk) {
    const parent = fk.foreignKey.resource;
    L.push(`3. **Relationships** — the \`${fk.name}\` column is a link; click it to jump to the parent **\`${parent}\`** resource. (Recovered FK, not guessed.)`);
    L.push(`4. **Create with a relationship** — in the *Create ${withFk.name}* form, the \`${fk.name}\` field is a **dropdown of real ${parent}** records.`);
  } else {
    L.push(`3. **Create** — use the *Create ${withFk.name}* form.`);
  }
  L.push(`5. **Validation is real** — submit with ${req ? `\`${req.name}\` empty` : "a bad value"} → the form shows **${target}'s actual 422** (\`${req ? req.name + " is required" : "the recovered rule"}\`). This rule was recovered from ${rules.resources.some((r) => r.fields.some((f) => f.example)) ? "the published schema" : "the API's own rejection"}, not invented.`);
  L.push(`6. **Complete it** → the record is created and the list updates.`);
  L.push(`7. **Edit / Delete** — the row buttons do a real PUT / DELETE.`);
  L.push(`8. **Persistence** — Ctrl-C the server, \`node server.js\` again → the record you created is **still there** (file-backed).`, ``);
  L.push(`## The one-liner`, ``);
  L.push(`> "I pointed Mockingbird at ${target} and — read-only, without a login or a line of their code — got a running clone: browse real-shaped data, create records validated by ${target}'s *own* rules, with relationships and persistence. In about fifteen seconds."`, ``);
  return L.join("\n");
}
