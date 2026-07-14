// Bounded-concurrency map: run `fn` over `items` with at most `limit` in flight, preserving RESULT
// ORDER (results[i] corresponds to items[i]) so concurrent recovery is deterministic vs sequential.
// A failing item's result is the thrown error's return (fn should handle its own errors).
export async function mapLimit(items, limit, fn) {
  const list = [...items];
  const results = new Array(list.length);
  let next = 0;
  const n = Math.max(1, Math.min(limit || 1, list.length || 1));
  const worker = async () => {
    while (true) {
      const i = next++;
      if (i >= list.length) return;
      results[i] = await fn(list[i], i);
    }
  };
  await Promise.all(Array.from({ length: n }, worker));
  return results;
}
