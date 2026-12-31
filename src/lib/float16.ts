/**
 * Exact IEEE-754 binary16 (half-precision float) to float32 conversion.
 * Handles normal numbers, subnormals, signed zero, ±Infinity, and NaN.
 */
export function float16ToFloat32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;

  if (e === 0) {
    // Zero or subnormal
    if (f === 0) return s ? -0 : 0;
    return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 0x1f) {
    return f ? Number.NaN : s ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

/**
 * Bulk convert little-endian or big-endian IEEE float16 Uint16Array into Float32Array.
 */
export function float16ArrayToFloat32(src: Uint16Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    out[i] = float16ToFloat32(src[i]);
  }
  return out;
}
