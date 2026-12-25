/** Caches successful results for `ttl` ms and shares one in-flight call between identical requests. */
export function cached(fn, ttl, max = 2000) {
  const store = new Map();
  return (...args) => {
    const key = JSON.stringify(args);
    const hit = store.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = Promise.resolve().then(() => fn(...args));
    if (store.size >= max) store.delete(store.keys().next().value);
    store.set(key, { value, until: Date.now() + ttl });
    value.catch(() => store.delete(key));
    return value;
  };
}

/** Runs tasks at most `width` at a time and returns allSettled-style results. */
export async function pool(tasks, width) {
  const out = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, tasks.length) }, async () => {
    while (next < tasks.length) {
      const i = next++;
      try { out[i] = { ok: true, value: await tasks[i]() }; } catch (error) { out[i] = { ok: false, error }; }
    }
  }));
  return out;
}
