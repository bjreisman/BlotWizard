import type {
  BlotAsset,
  BlotStrip,
  ChannelColormap,
  DualColorScheme,
  LevelsSettings,
  RawChannelBuffer,
  ReferenceColor,
} from '../types/project';
import { computeResampledStripDimensions } from './figureLayout';
import {
  type PixelClipState,
  classifyPixelClipState,
  detectIsBrightBg,
  detectSaturationCeiling,
  rawToRotatedPoint,
  sampleRotatedRawBuffer,
} from './rawSampler';

export const CLIP_OVERLAY_RAW_SAT_RGB = [239, 68, 68] as const;
export const CLIP_OVERLAY_HIGHLIGHT_RGB = [250, 204, 21] as const;
export const CLIP_OVERLAY_BACKGROUND_RGB = [59, 130, 246] as const;

function writeClipOverlayRgb(out: Uint8ClampedArray, offset: number, state: PixelClipState): boolean {
  if (state === 'raw_saturated') {
    out[offset] = CLIP_OVERLAY_RAW_SAT_RGB[0];
    out[offset + 1] = CLIP_OVERLAY_RAW_SAT_RGB[1];
    out[offset + 2] = CLIP_OVERLAY_RAW_SAT_RGB[2];
    out[offset + 3] = 255;
    return true;
  }
  if (state === 'display_highlight') {
    out[offset] = CLIP_OVERLAY_HIGHLIGHT_RGB[0];
    out[offset + 1] = CLIP_OVERLAY_HIGHLIGHT_RGB[1];
    out[offset + 2] = CLIP_OVERLAY_HIGHLIGHT_RGB[2];
    out[offset + 3] = 255;
    return true;
  }
  if (state === 'background') {
    out[offset] = CLIP_OVERLAY_BACKGROUND_RGB[0];
    out[offset + 1] = CLIP_OVERLAY_BACKGROUND_RGB[1];
    out[offset + 2] = CLIP_OVERLAY_BACKGROUND_RGB[2];
    out[offset + 3] = 255;
    return true;
  }
  return false;
}

function overlayRotatedRawSatPixels(
  out: Uint8ClampedArray,
  width: number,
  height: number,
  channel: RawChannelBuffer,
  rotationDeg: number,
  flipH: boolean,
  flipV: boolean,
  isBrightBg: boolean,
  satCeiling: number
): void {
  if (Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV) return;
  if (isBrightBg ? channel.min > 0 : channel.max < satCeiling) return;

  const srcW = channel.width;
  const srcH = channel.height;
  const src = channel.data;
  for (let sy = 0; sy < srcH; sy++) {
    const rowOff = sy * srcW;
    for (let sx = 0; sx < srcW; sx++) {
      const v = src[rowOff + sx];
      if (!Number.isFinite(v)) continue;
      if (isBrightBg ? v > 0 : v < satCeiling) continue;
      const mapped = rawToRotatedPoint(sx + 0.5, sy + 0.5, srcW, srcH, rotationDeg, flipH, flipV);
      const dx = Math.floor(mapped.x);
      const dy = Math.floor(mapped.y);
      if (dx >= 0 && dx < width && dy >= 0 && dy < height) {
        writeClipOverlayRgb(out, (dy * width + dx) * 4, 'raw_saturated');
      }
    }
  }
}

export interface HistogramData {
  bins: number[];
  domainMin: number;
  domainMax: number;
  maxCount: number;
}

export interface LutTransferCurve {
  xMin: number;
  xMax: number;
  yBottom: number;
  yTop: number;
  points: { x: number; y: number }[];
  pathD: string;
}

/**
 * Compute SVG curve geometry mapping raw intensity (between min and max)
 * to normalized display intensity [0..1] using the exact same gamma curve as rendering.
 */
