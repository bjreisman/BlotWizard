import type {
  BlotAsset,
  BlotStrip,
  CropRect,
  LevelsSettings,
  RawChannelBuffer,
} from '../types/project';

export interface SampledRawPlane {
  width: number;
  height: number;
  data: Float32Array;
  isBrightBg: boolean;
  saturationCeiling: number;
  /** Finite intensity reference used for dark-on-light signal inversion, independent of sensor saturation detection. */
  invertCeiling?: number;
  source?: {
    width: number;
    height: number;
    data: Float32Array;
    rotationDeg: number;
    flipH: boolean;
    flipV: boolean;
  };
}

interface CachedRotatedGeometry {
  width: number;
  height: number;
  data: Float32Array;
}

const rawPlaneCache = new Map<string, CachedRotatedGeometry>();
const MAX_CACHE_ENTRIES = 24;

function cacheGet(key: string): CachedRotatedGeometry | undefined {
  const hit = rawPlaneCache.get(key);
  if (!hit) return undefined;
  rawPlaneCache.delete(key);
  rawPlaneCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, geom: CachedRotatedGeometry): void {
  if (rawPlaneCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = rawPlaneCache.keys().next().value;
    if (oldest) rawPlaneCache.delete(oldest);
  }
  rawPlaneCache.set(key, geom);
}

/**
 * Shared cache identity key for a raw channel buffer across geometry and render caches.
 */
export function channelIdentityKey(channel: RawChannelBuffer): string {
  return `${channel.sha256}:p${channel.tiffPageIndex ?? 0}:${channel.channelName}:${channel.width}x${channel.height}`;
}

export function clearRawSamplerCache(): void {
  rawPlaneCache.clear();
}

