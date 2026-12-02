// Acceptance for the session mesh-byte cache (U21 follow-up).
//
// The viewport re-runs its load effect when the user leaves and returns; the
// cache is what stops that from re-downloading an immutable STL. This pins the
// three properties that matter: same bytes come back, eviction is LRU by bytes,
// and an entry that cannot fit is refused instead of clearing the cache.
//
//   node scripts/accept-mesh-cache.mjs
import { createMeshCache, MESH_CACHE_MAX_BYTES } from '../src/client/mesh-cache.ts';

let failures = 0;
const check = (ok, label, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`); };
const bytes = (n) => new ArrayBuffer(n);

// ---------------------------------------------------------------- hit / identity
{
  const cache = createMeshCache(100);
  const a = bytes(10);
  check(cache.get('a') === undefined, 'a miss returns undefined');
  cache.set('a', a);
  check(cache.get('a') === a, 'a hit returns the same ArrayBuffer (no copy)');
  check(cache.has('a'), 'has() agrees with get()');
  const s = cache.stats();
  check(s.hits === 1 && s.misses === 1 && s.bytes === 10 && s.entries === 1, 'stats count hits/misses/bytes', JSON.stringify(s));
}

// ---------------------------------------------------------------- LRU by bytes
{
  const cache = createMeshCache(12);
  cache.set('a', bytes(4));
  cache.set('b', bytes(4));
  cache.set('c', bytes(4));
  cache.get('a'); // a becomes most recent; b is now oldest
  cache.set('d', bytes(4)); // evicts b, not a
  check(!cache.has('b') && cache.has('a') && cache.has('c') && cache.has('d'), 'eviction removes the least recently used entry', JSON.stringify(cache.stats()));
  check(cache.stats().bytes === 12, 'bytes stay within the cap');
}

// ---------------------------------------------------------------- over-cap entry
{
  const cache = createMeshCache(8);
  cache.set('small', bytes(4));
  cache.set('huge', bytes(9));
  check(!cache.has('huge') && cache.has('small'), 'an entry larger than the cap is refused, not evicted-around', JSON.stringify(cache.stats()));
  cache.set('exact', bytes(8));
  check(cache.has('exact') && !cache.has('small'), 'an entry exactly at the cap is accepted and evicts what it must', JSON.stringify(cache.stats()));
}

// ---------------------------------------------------------------- overwrite / clear
{
  const cache = createMeshCache(100);
  cache.set('k', bytes(5));
  cache.set('k', bytes(7));
  check(cache.stats().bytes === 7 && cache.stats().entries === 1, 'overwriting a key does not double-count bytes', JSON.stringify(cache.stats()));
  cache.clear();
  check(cache.stats().bytes === 0 && cache.stats().entries === 0 && !cache.has('k'), 'clear empties bytes and entries');
}

// ---------------------------------------------------------------- 3 × 80 MB in 256 MB
{
  const cache = createMeshCache(MESH_CACHE_MAX_BYTES);
  const mb = 1024 * 1024;
  // Only byteLength is read by the LRU, so the accounting can be pinned without
  // allocating 240 MB in CI.
  const shaped = (n) => ({ byteLength: n });
  for (let i = 1; i <= 3; i++) cache.set(`p${i}`, shaped(80 * mb));
  check(cache.stats().entries === 3 && cache.stats().bytes === 240 * mb,
    'three 80 MB entries fit in the 256 MB pool', JSON.stringify(cache.stats()));
  cache.set('p4', shaped(80 * mb));
  check(!cache.has('p1') && cache.has('p2') && cache.has('p3') && cache.has('p4'),
    'a fourth 80 MB entry evicts only the oldest', JSON.stringify(cache.stats()));
}

// ---------------------------------------------------------------- negative control
{
  const cache = createMeshCache(4);
  cache.set('a', bytes(4));
  cache.set('b', bytes(4));
  check(!cache.has('a') && cache.has('b'), 'the eviction test can fail (negative control)');
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nOK');
process.exit(failures ? 1 : 0);
