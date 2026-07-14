// TRIALS — every headline number is a SINGLE run unless proven otherwise (audit R1/B7/F1). This runs an
// async metric-producer k times (fresh instance / randomized order each time) and reports mean ± 95% CI
// per metric, so a claim like "0.85" arrives as "0.85 ± 0.07 (n=10)" instead of an anecdote.

// 95% CI half-width via the normal approximation (z=1.96); for small k the t-factor is close enough for
// a research signal and we always report n so the reader can weigh it.
export function stats(values) {
  const xs = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  const n = xs.length;
  if (!n) return { n: 0, mean: null, std: null, ci95: null, lo: null, hi: null };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1) : 0;
  const std = Math.sqrt(variance);
  const ci95 = n > 1 ? 1.96 * (std / Math.sqrt(n)) : null;
  const r = (x) => (x == null ? null : Math.round(x * 1000) / 1000);
  return { n, mean: r(mean), std: r(std), ci95: r(ci95), lo: r(ci95 == null ? mean : mean - ci95), hi: r(ci95 == null ? mean : mean + ci95) };
}

// run producer() k times; collect the numeric metrics named in `metrics` into per-metric stats.
// producer(trialIndex) → an object of { metricName: number }. Non-numeric metrics are ignored.
export async function repeatedTrials(producer, k, metrics) {
  const runs = [];
  for (let i = 0; i < k; i++) runs.push(await producer(i));
  const names = metrics || [...new Set(runs.flatMap((r) => Object.keys(r || {})))];
  const out = {};
  for (const m of names) out[m] = stats(runs.map((r) => r?.[m]));
  return { k, runs, byMetric: out };
}