export function computeLutTransferCurve(
  levels: Pick<LevelsSettings, 'min' | 'max' | 'gamma'>,
  domainMin: number,
  domainMax: number,
  width: number,
  height: number,
  steps = 48,
  padY = 2.5
): LutTransferCurve {
  const span = Math.max(1e-6, domainMax - domainMin);
  const xMin = Math.max(0, Math.min(width, ((levels.min - domainMin) / span) * width));
  const xMax = Math.max(xMin, Math.min(width, ((levels.max - domainMin) / span) * width));
  const yBottom = height - padY;
  const yTop = padY;
  const gamma = Math.max(0.1, Math.min(5, levels.gamma || 1));
  const invGamma = 1 / gamma;
  const isLinear = Math.abs(gamma - 1) < 1e-6;

  const points: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const t = isLinear ? u : Math.pow(u, invGamma);
    const x = xMin + u * (xMax - xMin);
    const y = yBottom - t * (yBottom - yTop);
    points.push({ x, y });
  }
  const pathD = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join(' ');

  return { xMin, xMax, yBottom, yTop, points, pathD };
}

/**
 * Compute smart initial display levels for a channel.
 * Fluorescence images (dark background, bright bands) default to inverted black-on-white.
 */
export function computeAutoLevels(channel: RawChannelBuffer, invertOverride?: boolean): LevelsSettings {
  const isBrightBg = detectIsBrightBg(channel);

  if (isBrightBg) {
    return {
      min: Number(channel.p01.toPrecision(4)),
      max: Number(channel.p999.toPrecision(4)),
      gamma: 1.0,
      invert: invertOverride ?? false,
      colormap: 'grayscale',
    };
  }

  const lo = Math.max(channel.min, channel.p15);
  const hi = Math.max(lo + 1e-4, channel.p996);
  return {
    min: Number(lo.toPrecision(4)),
    max: Number(hi.toPrecision(4)),
    gamma: 1.0,
    invert: invertOverride ?? true,
    colormap: 'grayscale',
  };
}

export function getDisplayDomain(channel: RawChannelBuffer, levels?: LevelsSettings): [number, number] {
  const span = Math.max(1e-5, channel.p999 - channel.min);
  const lo = Math.min(channel.min, levels ? levels.min : channel.min);
  const baseHi = Math.max(channel.p999, channel.p99 + span * 0.25);
  const hi = Math.max(baseHi, levels ? levels.max * 1.15 : baseHi);
  return [lo, Math.max(lo + 1e-4, hi)];
}

export function computeHistogram(
  channel: RawChannelBuffer,
  numBins = 96,
  domainMin?: number,
  domainMax?: number
): HistogramData {
  const [dMin, dMax] =
    domainMin !== undefined && domainMax !== undefined && domainMax > domainMin
      ? [domainMin, domainMax]
      : getDisplayDomain(channel);

  const bins = new Array<number>(numBins).fill(0);
  const scale = numBins / (dMax - dMin);
  const step = Math.max(1, Math.floor(channel.data.length / 80000));

  for (let i = 0; i < channel.data.length; i += step) {
    const v = channel.data[i];
    if (!Number.isFinite(v)) continue;
    const idx = Math.floor((v - dMin) * scale);
    if (idx >= 0 && idx < numBins) {
      bins[idx]++;
    }
  }

  const logBins = bins.map((c) => (c > 0 ? Math.log1p(c) : 0));
  const maxCount = Math.max(1, ...logBins);
  return { bins: logBins, domainMin: dMin, domainMax: dMax, maxCount };
}

