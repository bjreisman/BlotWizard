import {
  type BackgroundMethod,
  type BandRoiOverride,
  type BlotAsset,
  type BlotStrip,
  type BorderSides,
  type CropRect,
  type GroupBracket,
  type LaneItem,
  type ProjectData,
  type QuantificationSettings,
  type StripLaneMark,
  type StripQuantSettings,
  createDefaultQuantificationSettings,
  formatChannelDisplayName,
  getStripAntibodyForChannel,
  makeQuantBandTargetKey,
  makeQuantTargetKey,
} from '../types/project';
import { resolveStripLaneMarks } from './laneDetection';
import { composeLaneDisplayLabel, composeLaneGroupLabel } from './laneAnnotations';
import {
  type SampledRawPlane,
  countSaturatedPixelsInRect,
  getInvertCeiling,
  getOrientedSignalValue,
  sampleRotatedRawBuffer,
} from './rawSampler';

export interface QuantTargetInfo {
  key: string;
  baseKey: string;
  stripId: string;
  stripName: string;
  channelKey: string;
  label: string;
  blotId: string;
  isDualSubChannel: boolean;
  bandId?: string;
  bandName?: string;
}

export interface RawBandMeasurement {
  bandRect: CropRect;
  areaPx: number;
  rawTotal: number | null;
  rawMean: number | null;
  rawMax: number | null;
  bgPerPx: number | null;
  bgTotal: number | null;
  bgStdDev: number | null;
  signal: number | null;
  saturatedPixelCount: number;
  snr: number | null;
  measurementWarning?: string | null;
  outsideStripCrop?: boolean;
}

export interface LaneQuantRow {
  laneId: string;
  laneIndex: number;
  laneLabel: string;
  isSpacer: boolean;
  groupLabel: string;
  measurement: RawBandMeasurement | null;
  controlSignal: number | null;
  normFactor: number | null;
  ratioToControl: number | null;
  normalizedSignal: number | null;
  foldChange: number | null;
}

export interface GroupQuantSummary {
  groupLabel: string;
  n: number;
  meanNetSignal: number | null;
  sdNetSignal: number | null;
  meanNormalized: number | null;
  sdNormalized: number | null;
  meanFoldChange: number | null;
  sdFoldChange: number | null;
  semFoldChange: number | null;
}

export interface TargetQuantResult {
  target: QuantTargetInfo;
  isLoadingControl: boolean;
  settings: StripQuantSettings;
  rows: LaneQuantRow[];
  groupSummaries: GroupQuantSummary[];
  totalSaturatedPx: number;
  foldChangeWarning?: string | null;
  roiWarning?: string | null;
  hasOutsideCropRoi?: boolean;
  crossBlotControl?: boolean;
  crossBlotWarning?: string | null;
}

export interface QuantificationResult {
  config: QuantificationSettings;
  targets: TargetQuantResult[];
  loadingControlTarget: QuantTargetInfo | null;
  referenceBaselineLabel: string;
  loadingControlMissing?: boolean;
  loadingControlWarning?: string | null;
  suggestedLoadingControlTargetKey?: string | null;
  referenceWarning?: string | null;
  crossBlotTargetKeys?: string[];
  crossBlotWarning?: string | null;
}

const HOUSEKEEPING_REGEX = /\b(tubulin|actin|gapdh|vinculin|hsp90|hsp70|histone\s*h3|h3|lamin|coxiv|cox\s*iv|tbp|pcna|cyclophilin|calnexin|atp5a)\b/i;

/**
 * List all quantifiable targets from project strips (including extra user-added bands per strip/channel).
 * Single-channel strips produce 1 base target; dual-channel strips produce 2 (e.g. 700 and 800 nm).
 */
export function listQuantTargets(
  strips: BlotStrip[],
  blots: BlotAsset[],
  quantification?: QuantificationSettings
): QuantTargetInfo[] {
  const blotMap = new Map(blots.map((b) => [b.id, b]));
  const extraBands = quantification?.extraBands ?? [];
  const perTarget = quantification?.perTarget ?? {};
  const out: QuantTargetInfo[] = [];

  const pushBaseAndExtras = (
    strip: BlotStrip,
    channelKey: string,
    defaultLabel: string,
    isDualSubChannel: boolean
  ) => {
    const baseKey = makeQuantTargetKey(strip.id, channelKey);
    const primaryCustom = perTarget[baseKey]?.customLabel?.trim();
    out.push({
      key: baseKey,
      baseKey,
      stripId: strip.id,
      stripName: strip.name,
      channelKey,
      label: primaryCustom || defaultLabel,
      blotId: strip.blotId,
      isDualSubChannel,
    });

    for (const eb of extraBands) {
      if (eb.baseTargetKey !== baseKey) continue;
      const ebKey = makeQuantBandTargetKey(strip.id, channelKey, eb.id);
      const ebCustom = perTarget[ebKey]?.customLabel?.trim();
      out.push({
        key: ebKey,
        baseKey,
        stripId: strip.id,
        stripName: strip.name,
        channelKey,
        label: ebCustom || `${defaultLabel} — ${eb.name}`,
        blotId: strip.blotId,
        isDualSubChannel,
        bandId: eb.id,
        bandName: eb.name,
      });
    }
  };

  for (const s of strips) {
    const blot = blotMap.get(s.blotId);
    if (!blot) continue;
    if (s.displayMode === 'dual' && s.dualChannels) {
      const dc = s.dualChannels;
      if (dc.show700 && blot.channels[dc.ch700Key]) {
        const abTarget = getStripAntibodyForChannel(s, dc.ch700Key).target?.trim();
        const chLabel = formatChannelDisplayName(dc.ch700Key);
        const label = abTarget ? `${abTarget} (${chLabel})` : `${s.name} (${chLabel})`;
        pushBaseAndExtras(s, dc.ch700Key, label, true);
      }
      if (dc.show800 && blot.channels[dc.ch800Key]) {
        const abTarget = getStripAntibodyForChannel(s, dc.ch800Key).target?.trim();
        const chLabel = formatChannelDisplayName(dc.ch800Key);
        const label = abTarget ? `${abTarget} (${chLabel})` : `${s.name} (${chLabel})`;
        pushBaseAndExtras(s, dc.ch800Key, label, true);
      }
    } else if (blot.channels[s.channel]) {
      const chSuffix = s.channel === 'gray' ? '' : ` (${formatChannelDisplayName(s.channel)})`;
      pushBaseAndExtras(s, s.channel, `${s.name}${chSuffix}`, false);
    }
  }
  return out;
}

