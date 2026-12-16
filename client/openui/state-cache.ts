// Bounded LRU cache for per-block form/reactive state across timeline virtualization
// and tab switches, shared by both native and web renderers.

const MAX_ENTRIES = 200;

const cache = new Map<string, Record<string, unknown>>();

export function getBlockState(key: string): Record<string, unknown> | undefined {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  // Refresh recency on read.
  cache.delete(key);
  cache.set(key, value);
  return value;
}

export function setBlockState(key: string, state: Record<string, unknown>): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, state);
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}