export function getRotatedDimensions(width: number, height: number, rotationDeg: number): {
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

export function colormapRgb(t: number, cmap: ChannelColormap, invert: boolean): [number, number, number] {
  if (cmap === 'grayscale') {
    const v = Math.round((invert ? 1 - t : t) * 255);
    return [v, v, v];
  }
  if (invert) {
    // Tinted signal on crisp white background
    switch (cmap) {
      case 'red':
        return [255, Math.round((1 - t) * 255), Math.round((1 - t) * 255)];
      case 'green':
        return [Math.round((1 - t) * 255), 255, Math.round((1 - t) * 255)];
      case 'cyan':
        return [Math.round((1 - t) * 255), 255, 255];
      case 'magenta':
        return [255, Math.round((1 - t) * 255), 255];
    }
  }
  const v = Math.round(t * 255);
  switch (cmap) {
    case 'red':
      return [v, 0, 0];
    case 'green':
      return [0, v, 0];
    case 'cyan':
      return [0, v, v];
    case 'magenta':
      return [v, 0, v];
  }
}

export function renderChannelToImageData(
  channel: RawChannelBuffer,
  levels: LevelsSettings,
  options?: { showSaturation?: boolean }
): ImageData {
  const { width, height, data } = channel;
  const out = new Uint8ClampedArray(width * height * 4);
  const lo = levels.min;
  const invRange = 1 / Math.max(1e-6, levels.max - lo);
  const gamma = Math.max(0.1, Math.min(5, levels.gamma || 1));
  const invGamma = 1 / gamma;
  const showSat = Boolean(options?.showSaturation);
  const invert = levels.invert;
  const cmap = levels.colormap;
  const isBrightBg = detectIsBrightBg(channel);
  const satCeiling = detectSaturationCeiling(channel);

  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    const p = i * 4;
    if (
      showSat &&
      writeClipOverlayRgb(out, p, classifyPixelClipState(v, lo, levels.max, isBrightBg, satCeiling))
    ) {
      continue;
    }
    let t = (v - lo) * invRange;
    if (t <= 0) t = 0;
    else if (t >= 1) t = 1;
    if (gamma !== 1) t = Math.pow(t, invGamma);

    const [r, g, b] = colormapRgb(t, cmap, invert);
    out[p] = r;
    out[p + 1] = g;
    out[p + 2] = b;
    out[p + 3] = 255;
  }

  return new ImageData(out, width, height);
}

/**
 * Pure pixel mixer for Dual-Channel fluorescence blots (e.g. LI-COR 700 nm Red + 800 nm Green).
 * Works cleanly in both browser Canvas2D and headless Node tests.
 */
export interface DualChannelSaturationOptions {
  isBrightBg700?: boolean;
  satCeiling700?: number;
  isBrightBg800?: boolean;
  satCeiling800?: number;
}

