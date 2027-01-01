import {
  type BlotAsset,
  type BlotStrip,
  type CropRect,
  LADDER_PRESETS,
  type LevelsSettings,
  type MwMarker,
  type RawChannelBuffer,
  makeId,
  pickPreferredLadderChannel,
} from '../types/project';
import { sampleRotatedRawBuffer } from '../lib/rawSampler';

export interface RoiPercentiles {
  count: number;
  min: number;
  p01: number;
  p05: number;
  p15: number;
  p50: number;
  p95: number;
  p99: number;
  p995: number;
  p998: number;
  p999: number;
  max: number;
}

function percentileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, p * (sorted.length - 1)));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function computeRoiPercentiles(
  data: Float32Array,
  width: number,
  height: number,
  crop: CropRect,
  maxSamples = 80_000
): { stats: RoiPercentiles; samples: number[] } {
  const x0 = Math.max(0, Math.floor(crop.x));
  const y0 = Math.max(0, Math.floor(crop.y));
  const x1 = Math.min(width, Math.ceil(crop.x + crop.width));
  const y1 = Math.min(height, Math.ceil(crop.y + crop.height));
  const total = Math.max(1, (x1 - x0) * (y1 - y0));
  const step = Math.max(1, Math.floor(total / maxSamples));

  const samples: number[] = [];
  let idx = 0;
  for (let y = y0; y < y1; y++) {
    const rowOff = y * width;
    for (let x = x0; x < x1; x++) {
      if (idx % step === 0) {
        const v = data[rowOff + x];
        if (Number.isFinite(v)) samples.push(v);
      }
      idx++;
    }
  }

  if (samples.length === 0) {
    return {
      stats: {
        count: 0,
        min: 0,
        p01: 0,
        p05: 0,
        p15: 0,
        p50: 0,
        p95: 0,
        p99: 0,
        p995: 0,
        p998: 0,
        p999: 0,
        max: 1,
      },
      samples,
    };
  }

  samples.sort((a, b) => a - b);
  return {
    stats: {
      count: samples.length,
      min: samples[0],
      p01: percentileSorted(samples, 0.01),
      p05: percentileSorted(samples, 0.05),
      p15: percentileSorted(samples, 0.15),
      p50: percentileSorted(samples, 0.5),
      p95: percentileSorted(samples, 0.95),
      p99: percentileSorted(samples, 0.99),
      p995: percentileSorted(samples, 0.995),
      p998: percentileSorted(samples, 0.998),
      p999: percentileSorted(samples, 0.999),
      max: samples[samples.length - 1],
    },
    samples,
  };
}

export interface RoiAutoLevelsResult {
  levels: LevelsSettings;
  stats: RoiPercentiles;
  clippedLowPct: number;
  saturatedHighPct: number;
  sensorSaturatedPx: number;
}

/**
 * Compute strictly linear (gamma = 1.0) display levels from pixels inside `crop`
 * on the rotated raw buffer, preventing bright ladder bands or membrane edges outside
 * the crop from distorting target strip contrast.
 */
