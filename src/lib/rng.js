// Deterministic seeded RNG.
//
// Used only by the synthetic connector modes. Seeding from the VIN means a given
// car reports the same modeled cost on every run — a dashboard whose numbers
// drift when nothing changed trains people to ignore it.

/** xmur3 string hash -> 32-bit seed. */
function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

/** mulberry32 PRNG. Returns a function producing floats in [0, 1). */
export function makeRng(seed) {
  let a = xmur3(String(seed))();
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Normally-distributed value, clamped. Box-Muller on a seeded uniform. */
export function gaussian(rng, mean, stdDev, min = -Infinity, max = Infinity) {
  const u = Math.max(rng(), 1e-9);
  const v = rng();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.min(max, Math.max(min, mean + z * stdDev));
}