export function mixDualChannelRgba(
  data700: Float32Array,
  levels700: LevelsSettings,
  show700: boolean,
  data800: Float32Array,
  levels800: LevelsSettings,
  show800: boolean,
  scheme: DualColorScheme,
  invertBg: boolean,
  showSaturation = false,
  satOptions?: DualChannelSaturationOptions
): Uint8ClampedArray {
  const len = Math.min(data700.length, data800.length);
  const out = new Uint8ClampedArray(len * 4);

  const lo1 = levels700.min;
  const invR1 = 1 / Math.max(1e-6, levels700.max - lo1);
  const invG1 = 1 / Math.max(0.1, Math.min(5, levels700.gamma || 1));

  const lo2 = levels800.min;
  const invR2 = 1 / Math.max(1e-6, levels800.max - lo2);
  const invG2 = 1 / Math.max(0.1, Math.min(5, levels800.gamma || 1));

  const isBrightBg700 = satOptions?.isBrightBg700 ?? false;
  const satCeiling700 = satOptions?.satCeiling700 ?? Infinity;
  const isBrightBg800 = satOptions?.isBrightBg800 ?? false;
  const satCeiling800 = satOptions?.satCeiling800 ?? Infinity;

  for (let i = 0; i < len; i++) {
    const v1 = data700[i];
    const v2 = data800[i];
    const p = i * 4;

    if (showSaturation) {
      const s1 = show700
        ? classifyPixelClipState(v1, lo1, levels700.max, isBrightBg700, satCeiling700)
        : 'none';
      const s2 = show800
        ? classifyPixelClipState(v2, lo2, levels800.max, isBrightBg800, satCeiling800)
        : 'none';
      const combined: PixelClipState =
        s1 === 'raw_saturated' || s2 === 'raw_saturated'
          ? 'raw_saturated'
          : s1 === 'display_highlight' || s2 === 'display_highlight'
            ? 'display_highlight'
            : s1 === 'background' || s2 === 'background'
              ? 'background'
              : 'none';
      if (writeClipOverlayRgb(out, p, combined)) {
        continue;
      }
    }

    let t1 = 0;
    if (show700) {
      t1 = (v1 - lo1) * invR1;
      if (t1 <= 0) t1 = 0;
      else if (t1 >= 1) t1 = 1;
      if (invG1 !== 1) t1 = Math.pow(t1, invG1);
    }

    let t2 = 0;
    if (show800) {
      t2 = (v2 - lo2) * invR2;
      if (t2 <= 0) t2 = 0;
      else if (t2 >= 1) t2 = 1;
      if (invG2 !== 1) t2 = Math.pow(t2, invG2);
    }

    let r = 0;
    let g = 0;
    let b = 0;

    if (!invertBg) {
      // Classic fluorescence additive blend on black background
      if (scheme === 'red-green') {
        r = t1;
        g = t2;
        b = 0;
      } else if (scheme === 'magenta-green') {
        r = t1;
        g = t2;
        b = t1;
      } else {
        // cyan-magenta: 700 = magenta, 800 = cyan
        r = t1;
        g = t2;
        b = Math.min(1, t1 + t2);
      }
    } else {
      // Subtractive ink-like blend on crisp white background for print
      if (scheme === 'red-green') {
        // 700 = red ink (absorbs G,B), 800 = green ink (absorbs R,B)
        r = 1 - t2;
        g = 1 - t1;
        b = 1 - Math.min(1, t1 + t2);
      } else if (scheme === 'magenta-green') {
        // 700 = magenta ink (absorbs G), 800 = green ink (absorbs R,B)
        r = 1 - t2;
        g = 1 - t1;
        b = 1 - t2;
      } else {
        // cyan-magenta: 700 = magenta ink (absorbs G), 800 = cyan ink (absorbs R)
        r = 1 - t2;
        g = 1 - t1;
        b = 1;
      }
    }

    out[p] = Math.round(Math.max(0, Math.min(1, r)) * 255);
    out[p + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
    out[p + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
    out[p + 3] = 255;
  }

  return out;
}

export function renderDualChannelToImageData(
  ch700: RawChannelBuffer,
  levels700: LevelsSettings,
  show700: boolean,
  ch800: RawChannelBuffer,
  levels800: LevelsSettings,
  show800: boolean,
  scheme: DualColorScheme,
  invertBg: boolean,
  options?: { showSaturation?: boolean }
): ImageData {
  const rgba = mixDualChannelRgba(
    ch700.data,
    levels700,
    show700,
    ch800.data,
    levels800,
    show800,
    scheme,
    invertBg,
    Boolean(options?.showSaturation),
    {
      isBrightBg700: detectIsBrightBg(ch700),
      satCeiling700: detectSaturationCeiling(ch700),
      isBrightBg800: detectIsBrightBg(ch800),
      satCeiling800: detectSaturationCeiling(ch800),
    }
  );
  return new ImageData(new Uint8ClampedArray(rgba), ch700.width, ch700.height);
}

// LRU cache for rendered rotated blot canvases
const canvasCache = new Map<string, HTMLCanvasElement>();
const MAX_CACHE_ENTRIES = 32;

function cacheGet(key: string): HTMLCanvasElement | undefined {
  const hit = canvasCache.get(key);
  if (!hit) return undefined;
  canvasCache.delete(key);
  canvasCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, canvas: HTMLCanvasElement): void {
  if (canvasCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = canvasCache.keys().next().value;
    if (oldestKey) canvasCache.delete(oldestKey);
  }
  canvasCache.set(key, canvas);
}

export function clearRenderCache(): void {
  canvasCache.clear();
}

function channelCacheId(channel: RawChannelBuffer): string {
  return `${channel.sha256}:p${channel.tiffPageIndex ?? 0}:${channel.channelName}:${channel.width}x${channel.height}`;
}

function exactLevelsCachePart(levels: LevelsSettings): string {
  return `${String(levels.min)}:${String(levels.max)}:${String(levels.gamma)}:${levels.invert ? 1 : 0}:${levels.colormap}`;
}

export function renderChannelToCanvas(
  channel: RawChannelBuffer,
  levels: LevelsSettings,
  options?: { showSaturation?: boolean }
): HTMLCanvasElement {
  const showSat = Boolean(options?.showSaturation);
  const key = `base:${channelCacheId(channel)}:${exactLevelsCachePart(levels)}:${showSat ? 1 : 0}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = channel.width;
  canvas.height = channel.height;
  const ctx = canvas.getContext('2d')!;
  const imgData = renderChannelToImageData(channel, levels, { showSaturation: showSat });
  ctx.putImageData(imgData, 0, 0);
  cacheSet(key, canvas);
  return canvas;
}

/**
 * Pure pixel renderer shared identically between browser GUI and headless CLI/MCP:
 * resamples linear raw float data into the rotated/flipped frame BEFORE applying display levels,
 * ensuring clipped highlights and edges match bit-for-bit across all renderers.
 */
export function renderChannelRotatedRgba(
  channel: RawChannelBuffer,
  levels: LevelsSettings,
  rotationDeg = 0,
  flipH = false,
  flipV = false,
  options?: { showSaturation?: boolean }
): { width: number; height: number; data: Uint8ClampedArray } {
  const plane = sampleRotatedRawBuffer(channel, rotationDeg, flipH, flipV);
  const { width, height, data } = plane;
  const out = new Uint8ClampedArray(width * height * 4);
  const lo = levels.min;
  const invRange = 1 / Math.max(1e-6, levels.max - lo);
  const gamma = Math.max(0.1, Math.min(5, levels.gamma || 1));
  const invGamma = 1 / gamma;
  const showSat = Boolean(options?.showSaturation);
  const bgVal = levels.invert ? 255 : 0;

  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    const p = i * 4;
    if (!Number.isFinite(v)) {
      out[p] = bgVal;
      out[p + 1] = bgVal;
      out[p + 2] = bgVal;
      out[p + 3] = 255;
      continue;
    }
    if (
      showSat &&
      writeClipOverlayRgb(
        out,
        p,
        classifyPixelClipState(v, lo, levels.max, plane.isBrightBg, plane.saturationCeiling)
      )
    ) {
      continue;
    }
    let t = (v - lo) * invRange;
    if (t <= 0) t = 0;
    else if (t >= 1) t = 1;
    if (gamma !== 1) t = Math.pow(t, invGamma);

    const [r, g, b] = colormapRgb(t, levels.colormap, levels.invert);
    out[p] = r;
    out[p + 1] = g;
    out[p + 2] = b;
    out[p + 3] = 255;
  }

  if (showSat) {
    overlayRotatedRawSatPixels(
      out,
      width,
      height,
      channel,
      rotationDeg,
      flipH,
      flipV,
      plane.isBrightBg,
      plane.saturationCeiling
    );
  }

  return { width, height, data: out };
}

/**
 * Pure dual-channel pixel renderer shared identically between browser GUI and headless CLI/MCP:
 * resamples both raw linear channels before applying display levels and mixing.
 */
export function renderDualChannelRotatedRgba(
  ch700: RawChannelBuffer,
  levels700: LevelsSettings,
  show700: boolean,
  ch800: RawChannelBuffer,
  levels800: LevelsSettings,
  show800: boolean,
  scheme: DualColorScheme,
  invertBg: boolean,
  rotationDeg = 0,
  flipH = false,
  flipV = false,
  options?: { showSaturation?: boolean }
): { width: number; height: number; data: Uint8ClampedArray } {
  const showSat = Boolean(options?.showSaturation);
  const p700 = sampleRotatedRawBuffer(ch700, rotationDeg, flipH, flipV);
  const p800 = sampleRotatedRawBuffer(ch800, rotationDeg, flipH, flipV);
  const out = mixDualChannelRgba(
    p700.data,
    levels700,
    show700,
    p800.data,
    levels800,
    show800,
    scheme,
    invertBg,
    showSat,
    {
      isBrightBg700: p700.isBrightBg,
      satCeiling700: p700.saturationCeiling,
      isBrightBg800: p800.isBrightBg,
      satCeiling800: p800.saturationCeiling,
    }
  );
  if (showSat) {
    if (show700) {
      overlayRotatedRawSatPixels(
        out,
        p700.width,
        p700.height,
        ch700,
        rotationDeg,
        flipH,
        flipV,
        p700.isBrightBg,
        p700.saturationCeiling
      );
    }
    if (show800) {
      overlayRotatedRawSatPixels(
        out,
        p700.width,
        p700.height,
        ch800,
        rotationDeg,
        flipH,
        flipV,
        p800.isBrightBg,
        p800.saturationCeiling
      );
    }
  }
  const bgVal = invertBg ? 255 : 0;
  const len = Math.min(p700.data.length, p800.data.length);
  for (let i = 0; i < len; i++) {
    if (!Number.isFinite(p700.data[i]) && !Number.isFinite(p800.data[i])) {
      const o = i * 4;
      out[o] = bgVal;
      out[o + 1] = bgVal;
      out[o + 2] = bgVal;
      out[o + 3] = 255;
    }
  }
  return { width: p700.width, height: p700.height, data: out };
}

export function renderRotatedBlotCanvas(
  channel: RawChannelBuffer,
  levels: LevelsSettings,
  rotationDeg: number,
  flipH: boolean,
  flipV: boolean,
  options?: { showSaturation?: boolean }
): HTMLCanvasElement {
  const showSat = Boolean(options?.showSaturation);
  const key = `rot:${channelCacheId(channel)}:${exactLevelsCachePart(levels)}:${showSat ? 1 : 0}:${String(rotationDeg)}:${flipH ? 1 : 0}:${flipV ? 1 : 0}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const isIdentity = Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV;
  if (isIdentity) {
    return renderChannelToCanvas(channel, levels, { showSaturation: showSat });
  }

  const rgba = renderChannelRotatedRgba(channel, levels, rotationDeg, flipH, flipV, {
    showSaturation: showSat,
  });
  const canvas = document.createElement('canvas');
  canvas.width = rgba.width;
  canvas.height = rgba.height;
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.data), rgba.width, rgba.height), 0, 0);
  cacheSet(key, canvas);
  return canvas;
}