/**
 * Suggest a housekeeping loading control target key when at least 2 targets exist.
 * Never falls back to an arbitrary strip (nor self-normalizes a single strip).
 */
export function suggestLoadingControlTargetKey(targets: QuantTargetInfo[]): string | null {
  if (targets.length < 2) return null;
  const hk = targets.find((t) => HOUSEKEEPING_REGEX.test(t.label) || HOUSEKEEPING_REGEX.test(t.stripName));
  return hk ? hk.key : null;
}

/**
 * Default per-target quantification ROI geometry centered in the strip crop,
 * leaving ~21% top and bottom margin for local background sampling.
 */
export function getDefaultStripQuantSettings(
  strip: BlotStrip,
  _blot?: BlotAsset,
  _channelKey?: string
): StripQuantSettings {
  const bandHeightPx = Math.max(8, Math.round(strip.crop.height * 0.58));
  const bandYPx = Math.round(strip.crop.y + (strip.crop.height - bandHeightPx) / 2);
  const bgW = Math.max(10, Math.round(strip.crop.width * 0.08));
  const bgH = Math.max(6, Math.round(strip.crop.height * 0.16));
  return {
    enabled: true,
    bandYPx,
    bandHeightPx,
    laneOverrides: {},
    userBgRoi: {
      x: Math.round(strip.crop.x + 4),
      y: Math.round(strip.crop.y + 3),
      width: bgW,
      height: bgH,
    },
  };
}

/**
 * Compute exact band rectangle in rotated blot pixel coordinates for a given lane.
 */
export function getLaneBandRect(
  _strip: BlotStrip,
  laneMark: StripLaneMark,
  targetSettings: StripQuantSettings,
  lockBandRowY: boolean
): CropRect {
  const override = targetSettings.laneOverrides?.[laneMark.laneId];
  const width = Math.max(2, override?.widthPx ?? laneMark.widthPx);
  const x = override?.xPx ?? laneMark.centerXPx - width / 2;
  const height = Math.max(
    4,
    lockBandRowY ? targetSettings.bandHeightPx : (override?.heightPx ?? targetSettings.bandHeightPx)
  );
  const y = lockBandRowY
    ? targetSettings.bandYPx
    : (override?.yPx ?? targetSettings.bandYPx);
  return {
    x: Math.max(0, x),
    y: Math.max(0, y),
    width,
    height,
  };
}

/**
 * Canonical half-open integer pixel bounds `[x0, x1) x [y0, y1)` for a potentially fractional ROI.
 * Shared across band measurement, background borders, and lane-profile flanks so band pixels are
 * never double-counted as background.
 */
export function resolveRoiPixelBounds(
  rect: CropRect,
  imgW: number,
  imgH: number
): { x0: number; y0: number; x1: number; y1: number } {
  const x0 = Math.max(0, Math.min(imgW, Math.round(rect.x)));
  const y0 = Math.max(0, Math.min(imgH, Math.round(rect.y)));
  const x1 = Math.max(x0, Math.min(imgW, Math.round(rect.x + rect.width)));
  const y1 = Math.max(y0, Math.min(imgH, Math.round(rect.y + rect.height)));
  return { x0, y0, x1, y1 };
}

/**
 * Compute the exact surrounding border rectangles used for local median / average background sampling.
 * Shared by both numerical integration and the UI overlay canvas.
 */
export function getBackgroundBorderRects(
  bandRect: CropRect,
  borderSides: BorderSides,
  borderWidthPx: number,
  imgW: number,
  imgH: number
): CropRect[] {
  const bw = Math.max(1, Math.round(borderWidthPx));
  const { x0: bx, y0: by, x1: br, y1: bb } = resolveRoiPixelBounds(bandRect, imgW, imgH);

  const rects: CropRect[] = [];
  const pushClamped = (x0: number, y0: number, x1: number, y1: number) => {
    const cx0 = Math.max(0, Math.min(imgW, x0));
    const cy0 = Math.max(0, Math.min(imgH, y0));
    const cx1 = Math.max(0, Math.min(imgW, x1));
    const cy1 = Math.max(0, Math.min(imgH, y1));
    if (cx1 - cx0 >= 1 && cy1 - cy0 >= 1) {
      rects.push({ x: cx0, y: cy0, width: cx1 - cx0, height: cy1 - cy0 });
    }
  };

  if (borderSides === 'top_bottom') {
    pushClamped(bx, by - bw, br, by);
    pushClamped(bx, bb, br, bb + bw);
  } else if (borderSides === 'left_right') {
    pushClamped(bx - bw, by, bx, bb);
    pushClamped(br, by, br + bw, bb);
  } else {
    // 'all': top & bottom span full width including corners so corners aren't double-counted
    pushClamped(bx - bw, by - bw, br + bw, by);
    pushClamped(bx - bw, bb, br + bw, bb + bw);
    pushClamped(bx - bw, by, bx, bb);
    pushClamped(br, by, br + bw, bb);
  }
  return rects;
}