export function computeRotatedDims(width: number, height: number, rotationDeg: number): {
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

export interface Point2D {
  x: number;
  y: number;
}

export interface BlotTransform {
  rotationDeg: number;
  flipH: boolean;
  flipV: boolean;
}

function isIdentityTransform(t: BlotTransform): boolean {
  return Math.abs(t.rotationDeg) < 1e-4 && !t.flipH && !t.flipV;
}

/**
 * Exact inverse of `rotateCanvas` / `sampleRotatedRawBuffer` in continuous edge coordinates:
 * maps a point `(dx, dy)` in the rotated/flipped padded buffer back into the raw unrotated image.
 */
export function rotatedToRawPoint(
  dx: number,
  dy: number,
  srcWidth: number,
  srcHeight: number,
  rotationDeg: number,
  flipH = false,
  flipV = false
): Point2D {
  if (Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV) {
    return { x: dx, y: dy };
  }
  const dstDims = computeRotatedDims(srcWidth, srcHeight, rotationDeg);
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = dx - dstDims.width / 2;
  const ry = dy - dstDims.height / 2;
  const fx = rx * cos + ry * sin;
  const fy = -rx * sin + ry * cos;
  const u = (flipH ? -1 : 1) * fx;
  const v = (flipV ? -1 : 1) * fy;
  return { x: u + srcWidth / 2, y: v + srcHeight / 2 };
}

/**
 * Exact forward transform matching `rotateCanvas` / `sampleRotatedRawBuffer` in continuous edge coordinates:
 * maps a point `(sx, sy)` in the raw unrotated image into the rotated/flipped padded buffer.
 */
export function rawToRotatedPoint(
  sx: number,
  sy: number,
  srcWidth: number,
  srcHeight: number,
  rotationDeg: number,
  flipH = false,
  flipV = false
): Point2D {
  if (Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV) {
    return { x: sx, y: sy };
  }
  const dstDims = computeRotatedDims(srcWidth, srcHeight, rotationDeg);
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const fx = (flipH ? -1 : 1) * (sx - srcWidth / 2);
  const fy = (flipV ? -1 : 1) * (sy - srcHeight / 2);
  const rx = fx * cos - fy * sin;
  const ry = fx * sin + fy * cos;
  return { x: rx + dstDims.width / 2, y: ry + dstDims.height / 2 };
}

/**
 * Project a strip's 4 crop corners from its own rotated/flipped coordinate frame back to raw unrotated
 * blot coordinates (or onward into an optional `viewTransform` frame).
 */
export function projectCropCornersToView(
  crop: { x: number; y: number; width: number; height: number },
  srcWidth: number,
  srcHeight: number,
  stripTransform: BlotTransform,
  viewTransform?: BlotTransform
): [Point2D, Point2D, Point2D, Point2D] {
  const corners: [Point2D, Point2D, Point2D, Point2D] = [
    { x: crop.x, y: crop.y },
    { x: crop.x + crop.width, y: crop.y },
    { x: crop.x + crop.width, y: crop.y + crop.height },
    { x: crop.x, y: crop.y + crop.height },
  ];

  const target: BlotTransform = viewTransform ?? { rotationDeg: 0, flipH: false, flipV: false };
  if (
    Math.abs(stripTransform.rotationDeg - target.rotationDeg) < 1e-4 &&
    stripTransform.flipH === target.flipH &&
    stripTransform.flipV === target.flipV
  ) {
    return corners;
  }

  return corners.map((c) => {
    const raw = rotatedToRawPoint(
      c.x,
      c.y,
      srcWidth,
      srcHeight,
      stripTransform.rotationDeg,
      stripTransform.flipH,
      stripTransform.flipV
    );
    if (isIdentityTransform(target)) return raw;
    return rawToRotatedPoint(
      raw.x,
      raw.y,
      srcWidth,
      srcHeight,
      target.rotationDeg,
      target.flipH,
      target.flipV
    );
  }) as [Point2D, Point2D, Point2D, Point2D];
}

/**
 * Determine whether a channel is bright-background (e.g. 8-bit film/brightfield scan
 * or 16-bit colorimetric white-light ladder capture),
 * matching the heuristic used by `computeAutoLevels` in `imageRenderer.ts`.
 */
export function detectIsBrightBg(channel: RawChannelBuffer): boolean {
  return (
    channel.sampleFormat === 1 &&
    (channel.bitDepth === 8 || channel.bitDepth === 16) &&
    channel.p50 > (channel.min + channel.max) * 0.5
  );
}

/**
 * Determine the sensor saturation ceiling for a raw channel buffer.
 */
export function detectSaturationCeiling(channel: RawChannelBuffer): number {
  if (
    typeof channel.saturationCeiling === 'number' &&
    Number.isFinite(channel.saturationCeiling) &&
    channel.saturationCeiling > 0
  ) {
    return channel.saturationCeiling;
  }
  if (channel.sampleFormat === 1) {
    if (channel.bitDepth <= 8) return 255;
    if (channel.bitDepth <= 16) return 65535;
    return 4294967295;
  }
  // IEEE float16 (max finite = 65504), used by LI-COR Odyssey scans
  if (channel.sampleFormat === 3 && channel.bitDepth === 16) {
    return 65500;
  }
  // Generic float32 scans have no universal 65k sensor ceiling unless explicitly supplied
  return Infinity;
}

/**
 * Determine a finite intensity reference for dark-on-light signal inversion, independent of
 * whether the channel has a known sensor saturation ceiling.
 */
export function detectInvertCeiling(
  channel: RawChannelBuffer,
  saturationCeiling = detectSaturationCeiling(channel)
): number {
  const finiteMax = Number.isFinite(channel.max) && channel.max > 0 ? channel.max : 0;
  if (Number.isFinite(saturationCeiling) && saturationCeiling > 0) {
    return Math.max(saturationCeiling, finiteMax);
  }
  return finiteMax > 0 ? finiteMax : 255;
}

/**
 * Resample raw unmodified linear `Float32Array` pixel values into the exact same rotated/flipped
 * coordinate frame as `rotateCanvas` in `imageRenderer.ts`.
 * Out-of-bounds rotated corners are written as `NaN` so they never skew medians or sums.
 * Only pure pixel geometry is cached; interpretation metadata is computed fresh on every call.
 */
export function sampleRotatedRawBuffer(
  channel: RawChannelBuffer,
  rotationDeg: number,
  flipH: boolean,
  flipV: boolean
): SampledRawPlane {
  const isBrightBg = detectIsBrightBg(channel);
  const saturationCeiling = detectSaturationCeiling(channel);
  const invertCeiling = detectInvertCeiling(channel, saturationCeiling);

  const isIdentity = Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV;
  if (isIdentity) {
    return {
      width: channel.width,
      height: channel.height,
      data: channel.data,
      isBrightBg,
      saturationCeiling,
      invertCeiling,
      source: {
        width: channel.width,
        height: channel.height,
        data: channel.data,
        rotationDeg: 0,
        flipH: false,
        flipV: false,
      },
    };
  }

  const key = `raw:${channelIdentityKey(channel)}:${String(rotationDeg)}:${flipH ? 1 : 0}:${flipV ? 1 : 0}`;
  let geom = cacheGet(key);

  const srcW = channel.width;
  const srcH = channel.height;
  const src = channel.data;

  if (!geom) {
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

    geom = { width: dstW, height: dstH, data: dst };
    cacheSet(key, geom);
  }

  return {
    width: geom.width,
    height: geom.height,
    data: geom.data,
    isBrightBg,
    saturationCeiling,
    invertCeiling,
    source: {
      width: srcW,
      height: srcH,
      data: src,
      rotationDeg,
      flipH,
      flipV,
    },
  };
}

function countSourcePixelsAndSaturationInRect(
  plane: SampledRawPlane,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  invertSignal?: boolean,
  includeTotal = true
): { totalPx: number; saturatedPx: number } {
  const effectiveInvert = invertSignal ?? plane.isBrightBg;
  const checkLow = effectiveInvert;
  const checkHigh = !effectiveInvert;

  if (!includeTotal && checkHigh && !Number.isFinite(plane.saturationCeiling)) {
    return { totalPx: 0, saturatedPx: 0 };
  }

  const isSat = (v: number): boolean => {
    if (checkHigh && v >= plane.saturationCeiling) return true;
    if (checkLow && v <= 0) return true;
    return false;
  };

  const src = plane.source;
  const isIdentity =
    !src ||
    (Math.abs(src.rotationDeg) < 1e-4 && !src.flipH && !src.flipV);

  if (isIdentity) {
    let totalPx = 0;
    let saturatedPx = 0;
    const bx0 = Math.max(0, x0);
    const by0 = Math.max(0, y0);
    const bx1 = Math.min(plane.width, x1);
    const by1 = Math.min(plane.height, y1);
    for (let y = by0; y < by1; y++) {
      const rowOff = y * plane.width;
      for (let x = bx0; x < bx1; x++) {
        const v = plane.data[rowOff + x];
        if (!Number.isFinite(v)) continue;
        if (includeTotal) totalPx++;
        if (isSat(v)) saturatedPx++;
      }
    }
    return { totalPx, saturatedPx };
  }

  // Inverse-project the 4 ROI corners into raw source coordinates to bound the scan tightly
  const corners = [
    rotatedToRawPoint(x0, y0, src.width, src.height, src.rotationDeg, src.flipH, src.flipV),
    rotatedToRawPoint(x1, y0, src.width, src.height, src.rotationDeg, src.flipH, src.flipV),
    rotatedToRawPoint(x1, y1, src.width, src.height, src.rotationDeg, src.flipH, src.flipV),
    rotatedToRawPoint(x0, y1, src.width, src.height, src.rotationDeg, src.flipH, src.flipV),
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
  }

  const sx0 = Math.max(0, Math.floor(minX) - 1);
  const sx1 = Math.min(src.width, Math.ceil(maxX) + 1);
  const sy0 = Math.max(0, Math.floor(minY) - 1);
  const sy1 = Math.min(src.height, Math.ceil(maxY) + 1);

  let totalPx = 0;
  let saturatedPx = 0;
  for (let sy = sy0; sy < sy1; sy++) {
    const rowOff = sy * src.width;
    for (let sx = sx0; sx < sx1; sx++) {
      const v = src.data[rowOff + sx];
      if (!Number.isFinite(v)) continue;
      const sat = isSat(v);
      if (!includeTotal && !sat) continue;
      const mapped = rawToRotatedPoint(
        sx + 0.5,
        sy + 0.5,
        src.width,
        src.height,
        src.rotationDeg,
        src.flipH,
        src.flipV
      );
      if (mapped.x >= x0 && mapped.x < x1 && mapped.y >= y0 && mapped.y < y1) {
        if (includeTotal) totalPx++;
        if (sat) saturatedPx++;
      }
    }
  }
  return { totalPx, saturatedPx };
}

/**
 * Count saturated pixels inside the half-open rotated integer ROI `[x0, x1) x [y0, y1)`.
 * When `plane.source` is attached with a non-identity transform, saturation is evaluated on the
 * original unmodified sensor pixels whose forward-mapped centers fall inside the ROI so bilinear
 * interpolation during leveling never hides clipped pixels.
 */
export function countSaturatedPixelsInRect(
  plane: SampledRawPlane,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  invertSignal?: boolean
): number {
  return countSourcePixelsAndSaturationInRect(plane, x0, y0, x1, y1, invertSignal, false).saturatedPx;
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
  if (
    typeof plane.invertCeiling === 'number' &&
    Number.isFinite(plane.invertCeiling) &&
    plane.invertCeiling > 0
  ) {
    return plane.invertCeiling;
  }
  if (Number.isFinite(plane.saturationCeiling) && plane.saturationCeiling > 0) {
    return plane.saturationCeiling;
  }
  let maxFinite = 0;
  for (let i = 0; i < plane.data.length; i++) {
    const v = plane.data[i];
    if (Number.isFinite(v) && v > maxFinite) maxFinite = v;
  }
  return maxFinite > 0 ? maxFinite : 255;
}

export const EXCESSIVE_BG_CLIP_PCT = 50;

export type PixelClipState = 'none' | 'raw_saturated' | 'display_highlight' | 'background';

/**
 * Classify a single pixel into mutually exclusive publication-integrity clipping states.
 * - Dark-background (fluorescence / chemi):
 *   raw_saturated (v >= ceiling) > display_highlight (v >= levels.max) > background (v < levels.min)
 * - Bright-background (colorimetric / film):
 *   raw_saturated (v <= 0) > display_highlight (v <= levels.min) > background (v > levels.max)
 */
export function classifyPixelClipState(
  v: number,
  levelsMin: number,
  levelsMax: number,
  isBrightBg: boolean,
  saturationCeiling: number
): PixelClipState {
  if (!Number.isFinite(v)) return 'none';
  if (isBrightBg) {
    if (v <= 0) return 'raw_saturated';
    if (v <= levelsMin) return 'display_highlight';
    if (v > levelsMax) return 'background';
    return 'none';
  }
  if (v >= saturationCeiling) return 'raw_saturated';
  if (v >= levelsMax) return 'display_highlight';
  if (v < levelsMin) return 'background';
  return 'none';
}

export interface ChannelClippingStats {
  totalPixels: number;
  rawSaturatedPx: number;
  rawSaturatedPct: number;
  displayHighlightClippedPx: number;
  displayHighlightClippedPct: number;
  backgroundClippedPx: number;
  backgroundClippedPct: number;
  excessiveBackgroundClipping: boolean;
  isBrightBg: boolean;
  saturationCeiling: number;
  preserveBackgroundLevel: number | null;
}

export interface SerializedChannelClippingStats
  extends Omit<ChannelClippingStats, 'saturationCeiling'> {
  saturationCeiling: number | null;
}

export interface StripClippingStats {
  mode: 'single' | 'dual';
  channels: Record<string, ChannelClippingStats>;
  hasRawSaturation: boolean;
  hasDisplayHighlightClipping: boolean;
  hasExcessiveBackgroundClipping: boolean;
  totalRawSaturatedPx: number;
  maxBackgroundClippedPct: number;
}

export interface SerializedStripClippingStats extends Omit<StripClippingStats, 'channels'> {
  channels: Record<string, SerializedChannelClippingStats>;
}

/**
 * Round a value to 4 significant figures strictly outward (`down` floors, `up` ceils)
 * so suggesting a "Preserve Background" display limit never rounds back into the background peak.
 */
function roundPreserveLevel(val: number, direction: 'down' | 'up'): number {
  if (!Number.isFinite(val) || val === 0) return 0;
  const mag = Math.floor(Math.log10(Math.abs(val)));
  const scale = Math.pow(10, 3 - mag);
  const scaled = val * scale;
  const rounded = direction === 'down' ? Math.floor(scaled) : Math.ceil(scaled);
  return rounded / scale;
}

function roundPct(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 10000) / 100 : 0;
}