/**
 * Unified strip renderer used by Blot Editor, Figure Composer, PDF Exporter,
 * Raster PNG/TIFF Exporter, SVG+TIFF Workspace Saver, and Source-Data Supplement PDF.
 */
export function renderStripFullBlotCanvas(
  strip: BlotStrip,
  blot: BlotAsset,
  options?: { showSaturation?: boolean }
): HTMLCanvasElement {
  const showSat = Boolean(options?.showSaturation);

  if (strip.displayMode === 'dual' && strip.dualChannels) {
    const dc = strip.dualChannels;
    const ch700 = blot.channels[dc.ch700Key];
    const ch800 = blot.channels[dc.ch800Key];
    if (ch700 && ch800) {
      const key = `dual:${channelCacheId(ch700)}:${channelCacheId(ch800)}:${dc.show700 ? 1 : 0}:${dc.show800 ? 1 : 0}:${exactLevelsCachePart(dc.levels700)}:${exactLevelsCachePart(dc.levels800)}:${strip.dualColorScheme}:${strip.dualInvertBg ? 1 : 0}:${showSat ? 1 : 0}:${String(strip.rotationDeg)}:${strip.flipH ? 1 : 0}:${strip.flipV ? 1 : 0}`;
      const cached = cacheGet(key);
      if (cached) return cached;

      const rgba = renderDualChannelRotatedRgba(
        ch700,
        dc.levels700,
        dc.show700,
        ch800,
        dc.levels800,
        dc.show800,
        strip.dualColorScheme,
        strip.dualInvertBg,
        strip.rotationDeg,
        strip.flipH,
        strip.flipV,
        { showSaturation: showSat }
      );
      const canvas = document.createElement('canvas');
      canvas.width = rgba.width;
      canvas.height = rgba.height;
      const ctx = canvas.getContext('2d')!;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.data), rgba.width, rgba.height), 0, 0);
      cacheSet(key, canvas);
      return canvas;
    }
  }

  const primary = blot.channels[strip.channel] ?? Object.values(blot.channels)[0];
  return renderRotatedBlotCanvas(
    primary,
    strip.levels,
    strip.rotationDeg,
    strip.flipH,
    strip.flipV,
    { showSaturation: showSat }
  );
}

