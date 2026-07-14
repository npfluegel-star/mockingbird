// Brand themes for the scaffolded UI — so a clone LOOKS like the target (a demo cue), not a generic
// admin panel. Presets for the big names; a --url crawl can supply a real theme later (reuse css.js).
// Colors are IP-clean brand cues (public palette), not copied assets/logos.
export const THEMES = {
  gitlab: { title: "GitLab · clone", primary: "#8b4bff", header: "#1f1a34", accent: "#fc6d26" },
  stripe: { title: "Stripe · clone", primary: "#635bff", header: "#0a2540", accent: "#00d4ff" },
  github: { title: "GitHub · clone", primary: "#1f6feb", header: "#24292f", accent: "#2da44e" },
  kubernetes: { title: "Kubernetes · clone", primary: "#326ce5", header: "#0b1a33", accent: "#326ce5" },
  stripe_petstore: { title: "Petstore · clone", primary: "#4f46e5", header: "#111827", accent: "#4f46e5" },
  default: { title: "Mockingbird clone", primary: "#4f46e5", header: "#111827", accent: "#4f46e5" },
};

// pick a theme from the target URL/host (or an explicit name)
export function themeFor(target, explicit) {
  if (explicit && THEMES[explicit]) return { ...THEMES.default, ...THEMES[explicit] };
  const h = String(target || "").toLowerCase();
  const key = /gitlab/.test(h) ? "gitlab" : /stripe/.test(h) ? "stripe" : /github/.test(h) ? "github" : /kubernet|k8s/.test(h) ? "kubernetes" : "default";
  return { ...THEMES.default, ...THEMES[key] };
}