export function computeRoiAutoLevels(
  channel: RawChannelBuffer,
  crop: CropRect,
  rotationDeg = 0,
  flipH = false,
  flipV = false,
  options?: {
    lowPercentile?: number;
    highPercentile?: number;
    headroomFactor?: number;
    invert?: boolean;
    colormap?: LevelsSettings['colormap'];
  }
): RoiAutoLevelsResult {
  const plane = sampleRotatedRawBuffer(channel, rotationDeg, flipH, flipV);
  const { stats, samples } = computeRoiPercentiles(plane.data, plane.width, plane.height, crop);

  let lo: number;
  let hi: number;
  let invert: boolean;

  if (plane.isBrightBg) {
    lo = options?.lowPercentile !== undefined ? percentileSorted(samples, options.lowPercentile) : stats.p01;
    hi = options?.highPercentile !== undefined ? percentileSorted(samples, options.highPercentile) : stats.p999;
    invert = options?.invert ?? false;
  } else {
    const lowP = options?.lowPercentile ?? 0.15;
    const highP = options?.highPercentile ?? 0.998;
    const headroom = options?.headroomFactor ?? 1.05;
    lo = Math.max(stats.min, percentileSorted(samples, lowP));
    const rawHi = percentileSorted(samples, highP);
    hi = Math.max(lo + 1e-4, rawHi * headroom);
    invert = options?.invert ?? true;
  }

  const levels: LevelsSettings = {
    min: Number(lo.toPrecision(4)),
    max: Number(Math.max(lo + 1e-4, hi).toPrecision(4)),
    gamma: 1.0,
    invert,
    colormap: options?.colormap ?? 'grayscale',
  };

  let clippedLow = 0;
  let satHigh = 0;
  let sensorSat = 0;
  const x0 = Math.max(0, Math.floor(crop.x));
  const y0 = Math.max(0, Math.floor(crop.y));
  const x1 = Math.min(plane.width, Math.ceil(crop.x + crop.width));
  const y1 = Math.min(plane.height, Math.ceil(crop.y + crop.height));
  let total = 0;

  for (let y = y0; y < y1; y++) {
    const rowOff = y * plane.width;
    for (let x = x0; x < x1; x++) {
      const v = plane.data[rowOff + x];
      if (!Number.isFinite(v)) continue;
      total++;
      if (v <= levels.min) clippedLow++;
      if (v >= levels.max) satHigh++;
      if (v >= plane.saturationCeiling) sensorSat++;
    }
  }

  return {
    levels,
    stats,
    clippedLowPct: total > 0 ? Math.round((clippedLow / total) * 10000) / 100 : 0,
    saturatedHighPct: total > 0 ? Math.round((satHigh / total) * 10000) / 100 : 0,
    sensorSaturatedPx: sensorSat,
  };
}

export interface ChannelLevelsQuality {
  min: number;
  max: number;
  gamma: number;
  roiP05: number;
  roiP50: number;
  roiP995: number;
  clippedLowPct: number;
  saturatedHighPct: number;
  sensorSaturatedPx: number;
}

export interface StripLevelsQuality {
  linearCompliant: boolean;
  channels: Record<string, ChannelLevelsQuality>;
}

/**
 * Evaluate linear compliance and clipping/saturation percentages inside a strip's crop.
 */
export function evaluateStripLevelsQuality(strip: BlotStrip, blot: BlotAsset): StripLevelsQuality {
  const result: Record<string, ChannelLevelsQuality> = {};
  let linearCompliant = true;

  const inspectOne = (chKey: string, lv: LevelsSettings) => {
    const ch = blot.channels[chKey];
    if (!ch) return;
    if (Math.abs((lv.gamma || 1) - 1) >= 0.01) linearCompliant = false;
    const plane = sampleRotatedRawBuffer(ch, strip.rotationDeg, strip.flipH, strip.flipV);
    const { stats } = computeRoiPercentiles(plane.data, plane.width, plane.height, strip.crop);
    const x0 = Math.max(0, Math.floor(strip.crop.x));
    const y0 = Math.max(0, Math.floor(strip.crop.y));
    const x1 = Math.min(plane.width, Math.ceil(strip.crop.x + strip.crop.width));
    const y1 = Math.min(plane.height, Math.ceil(strip.crop.y + strip.crop.height));
    let total = 0;
    let clippedLow = 0;
    let satHigh = 0;
    let sensorSat = 0;
    for (let y = y0; y < y1; y++) {
      const rowOff = y * plane.width;
      for (let x = x0; x < x1; x++) {
        const v = plane.data[rowOff + x];
        if (!Number.isFinite(v)) continue;
        total++;
        if (v <= lv.min) clippedLow++;
        if (v >= lv.max) satHigh++;
        if (v >= plane.saturationCeiling) sensorSat++;
      }
    }
    result[chKey] = {
      min: lv.min,
      max: lv.max,
      gamma: lv.gamma,
      roiP05: Number(stats.p05.toPrecision(4)),
      roiP50: Number(stats.p50.toPrecision(4)),
      roiP995: Number(stats.p995.toPrecision(4)),
      clippedLowPct: total > 0 ? Math.round((clippedLow / total) * 10000) / 100 : 0,
      saturatedHighPct: total > 0 ? Math.round((satHigh / total) * 10000) / 100 : 0,
      sensorSaturatedPx: sensorSat,
    };
  };

  if (strip.displayMode === 'dual' && strip.dualChannels) {
    if (strip.dualChannels.show700) inspectOne(strip.dualChannels.ch700Key, strip.dualChannels.levels700);
    if (strip.dualChannels.show800) inspectOne(strip.dualChannels.ch800Key, strip.dualChannels.levels800);
  } else {
    inspectOne(strip.channel, strip.levels);
  }

  return { linearCompliant, channels: result };
}