/**
 * Forward-map raw-saturated unmodified source pixels into rotated destination linear indices
 * (`dy * dstWidth + dx`). Shared by `computeChannelClippingStats` and the 3-state pixel overlay
 * so counts and rendered pixels always agree 1:1 without double-counting.
 */
export function collectRotatedRawSaturatedIndices(
  channel: RawChannelBuffer,
  dstWidth: number,
  dstHeight: number,
  rotationDeg: number,
  flipH: boolean,
  flipV: boolean,
  isBrightBg: boolean,
  satCeiling: number,
  bounds?: { x0: number; y0: number; x1: number; y1: number }
): Set<number> {
  const result = new Set<number>();
  if (Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV) return result;
  if (isBrightBg ? channel.min > 0 : channel.max < satCeiling) return result;

  const srcW = channel.width;
  const srcH = channel.height;
  const src = channel.data;

  const bx0 = bounds ? Math.max(0, bounds.x0) : 0;
  const by0 = bounds ? Math.max(0, bounds.y0) : 0;
  const bx1 = bounds ? Math.min(dstWidth, bounds.x1) : dstWidth;
  const by1 = bounds ? Math.min(dstHeight, bounds.y1) : dstHeight;
  if (bx1 <= bx0 || by1 <= by0) return result;

  let sx0 = 0;
  let sy0 = 0;
  let sx1 = srcW;
  let sy1 = srcH;

  if (bounds) {
    const corners = [
      rotatedToRawPoint(bx0, by0, srcW, srcH, rotationDeg, flipH, flipV),
      rotatedToRawPoint(bx1, by0, srcW, srcH, rotationDeg, flipH, flipV),
      rotatedToRawPoint(bx1, by1, srcW, srcH, rotationDeg, flipH, flipV),
      rotatedToRawPoint(bx0, by1, srcW, srcH, rotationDeg, flipH, flipV),
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
    }
    sx0 = Math.max(0, Math.floor(minX) - 1);
    sx1 = Math.min(srcW, Math.ceil(maxX) + 1);
    sy0 = Math.max(0, Math.floor(minY) - 1);
    sy1 = Math.min(srcH, Math.ceil(maxY) + 1);
  }

  for (let sy = sy0; sy < sy1; sy++) {
    const rowOff = sy * srcW;
    for (let sx = sx0; sx < sx1; sx++) {
      const v = src[rowOff + sx];
      if (!Number.isFinite(v)) continue;
      if (isBrightBg ? v > 0 : v < satCeiling) continue;
      const mapped = rawToRotatedPoint(sx + 0.5, sy + 0.5, srcW, srcH, rotationDeg, flipH, flipV);
      const dx = Math.floor(mapped.x);
      const dy = Math.floor(mapped.y);
      if (dx >= bx0 && dx < bx1 && dy >= by0 && dy < by1) {
        result.add(dy * dstWidth + dx);
      }
    }
  }
  return result;
}

