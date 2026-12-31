// The moving particles repeatedly sample the same time slices of native
// @chriscourses/perlin-noise 1.0.6. Cache only exact z-axis cosine weights;
// continuously changing x/y coordinates rarely repeat and must not evict them.
// Keep upstream's formula and fail the build if its implementation changes.
module.exports = function cacheNoise(source) {
  const interpolation = 'const scaled_cosine = (i) => 0.5 * (1.0 - Math.cos(i * Math.PI))';
  const zWeight = 'n1 += scaled_cosine(zf) * (n2 - n1)';
  if (source.split(interpolation).length !== 2 || source.split(zWeight).length !== 2) {
    throw new Error('Unexpected perlin-noise interpolation; review the cache before updating the dependency.');
  }
  return source.replace(interpolation, `${interpolation}
const zCosineCache = new Map();
const z_cosine = (i) => {
    let value = zCosineCache.get(i);
    if (value === undefined) {
        if (zCosineCache.size >= 8192) zCosineCache.clear();
        value = scaled_cosine(i);
        zCosineCache.set(i, value);
    }
    return value;
};`).replace(zWeight, 'n1 += z_cosine(zf) * (n2 - n1)');
};