function medianSorted(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentileSorted(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const idx = Math.max(0, Math.min(n - 1, p * (n - 1)));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function calcMeanAndStd(values: number[]): { mean: number; std: number } {
  if (values.length === 0) return { mean: 0, std: 0 };
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  const mean = sum / values.length;
  if (values.length < 2) return { mean, std: 0 };
  let varSum = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - mean;
    varSum += d * d;
  }
  return { mean, std: Math.sqrt(varSum / (values.length - 1)) };
}

function collectRectValues(
  plane: SampledRawPlane,
  rects: CropRect[],
  invertSignal?: boolean
): number[] {
  const maxVal = getInvertCeiling(plane);
  const values: number[] = [];
  for (const r of rects) {
    const { x0, y0, x1, y1 } = resolveRoiPixelBounds(r, plane.width, plane.height);
    for (let y = y0; y < y1; y++) {
      const rowOff = y * plane.width;
      for (let x = x0; x < x1; x++) {
        const s = getOrientedSignalValue(plane.data[rowOff + x], plane.isBrightBg, invertSignal, maxVal);
        if (Number.isFinite(s)) values.push(s);
      }
    }
  }
  return values;
}

/**
 * Measure a single band ROI directly on a raw linear `SampledRawPlane`.
 */
export function measureBandRoi(
  plane: SampledRawPlane,
  bandRect: CropRect,
  crop: CropRect,
  method: BackgroundMethod,
  borderSides: BorderSides,
  borderWidthPx: number,
  userBgRoi?: CropRect,
  invertSignal?: boolean
): RawBandMeasurement {
  const maxVal = getInvertCeiling(plane);
  const { x0, y0, x1, y1 } = resolveRoiPixelBounds(bandRect, plane.width, plane.height);

  let areaPx = 0;
  let rawTotal = 0;
  let rawMax = -Infinity;
  const rowValidCounts: number[] = [];

  for (let y = y0; y < y1; y++) {
    const rowOff = y * plane.width;
    let rCount = 0;
    for (let x = x0; x < x1; x++) {
      const raw = plane.data[rowOff + x];
      if (!Number.isFinite(raw)) continue;
      const s = getOrientedSignalValue(raw, plane.isBrightBg, invertSignal, maxVal);
      if (!Number.isFinite(s)) continue;
      rawTotal += s;
      if (s > rawMax) rawMax = s;
      areaPx++;
      rCount++;
    }
    rowValidCounts.push(rCount);
  }

  const saturatedPixelCount = countSaturatedPixelsInRect(plane, x0, y0, x1, y1, invertSignal);

  if (areaPx === 0) {
    return {
      bandRect,
      areaPx: 0,
      rawTotal: null,
      rawMean: null,
      rawMax: null,
      bgPerPx: null,
      bgTotal: null,
      bgStdDev: null,
      signal: null,
      saturatedPixelCount: 0,
      snr: null,
      measurementWarning: 'Band ROI has no valid pixels inside image bounds.',
      outsideStripCrop: false,
    };
  }

  const cropBounds = resolveRoiPixelBounds(crop, plane.width, plane.height);
  const outsideStripCrop =
    x1 <= cropBounds.x0 ||
    x0 >= cropBounds.x1 ||
    y1 <= cropBounds.y0 ||
    y0 >= cropBounds.y1;

  let bgPerPx: number | null = null;
  let bgTotal: number | null = null;
  let bgStdDev: number | null = null;
  let measurementWarning: string | null = null;

  if (method === 'local_median' || method === 'local_average') {
    const borderRects = getBackgroundBorderRects(
      bandRect,
      borderSides,
      borderWidthPx,
      plane.width,
      plane.height
    );
    const bgVals = collectRectValues(plane, borderRects, invertSignal);
    if (bgVals.length > 0) {
      const stats = calcMeanAndStd(bgVals);
      bgStdDev = stats.std;
      if (method === 'local_median') {
        bgVals.sort((a, b) => a - b);
        bgPerPx = medianSorted(bgVals);
      } else {
        bgPerPx = stats.mean;
      }
      bgTotal = bgPerPx * areaPx;
    } else {
      measurementWarning = 'Local background border has no valid pixels inside image bounds.';
    }
  } else if (method === 'lane_profile') {
    // Middle 75% of lane width across the crop height; linear baseline between upper/lower flank p15 valleys
    const bandW = x1 - x0;
    const midW = Math.max(1, Math.round(bandW * 0.75));
    const lx0 = x0 + Math.floor((bandW - midW) / 2);
    const upperRect: CropRect = {
      x: lx0,
      y: cropBounds.y0,
      width: midW,
      height: Math.max(0, y0 - cropBounds.y0),
    };
    const lowerRect: CropRect = {
      x: lx0,
      y: y1,
      width: midW,
      height: Math.max(0, cropBounds.y1 - y1),
    };

    const upperVals = upperRect.height >= 2 ? collectRectValues(plane, [upperRect], invertSignal) : [];
    const lowerVals = lowerRect.height >= 2 ? collectRectValues(plane, [lowerRect], invertSignal) : [];

    const hasUpper = upperVals.length > 0;
    const hasLower = lowerVals.length > 0;
    if (hasUpper || hasLower) {
      let bgTop = 0;
      let bgBottom = 0;

      if (hasUpper) {
        const sU = [...upperVals].sort((a, b) => a - b);
        bgTop = percentileSorted(sU, 0.15);
      }
      if (hasLower) {
        const sL = [...lowerVals].sort((a, b) => a - b);
        bgBottom = percentileSorted(sL, 0.15);
      }
      if (hasUpper && !hasLower) bgBottom = bgTop;
      else if (hasLower && !hasUpper) bgTop = bgBottom;

      const allFlank = [...upperVals, ...lowerVals];
      bgStdDev = calcMeanAndStd(allFlank).std;

      // Linearly interpolate bg(y) across every row inside the band box
      const nRows = rowValidCounts.length;
      bgTotal = 0;
      for (let ri = 0; ri < nRows; ri++) {
        const t = nRows > 1 ? ri / (nRows - 1) : 0.5;
        const bgY = bgTop + (bgBottom - bgTop) * t;
        bgTotal += bgY * rowValidCounts[ri];
      }
      bgPerPx = bgTotal / areaPx;
    } else {
      measurementWarning = 'Lane profile flanks have no valid pixels inside crop bounds.';
    }
  } else if (method === 'user_roi') {
    if (userBgRoi && userBgRoi.width >= 1 && userBgRoi.height >= 1) {
      const bgVals = collectRectValues(plane, [userBgRoi], invertSignal);
      if (bgVals.length > 0) {
        bgStdDev = calcMeanAndStd(bgVals).std;
        bgVals.sort((a, b) => a - b);
        bgPerPx = medianSorted(bgVals);
        bgTotal = bgPerPx * areaPx;
      } else {
        measurementWarning = 'User-defined background box has no valid pixels inside image bounds.';
      }
    } else {
      measurementWarning = 'User-defined background box is not configured.';
    }
  } else {
    // method === 'none'
    bgPerPx = 0;
    bgTotal = 0;
    bgStdDev = 0;
  }

  const rawMean = rawTotal / areaPx;
  const signal = bgTotal !== null ? rawTotal - bgTotal : null;
  const snr =
    method === 'none' || bgStdDev === null || bgPerPx === null || bgStdDev <= 1e-9
      ? null
      : (rawMax - bgPerPx) / bgStdDev;

  return {
    bandRect,
    areaPx,
    rawTotal,
    rawMean,
    rawMax,
    bgPerPx,
    bgTotal,
    bgStdDev,
    signal,
    saturatedPixelCount,
    snr,
    measurementWarning,
    outsideStripCrop,
  };
}

function smooth1D(arr: Float64Array): Float64Array {
  const n = arr.length;
  if (n < 3) return new Float64Array(arr);
  const out = new Float64Array(n);
  out[0] = arr[0] * 0.75 + arr[1] * 0.25;
  for (let i = 1; i < n - 1; i++) {
    out[i] = arr[i - 1] * 0.25 + arr[i] * 0.5 + arr[i + 1] * 0.25;
  }
  out[n - 1] = arr[n - 2] * 0.25 + arr[n - 1] * 0.75;
  return out;
}

function fitBandInProfile(
  rawProfile: Float64Array,
  cropY0: number,
  hintRelY: number | null,
  searchHalfWinPx: number
): { yPx: number; heightPx: number; peakAboveBg: number; centerRelY: number } | null {
  const cropH = rawProfile.length;
  if (cropH < 3) return null;

  const vProfile = smooth1D(rawProfile);
  let pMin = Infinity;
  let pMax = -Infinity;
  for (let i = 0; i < cropH; i++) {
    if (vProfile[i] < pMin) pMin = vProfile[i];
    if (vProfile[i] > pMax) pMax = vProfile[i];
  }
  const peakRange = pMax - pMin;
  if (peakRange <= 1e-6) return null;

  let peakIdx: number;
  if (hintRelY !== null && Number.isFinite(hintRelY)) {
    const start = Math.max(0, Math.floor(hintRelY - searchHalfWinPx));
    const end = Math.min(cropH - 1, Math.ceil(hintRelY + searchHalfWinPx));
    peakIdx = Math.max(0, Math.min(cropH - 1, Math.round(hintRelY)));
    let bestVal = -Infinity;
    for (let ry = start; ry <= end; ry++) {
      if (vProfile[ry] > bestVal) {
        bestVal = vProfile[ry];
        peakIdx = ry;
      }
    }
  } else {
    peakIdx = 0;
    let bestVal = -Infinity;
    for (let ry = 0; ry < cropH; ry++) {
      if (vProfile[ry] > bestVal) {
        bestVal = vProfile[ry];
        peakIdx = ry;
      }
    }
  }

  const maxHalfSpan = Math.max(12, Math.round(cropH * 0.35));
  const valleyRiseTol = Math.max(1e-6, 0.03 * peakRange);

  // Walk upward to first local valley
  let topValley = peakIdx;
  let minUp = vProfile[peakIdx];
  const minBound = Math.max(0, peakIdx - maxHalfSpan);
  for (let ry = peakIdx - 1; ry >= minBound; ry--) {
    if (vProfile[ry] <= minUp) {
      minUp = vProfile[ry];
      topValley = ry;
    } else if (vProfile[ry] - minUp > valleyRiseTol) {
      break;
    }
  }

  // Walk downward to first local valley
  let botValley = peakIdx;
  let minDown = vProfile[peakIdx];
  const maxBound = Math.min(cropH - 1, peakIdx + maxHalfSpan);
  for (let ry = peakIdx + 1; ry <= maxBound; ry++) {
    if (vProfile[ry] <= minDown) {
      minDown = vProfile[ry];
      botValley = ry;
    } else if (vProfile[ry] - minDown > valleyRiseTol) {
      break;
    }
  }

  const localBg = Math.min(vProfile[peakIdx], 0.5 * (vProfile[topValley] + vProfile[botValley]));
  const peakAboveBg = vProfile[peakIdx] - localBg;
  if (peakAboveBg <= 1e-6) return null;

  const edgeThreshold = localBg + 0.25 * peakAboveBg;
  let topEdge = peakIdx;
  while (topEdge > topValley && vProfile[topEdge - 1] >= edgeThreshold) topEdge--;
  let botEdge = peakIdx;
  while (botEdge < botValley && vProfile[botEdge + 1] >= edgeThreshold) botEdge++;

  // Add subtle 1 px padding while strictly staying inside valleys
  const paddedTop = Math.max(topValley, topEdge - 1);
  const paddedBot = Math.min(botValley, botEdge + 1);
  const valleySpan = Math.max(6, botValley - topValley + 1);
  const rawHeight = paddedBot - paddedTop + 1;
  const heightPx = Math.max(6, Math.min(valleySpan, rawHeight));

  let yPx = Math.round(cropY0 + (paddedTop + paddedBot + 1) / 2 - heightPx / 2);
  yPx = Math.max(cropY0, Math.min(cropY0 + cropH - heightPx, yPx));

  return {
    yPx,
    heightPx,
    peakAboveBg,
    centerRelY: peakIdx,
  };
}

function buildVerticalProfiles(
  plane: SampledRawPlane,
  marks: StripLaneMark[],
  lanes: LaneItem[],
  cropY0: number,
  cropH: number,
  invertSignal?: boolean
): {
  perLane: Map<string, Float64Array>;
  combined: Float64Array;
} {
  const maxVal = getInvertCeiling(plane);
  const perLane = new Map<string, Float64Array>();
  const combinedSum = new Float64Array(cropH);
  const combinedCnt = new Uint32Array(cropH);

  for (let i = 0; i < marks.length; i++) {
    const lane = lanes[i];
    if (lane?.isSpacer) continue;
    const m = marks[i];
    const x0 = Math.max(0, Math.floor(m.centerXPx - m.widthPx / 2));
    const x1 = Math.min(plane.width, Math.ceil(m.centerXPx + m.widthPx / 2));
    if (x1 <= x0) continue;

    const vProfile = new Float64Array(cropH);
    for (let ry = 0; ry < cropH; ry++) {
      const y = cropY0 + ry;
      const rowOff = y * plane.width;
      let sum = 0;
      let cnt = 0;
      for (let x = x0; x < x1; x++) {
        const s = getOrientedSignalValue(plane.data[rowOff + x], plane.isBrightBg, invertSignal, maxVal);
        if (!Number.isFinite(s)) continue;
        sum += s;
        cnt++;
        combinedSum[ry] += s;
        combinedCnt[ry]++;
      }
      vProfile[ry] = cnt > 0 ? sum / cnt : 0;
    }
    perLane.set(m.laneId, vProfile);
  }

  const combined = new Float64Array(cropH);
  for (let ry = 0; ry < cropH; ry++) {
    combined[ry] = combinedCnt[ry] > 0 ? combinedSum[ry] / combinedCnt[ry] : 0;
  }

  return { perLane, combined };
}

/**
 * Snap band ROIs to the local vertical peak and valleys around a user-clicked Y coordinate
 * (MW-picker style single horizontal click across all lanes).
 */
export function fitBandRoisAtY(
  strip: BlotStrip,
  blot: BlotAsset,
  channelKey: string,
  lanes: LaneItem[],
  clickYPx: number,
  options?: { invertSignal?: boolean; lockBandRowY?: boolean }
): { bandYPx: number; bandHeightPx: number; laneOverrides: Record<string, BandRoiOverride> } {
  const ch = blot.channels[channelKey];
  if (!ch) {
    const def = getDefaultStripQuantSettings(strip, blot, channelKey);
    return { bandYPx: def.bandYPx, bandHeightPx: def.bandHeightPx, laneOverrides: {} };
  }

  const plane = sampleRotatedRawBuffer(ch, strip.rotationDeg, strip.flipH, strip.flipV);
  const marks = resolveStripLaneMarks(strip, lanes);
  const cropY0 = Math.max(0, Math.floor(strip.crop.y));
  const cropY1 = Math.min(plane.height, Math.ceil(strip.crop.y + strip.crop.height));
  const cropH = Math.max(1, cropY1 - cropY0);

  const { perLane, combined } = buildVerticalProfiles(
    plane,
    marks,
    lanes,
    cropY0,
    cropH,
    options?.invertSignal
  );

  const hintRelY = Math.max(0, Math.min(cropH - 1, clickYPx - cropY0));
  const searchHalfWinPx = Math.max(4, Math.min(12, Math.round(cropH * 0.08)));

  const combinedFit = fitBandInProfile(combined, cropY0, hintRelY, searchHalfWinPx);
  const fallbackH = Math.max(6, Math.min(16, Math.max(8, Math.round(cropH * 0.16))));
  const baseH = combinedFit ? combinedFit.heightPx : fallbackH;
  const baseY = combinedFit
    ? combinedFit.yPx
    : Math.max(cropY0, Math.min(cropY1 - fallbackH, Math.round(clickYPx - fallbackH / 2)));

  const baseCenterRelY = combinedFit ? combinedFit.centerRelY : hintRelY;
  const laneSearchWin = Math.max(3, Math.min(8, Math.round(baseH * 0.45)));

  const laneFits: { laneId: string; yPx: number; heightPx: number; peakAboveBg: number }[] = [];
  for (const lane of lanes) {
    if (lane.isSpacer) continue;
    const vProf = perLane.get(lane.id);
    if (!vProf) continue;
    const fit = fitBandInProfile(vProf, cropY0, baseCenterRelY, laneSearchWin);
    if (fit) {
      laneFits.push({
        laneId: lane.id,
        yPx: fit.yPx,
        heightPx: fit.heightPx,
        peakAboveBg: fit.peakAboveBg,
      });
    }
  }

  const medPeak =
    laneFits.length > 0
      ? medianSorted(laneFits.map((f) => f.peakAboveBg).sort((a, b) => a - b))
      : 0;

  const laneOverrides: Record<string, BandRoiOverride> = {};
  for (const lane of lanes) {
    if (lane.isSpacer) continue;
    const fit = laneFits.find((f) => f.laneId === lane.id);
    if (fit && fit.peakAboveBg >= medPeak * 0.15) {
      laneOverrides[lane.id] = { yPx: fit.yPx, heightPx: fit.heightPx };
    } else {
      laneOverrides[lane.id] = { yPx: baseY, heightPx: baseH };
    }
  }

  return {
    bandYPx: baseY,
    bandHeightPx: baseH,
    laneOverrides,
  };
}

/**
 * Automatically fit vertical band box center and valley-bounded height inside the strip crop.
 * Anchors to the combined-lane dominant peak so faint lanes never jump to unrelated bands,
 * and uses an absolute 6 px minimum height instead of a large crop-percentage floor.
 */
export function autoFitBandRois(
  strip: BlotStrip,
  blot: BlotAsset,
  channelKey: string,
  lanes: LaneItem[],
  invertSignal?: boolean
): { bandYPx: number; bandHeightPx: number; laneOverrides: Record<string, BandRoiOverride> } {
  const ch = blot.channels[channelKey];
  if (!ch) {
    const def = getDefaultStripQuantSettings(strip, blot, channelKey);
    return { bandYPx: def.bandYPx, bandHeightPx: def.bandHeightPx, laneOverrides: {} };
  }

  const plane = sampleRotatedRawBuffer(ch, strip.rotationDeg, strip.flipH, strip.flipV);
  const marks = resolveStripLaneMarks(strip, lanes);
  const cropY0 = Math.max(0, Math.floor(strip.crop.y));
  const cropY1 = Math.min(plane.height, Math.ceil(strip.crop.y + strip.crop.height));
  const cropH = Math.max(1, cropY1 - cropY0);

  const { combined } = buildVerticalProfiles(plane, marks, lanes, cropY0, cropH, invertSignal);
  const domFit = fitBandInProfile(combined, cropY0, null, 0);
  if (!domFit) {
    const def = getDefaultStripQuantSettings(strip, blot, channelKey);
    return { bandYPx: def.bandYPx, bandHeightPx: def.bandHeightPx, laneOverrides: {} };
  }

  return fitBandRoisAtY(strip, blot, channelKey, lanes, cropY0 + domFit.centerRelY, {
    invertSignal,
  });
}

function summarizeMemberRows(groupLabel: string, memberRows: LaneQuantRow[]): GroupQuantSummary {
  const nets = memberRows
    .map((r) => r.measurement?.signal ?? null)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const norms = memberRows
    .map((r) => r.normalizedSignal)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const folds = memberRows
    .map((r) => r.foldChange)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const netStats = nets.length > 0 ? calcMeanAndStd(nets) : null;
  const normStats = norms.length > 0 ? calcMeanAndStd(norms) : null;
  const foldStats = folds.length > 0 ? calcMeanAndStd(folds) : null;

  return {
    groupLabel,
    n: memberRows.length,
    meanNetSignal: netStats ? netStats.mean : null,
    sdNetSignal: netStats && nets.length > 1 ? netStats.std : null,
    meanNormalized: normStats ? normStats.mean : null,
    sdNormalized: normStats && norms.length > 1 ? normStats.std : null,
    meanFoldChange: foldStats ? foldStats.mean : null,
    sdFoldChange: foldStats && folds.length > 1 ? foldStats.std : null,
    semFoldChange: foldStats && folds.length > 1 ? foldStats.std / Math.sqrt(folds.length) : null,
  };
}

function computeGroupSummaries(
  rows: LaneQuantRow[],
  groups: GroupBracket[],
  hasAnnotationGroupRows = false
): GroupQuantSummary[] {
  if (hasAnnotationGroupRows) {
    const byLabel = new Map<string, LaneQuantRow[]>();
    for (const r of rows) {
      if (r.isSpacer || !r.measurement || !r.groupLabel.trim()) continue;
      const key = r.groupLabel.trim();
      const arr = byLabel.get(key) ?? [];
      arr.push(r);
      byLabel.set(key, arr);
    }
    return Array.from(byLabel.entries()).map(([label, members]) =>
      summarizeMemberRows(label, members)
    );
  }

  const activeGroups = groups.filter((g) => g.position === 'top');
  const sourceGroups = activeGroups.length > 0 ? activeGroups : groups.filter((g) => g.position === 'bottom');
  if (sourceGroups.length === 0) return [];

  return sourceGroups.map((g) => {
    const memberRows = rows.filter(
      (r) => !r.isSpacer && r.laneIndex >= g.startLaneIdx && r.laneIndex <= g.endLaneIdx && r.measurement
    );
    return summarizeMemberRows(g.label, memberRows);
  });
}

/**
 * Compute full densitometry quantification and loading-control normalization across the project.
 */
export function computeProjectQuantification(project: ProjectData): QuantificationResult {
  const baseConfig = project.quantification ?? createDefaultQuantificationSettings();
  const targetInfos = listQuantTargets(project.strips, project.blots, baseConfig);
  const stripMap = new Map(project.strips.map((s) => [s.id, s]));
  const blotMap = new Map(project.blots.map((b) => [b.id, b]));

  const explicitCtrlKey = baseConfig.loadingControlTargetKey;
  let resolvedCtrlKey: string | null = null;
  let loadingControlMissing = false;
  let loadingControlWarning: string | null = null;
  let suggestedLoadingControlTargetKey: string | null = null;
  if (baseConfig.normalizationMode === 'loading_control') {
    if (explicitCtrlKey !== null && explicitCtrlKey !== undefined) {
      if (targetInfos.some((t) => t.key === explicitCtrlKey)) {
        resolvedCtrlKey = explicitCtrlKey;
      } else {
        // Never silently switch an explicitly configured loading control to another target
        resolvedCtrlKey = explicitCtrlKey;
        loadingControlMissing = true;
        suggestedLoadingControlTargetKey = suggestLoadingControlTargetKey(targetInfos);
        loadingControlWarning =
          'Configured loading control is no longer available. Select a new loading control.';
      }
    } else {
      // Never auto-normalize a single target to itself or depend on strip order
      resolvedCtrlKey = null;
      loadingControlMissing = true;
      suggestedLoadingControlTargetKey = suggestLoadingControlTargetKey(targetInfos);
      loadingControlWarning =
        targetInfos.length < 2
          ? 'Add a loading control strip or switch Normalization to "None (Raw Net Signal)".'
          : 'No loading control selected. Choose a loading control target to compute normalized values.';
    }
  }

  const ctrlInfo =
    resolvedCtrlKey && !loadingControlMissing
      ? targetInfos.find((t) => t.key === resolvedCtrlKey) ?? null
      : null;

  const nonSpacerLanes = project.lanes.filter((l) => !l.isSpacer);
  const activeRefLaneIds =
    baseConfig.referenceLaneIds.filter((id) => nonSpacerLanes.some((l) => l.id === id));
  const missingRefLaneIds =
    baseConfig.referenceLaneIds.filter((id) => !nonSpacerLanes.some((l) => l.id === id));
  let effectiveRefLaneIds: string[] = [];
  let referenceWarning: string | null = null;
  if (baseConfig.referenceLaneIds.length > 0) {
    if (missingRefLaneIds.length > 0) {
      effectiveRefLaneIds = [];
      if (baseConfig.referenceMode === 'control_lane') {
        referenceWarning =
          activeRefLaneIds.length > 0
            ? 'One or more selected reference lanes were removed. Reconfirm reference lane(s).'
            : 'Selected reference lane(s) are no longer available. Select a reference lane.';
      }
    } else {
      effectiveRefLaneIds = activeRefLaneIds;
    }
  } else {
    effectiveRefLaneIds = nonSpacerLanes.length > 0 ? [nonSpacerLanes[0].id] : [];
  }

  const refNames = effectiveRefLaneIds
    .map((id) => project.lanes.find((l) => l.id === id)?.label || '?')
    .join(', ');

  let referenceBaselineLabel = 'All lanes mean';
  if (baseConfig.referenceMode === 'max_lane') {
    referenceBaselineLabel = 'Max lane = 1.0';
  } else if (baseConfig.referenceMode === 'control_lane') {
    referenceBaselineLabel = refNames
      ? `Ref: ${refNames} = 1.0`
      : missingRefLaneIds.length > 0 && activeRefLaneIds.length > 0
        ? 'Ref: reconfirm reference lane(s)'
        : 'Ref: none (select reference lane)';
  }

  // First pass: raw measurements for every target
  const rawByTarget = new Map<
    string,
    { info: QuantTargetInfo; settings: StripQuantSettings; measurements: (RawBandMeasurement | null)[] }
  >();

  for (const info of targetInfos) {
    const strip = stripMap.get(info.stripId);
    const blot = strip ? blotMap.get(strip.blotId) : undefined;
    const ch = blot?.channels[info.channelKey];
    if (!strip || !blot || !ch) continue;

    const settings =
      baseConfig.perTarget[info.key] ?? getDefaultStripQuantSettings(strip, blot, info.channelKey);
    const plane = sampleRotatedRawBuffer(ch, strip.rotationDeg, strip.flipH, strip.flipV);
    const marks = resolveStripLaneMarks(strip, project.lanes);

    const measurements: (RawBandMeasurement | null)[] = project.lanes.map((lane, i) => {
      if (lane.isSpacer || !marks[i]) return null;
      const bandRect = getLaneBandRect(strip, marks[i], settings, baseConfig.lockBandRowY);
      return measureBandRoi(
        plane,
        bandRect,
        strip.crop,
        baseConfig.backgroundMethod,
        baseConfig.borderSides,
        baseConfig.borderWidthPx,
        settings.userBgRoi,
        settings.invertSignal
      );
    });

    rawByTarget.set(info.key, { info, settings, measurements });
  }

  // Loading control baseline
  const ctrlEntry = ctrlInfo ? rawByTarget.get(ctrlInfo.key) : undefined;
  let refCtrlSignal: number | null = null;
  if (ctrlEntry && baseConfig.normalizationMode === 'loading_control') {
    const posCtrlAll = project.lanes
      .map((l, i) => (!l.isSpacer ? ctrlEntry.measurements[i]?.signal ?? NaN : NaN))
      .filter((v) => Number.isFinite(v) && v > 0);
    if (baseConfig.referenceMode === 'max_lane' && posCtrlAll.length > 0) {
      refCtrlSignal = Math.max(...posCtrlAll);
    } else if (baseConfig.referenceMode === 'control_lane') {
      if (effectiveRefLaneIds.length > 0) {
        const refVals = project.lanes
          .map((l, i) =>
            effectiveRefLaneIds.includes(l.id) ? ctrlEntry.measurements[i]?.signal ?? NaN : null
          )
          .filter((v): v is number => v !== null);
        if (refVals.length === effectiveRefLaneIds.length && refVals.every((v) => Number.isFinite(v))) {
          const mean = calcMeanAndStd(refVals).mean;
          if (mean > 0) refCtrlSignal = mean;
        }
      }
    } else if (posCtrlAll.length > 0) {
      refCtrlSignal = calcMeanAndStd(posCtrlAll).mean;
    }
  }

  // Second pass: normalize each target
  const targets: TargetQuantResult[] = [];
  for (const info of targetInfos) {
    const entry = rawByTarget.get(info.key);
    if (!entry) continue;

    const isLoadingControl = Boolean(ctrlInfo && info.key === ctrlInfo.key);
    const ratios: (number | null)[] = [];
    const normSignals: (number | null)[] = [];
    const normFactors: (number | null)[] = [];
    const ctrlSignals: (number | null)[] = [];

    for (let i = 0; i < project.lanes.length; i++) {
      const lane = project.lanes[i];
      const meas = entry.measurements[i];
      if (lane.isSpacer || !meas) {
        ratios.push(null);
        normSignals.push(null);
        normFactors.push(null);
        ctrlSignals.push(null);
        continue;
      }

      if (baseConfig.normalizationMode === 'loading_control') {
        if (loadingControlMissing || !ctrlEntry) {
          ctrlSignals.push(null);
          normFactors.push(null);
          ratios.push(null);
          normSignals.push(null);
        } else {
          const cSig = ctrlEntry.measurements[i]?.signal ?? null;
          ctrlSignals.push(cSig);
          const nf =
            cSig !== null && cSig > 0 && refCtrlSignal !== null && refCtrlSignal > 0
              ? cSig / refCtrlSignal
              : null;
          normFactors.push(nf);
          const ratio =
            meas.signal !== null && cSig !== null && cSig > 0 ? meas.signal / cSig : null;
          ratios.push(ratio);
          normSignals.push(
            meas.signal !== null && nf !== null && nf > 0 ? meas.signal / nf : null
          );
        }
      } else {
        ctrlSignals.push(null);
        normFactors.push(null);
        ratios.push(null);
        normSignals.push(meas.signal);
      }
    }

    // Compute fold-change baseline
    const fcSeries =
      baseConfig.normalizationMode === 'loading_control'
        ? loadingControlMissing || !ctrlEntry
          ? project.lanes.map(() => null)
          : ratios
        : entry.measurements.map((m) => (m ? m.signal : null));

    let refFcBaseline: number | null = null;
    let foldChangeWarning: string | null = null;
    const validAll = fcSeries.filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
    if (baseConfig.normalizationMode === 'loading_control' && loadingControlMissing) {
      foldChangeWarning = loadingControlWarning;
    } else if (baseConfig.referenceMode === 'max_lane') {
      if (validAll.length > 0) {
        refFcBaseline = Math.max(...validAll);
      } else {
        foldChangeWarning = 'No positive signal available to compute max-lane fold change.';
      }
    } else if (baseConfig.referenceMode === 'control_lane') {
      if (effectiveRefLaneIds.length === 0) {
        foldChangeWarning = referenceWarning ?? 'No reference lane selected.';
      } else {
        const refVals = project.lanes
          .map((l, i) => (effectiveRefLaneIds.includes(l.id) ? { id: l.id, val: fcSeries[i] } : null))
          .filter((x): x is { id: string; val: number | null } => x !== null);
        if (refVals.some((x) => x.val === null || !Number.isFinite(x.val))) {
          foldChangeWarning = `Selected reference lane(s) (${refNames}) have missing or invalid baseline; fold change omitted.`;
        } else {
          const mean = calcMeanAndStd(refVals.map((x) => x.val as number)).mean;
          if (mean > 0) {
            refFcBaseline = mean;
          } else {
            foldChangeWarning = `Selected reference lane(s) (${refNames}) have non-positive baseline (${mean.toFixed(2)}); fold change omitted.`;
          }
        }
      }
    } else {
      if (validAll.length > 0) {
        refFcBaseline = calcMeanAndStd(validAll).mean;
      } else {
        foldChangeWarning = 'No positive signal available to compute mean-all fold change.';
      }
    }

    let totalSaturatedPx = 0;
    let hasOutsideCropRoi = false;
    const measWarnings = new Set<string>();
    const rows: LaneQuantRow[] = project.lanes.map((lane, i) => {
      const meas = entry.measurements[i];
      if (meas) {
        totalSaturatedPx += meas.saturatedPixelCount;
        if (meas.outsideStripCrop) hasOutsideCropRoi = true;
        if (meas.measurementWarning) measWarnings.add(meas.measurementWarning);
      }
      const fcVal = fcSeries[i];
      const foldChange =
        !lane.isSpacer && fcVal !== null && refFcBaseline !== null && refFcBaseline > 0
          ? fcVal / refFcBaseline
          : null;
      return {
        laneId: lane.id,
        laneIndex: i,
        laneLabel: lane.isSpacer
          ? '(spacer)'
          : composeLaneDisplayLabel(i, project.lanes, project.annotationRows),
        isSpacer: lane.isSpacer,
        groupLabel: lane.isSpacer
          ? ''
          : composeLaneGroupLabel(i, project.groups, project.annotationRows),
        measurement: meas,
        controlSignal: ctrlSignals[i],
        normFactor: normFactors[i],
        ratioToControl: ratios[i],
        normalizedSignal: normSignals[i],
        foldChange,
      };
    });

    const roiWarningParts: string[] = [];
    if (hasOutsideCropRoi) {
      roiWarningParts.push('One or more band ROIs lie completely outside the visible strip crop.');
    }
    for (const w of measWarnings) roiWarningParts.push(w);
    const roiWarning = roiWarningParts.length > 0 ? roiWarningParts.join(' ') : null;

    const crossBlotControl =
      baseConfig.normalizationMode === 'loading_control' &&
      Boolean(ctrlInfo) &&
      !isLoadingControl &&
      info.blotId !== ctrlInfo!.blotId;
    const crossBlotWarning =
      crossBlotControl && ctrlInfo
        ? `Cross-blot normalization: "${info.label}" (${blotMap.get(info.blotId)?.name || info.blotId}) is normalized to loading control "${ctrlInfo.label}" on a different source blot (${blotMap.get(ctrlInfo.blotId)?.name || ctrlInfo.blotId}). Journals (Nature, Cell Press, JBC) require same-membrane loading controls or explicit disclosure of parallel gels / sample-processing controls.`
        : null;

    targets.push({
      target: info,
      isLoadingControl,
      settings: entry.settings,
      rows,
      groupSummaries: computeGroupSummaries(
        rows,
        project.groups,
        Boolean(project.annotationRows?.some((r) => r.visible && r.type === 'group'))
      ),
      totalSaturatedPx,
      foldChangeWarning,
      roiWarning,
      hasOutsideCropRoi,
      crossBlotControl,
      crossBlotWarning,
    });
  }

  const crossBlotEnabled = targets.filter((t) => t.settings.enabled && t.crossBlotControl);
  const crossBlotTargetKeys = crossBlotEnabled.map((t) => t.target.key);
  let crossBlotWarning: string | null = null;
  if (crossBlotEnabled.length === 1) {
    crossBlotWarning = crossBlotEnabled[0].crossBlotWarning ?? null;
  } else if (crossBlotEnabled.length > 1 && ctrlInfo) {
    const ctrlBlotName = blotMap.get(ctrlInfo.blotId)?.name || ctrlInfo.blotId;
    crossBlotWarning = `Cross-blot normalization: ${crossBlotEnabled.length} quantified targets (${crossBlotEnabled.map((t) => t.target.label).join(', ')}) are normalized to loading control "${ctrlInfo.label}" on a different source blot (${ctrlBlotName}). Journals (Nature, Cell Press, JBC) require same-membrane loading controls or explicit disclosure of parallel gels / sample-processing controls.`;
  }

  return {
    config: {
      ...baseConfig,
      loadingControlTargetKey: resolvedCtrlKey,
      referenceLaneIds:
        missingRefLaneIds.length > 0 ? baseConfig.referenceLaneIds : effectiveRefLaneIds,
    },
    targets,
    loadingControlTarget: ctrlInfo,
    referenceBaselineLabel,
    loadingControlMissing,
    loadingControlWarning,
    suggestedLoadingControlTargetKey,
    referenceWarning,
    crossBlotTargetKeys,
    crossBlotWarning,
  };
}

export const QUANT_EXPORT_HEADERS = [
  'Target',
  'Channel',
  'Lane_Index',
  'Lane_Label',
  'Group',
  'Background_Method',
  'Area_Px',
  'Raw_Total',
  'Background_Total',
  'Net_Signal',
  'Loading_Control',
  'Control_Signal',
  'Target_to_Control_Ratio',
  'Normalized_Signal',
  'Relative_Fold_Change',
  'Saturated_Px',
] as const;

export function buildQuantificationExportRows(
  result: QuantificationResult,
  includeDisabled = false
): (string | number)[][] {
  const rows: (string | number)[][] = [];
  const ctrlLabel = result.loadingControlTarget?.label ?? '';
  for (const t of result.targets) {
    if (!includeDisabled && !t.settings.enabled) continue;
    for (const r of t.rows) {
      if (r.isSpacer || !r.measurement) continue;
      rows.push([
        t.target.label,
        t.target.channelKey,
        r.laneIndex + 1,
        r.laneLabel,
        r.groupLabel,
        result.config.backgroundMethod,
        r.measurement.areaPx,
        r.measurement.rawTotal !== null ? Number(r.measurement.rawTotal.toFixed(2)) : '',
        r.measurement.bgTotal !== null ? Number(r.measurement.bgTotal.toFixed(2)) : '',
        r.measurement.signal !== null ? Number(r.measurement.signal.toFixed(2)) : '',
        ctrlLabel,
        r.controlSignal !== null ? Number(r.controlSignal.toFixed(2)) : '',
        r.ratioToControl !== null ? Number(r.ratioToControl.toFixed(5)) : '',
        r.normalizedSignal !== null ? Number(r.normalizedSignal.toFixed(2)) : '',
        r.foldChange !== null ? Number(r.foldChange.toFixed(4)) : '',
        r.measurement.saturatedPixelCount,
      ]);
    }
  }
  return rows;
}

function escapeCsvCell(v: string | number): string {
  const s = String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function quantificationToCsv(result: QuantificationResult): string {
  const lines = [
    QUANT_EXPORT_HEADERS.join(','),
    ...buildQuantificationExportRows(result).map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return lines.join('\n') + '\n';
}

export function quantificationToTsv(result: QuantificationResult): string {
  const lines = [
    QUANT_EXPORT_HEADERS.join('\t'),
    ...buildQuantificationExportRows(result).map((row) => row.map(String).join('\t')),
  ];
  return lines.join('\n') + '\n';
}