function gaussianSmooth1d(profile: Float64Array, sigma: number): Float64Array {
  const n = profile.length;
  if (n <= 2 || sigma <= 0.1) return new Float64Array(profile);
  const radius = Math.min(n - 1, Math.max(1, Math.ceil(sigma * 3)));
  const kernel = new Float64Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    let wAcc = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = i + k;
      if (idx >= 0 && idx < n) {
        acc += profile[idx] * kernel[k + radius];
        wAcc += kernel[k + radius];
      }
    }
    out[i] = wAcc > 0 ? acc / wAcc : 0;
  }
  return out;
}

function buildVerticalProfile(
  data: Float32Array,
  width: number,
  height: number,
  x0Raw: number,
  x1Raw: number,
  y0Raw = 0,
  y1Raw = height,
  isBrightBg = false,
  ceiling = 255
): { profile: Float64Array; yOffset: number; bgSubtracted: Float64Array } {
  const x0 = Math.max(0, Math.floor(Math.min(x0Raw, x1Raw)));
  const x1 = Math.min(width, Math.ceil(Math.max(x0Raw, x1Raw)));
  const y0 = Math.max(0, Math.floor(Math.min(y0Raw, y1Raw)));
  const y1 = Math.min(height, Math.ceil(Math.max(y0Raw, y1Raw)));
  const len = Math.max(1, y1 - y0);
  const rawProfile = new Float64Array(len);

  const rowBuf: number[] = [];
  for (let y = y0; y < y1; y++) {
    rowBuf.length = 0;
    const rowOff = y * width;
    for (let x = x0; x < x1; x++) {
      const v = data[rowOff + x];
      if (!Number.isFinite(v)) continue;
      rowBuf.push(isBrightBg ? Math.max(0, ceiling - v) : v);
    }
    if (rowBuf.length === 0) continue;
    rowBuf.sort((a, b) => a - b);
    // Upper-quartile mean emphasizes compact horizontal bands inside the ladder strip
    const start = Math.floor(rowBuf.length * 0.5);
    let s = 0;
    for (let i = start; i < rowBuf.length; i++) s += rowBuf[i];
    rawProfile[y - y0] = s / (rowBuf.length - start);
  }

  const sortedVals = Array.from(rawProfile).sort((a, b) => a - b);
  const baseline = percentileSorted(sortedVals, 0.2);
  const bgSubtracted = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    bgSubtracted[i] = Math.max(0, rawProfile[i] - baseline);
  }
  const smoothed = gaussianSmooth1d(bgSubtracted, 1.5);
  return { profile: smoothed, yOffset: y0, bgSubtracted };
}

export interface DetectedLadderPeak {
  yPx: number;
  intensity: number;
  prominence: number;
  fwhmPx: number;
}

export interface LadderDetectionResult {
  channel: string;
  ladderXRange: [number, number];
  autoSelectedSide: 'left' | 'right' | 'explicit';
  peaks: DetectedLadderPeak[];
  presetNames: string[];
}