/**
 * Compute three-state saturation and background-clipping statistics inside a crop region
 * (or the full rotated plane when `crop` is omitted). Under non-identity transforms, raw sensor
 * saturation is cross-checked against unmodified source pixels so bilinear interpolation never
 * hides 1-pixel saturated spikes.
 */
export function computeChannelClippingStats(
  channel: RawChannelBuffer,
  levels: Pick<LevelsSettings, 'min' | 'max'>,
  crop?: CropRect,
  transform?: Partial<BlotTransform>
): ChannelClippingStats {
  const rot = transform?.rotationDeg ?? 0;
  const flipH = Boolean(transform?.flipH);
  const flipV = Boolean(transform?.flipV);
  const hasTransform = Math.abs(rot) >= 1e-4 || flipH || flipV;

  const plane = sampleRotatedRawBuffer(channel, rot, flipH, flipV);
  const x0 = crop ? Math.max(0, Math.min(plane.width, Math.round(crop.x))) : 0;
  const y0 = crop ? Math.max(0, Math.min(plane.height, Math.round(crop.y))) : 0;
  const x1 = crop
    ? Math.max(x0, Math.min(plane.width, Math.round(crop.x + crop.width)))
    : plane.width;
  const y1 = crop
    ? Math.max(y0, Math.min(plane.height, Math.round(crop.y + crop.height)))
    : plane.height;

  const boxArea = (x1 - x0) * (y1 - y0);
  const stride = Math.max(1, Math.floor(boxArea / 20000));
  const samples: number[] = [];

  const rawSatIdxSet = hasTransform
    ? collectRotatedRawSaturatedIndices(
        channel,
        plane.width,
        plane.height,
        rot,
        flipH,
        flipV,
        plane.isBrightBg,
        plane.saturationCeiling,
        { x0, y0, x1, y1 }
      )
    : null;

  let totalPixels = 0;
  let rotatedRawSatPx = 0;
  let displayHighlightClippedPx = 0;
  let backgroundClippedPx = 0;

  for (let y = y0; y < y1; y++) {
    const rowOff = y * plane.width;
    for (let x = x0; x < x1; x++) {
      const idx = rowOff + x;
      const v = plane.data[idx];
      if (!Number.isFinite(v)) continue;
      if (totalPixels % stride === 0) samples.push(v);
      totalPixels++;
      if (rawSatIdxSet && rawSatIdxSet.size > 0 && rawSatIdxSet.has(idx)) {
        rotatedRawSatPx++;
        continue;
      }
      const state = classifyPixelClipState(
        v,
        levels.min,
        levels.max,
        plane.isBrightBg,
        plane.saturationCeiling
      );
      if (state === 'raw_saturated') rotatedRawSatPx++;
      else if (state === 'display_highlight') displayHighlightClippedPx++;
      else if (state === 'background') backgroundClippedPx++;
    }
  }

  // Always report raw sensor saturation strictly from unmodified source pixels so bilinear
  // clamping at rotated corners never inflates a single source pixel into multiple saturated
  // counts. Display-clipping buckets stay on rendered pixels while skipping finite pixels
  // already painted red by the overlay.
  let rawSaturatedPx = rotatedRawSatPx;
  let rawSatDenom = totalPixels;
  if (hasTransform) {
    const canHaveRawSat = plane.isBrightBg
      ? channel.min <= 0
      : channel.max >= plane.saturationCeiling;
    rawSaturatedPx = canHaveRawSat ? countSaturatedPixelsInRect(plane, x0, y0, x1, y1) : 0;
    if (rawSaturatedPx > 0) {
      const srcCounts = countSourcePixelsAndSaturationInRect(plane, x0, y0, x1, y1, undefined, true);
      rawSatDenom = Math.max(srcCounts.totalPx, rawSaturatedPx);
    } else {
      rawSatDenom = totalPixels;
    }
  }

  let preserveBackgroundLevel: number | null = null;
  if (samples.length > 0) {
    samples.sort((a, b) => a - b);
    const n = samples.length;
    if (plane.isBrightBg) {
      const p95 = samples[Math.min(n - 1, Math.ceil(0.95 * (n - 1)))];
      let ceiled = Math.min(channel.max, roundPreserveLevel(p95, 'up'));
      if (ceiled <= levels.min && levels.min < channel.max) {
        ceiled = Math.min(
          channel.max,
          levels.min + Math.max(1e-6, Math.abs(channel.max - levels.min) * 1e-4)
        );
      }
      preserveBackgroundLevel = ceiled;
    } else {
      const p05 = samples[Math.floor(0.05 * (n - 1))];
      let floored = Math.max(channel.min, roundPreserveLevel(p05, 'down'));
      if (floored >= levels.max && levels.max > channel.min) {
        floored = Math.max(
          channel.min,
          levels.max - Math.max(1e-6, Math.abs(levels.max - channel.min) * 1e-4)
        );
      }
      preserveBackgroundLevel = floored;
    }
  }

  let rawSaturatedPct = Math.min(100, roundPct(rawSaturatedPx, rawSatDenom));
  let displayHighlightClippedPct = roundPct(displayHighlightClippedPx, totalPixels);
  let backgroundClippedPct = roundPct(backgroundClippedPx, totalPixels);

  // Guard against .5 half-up rounding overshoot (e.g. 100.01%)
  if (displayHighlightClippedPct + backgroundClippedPct > 100) {
    const excess = Math.round((displayHighlightClippedPct + backgroundClippedPct - 100) * 100) / 100;
    if (backgroundClippedPct >= displayHighlightClippedPct) {
      backgroundClippedPct = Math.round((backgroundClippedPct - excess) * 100) / 100;
    } else {
      displayHighlightClippedPct = Math.round((displayHighlightClippedPct - excess) * 100) / 100;
    }
  }
  if (!hasTransform && rawSaturatedPct + displayHighlightClippedPct + backgroundClippedPct > 100) {
    const excess =
      Math.round((rawSaturatedPct + displayHighlightClippedPct + backgroundClippedPct - 100) * 100) /
      100;
    if (backgroundClippedPct >= displayHighlightClippedPct && backgroundClippedPct >= rawSaturatedPct) {
      backgroundClippedPct = Math.round((backgroundClippedPct - excess) * 100) / 100;
    } else if (displayHighlightClippedPct >= rawSaturatedPct) {
      displayHighlightClippedPct = Math.round((displayHighlightClippedPct - excess) * 100) / 100;
    } else {
      rawSaturatedPct = Math.round((rawSaturatedPct - excess) * 100) / 100;
    }
  }

  return {
    totalPixels,
    rawSaturatedPx,
    rawSaturatedPct,
    displayHighlightClippedPx,
    displayHighlightClippedPct,
    backgroundClippedPx,
    backgroundClippedPct,
    excessiveBackgroundClipping: totalPixels > 0 && backgroundClippedPct >= EXCESSIVE_BG_CLIP_PCT,
    isBrightBg: plane.isBrightBg,
    saturationCeiling: plane.saturationCeiling,
    preserveBackgroundLevel,
  };
}

