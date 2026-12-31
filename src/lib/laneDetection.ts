import type {
  BlotAsset,
  BlotStrip,
  CropRect,
  LaneItem,
  StripLaneMark,
} from '../types/project';
import { getInvertCeiling, getOrientedSignalValue, sampleRotatedRawBuffer } from './rawSampler';

export interface LaneDetectionResult {
  marks: StripLaneMark[];
  detectedCount: number;
  profile: number[];
  confidence: number;
}

/**
 * Return evenly spaced lane marks inside a crop box.
 */
export function createEvenLaneMarks(
  crop: CropRect,
  lanes: LaneItem[],
  widthFraction = 0.72
): StripLaneMark[] {
  const n = Math.max(1, lanes.length);
  const slotW = crop.width / n;
  const widthPx = Math.max(4, slotW * widthFraction);
  return lanes.map((lane, i) => ({
    laneId: lane.id,
    centerXPx: crop.x + (i + 0.5) * slotW,
    widthPx,
  }));
}

/**
 * Resolve a strip's active lane marks for the current `lanes` array.
 * - Matches saved marks by `laneId`
 * - If IDs changed (e.g. re-imported labels) with the same count, preserves saved geometry by index
 * - Extrapolates pitch when extra lanes were appended
 * - Falls back to evenly spaced marks across `strip.crop` if unmarked
 */
export function resolveStripLaneMarks(
  strip: BlotStrip,
  lanes: LaneItem[]
): StripLaneMark[] {
  if (lanes.length === 0) return [];
  const saved = strip.laneMarks;
  if (!saved || saved.length === 0) {
    return createEvenLaneMarks(strip.crop, lanes);
  }

  const byId = new Map(saved.map((m) => [m.laneId, m]));
  const matchedByIdCount = lanes.filter((l) => byId.has(l.id)).length;

  // If all lane IDs were replaced (e.g. pasted new labels of the same length), preserve positions by index
  if (matchedByIdCount === 0 && saved.length > 0) {
    const sorted = [...saved].sort((a, b) => a.centerXPx - b.centerXPx);
    const defaultPitch =
      sorted.length >= 2
        ? (sorted[sorted.length - 1].centerXPx - sorted[0].centerXPx) / (sorted.length - 1)
        : strip.crop.width / Math.max(1, lanes.length);
    const defaultWidth = sorted[0]?.widthPx ?? Math.max(4, defaultPitch * 0.72);
    return lanes.map((lane, i) => {
      if (i < sorted.length) {
        return {
          laneId: lane.id,
          centerXPx: sorted[i].centerXPx,
          widthPx: sorted[i].widthPx,
        };
      }
      return {
        laneId: lane.id,
        centerXPx: sorted[sorted.length - 1].centerXPx + defaultPitch * (i - sorted.length + 1),
        widthPx: defaultWidth,
      };
    });
  }

  // Estimate pitch from saved marks for any newly added lanes missing an entry
  const sorted = [...saved].sort((a, b) => a.centerXPx - b.centerXPx);
  const pitch =
    sorted.length >= 2
      ? (sorted[sorted.length - 1].centerXPx - sorted[0].centerXPx) / (sorted.length - 1)
      : strip.crop.width / Math.max(1, lanes.length);
  const avgWidth =
    saved.reduce((acc, m) => acc + m.widthPx, 0) / saved.length || Math.max(4, pitch * 0.72);

  const out: StripLaneMark[] = [];
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    const hit = byId.get(lane.id);
    if (hit) {
      out.push({ ...hit });
      continue;
    }
    let centerXPx: number;
    if (i > 0 && out[i - 1]) {
      centerXPx = out[i - 1].centerXPx + pitch;
    } else if (i < saved.length) {
      centerXPx = sorted[i].centerXPx;
    } else {
      centerXPx = strip.crop.x + ((i + 0.5) / lanes.length) * strip.crop.width;
    }
    out.push({
      laneId: lane.id,
      centerXPx,
      widthPx: avgWidth,
    });
  }
  return out;
}

