import type { RawChannelBuffer } from '../types/project';

export interface SampledRawPlane {
  width: number;
  height: number;
  data: Float32Array;
  isBrightBg: boolean;
  saturationCeiling: number;
}

const rawPlaneCache = new Map<string, SampledRawPlane>();
const MAX_CACHE_ENTRIES = 24;

function cacheGet(key: string): SampledRawPlane | undefined {
  const hit = rawPlaneCache.get(key);
  if (!hit) return undefined;
  rawPlaneCache.delete(key);
  rawPlaneCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, plane: SampledRawPlane): void {
  if (rawPlaneCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = rawPlaneCache.keys().next().value;
    if (oldest) rawPlaneCache.delete(oldest);
  }
  rawPlaneCache.set(key, plane);
}

export function clearRawSamplerCache(): void {
  rawPlaneCache.clear();
}

function computeRotatedDims(width: number, height: number, rotationDeg: number): {
  width: number;
  height: number;
} {
  const norm = ((rotationDeg % 360) + 360) % 360;
  if (Math.abs(norm) < 1e-4 || Math.abs(norm - 180) < 1e-4) {
    return { width, height };
  }
  if (Math.abs(norm - 90) < 1e-4 || Math.abs(norm - 270) < 1e-4) {
    return { width: height, height: width };
  }
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return {
    width: Math.ceil(width * cos + height * sin),
    height: Math.ceil(width * sin + height * cos),
  };
}

/**
 * Determine whether a channel is bright-background (e.g. 8-bit film/brightfield scan),
 * matching the heuristic used by `computeAutoLevels` in `imageRenderer.ts`.
 */
export function detectIsBrightBg(channel: RawChannelBuffer): boolean {
  return (
    channel.sampleFormat === 1 &&
    channel.bitDepth === 8 &&
    channel.p50 > (channel.min + channel.max) * 0.5
  );
}

/**
 * Determine the sensor saturation ceiling for a raw channel buffer.
 */
export function detectSaturationCeiling(channel: RawChannelBuffer): number {
  if (channel.sampleFormat === 1) {
    if (channel.bitDepth <= 8) return 255;
    if (channel.bitDepth <= 16) return 65535;
    return 4294967295;
  }
  // IEEE float16 (max finite = 65504) or float32 scans with LI-COR-like range
  if (channel.bitDepth === 16 || channel.max >= 65000) {
    return 65500;
  }
  return Infinity;
}

/**
 * Resample raw unmodified linear `Float32Array` pixel values into the exact same rotated/flipped
 * coordinate frame as `rotateCanvas` in `imageRenderer.ts`.
 * Out-of-bounds rotated corners are written as `NaN` so they never skew medians or sums.
 */
export function sampleRotatedRawBuffer(
  channel: RawChannelBuffer,
  rotationDeg: number,
  flipH: boolean,
  flipV: boolean
): SampledRawPlane {
  const isBrightBg = detectIsBrightBg(channel);
  const saturationCeiling = detectSaturationCeiling(channel);

  const isIdentity = Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV;
  if (isIdentity) {
    return {
      width: channel.width,
      height: channel.height,
      data: channel.data,
      isBrightBg,
      saturationCeiling,
    };
  }

  const key = `raw:${channel.sha256}:${channel.width}x${channel.height}:${rotationDeg.toFixed(3)}:${flipH ? 1 : 0}:${flipV ? 1 : 0}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const srcW = channel.width;
  const srcH = channel.height;
  const src = channel.data;
  const dstDims = computeRotatedDims(srcW, srcH, rotationDeg);
  const dstW = dstDims.width;
  const dstH = dstDims.height;
  const dst = new Float32Array(dstW * dstH);

  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const halfDstW = dstW / 2;
  const halfDstH = dstH / 2;
  const halfSrcW = srcW / 2;
  const halfSrcH = srcH / 2;
  const fH = flipH ? -1 : 1;
  const fV = flipV ? -1 : 1;

  for (let dy = 0; dy < dstH; dy++) {
    const ry = dy + 0.5 - halfDstH;
    const rowOffset = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const rx = dx + 0.5 - halfDstW;
      // Inverse of: rotate(+rad) then scale(fH, fV)
      const u = rx * cos + ry * sin;
      const v = -rx * sin + ry * cos;
      const sx = fH * u + halfSrcW - 0.5;
      const sy = fV * v + halfSrcH - 0.5;

      if (sx < -0.5 || sx > srcW - 0.5 || sy < -0.5 || sy > srcH - 0.5) {
        dst[rowOffset + dx] = Number.NaN;
        continue;
      }

      const cx = Math.max(0, Math.min(srcW - 1, sx));
      const cy = Math.max(0, Math.min(srcH - 1, sy));
      const x0 = Math.floor(cx);
      const y0 = Math.floor(cy);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y1 = Math.min(srcH - 1, y0 + 1);
      const fx = cx - x0;
      const fy = cy - y0;

      const v00 = src[y0 * srcW + x0];
      const v10 = src[y0 * srcW + x1];
      const v01 = src[y1 * srcW + x0];
      const v11 = src[y1 * srcW + x1];

      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      dst[rowOffset + dx] = top + (bot - top) * fy;
    }
  }

  const plane: SampledRawPlane = {
    width: dstW,
    height: dstH,
    data: dst,
    isBrightBg,
    saturationCeiling,
  };
  cacheSet(key, plane);
  return plane;
}

/**
 * Convert a raw pixel value into positive signal intensity orientation.
 * Fluorescence (dark bg) stays as-is; brightfield/inverted uses `maxVal - rawVal`.
 */
export function getOrientedSignalValue(
  rawVal: number,
  isBrightBg: boolean,
  invertOverride?: boolean,
  maxVal = 255
): number {
  if (!Number.isFinite(rawVal)) return Number.NaN;
  const shouldInvert = invertOverride ?? isBrightBg;
  return shouldInvert ? Math.max(0, maxVal - rawVal) : rawVal;
}

export function getInvertCeiling(plane: SampledRawPlane): number {
  return Number.isFinite(plane.saturationCeiling) ? plane.saturationCeiling : 255;
}
