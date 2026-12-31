import { describe, expect, it } from 'vitest';
import { float16ArrayToFloat32, float16ToFloat32 } from '../float16';

describe('float16ToFloat32', () => {
  it('decodes exact zeros, normals, subnormals, inf, and NaN', () => {
    expect(float16ToFloat32(0x0000)).toBe(0);
    expect(Object.is(float16ToFloat32(0x8000), -0)).toBe(true);
    expect(float16ToFloat32(0x3c00)).toBe(1.0);
    expect(float16ToFloat32(0xc000)).toBe(-2.0);
    expect(float16ToFloat32(0x0001)).toBeCloseTo(5.960464477539063e-8, 12);
    expect(float16ToFloat32(0x7c00)).toBe(Number.POSITIVE_INFINITY);
    expect(float16ToFloat32(0xfc00)).toBe(Number.NEGATIVE_INFINITY);
    expect(Number.isNaN(float16ToFloat32(0x7e00))).toBe(true);
  });

  it('matches known LI-COR Odyssey CLx ChannelSettings values', () => {
    expect(float16ToFloat32(19962)).toBe(23.90625);
    expect(float16ToFloat32(23641)).toBe(278.25);
    expect(float16ToFloat32(15534)).toBeCloseTo(1.169921875, 6);
    expect(float16ToFloat32(16533)).toBeCloseTo(2.291015625, 6);
  });

  it('bulk converts Uint16Array to Float32Array', () => {
    const out = float16ArrayToFloat32(new Uint16Array([0x3c00, 0x4000, 19962]));
    expect(out).toBeInstanceOf(Float32Array);
    expect(Array.from(out)).toEqual([1, 2, 23.90625]);
  });
});