function tintColor(color: ReferenceColor): [number, number, number] {
  switch (color) {
    case 'red':
      return [239, 68, 68];
    case 'cyan':
      return [6, 182, 212];
    case 'magenta':
      return [217, 70, 239];
    case 'green':
      return [34, 197, 94];
  }
}

/**
 * Render strip preview for the Blot Editor.
 * In dual-channel mode returns the live Red/Green (or Magenta/Green) merge.
 * In single-channel mode optionally overlays a tinted cross-channel MW ladder peek.
 */
export function renderCompositePreviewCanvas(
  strip: BlotStrip,
  blot: BlotAsset,
  options?: { showSaturation?: boolean }
): HTMLCanvasElement {
  const baseCanvas = renderStripFullBlotCanvas(strip, blot, options);

  if (
    strip.displayMode === 'dual' ||
    !strip.showReferenceOverlay ||
    !strip.referenceChannel ||
    strip.referenceChannel === strip.channel
  ) {
    return baseCanvas;
  }

  const refChannel = blot.channels[strip.referenceChannel];
  if (!refChannel) return baseCanvas;

  const refInvert = detectIsBrightBg(refChannel);
  const refLevels: LevelsSettings = strip.referenceLevels ?? {
    ...computeAutoLevels(refChannel),
    invert: refInvert,
    colormap: 'grayscale',
  };

  const refCanvas = renderRotatedBlotCanvas(
    refChannel,
    { ...refLevels, invert: refInvert, colormap: 'grayscale' },
    strip.rotationDeg,
    strip.flipH,
    strip.flipV
  );

  const out = document.createElement('canvas');
  out.width = baseCanvas.width;
  out.height = baseCanvas.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(baseCanvas, 0, 0);

  const refCtx = refCanvas.getContext('2d')!;
  const refImg = refCtx.getImageData(0, 0, refCanvas.width, refCanvas.height);
  const rd = refImg.data;
  const [tr, tg, tb] = tintColor(strip.referenceColor);
  const opacity = Math.max(0, Math.min(1, strip.referenceOpacity));

  const overlay = document.createElement('canvas');
  overlay.width = refCanvas.width;
  overlay.height = refCanvas.height;
  const oCtx = overlay.getContext('2d')!;
  const oImg = oCtx.createImageData(refCanvas.width, refCanvas.height);
  const od = oImg.data;

  for (let i = 0; i < rd.length; i += 4) {
    const intensity = rd[i] / 255;
    if (intensity > 0.08) {
      od[i] = tr;
      od[i + 1] = tg;
      od[i + 2] = tb;
      od[i + 3] = Math.round(Math.min(1, intensity * 1.15) * opacity * 255);
    }
  }
  oCtx.putImageData(oImg, 0, 0);
  ctx.drawImage(overlay, 0, 0);

  return out;
}