function findPeaksInProfile(
  smooth: Float64Array,
  yOffset: number,
  minSep: number,
  maxPeaks: number
): DetectedLadderPeak[] {
  const n = smooth.length;
  let maxVal = 0;
  for (let i = 0; i < n; i++) if (smooth[i] > maxVal) maxVal = smooth[i];
  if (maxVal <= 1e-6) return [];

  const minProm = maxVal * 0.06;
  const candidates: { idx: number; val: number; prom: number }[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (smooth[i] >= smooth[i - 1] && smooth[i] > smooth[i + 1] && smooth[i] >= minProm) {
      let leftMin = smooth[i];
      for (let l = i - 1; l >= Math.max(0, i - minSep * 2); l--) {
        if (smooth[l] < leftMin) leftMin = smooth[l];
      }
      let rightMin = smooth[i];
      for (let r = i + 1; r <= Math.min(n - 1, i + minSep * 2); r++) {
        if (smooth[r] < rightMin) rightMin = smooth[r];
      }
      const prom = smooth[i] - Math.max(leftMin, rightMin);
      if (prom >= minProm * 0.75) {
        candidates.push({ idx: i, val: smooth[i], prom });
      }
    }
  }

  // Greedy non-maximum suppression by prominence/intensity
  candidates.sort((a, b) => b.val - a.val);
  const kept: typeof candidates = [];
  for (const c of candidates) {
    if (kept.every((k) => Math.abs(k.idx - c.idx) >= minSep)) {
      kept.push(c);
      if (kept.length >= maxPeaks) break;
    }
  }

  // Sort top-to-bottom (ascending yPx) and compute intensity-weighted centroid + FWHM
  kept.sort((a, b) => a.idx - b.idx);
  return kept.map((p) => {
    const half = p.val * 0.5;
    let lEdge = p.idx;
    while (lEdge > 0 && smooth[lEdge] > half) lEdge--;
    let rEdge = p.idx;
    while (rEdge < n - 1 && smooth[rEdge] > half) rEdge++;

    let wSum = 0;
    let ywSum = 0;
    const rad = Math.max(2, Math.min(6, Math.round(minSep * 0.45)));
    for (let i = Math.max(0, p.idx - rad); i <= Math.min(n - 1, p.idx + rad); i++) {
      const w = Math.max(0, smooth[i] - p.val * 0.25);
      wSum += w;
      ywSum += (yOffset + i) * w;
    }
    const centroid = wSum > 0 ? ywSum / wSum : yOffset + p.idx;
    return {
      yPx: Math.round(centroid * 10) / 10,
      intensity: Number(p.val.toPrecision(4)),
      prominence: Number(p.prom.toPrecision(4)),
      fwhmPx: Math.max(1, rEdge - lEdge),
    };
  });
}

/**
 * Detect candidate molecular-weight ladder bands on a blot channel (defaults to 700 nm).
 * When `ladderXRange` is omitted, scans the left 22% and right 22% of the blot to find
 * the strongest multi-band ladder column automatically.
 */
