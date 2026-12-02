// Session-level cache for downloaded mesh bytes.
//
// WHY: a part's STL is immutable (versions and runs are append-only), but the
// viewport effect is keyed by `versionId` and re-runs whenever the user leaves
// and returns to the preview. Without a cache that means the same 47 MB body is
// fetched again and the progress pill starts over — measured while chasing U21.
//
// WHAT IT STORES: ArrayBuffers, not parsed geometry. A BufferGeometry is owned by
// the scene (disposed on cleanup); sharing one across mounts would hand a stale
// object to the next build. Re-parsing is ~82 ms for a million triangles, which
// is the right trade against re-downloading tens of MB.
//
// LRU by bytes, with a hard cap: an entry larger than the cap is refused (it
// would evict everything and still not fit). `stats()` exists so the behavior is
// testable without a browser.
export interface MeshCacheStats {
  hits: number;
  misses: number;
  bytes: number;
  entries: number;
}

export interface MeshCache {
  get(key: string): ArrayBuffer | undefined;
  set(key: string, buffer: ArrayBuffer): void;
  has(key: string): boolean;
  stats(): MeshCacheStats;
  clear(): void;
}

// One shared pool for versions AND runs: a per-kind cap let an 80 MB part sit
// alone in each pool and get evicted by the next one. 256 MB holds three 80 MB
// entries (240 MB) with room to spare, and bounds the whole viewport cache.
export const MESH_CACHE_MAX_BYTES = 256 * 1024 * 1024;
export const sharedMeshCache = createMeshCache(MESH_CACHE_MAX_BYTES);

export function createMeshCache(maxBytes: number): MeshCache {
  const cap = Math.max(0, Math.floor(maxBytes));
  const map = new Map<string, ArrayBuffer>();
  let bytes = 0;
  let hits = 0;
  let misses = 0;

  const evict = () => {
    while (bytes > cap && map.size > 0) {
      const oldest = map.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      const old = map.get(oldest)!;
      map.delete(oldest);
      bytes -= old.byteLength;
    }
  };

  return {
    get(key) {
      const hit = map.get(key);
      if (!hit) { misses++; return undefined; }
      hits++;
      // Refresh recency: delete + set moves it to the tail.
      map.delete(key);
      map.set(key, hit);
      return hit;
    },
    set(key, buffer) {
      if (!buffer || buffer.byteLength > cap) return;
      const previous = map.get(key);
      if (previous) { bytes -= previous.byteLength; map.delete(key); }
      map.set(key, buffer);
      bytes += buffer.byteLength;
      evict();
    },
    has(key) { return map.has(key); },
    stats() { return { hits, misses, bytes, entries: map.size }; },
    clear() { map.clear(); bytes = 0; hits = 0; misses = 0; },
  };
}
