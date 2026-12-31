import { describe, expect, it } from 'vitest';
import { decodeTiff } from '../tiffDecoder';
import { encodeTiffFromRgba } from '../tiffEncoder';

describe('tiffEncoder round-trip', () => {
  it('encodes uncompressed RGB TIFF with DPI tags and decodes identically', () => {
    const w = 16;
    const h = 8;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const val = Math.round(((x + y) / (w + h - 2)) * 255);
        const o = (y * w + x) * 4;
        rgba[o] = val;
        rgba[o + 1] = val;
        rgba[o + 2] = val;
        rgba[o + 3] = 255;
      }
    }

    const tiff = encodeTiffFromRgba(rgba, w, h, 600);
    const decoded = decodeTiff(tiff);

    expect(decoded.width).toBe(w);
    expect(decoded.height).toBe(h);
    expect(decoded.xResolution).toBe(600);
    expect(decoded.yResolution).toBe(600);
    expect(decoded.resolutionUnit).toBe(2);
    expect(decoded.data[0]).toBeCloseTo(0, 1);
    expect(decoded.data[w * h - 1]).toBeCloseTo(255, 1);
  });
});