/**
 * Check if two strips come from the same horizontal gel region on the same scan
 * (same blot, orientation, and >50% horizontal crop overlap).
 */
export function stripsShareHorizontalGel(a: BlotStrip, b: BlotStrip): boolean {
  if (a.blotId !== b.blotId) return false;
  if (Math.abs(a.rotationDeg - b.rotationDeg) >= 0.05) return false;
  if (a.flipH !== b.flipH || a.flipV !== b.flipV) return false;

  const leftA = a.crop.x;
  const rightA = a.crop.x + a.crop.width;
  const leftB = b.crop.x;
  const rightB = b.crop.x + b.crop.width;
  const overlap = Math.max(0, Math.min(rightA, rightB) - Math.max(leftA, leftB));
  const minW = Math.min(a.crop.width, b.crop.width);
  return minW > 0 && overlap > 0.5 * minW;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, p * (sorted.length - 1)));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function gaussianSmooth(profile: Float64Array, sigma: number): Float64Array {
  const n = profile.length;
  if (n <= 2 || sigma <= 0.1) return new Float64Array(profile);
  const radius = Math.min(n - 1, Math.max(1, Math.ceil(sigma * 3)));
  const kernel = new Float64Array(radius * 2 + 1);
  let kSum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    kSum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= kSum;

  const out = new Float64Array(n);
  for (let x = 0; x < n; x++) {
    let acc = 0;
    let wAcc = 0;
    for (let k = -radius; k <= radius; k++) {
      const ix = x + k;
      if (ix >= 0 && ix < n) {
        const w = kernel[k + radius];
        acc += profile[ix] * w;
        wAcc += w;
      }
    }
    out[x] = wAcc > 0 ? acc / wAcc : 0;
  }
  return out;
}