/**
 * Compute clipping diagnostics across all active channels of a strip within its visible crop.
 */
export function computeStripClippingStats(
  strip: BlotStrip,
  blot: BlotAsset,
  cropOverride?: CropRect
): StripClippingStats {
  const crop = cropOverride ?? strip.crop;
  const transform: BlotTransform = {
    rotationDeg: strip.rotationDeg,
    flipH: strip.flipH,
    flipV: strip.flipV,
  };
  const channels: Record<string, ChannelClippingStats> = {};

  if (strip.displayMode === 'dual' && strip.dualChannels) {
    const dc = strip.dualChannels;
    if (dc.show700 && blot.channels[dc.ch700Key]) {
      channels[dc.ch700Key] = computeChannelClippingStats(
        blot.channels[dc.ch700Key],
        dc.levels700,
        crop,
        transform
      );
    }
    if (dc.show800 && blot.channels[dc.ch800Key]) {
      channels[dc.ch800Key] = computeChannelClippingStats(
        blot.channels[dc.ch800Key],
        dc.levels800,
        crop,
        transform
      );
    }
  } else {
    const ch = blot.channels[strip.channel] ?? Object.values(blot.channels)[0];
    if (ch) {
      channels[ch.channelName || strip.channel] = computeChannelClippingStats(
        ch,
        strip.levels,
        crop,
        transform
      );
    }
  }

  const values = Object.values(channels);
  const totalRawSaturatedPx = values.reduce((acc, c) => acc + c.rawSaturatedPx, 0);
  const maxBackgroundClippedPct = values.reduce(
    (acc, c) => Math.max(acc, c.backgroundClippedPct),
    0
  );

  return {
    mode: strip.displayMode,
    channels,
    hasRawSaturation: values.some((c) => c.rawSaturatedPx > 0),
    hasDisplayHighlightClipping: values.some((c) => c.displayHighlightClippedPx > 0),
    hasExcessiveBackgroundClipping: values.some((c) => c.excessiveBackgroundClipping),
    totalRawSaturatedPx,
    maxBackgroundClippedPct,
  };
}

/**
 * Convert non-finite `saturationCeiling` values to `null` so serialized JSON matches in-memory objects.
 */
export function serializeStripClippingStats(
  stats: StripClippingStats
): SerializedStripClippingStats {
  const channels: Record<string, SerializedChannelClippingStats> = {};
  for (const [key, ch] of Object.entries(stats.channels)) {
    channels[key] = {
      ...ch,
      saturationCeiling: Number.isFinite(ch.saturationCeiling) ? ch.saturationCeiling : null,
    };
  }
  return {
    ...stats,
    channels,
  };
}