export function detectLadderPeaks(
  blot: BlotAsset,
  options?: {
    channel?: string;
    rotationDeg?: number;
    flipH?: boolean;
    flipV?: boolean;
    ladderXRange?: [number, number];
    yRange?: [number, number];
    maxPeaks?: number;
  }
): LadderDetectionResult {
  const chKey =
    options?.channel && blot.channels[options.channel]
      ? options.channel
      : pickPreferredLadderChannel(blot) ?? Object.keys(blot.channels)[0];
  const ch = blot.channels[chKey];
  const plane = sampleRotatedRawBuffer(
    ch,
    options?.rotationDeg ?? 0,
    options?.flipH ?? false,
    options?.flipV ?? false
  );
  const ceiling = Number.isFinite(plane.saturationCeiling) ? plane.saturationCeiling : 255;
  const maxPeaks = options?.maxPeaks ?? 16;
  const minSep = Math.max(6, Math.round(plane.height * 0.015));
  const y0 = options?.yRange ? options.yRange[0] : 0;
  const y1 = options?.yRange ? options.yRange[1] : plane.height;

  let chosenRange: [number, number];
  let autoSide: 'left' | 'right' | 'explicit' = 'explicit';

  if (options?.ladderXRange) {
    chosenRange = [
      Math.max(0, Math.round(options.ladderXRange[0])),
      Math.min(plane.width, Math.round(options.ladderXRange[1])),
    ];
  } else {
    const stripW = Math.max(8, Math.round(plane.width * 0.06));
    const step = Math.max(4, Math.round(stripW * 0.5));
    const edgeSpan = Math.max(stripW + 1, Math.round(plane.width * 0.22));
    let bestScore = -1;
    chosenRange = [0, Math.min(plane.width, stripW)];
    autoSide = 'left';

    const scanWindow = (startX: number, endX: number, side: 'left' | 'right') => {
      for (let x = startX; x + stripW <= endX; x += step) {
        const vp = buildVerticalProfile(plane.data, plane.width, plane.height, x, x + stripW, y0, y1, plane.isBrightBg, ceiling);
        const pks = findPeaksInProfile(vp.profile, vp.yOffset, minSep, maxPeaks);
        const sumProm = pks.reduce((s, p) => s + p.prominence, 0);
        const score = sumProm * Math.log2(1 + pks.length);
        if (score > bestScore) {
          bestScore = score;
          chosenRange = [x, x + stripW];
          autoSide = side;
        }
      }
    };

    scanWindow(0, Math.min(plane.width, edgeSpan), 'left');
    scanWindow(Math.max(0, plane.width - edgeSpan), plane.width, 'right');
  }

  const vp = buildVerticalProfile(
    plane.data,
    plane.width,
    plane.height,
    chosenRange[0],
    chosenRange[1],
    y0,
    y1,
    plane.isBrightBg,
    ceiling
  );
  const peaks = findPeaksInProfile(vp.profile, vp.yOffset, minSep, maxPeaks);

  return {
    channel: chKey,
    ladderXRange: chosenRange,
    autoSelectedSide: autoSide,
    peaks,
    presetNames: Object.keys(LADDER_PRESETS),
  };
}

export interface SnapDelta {
  kDa: number;
  inputYPx: number;
  snappedYPx: number;
  deltaPx: number;
  peakIntensity: number;
}

/**
 * Snap approximate user/agent MW marker Y coordinates to exact intensity centroids
 * of the nearest vertical peaks inside `ladderXRange` on the rotated raw plane.
 */
export function snapMwMarkersToPeaks(
  blot: BlotAsset,
  markers: { kDa: number; approxYPx: number }[],
  options: {
    channel?: string;
    rotationDeg?: number;
    flipH?: boolean;
    flipV?: boolean;
    ladderXRange: [number, number];
    searchRadiusPx?: number;
  }
): { snapped: MwMarker[]; deltas: SnapDelta[] } {
  const chKey =
    options.channel && blot.channels[options.channel]
      ? options.channel
      : blot.channels['700']
        ? '700'
        : Object.keys(blot.channels)[0];
  const ch = blot.channels[chKey];
  const plane = sampleRotatedRawBuffer(
    ch,
    options.rotationDeg ?? 0,
    options.flipH ?? false,
    options.flipV ?? false
  );
  const ceiling = Number.isFinite(plane.saturationCeiling) ? plane.saturationCeiling : 255;
  const vp = buildVerticalProfile(
    plane.data,
    plane.width,
    plane.height,
    options.ladderXRange[0],
    options.ladderXRange[1],
    0,
    plane.height,
    plane.isBrightBg,
    ceiling
  );
  const smooth = vp.profile;
  const radius = Math.max(3, Math.round(options.searchRadiusPx ?? 15));

  const snapped: MwMarker[] = [];
  const deltas: SnapDelta[] = [];

  for (const m of markers) {
    const center = Math.round(m.approxYPx);
    const lo = Math.max(0, center - radius);
    const hi = Math.min(smooth.length - 1, center + radius);
    let bestY = Math.max(0, Math.min(smooth.length - 1, center));
    let bestVal = -1;
    for (let y = lo; y <= hi; y++) {
      if (smooth[y] > bestVal) {
        bestVal = smooth[y];
        bestY = y;
      }
    }

    // Refine with local intensity-weighted centroid
    let wSum = 0;
    let ywSum = 0;
    const cRad = Math.min(4, radius);
    const baseline = Math.max(0, bestVal * 0.3);
    for (let y = Math.max(lo, bestY - cRad); y <= Math.min(hi, bestY + cRad); y++) {
      const w = Math.max(0, smooth[y] - baseline);
      wSum += w;
      ywSum += y * w;
    }
    const finalY = Math.round((wSum > 0 ? ywSum / wSum : bestY) * 10) / 10;

    snapped.push({
      id: makeId('mw'),
      kDa: m.kDa,
      yPx: finalY,
      visible: true,
      sourceChannel: chKey,
    });
    deltas.push({
      kDa: m.kDa,
      inputYPx: m.approxYPx,
      snappedYPx: finalY,
      deltaPx: Math.round((finalY - m.approxYPx) * 10) / 10,
      peakIntensity: Number(Math.max(0, bestVal).toPrecision(4)),
    });
  }

  return { snapped, deltas };
}

