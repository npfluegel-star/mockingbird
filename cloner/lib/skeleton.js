// Render a recovered component tree (pruneTree output) as an HTML skeleton: the exact
// tag + class + identifying-attribute structure the structural conformance layer checks,
// with text replaced by {{placeholder}} markers (never the original content). Large
// repeated sibling runs collapse to one block + a "repeat ×N" marker so the structural
// shape AND element counts are reproducible without bloating the brief.

function classesOf(node) {
  // pruneTree's selector is "." + sorted classes, or just the tag
  if (node.selector && node.selector.startsWith(".")) return node.selector.slice(1).split(".").filter(Boolean);
  return [];
}

function openTag(node) {
  const a = [];
  const cls = classesOf(node);
  if (cls.length) a.push(`class="${cls.join(" ")}"`);
  if (node.id) a.push(`id="${node.id}"`);
  if (node.testid) a.push(`data-testid="${node.testid}"`);
  if (node.role) a.push(`role="${node.role}"`);
  if (node.type) a.push(`type="${node.type}"`);
  if (node.name) a.push(`name="${node.name}"`);
  if (node.href) a.push(`href="${node.href === "#" ? "#" : "{{href}}"}"`);
  // validation wiring (surfaces the exact error element + field mapping to the builder)
  if (node.dataError) a.push(`data-error="${node.dataError}"`);
  if (node.ariaInvalid) a.push(`aria-invalid="${node.ariaInvalid}"`);
  if (node.noValidate) a.push("novalidate");
  return `<${node.tag}${a.length ? " " + a.join(" ") : ""}>`;
}

const VOID = new Set(["img", "input", "br", "hr", "meta", "link", "source", "area"]);

// signature used to detect consecutive repeated siblings (same tag + class shape)
function sig(node) {
  return node.tag + "|" + classesOf(node).slice().sort().join(".");
}

export function treeToSkeleton(node, depth = 0) {
  const pad = "  ".repeat(depth);
  const open = openTag(node);
  if (VOID.has(node.tag)) return `${pad}${open}`;

  const kids = node.children || [];
  const text = node.text ? "{{text}}" : "";
  if (!kids.length) return `${pad}${open}${text}</${node.tag}>`;

  // collapse runs of >=3 consecutive same-signature siblings
  const lines = [];
  let i = 0;
  while (i < kids.length) {
    let j = i + 1;
    while (j < kids.length && sig(kids[j]) === sig(kids[i])) j++;
    const run = j - i;
    if (run >= 3) {
      lines.push(`${"  ".repeat(depth + 1)}<!-- repeat the next block ×${run} -->`);
      lines.push(treeToSkeleton(kids[i], depth + 1));
    } else {
      for (let k = i; k < j; k++) lines.push(treeToSkeleton(kids[k], depth + 1));
    }
    i = j;
  }
  const inner = (text ? `${"  ".repeat(depth + 1)}${text}\n` : "") + lines.join("\n");
  return `${pad}${open}\n${inner}\n${pad}</${node.tag}>`;
}
