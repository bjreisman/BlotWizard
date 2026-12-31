import type {
  BlotAsset,
  BlotStrip,
  ChannelColormap,
  LevelsSettings,
  RawChannelBuffer,
  ReferenceColor,
} from '../types/project';

export interface HistogramData {
  bins: number[];
  domainMin: number;
  domainMax: number;
  maxCount: number;
}

/**
 * Compute smart initial display levels for a channel.
 * Fluorescence images (dark background, bright bands) default to inverted black-on-white.
 */
export function computeAutoLevels(channel: RawChannelBuffer): LevelsSettings {
  const isBrightBg =
    channel.sampleFormat === 1 && channel.bitDepth === 8 && channel.p50 > (channel.min + channel.max) * 0.5;

  if (isBrightBg) {
    return {
      min: Number(channel.p01.toPrecision(4)),
      max: Number(channel.p999.toPrecision(4)),
      gamma: 1.0,
      invert: false,
      colormap: 'grayscale',
    };
  }

  // For LI-COR fluorescence, use robust background-to-band range so bands pop cleanly on white
  const lo = Math.max(channel.min, channel.p15);
  const hi = Math.max(lo + 1e-4, channel.p996);
  return {
    min: Number(lo.toPrecision(4)),
    max: Number(hi.toPrecision(4)),
    gamma: 1.0,
    invert: true,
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

  // Use log-scaled max count for visibility of rare bright band peaks alongside huge background peak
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

function colormapRgb(t: number, cmap: ChannelColormap): [number, number, number] {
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
    case 'grayscale':
    default:
      return [v, v, v];
  }
}

export function renderChannelToImageData(
  channel: RawChannelBuffer,
  levels: LevelsSettings,
  options?: { showSaturation?: boolean; transparentWhite?: boolean }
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

  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    const p = i * 4;
    if (showSat && v >= levels.max) {
      out[p] = 255;
      out[p + 1] = 0;
      out[p + 2] = 180;
      out[p + 3] = 255;
      continue;
    }
    let t = (v - lo) * invRange;
    if (t <= 0) t = 0;
    else if (t >= 1) t = 1;
    if (gamma !== 1) t = Math.pow(t, invGamma);
    if (invert) t = 1 - t;

    const [r, g, b] = colormapRgb(t, cmap);
    out[p] = r;
    out[p + 1] = g;
    out[p + 2] = b;
    out[p + 3] = 255;
  }

  return new ImageData(out, width, height);
}

// Simple LRU cache for rendered rotated blot canvases
const canvasCache = new Map<string, HTMLCanvasElement>();
const MAX_CACHE_ENTRIES = 28;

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

export function renderChannelToCanvas(
  channel: RawChannelBuffer,
  levels: LevelsSettings,
  options?: { showSaturation?: boolean }
): HTMLCanvasElement {
  const showSat = Boolean(options?.showSaturation);
  const key = `base:${channel.sha256}:${levels.min.toFixed(5)}:${levels.max.toFixed(5)}:${levels.gamma.toFixed(3)}:${levels.invert ? 1 : 0}:${levels.colormap}:${showSat ? 1 : 0}`;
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

export function renderRotatedBlotCanvas(
  channel: RawChannelBuffer,
  levels: LevelsSettings,
  rotationDeg: number,
  flipH: boolean,
  flipV: boolean,
  options?: { showSaturation?: boolean }
): HTMLCanvasElement {
  const showSat = Boolean(options?.showSaturation);
  const key = `rot:${channel.sha256}:${levels.min.toFixed(5)}:${levels.max.toFixed(5)}:${levels.gamma.toFixed(3)}:${levels.invert ? 1 : 0}:${levels.colormap}:${showSat ? 1 : 0}:${rotationDeg.toFixed(2)}:${flipH ? 1 : 0}:${flipV ? 1 : 0}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const base = renderChannelToCanvas(channel, levels, { showSaturation: showSat });
  const dims = getRotatedDimensions(channel.width, channel.height, rotationDeg);

  if (Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV) {
    return base;
  }

  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d')!;
  // Fill with white if inverted (publication blot), black otherwise
  ctx.fillStyle = levels.invert ? '#ffffff' : '#000000';
  ctx.fillRect(0, 0, dims.width, dims.height);

  ctx.save();
  ctx.translate(dims.width / 2, dims.height / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  ctx.drawImage(base, -channel.width / 2, -channel.height / 2);
  ctx.restore();

  cacheSet(key, canvas);
  return canvas;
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
 * Render primary channel with optional tinted cross-channel MW reference overlay
 * aligned at exact pixel registration for the Blot Editor.
 */
export function renderCompositePreviewCanvas(
  strip: BlotStrip,
  blot: BlotAsset,
  options?: { showSaturation?: boolean }
): HTMLCanvasElement {
  const primary = blot.channels[strip.channel];
  const baseCanvas = renderRotatedBlotCanvas(
    primary,
    strip.levels,
    strip.rotationDeg,
    strip.flipH,
    strip.flipV,
    options
  );

  if (!strip.showReferenceOverlay || !strip.referenceChannel || strip.referenceChannel === strip.channel) {
    return baseCanvas;
  }

  const refChannel = blot.channels[strip.referenceChannel];
  if (!refChannel) return baseCanvas;

  const refLevels: LevelsSettings = strip.referenceLevels ?? {
    ...computeAutoLevels(refChannel),
    invert: false,
    colormap: 'grayscale',
  };

  // Render reference channel as intensity mask (bright bands = high alpha tint)
  const refRenderLevels: LevelsSettings = { ...refLevels, invert: false, colormap: 'grayscale' };
  const refCanvas = renderRotatedBlotCanvas(
    refChannel,
    refRenderLevels,
    strip.rotationDeg,
    strip.flipH,
    strip.flipV
  );

  const out = document.createElement('canvas');
  out.width = baseCanvas.width;
  out.height = baseCanvas.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(baseCanvas, 0, 0);

  // Build tinted overlay where strong signal becomes colored alpha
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

/**
 * Render a rotated blot canvas to lossless PNG Uint8Array (for PDF embedding).
 */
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