/**
 * Estimate a small gel horizon tilt angle (degrees) by maximizing the variance
 * of trimmed horizontal row means inside `region` (robust to isolated bright specks/cut edges).
 */
export function estimateHorizonAngle(
  channel: RawChannelBuffer,
  region?: CropRect,
  options?: { maxAngleDeg?: number; stepDeg?: number; trimPercentile?: number }
): {
  suggestedRotationDeg: number;
  confidence: number;
  scores: { angleDeg: number; variance: number }[];
} {
  const maxDeg = options?.maxAngleDeg ?? 6;
  const stepDeg = options?.stepDeg ?? 0.25;
  const trimP = options?.trimPercentile ?? 0.95;
  const reg: CropRect = region ?? {
    x: channel.width * 0.1,
    y: channel.height * 0.1,
    width: channel.width * 0.8,
    height: channel.height * 0.8,
  };

  const scores: { angleDeg: number; variance: number }[] = [];
  let bestAngle = 0;
  let bestVar = -1;
  let minVar = Infinity;
  const rowVals: number[] = [];

  for (let a = -maxDeg; a <= maxDeg + 1e-6; a += stepDeg) {
    const angle = Math.round(a * 100) / 100;
    const plane = sampleRotatedRawBuffer(channel, angle, false, false);
    const x0 = Math.max(0, Math.floor(reg.x));
    const y0 = Math.max(0, Math.floor(reg.y));
    const x1 = Math.min(plane.width, Math.ceil(reg.x + reg.width));
    const y1 = Math.min(plane.height, Math.ceil(reg.y + reg.height));

    const rowMeans: number[] = [];
    for (let y = y0; y < y1; y++) {
      rowVals.length = 0;
      const off = y * plane.width;
      for (let x = x0; x < x1; x++) {
        const v = plane.data[off + x];
        if (Number.isFinite(v)) rowVals.push(v);
      }
      if (rowVals.length === 0) continue;
      if (trimP < 1 && rowVals.length >= 10) {
        rowVals.sort((u, v) => u - v);
        const keep = Math.max(1, Math.floor(rowVals.length * trimP));
        let sum = 0;
        for (let k = 0; k < keep; k++) sum += rowVals[k];
        rowMeans.push(sum / keep);
      } else {
        let sum = 0;
        for (let k = 0; k < rowVals.length; k++) sum += rowVals[k];
        rowMeans.push(sum / rowVals.length);
      }
    }

    if (rowMeans.length < 2) continue;
    const mean = rowMeans.reduce((s, v) => s + v, 0) / rowMeans.length;
    const variance = rowMeans.reduce((s, v) => s + (v - mean) * (v - mean), 0) / rowMeans.length;
    scores.push({ angleDeg: angle, variance });
    if (variance > bestVar) {
      bestVar = variance;
      bestAngle = angle;
    }
    if (variance < minVar) minVar = variance;
  }

  const confidence =
    bestVar > 0 && Number.isFinite(minVar)
      ? Math.round(Math.max(0, Math.min(1, (bestVar - minVar) / bestVar)) * 1000) / 1000
      : 0;

  return { suggestedRotationDeg: bestAngle, confidence, scores };
}