export async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to encode canvas to PNG'));
        return;
      }
      blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
    }, 'image/png');
  });
}

/**
 * Downsample a rendered strip canvas to targetDpi at its placed physical size.
 * Uses progressive 0.5x halving steps for sharp, alias-free downsampling.
 * Never upsamples blots that are already at or below targetDpi.
 */
export function resampleCanvasForTargetDpi(
  sourceCanvas: HTMLCanvasElement,
  placedWidthPt: number,
  placedHeightPt: number,
  targetDpi: number
): { canvas: HTMLCanvasElement; effectiveDpiX: number; downsampled: boolean } {
  const { width: targetW, height: targetH, effectiveDpiX, downsampled } =
    computeResampledStripDimensions(
      sourceCanvas.width,
      sourceCanvas.height,
      placedWidthPt,
      placedHeightPt,
      targetDpi
    );

  if (!downsampled) {
    return { canvas: sourceCanvas, effectiveDpiX, downsampled: false };
  }

  let curCanvas: HTMLCanvasElement = sourceCanvas;
  let curW = sourceCanvas.width;
  let curH = sourceCanvas.height;

  // Progressive 0.5x halving passes to prevent aliasing at high shrink ratios
  while (curW > targetW * 2 || curH > targetH * 2) {
    const nextW = curW > targetW * 2 ? Math.max(targetW, Math.round(curW / 2)) : curW;
    const nextH = curH > targetH * 2 ? Math.max(targetH, Math.round(curH / 2)) : curH;
    const step = document.createElement('canvas');
    step.width = nextW;
    step.height = nextH;
    const sCtx = step.getContext('2d')!;
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = 'high';
    sCtx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);
    curCanvas = step;
    curW = nextW;
    curH = nextH;
  }

  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, targetW, targetH);

  return { canvas: out, effectiveDpiX, downsampled: true };
}