function sampleLinear(arr: Float64Array, idx: number): number {
  if (idx < 0 || idx > arr.length - 1) return 0;
  const i0 = Math.floor(idx);
  const i1 = Math.min(arr.length - 1, i0 + 1);
  const f = idx - i0;
  return arr[i0] + (arr[i1] - arr[i0]) * f;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function buildColumnProfile(strip: BlotStrip, blot: BlotAsset): Float64Array {
  const channelKeys: string[] = [];
  if (strip.displayMode === 'dual' && strip.dualChannels) {
    if (strip.dualChannels.show700 && blot.channels[strip.dualChannels.ch700Key]) {
      channelKeys.push(strip.dualChannels.ch700Key);
    }
    if (strip.dualChannels.show800 && blot.channels[strip.dualChannels.ch800Key]) {
      channelKeys.push(strip.dualChannels.ch800Key);
    }
  }
  if (channelKeys.length === 0) {
    const k = blot.channels[strip.channel] ? strip.channel : Object.keys(blot.channels)[0];
    if (k) channelKeys.push(k);
  }

  const cropX0 = Math.max(0, Math.floor(strip.crop.x));
  const cropY0 = Math.max(0, Math.floor(strip.crop.y));
  const cropW = Math.max(1, Math.round(strip.crop.width));
  const cropH = Math.max(1, Math.round(strip.crop.height));
  const combined = new Float64Array(cropW);

  for (const chKey of channelKeys) {
    const ch = blot.channels[chKey];
    if (!ch) continue;
    const plane = sampleRotatedRawBuffer(ch, strip.rotationDeg, strip.flipH, strip.flipV);
    const maxVal = getInvertCeiling(plane);
    const xEnd = Math.min(plane.width, cropX0 + cropW);
    const yEnd = Math.min(plane.height, cropY0 + cropH);
    const actualW = Math.max(0, xEnd - cropX0);
    const actualH = Math.max(0, yEnd - cropY0);
    if (actualW === 0 || actualH === 0) continue;

    const colSum = new Float64Array(cropW);
    const colCount = new Uint32Array(cropW);
    const rowVals: number[] = [];

    for (let y = cropY0; y < yEnd; y++) {
      rowVals.length = 0;
      const rowOff = y * plane.width;
      for (let x = cropX0; x < xEnd; x++) {
        const s = getOrientedSignalValue(plane.data[rowOff + x], plane.isBrightBg, undefined, maxVal);
        if (Number.isFinite(s)) rowVals.push(s);
      }
      if (rowVals.length === 0) continue;
      rowVals.sort((a, b) => a - b);
      const rowBg = percentile(rowVals, 0.15);

      for (let x = cropX0; x < xEnd; x++) {
        const s = getOrientedSignalValue(plane.data[rowOff + x], plane.isBrightBg, undefined, maxVal);
        if (!Number.isFinite(s)) continue;
        const localIdx = x - cropX0;
        colSum[localIdx] += Math.max(0, s - rowBg);
        colCount[localIdx]++;
      }
    }

    let maxCol = 0;
    const chProfile = new Float64Array(cropW);
    for (let i = 0; i < cropW; i++) {
      if (colCount[i] > 0) {
        chProfile[i] = colSum[i] / colCount[i];
        if (chProfile[i] > maxCol) maxCol = chProfile[i];
      }
    }
    if (maxCol > 1e-9) {
      for (let i = 0; i < cropW; i++) {
        combined[i] += chProfile[i] / maxCol;
      }
    }
  }

  return combined;
}

function estimateLaneCountFromProfile(
  smooth: Float64Array,
  minLanes: number,
  maxLanes: number
): number {
  const n = smooth.length;
  let maxV = 0;
  for (let i = 0; i < n; i++) if (smooth[i] > maxV) maxV = smooth[i];
  if (maxV <= 1e-9) return Math.max(minLanes, 3);

  const peaks: number[] = [];
  const minDist = Math.max(4, Math.floor(n / (maxLanes * 1.4)));
  const threshold = maxV * 0.16;
  const valleyDropMin = maxV * 0.08;

  for (let i = 1; i < n - 1; i++) {
    if (smooth[i] >= threshold && smooth[i] >= smooth[i - 1] && smooth[i] > smooth[i + 1]) {
      if (peaks.length === 0) {
        peaks.push(i);
      } else {
        const prevIdx = peaks[peaks.length - 1];
        if (i - prevIdx < minDist) {
          if (smooth[i] > smooth[prevIdx]) {
            peaks[peaks.length - 1] = i;
          }
        } else {
          // Require a real valley between consecutive peaks so wide flat bands aren't double-counted
          let minBetween = Infinity;
          for (let j = prevIdx + 1; j < i; j++) {
            if (smooth[j] < minBetween) minBetween = smooth[j];
          }
          const lowerPeak = Math.min(smooth[prevIdx], smooth[i]);
          if (lowerPeak - minBetween >= valleyDropMin) {
            peaks.push(i);
          } else if (smooth[i] > smooth[prevIdx]) {
            peaks[peaks.length - 1] = i;
          }
        }
      }
    }
  }

  if (peaks.length >= 2) {
    const diffs: number[] = [];
    for (let i = 1; i < peaks.length; i++) diffs.push(peaks[i] - peaks[i - 1]);
    diffs.sort((a, b) => a - b);
    // Use lower-half median of inter-peak diffs so a single missing/blank lane (~2x pitch) doesn't inflate pitch
    const lowerHalf = diffs.slice(0, Math.max(1, Math.ceil(diffs.length * 0.6)));
    const estPitch = percentile(lowerHalf, 0.5);
    const peakSpan = peaks[peaks.length - 1] - peaks[0];
    const spanCount = Math.round(peakSpan / Math.max(4, estPitch)) + 1;
    return Math.max(minLanes, Math.min(maxLanes, Math.max(peaks.length, spanCount)));
  }
  return Math.max(minLanes, Math.min(maxLanes, peaks.length || 3));
}

function scoreComb(profile: Float64Array, x0: number, pitch: number, count: number): number {
  let score = 0;
  for (let k = 0; k < count; k++) {
    const px = x0 + k * pitch;
    score += sampleLinear(profile, px);
    if (k < count - 1) {
      score -= 0.5 * sampleLinear(profile, px + 0.5 * pitch);
    }
  }
  return score;
}

/**
 * Pure-TypeScript, zero-LLM lane auto-detector.
 * Uses row-baseline-subtracted column intensity profiles, periodic comb-filter fitting
 * (robust to blank/knockout lanes), and bounded local peak refinement.
 */
export function autoDetectLanesForStrip(
  strip: BlotStrip,
  blot: BlotAsset,
  lanes: LaneItem[],
  options?: { detectCount?: boolean; minLanes?: number; maxLanes?: number }
): LaneDetectionResult {
  const minLanes = options?.minLanes ?? 2;
  const maxLanes = options?.maxLanes ?? 24;
  const cropW = Math.max(1, Math.round(strip.crop.width));
  const rawProfile = buildColumnProfile(strip, blot);

  let targetCount = Math.max(1, lanes.length);
  if (options?.detectCount) {
    // Lane-count-independent smoothing so starting with 3 default lanes won't blur out 8-15 lane gels
    const countSigma = Math.max(1.2, Math.min(3.5, cropW / 100));
    const countSmoothed = gaussianSmooth(rawProfile, countSigma);
    let cMax = 0;
    for (let i = 0; i < countSmoothed.length; i++) {
      if (countSmoothed[i] > cMax) cMax = countSmoothed[i];
    }
    const countNorm = new Float64Array(cropW);
    if (cMax > 1e-9) {
      for (let i = 0; i < cropW; i++) countNorm[i] = countSmoothed[i] / cMax;
      targetCount = estimateLaneCountFromProfile(countNorm, minLanes, maxLanes);
    }
  }

  const sigma = Math.max(1.2, cropW / (targetCount * 12));
  const smoothed = gaussianSmooth(rawProfile, sigma);

  let pMax = 0;
  for (let i = 0; i < smoothed.length; i++) {
    if (smoothed[i] > pMax) pMax = smoothed[i];
  }

  const normProfile = new Float64Array(cropW);
  if (pMax > 1e-9) {
    for (let i = 0; i < cropW; i++) {
      normProfile[i] = smoothed[i] / pMax;
    }
  }

  // Flat / empty signal fallback
  if (pMax <= 1e-9 || cropW < 6) {
    const fallbackLanes =
      options?.detectCount && targetCount !== lanes.length
        ? Array.from({ length: targetCount }, (_, i) => ({
            id: lanes[i]?.id ?? `lane_${i}`,
            label: lanes[i]?.label ?? `L${i + 1}`,
            isSpacer: false,
            color: '#000000',
            bold: false,
            italic: false,
          }))
        : lanes;
    return {
      marks: createEvenLaneMarks(strip.crop, fallbackLanes),
      detectedCount: targetCount,
      profile: Array.from(normProfile),
      confidence: 0,
    };
  }

  // Handle single-lane edge case
  if (targetCount === 1) {
    let bestX = cropW / 2;
    let bestVal = -1;
    for (let x = 0; x < cropW; x++) {
      if (normProfile[x] > bestVal) {
        bestVal = normProfile[x];
        bestX = x;
      }
    }
    return {
      marks: [
        {
          laneId: lanes[0]?.id ?? 'lane_0',
          centerXPx: strip.crop.x + bestX,
          widthPx: Math.max(4, cropW * 0.72),
        },
      ],
      detectedCount: 1,
      profile: Array.from(normProfile),
      confidence: Math.min(1, bestVal),
    };
  }

  // Compress dynamic range with sqrt so faint lanes contribute alongside very bright lanes
  const combProfile = new Float64Array(cropW);
  for (let i = 0; i < cropW; i++) {
    combProfile[i] = Math.sqrt(Math.max(0, normProfile[i]));
  }

  // Coarse 2D grid search over pitch `d` and first lane center `x0`
  const nominalPitch = cropW / targetCount;
  const dMin = Math.max(2, 0.65 * nominalPitch);
  const dMax = Math.max(dMin + 0.5, 1.15 * nominalPitch);
  const dSteps = 30;
  const x0Steps = 40;

  let bestScore = -Infinity;
  let bestD = nominalPitch;
  let bestX0 = 0.5 * nominalPitch;

  for (let di = 0; di <= dSteps; di++) {
    const d = dMin + (dMax - dMin) * (di / dSteps);
    const span = (targetCount - 1) * d;
    if (span >= cropW - 1) continue;
    let x0Min = Math.max(0, 0.2 * d);
    let x0Max = Math.min(cropW - 1 - span, cropW - 1 - span - 0.2 * d);
    if (x0Max < x0Min) {
      x0Min = 0;
      x0Max = cropW - 1 - span;
    }
    if (x0Max < x0Min) continue;

    for (let xi = 0; xi <= x0Steps; xi++) {
      const x0 = x0Min + (x0Max - x0Min) * (xi / x0Steps);
      const sc = scoreComb(combProfile, x0, d, targetCount);
      if (sc > bestScore) {
        bestScore = sc;
        bestD = d;
        bestX0 = x0;
      }
    }
  }

  // Local refinement around best (x0, d)
  const dStepFine = (dMax - dMin) / dSteps;
  const x0StepFine = Math.max(0.5, cropW / (x0Steps * 4));
  for (let pass = 0; pass < 2; pass++) {
    const dRadius = dStepFine * (pass === 0 ? 1.2 : 0.35);
    const xRadius = x0StepFine * (pass === 0 ? 2.5 : 0.8);
    const curD = bestD;
    const curX0 = bestX0;
    for (let di = -6; di <= 6; di++) {
      const d = Math.max(dMin, Math.min(dMax, curD + (di / 6) * dRadius));
      const span = (targetCount - 1) * d;
      if (span >= cropW - 1) continue;
      for (let xi = -6; xi <= 6; xi++) {
        const x0 = Math.max(0, Math.min(cropW - 1 - span, curX0 + (xi / 6) * xRadius));
        const sc = scoreComb(combProfile, x0, d, targetCount);
        if (sc > bestScore) {
          bestScore = sc;
          bestD = d;
          bestX0 = x0;
        }
      }
    }
  }

  // Measure comb peak heights for robust threshold
  const gridPeakHeights: number[] = [];
  for (let k = 0; k < targetCount; k++) {
    const gx = bestX0 + k * bestD;
    let localMax = 0;
    const r = Math.max(1, Math.round(0.22 * bestD));
    for (let dx = -r; dx <= r; dx++) {
      const v = sampleLinear(normProfile, gx + dx);
      if (v > localMax) localMax = v;
    }
    if (localMax > 0.05) gridPeakHeights.push(localMax);
  }
  const medPeak = gridPeakHeights.length > 0 ? median(gridPeakHeights) : 0;
  const activeThreshold = Math.max(0.06, 0.15 * medPeak);

  // Collect active peak centroids & FWHM widths, then fit one strictly even comb grid via OLS
  const fwhmWidths: number[] = [];
  const activePairs: { k: number; x: number }[] = [];
  let activeCount = 0;

  for (let k = 0; k < targetCount; k++) {
    const gx = bestX0 + k * bestD;
    const searchR = Math.max(1, Math.round(0.22 * bestD));
    const clampR = 0.2 * bestD;
    const xStart = Math.max(0, Math.floor(gx - searchR));
    const xEnd = Math.min(cropW - 1, Math.ceil(gx + searchR));

    let peakX = gx;
    let peakVal = 0;
    for (let x = xStart; x <= xEnd; x++) {
      if (normProfile[x] > peakVal) {
        peakVal = normProfile[x];
        peakX = x;
      }
    }

    if (peakVal >= activeThreshold) {
      activeCount++;
      const halfPeak = peakVal * 0.5;
      // Intensity-weighted centroid around the peak above half-max (or local window)
      let wSum = 0;
      let xwSum = 0;
      const cR = Math.max(1, Math.round(0.2 * bestD));
      for (let x = Math.max(0, Math.floor(peakX - cR)); x <= Math.min(cropW - 1, Math.ceil(peakX + cR)); x++) {
        const w = Math.max(0, normProfile[x] - peakVal * 0.25);
        if (w > 0) {
          wSum += w;
          xwSum += x * w;
        }
      }
      const centroid = wSum > 0 ? xwSum / wSum : peakX;
      const clampedCentroid = Math.max(gx - clampR, Math.min(gx + clampR, centroid));
      activePairs.push({ k, x: clampedCentroid });

      // Estimate FWHM for this peak
      let leftHalf = peakX;
      const maxExpand = Math.round(bestD * 0.55);
      for (let d = 1; d <= maxExpand; d++) {
        const lx = peakX - d;
        if (lx <= 0) {
          leftHalf = 0;
          break;
        }
        if (sampleLinear(normProfile, lx) <= halfPeak) {
          leftHalf = lx;
          break;
        }
        leftHalf = lx;
      }
      let rightHalf = peakX;
      for (let d = 1; d <= maxExpand; d++) {
        const rx = peakX + d;
        if (rx >= cropW - 1) {
          rightHalf = cropW - 1;
          break;
        }
        if (sampleLinear(normProfile, rx) <= halfPeak) {
          rightHalf = rx;
          break;
        }
        rightHalf = rx;
      }
      const fwhm = rightHalf - leftHalf;
      if (fwhm >= 2) fwhmWidths.push(fwhm);
    }
  }

  // Ordinary least squares linear fit x(k) = fitX0 + k * fitD across active peak centroids
  let fitX0 = bestX0;
  let fitD = bestD;
  if (activePairs.length >= 2) {
    let sumK = 0;
    let sumX = 0;
    for (const p of activePairs) {
      sumK += p.k;
      sumX += p.x;
    }
    const meanK = sumK / activePairs.length;
    const meanX = sumX / activePairs.length;
    let varK = 0;
    let covKX = 0;
    for (const p of activePairs) {
      const dk = p.k - meanK;
      varK += dk * dk;
      covKX += dk * (p.x - meanX);
    }
    if (varK > 1e-6) {
      const olsD = covKX / varK;
      if (Number.isFinite(olsD) && olsD >= 0.88 * bestD && olsD <= 1.12 * bestD) {
        const olsX0 = meanX - olsD * meanK;
        const maxSpan = (targetCount - 1) * olsD;
        if (olsX0 >= 0 && olsX0 + maxSpan <= cropW - 1) {
          fitX0 = olsX0;
          fitD = olsD;
        }
      }
    }
  }

  const rawWidth = fwhmWidths.length > 0 ? median(fwhmWidths) * 1.15 : 0.72 * fitD;
  const clampedWidth = Math.max(
    4,
    Math.max(0.45 * fitD, Math.min(0.85 * fitD, rawWidth))
  );
  const roundedWidth = Math.round(clampedWidth * 10) / 10;

  const marks: StripLaneMark[] = Array.from({ length: targetCount }, (_, k) => ({
    laneId: lanes[k]?.id ?? `lane_${k}`,
    centerXPx: strip.crop.x + fitX0 + k * fitD,
    widthPx: roundedWidth,
  }));

  // Confidence heuristic in [0, 1]: positive comb contrast normalized by peak count
  const avgPeakScore = bestScore / Math.max(1, targetCount);
  const confidence = Math.max(
    0,
    Math.min(1, avgPeakScore * 0.8 + (activeCount / Math.max(1, targetCount)) * 0.25)
  );

  return {
    marks,
    detectedCount: targetCount,
    profile: Array.from(normProfile),
    confidence,
  };
}