function getRotatedDimsLocal(w: number, h: number, deg: number): { width: number; height: number } {
  const norm = ((deg % 360) + 360) % 360;
  if (Math.abs(norm) < 1e-4 || Math.abs(norm - 180) < 1e-4) return { width: w, height: h };
  if (Math.abs(norm - 90) < 1e-4 || Math.abs(norm - 270) < 1e-4) return { width: h, height: w };
  const rad = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return { width: Math.ceil(w * c + h * s), height: Math.ceil(w * s + h * c) };
}

/**
 * Map a crop rectangle drawn on the unrotated raw scan into the tight axis-aligned
 * bounding box in post-rotation pixel coordinates (matching `sampleRotatedRawBuffer` exactly).
 */
export function unrotatedCropToRotatedCrop(
  rawWidth: number,
  rawHeight: number,
  crop: CropRect,
  rotationDeg: number,
  flipH = false,
  flipV = false
): CropRect {
  if (Math.abs(rotationDeg) < 1e-4 && !flipH && !flipV) {
    return {
      x: Math.max(0, Math.round(crop.x)),
      y: Math.max(0, Math.round(crop.y)),
      width: Math.max(4, Math.min(rawWidth, Math.round(crop.width))),
      height: Math.max(4, Math.min(rawHeight, Math.round(crop.height))),
    };
  }
  const dst = getRotatedDimsLocal(rawWidth, rawHeight, rotationDeg);
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const fH = flipH ? -1 : 1;
  const fV = flipV ? -1 : 1;
  const halfSrcW = rawWidth / 2;
  const halfSrcH = rawHeight / 2;
  const halfDstW = dst.width / 2;
  const halfDstH = dst.height / 2;

  const corners: [number, number][] = [
    [crop.x, crop.y],
    [crop.x + crop.width, crop.y],
    [crop.x, crop.y + crop.height],
    [crop.x + crop.width, crop.y + crop.height],
  ];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [sx, sy] of corners) {
    const u = fH * (sx - halfSrcW);
    const v = fV * (sy - halfSrcH);
    const rx = u * cos - v * sin + halfDstW;
    const ry = u * sin + v * cos + halfDstH;
    if (rx < minX) minX = rx;
    if (ry < minY) minY = ry;
    if (rx > maxX) maxX = rx;
    if (ry > maxY) maxY = ry;
  }

  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(dst.width, Math.ceil(maxX));
  const y1 = Math.min(dst.height, Math.ceil(maxY));
  return {
    x: x0,
    y: y0,
    width: Math.max(4, x1 - x0),
    height: Math.max(4, y1 - y0),
  };
}

export interface PairedLadderTiltResult {
  channel: string;
  method: 'paired_ladders';
  suggestedRotationDeg: number;
  confidence: number;
  leftXRange: [number, number];
  rightXRange: [number, number];
  pairedPeaks: { leftYPx: number; rightYPx: number; angleDeg: number }[];
}

/**
 * Estimate membrane tilt angle by pairing corresponding molecular-weight ladder bands
 * on the left and right edges (defaults to the 700 nm channel).
 * Returns the exact `rotationDeg` to pass into BlotWizard to level the bands horizontally.
 */
export function estimateTiltFromPairedLadders(
  blot: BlotAsset,
  options?: {
    channel?: string;
    leftXRange?: [number, number];
    rightXRange?: [number, number];
    yRange?: [number, number];
    maxTiltDeg?: number;
  }
): PairedLadderTiltResult {
  const chKey =
    options?.channel && blot.channels[options.channel]
      ? options.channel
      : pickPreferredLadderChannel(blot) ?? Object.keys(blot.channels)[0];
  const ch = blot.channels[chKey];
  const w = ch.width;
  const maxTiltDeg = options?.maxTiltDeg ?? 8;

  const stripW = Math.max(8, Math.round(w * 0.06));
  const edgeSpan = Math.max(stripW + 1, Math.round(w * 0.22));
  const leftRange: [number, number] = options?.leftXRange ?? [0, Math.min(w, edgeSpan)];
  const rightRange: [number, number] = options?.rightXRange ?? [Math.max(0, w - edgeSpan), w];

  const findBestSubRange = (bounds: [number, number]): [number, number] => {
    if (bounds[1] - bounds[0] <= stripW * 1.5) return bounds;
    let best: [number, number] = [bounds[0], Math.min(bounds[1], bounds[0] + stripW)];
    let bestScore = -1;
    const step = Math.max(4, Math.round(stripW * 0.5));
    for (let x = bounds[0]; x + stripW <= bounds[1]; x += step) {
      const det = detectLadderPeaks(blot, {
        channel: chKey,
        ladderXRange: [x, x + stripW],
        yRange: options?.yRange,
      });
      const score =
        det.peaks.reduce((s, p) => s + p.prominence, 0) * Math.log2(1 + det.peaks.length);
      if (score > bestScore) {
        bestScore = score;
        best = [x, x + stripW];
      }
    }
    return best;
  };

  const finalLeft = options?.leftXRange ? leftRange : findBestSubRange(leftRange);
  const finalRight = options?.rightXRange ? rightRange : findBestSubRange(rightRange);
  const leftDet = detectLadderPeaks(blot, {
    channel: chKey,
    ladderXRange: finalLeft,
    yRange: options?.yRange,
  });
  const rightDet = detectLadderPeaks(blot, {
    channel: chKey,
    ladderXRange: finalRight,
    yRange: options?.yRange,
  });

  const leftCx = (finalLeft[0] + finalLeft[1]) / 2;
  const rightCx = (finalRight[0] + finalRight[1]) / 2;
  const dx = Math.max(1, rightCx - leftCx);
  const maxDy = dx * Math.tan((maxTiltDeg * Math.PI) / 180);

  const pairs: { leftYPx: number; rightYPx: number; angleDeg: number }[] = [];
  const usedRight = new Set<number>();

  for (const lp of leftDet.peaks) {
    let bestIdx = -1;
    let bestDiff = Infinity;
    for (let ri = 0; ri < rightDet.peaks.length; ri++) {
      if (usedRight.has(ri)) continue;
      const diff = Math.abs(rightDet.peaks[ri].yPx - lp.yPx);
      if (diff <= maxDy && diff < bestDiff) {
        bestDiff = diff;
        bestIdx = ri;
      }
    }
    if (bestIdx >= 0) {
      usedRight.add(bestIdx);
      const rp = rightDet.peaks[bestIdx];
      // Negative sign: if right side is lower (+dy), rotate counter-clockwise (-deg) to level
      const angleDeg = -Math.atan2(rp.yPx - lp.yPx, dx) * (180 / Math.PI);
      pairs.push({
        leftYPx: lp.yPx,
        rightYPx: rp.yPx,
        angleDeg: Math.round(angleDeg * 100) / 100,
      });
    }
  }

  if (pairs.length === 0) {
    return {
      channel: chKey,
      method: 'paired_ladders',
      suggestedRotationDeg: 0,
      confidence: 0,
      leftXRange: finalLeft,
      rightXRange: finalRight,
      pairedPeaks: [],
    };
  }

  const angles = pairs.map((p) => p.angleDeg).sort((a, b) => a - b);
  const mid = Math.floor(angles.length / 2);
  const medAngle =
    angles.length % 2 === 1 ? angles[mid] : (angles[mid - 1] + angles[mid]) / 2;

  // Consistency score across pairs
  const mad =
    angles.reduce((s, a) => s + Math.abs(a - medAngle), 0) / angles.length;
  const countFactor = Math.min(1, pairs.length / 4);
  const confidence =
    Math.round(Math.max(0, Math.min(1, countFactor * Math.exp(-mad * 2))) * 1000) / 1000;

  return {
    channel: chKey,
    method: 'paired_ladders',
    suggestedRotationDeg: Math.round(medAngle * 100) / 100,
    confidence,
    leftXRange: finalLeft,
    rightXRange: finalRight,
    pairedPeaks: pairs,
  };
}
