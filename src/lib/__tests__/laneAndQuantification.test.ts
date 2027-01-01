import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  type BlotAsset,
  type BlotStrip,
  FIGURE_FONT_OPTIONS,
  type LaneItem,
  type ProjectData,
  type RawChannelBuffer,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  createDefaultQuantificationSettings,
  getFigureFontCssStack,
  makeQuantBandTargetKey,
  makeQuantTargetKey,
} from '../../types/project';
import { exportAuditExcelBytes } from '../excelMetadata';
import {
  computeAlignmentCropChangeSignature,
  computeFigureLayout,
  formatDimInUnit,
  ptToUnit,
  unitToPt,
} from '../figureLayout';
import { autoDetectLanesForStrip } from '../laneDetection';
import { exportLayeredVectorPdf } from '../pdfExporter';
import { exportProjectBundle, importProjectBundle } from '../projectBundle';
import { sha256Hex } from '../sha256';
import {
  autoFitBandRois,
  buildQuantificationExportRows,
  computeProjectQuantification,
  fitBandRoisAtY,
  getBackgroundBorderRects,
  measureBandRoi,
  resolveRoiPixelBounds,
} from '../quantification';
import { sampleRotatedRawBuffer } from '../rawSampler';
import { exportSupplementPdf } from '../supplementPdfExporter';
import { exportLinkedSvg } from '../svgLinkedExporter';
import { encodeTiffFromRgba } from '../tiffEncoder';

function makeRawChannel(
  width: number,
  height: number,
  data: Float32Array,
  opts?: { channelName?: string; bitDepth?: number; sampleFormat?: number; sha256?: string }
): RawChannelBuffer {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < data.length; i++) {
    if (data[i] < min) min = data[i];
    if (data[i] > max) max = data[i];
  }
  const sorted = Array.from(data).sort((a, b) => a - b);
  const p = (q: number) => sorted[Math.floor(q * (sorted.length - 1))] ?? 0;

  // Minimal valid 8-bit TIFF rawBytes for bundle round-trip tests
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const v = Math.max(0, Math.min(255, Math.round(data[i])));
    rgba[i * 4] = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  const rawBytes = encodeTiffFromRgba(rgba, width, height, 300);

  return {
    channelName: opts?.channelName ?? '800',
    width,
    height,
    data,
    min,
    max,
    p01: p(0.01),
    p15: p(0.15),
    p50: p(0.5),
    p99: p(0.99),
    p996: p(0.996),
    p999: p(0.999),
    bitDepth: opts?.bitDepth ?? 16,
    sampleFormat: opts?.sampleFormat ?? 1,
    sha256: opts?.sha256 ?? `sha_${Math.random().toString(36).slice(2, 10)}`,
    originalFileName: 'synthetic.tif',
    rawBytes,
  };
}

function makeBlot(id: string, channel: RawChannelBuffer): BlotAsset {
  return {
    id,
    name: id,
    sourceFileName: `${id}.tif`,
    isPreview: false,
    width: channel.width,
    height: channel.height,
    channels: { [channel.channelName]: channel },
    acquisition: {},
  };
}

function makeStrip(
  id: string,
  blotId: string,
  channelName: string,
  crop: { x: number; y: number; width: number; height: number },
  overrides?: Partial<BlotStrip>
): BlotStrip {
  return {
    id,
    name: id,
    blotId,
    channel: channelName,
    displayMode: 'single',
    dualColorScheme: 'red-green',
    dualInvertBg: false,
    showReferenceOverlay: false,
    referenceOpacity: 0.45,
    referenceColor: 'red',
    levels: { min: 0, max: 1000, gamma: 1, invert: true, colormap: 'grayscale' },
    rotationDeg: 0,
    flipH: false,
    flipV: false,
    crop,
    mwMarkers: [],
    visibleInFigure: true,
    xOffsetPt: 0,
    antibody: createDefaultAntibody(id),
    ...overrides,
  };
}

function makeLanes(labels: string[]): LaneItem[] {
  return labels.map((label, i) => ({
    id: `lane_${i}`,
    label,
    isSpacer: false,
    color: '#000000',
    bold: false,
    italic: false,
  }));
}

describe('sampleRotatedRawBuffer', () => {
  it('returns identity zero-copy when unrotated and unflipped', () => {
    const data = new Float32Array([1, 2, 3, 4, 5, 6]);
    const ch = makeRawChannel(3, 2, data, { sha256: 'id1' });
    const plane = sampleRotatedRawBuffer(ch, 0, false, false);
    expect(plane.width).toBe(3);
    expect(plane.height).toBe(2);
    expect(plane.data).toBe(data);
  });

  it('rotates 90° CW and handles horizontal/vertical flips accurately', () => {
    // 2x2 image: [10, 20; 30, 40]
    const ch = makeRawChannel(2, 2, new Float32Array([10, 20, 30, 40]), { sha256: 'rot90' });
    const rot90 = sampleRotatedRawBuffer(ch, 90, false, false);
    expect(rot90.width).toBe(2);
    expect(rot90.height).toBe(2);
    // 90° CW: top-left gets bottom-left (30), top-right gets top-left (10)
    expect(rot90.data[0]).toBeCloseTo(30, 3);
    expect(rot90.data[1]).toBeCloseTo(10, 3);
    expect(rot90.data[2]).toBeCloseTo(40, 3);
    expect(rot90.data[3]).toBeCloseTo(20, 3);

    const flipH = sampleRotatedRawBuffer(ch, 0, true, false);
    expect(flipH.data[0]).toBeCloseTo(20, 3);
    expect(flipH.data[1]).toBeCloseTo(10, 3);

    const flipV = sampleRotatedRawBuffer(ch, 0, false, true);
    expect(flipV.data[0]).toBeCloseTo(30, 3);
    expect(flipV.data[2]).toBeCloseTo(10, 3);
  });

  it('marks out-of-bounds rotated corners as NaN', () => {
    const ch = makeRawChannel(20, 20, new Float32Array(400).fill(50), { sha256: 'rot45' });
    const rot45 = sampleRotatedRawBuffer(ch, 45, false, false);
    expect(Number.isNaN(rot45.data[0])).toBe(true);
    const center = rot45.data[Math.floor(rot45.height / 2) * rot45.width + Math.floor(rot45.width / 2)];
    expect(center).toBeCloseTo(50, 2);
  });
});

describe('autoDetectLanesForStrip', () => {
  it('detects all 6 lanes including a completely blank knockout lane via comb fit', () => {
    const W = 200;
    const H = 60;
    const data = new Float32Array(W * H).fill(10);
    // 6 lanes with pitch 28 starting at x=30: [30, 58, 86, 114, 142, 170]
    // Lane index 3 (x=114) is completely blank (knockout)
    const trueCenters = [30, 58, 86, 114, 142, 170];
    const activeAmps = [500, 480, 520, 0, 460, 490];

    for (let y = 18; y <= 40; y++) {
      const yWeight = Math.exp(-((y - 29) ** 2) / (2 * 5 * 5));
      for (let x = 0; x < W; x++) {
        let sig = 10;
        for (let k = 0; k < trueCenters.length; k++) {
          if (activeAmps[k] <= 0) continue;
          sig += activeAmps[k] * Math.exp(-((x - trueCenters[k]) ** 2) / (2 * 4.5 * 4.5)) * yWeight;
        }
        data[y * W + x] = sig;
      }
    }

    const ch = makeRawChannel(W, H, data, { sha256: 'comb6' });
    const blot = makeBlot('gel1', ch);
    const strip = makeStrip('s1', 'gel1', '800', { x: 8, y: 10, width: 184, height: 42 });
    const lanes = makeLanes(['L1', 'L2', 'L3', 'KO', 'L5', 'L6']);

    const res = autoDetectLanesForStrip(strip, blot, lanes);
    expect(res.marks).toHaveLength(6);
    expect(res.confidence).toBeGreaterThan(0.3);

    for (let k = 0; k < 6; k++) {
      expect(Math.abs(res.marks[k].centerXPx - trueCenters[k])).toBeLessThanOrEqual(2);
    }
  });

  it('infers 8 lanes (including 1 blank lane and generous crop margins) starting from only 3 default lanes', () => {
    const W = 320;
    const H = 60;
    const data = new Float32Array(W * H).fill(10);
    // 8 lanes with pitch 26 starting at x=60: [60, 86, 112, 138, 164, 190, 216, 242]
    // Generous left/right margins inside crop (x=20..300)
    // Lane index 4 (x=164) is completely blank
    const trueCenters = [60, 86, 112, 138, 164, 190, 216, 242];
    const activeAmps = [450, 500, 480, 520, 0, 490, 470, 510];

    for (let y = 18; y <= 40; y++) {
      const yWeight = Math.exp(-((y - 29) ** 2) / (2 * 5 * 5));
      for (let x = 0; x < W; x++) {
        let sig = 10;
        for (let k = 0; k < trueCenters.length; k++) {
          if (activeAmps[k] <= 0) continue;
          sig += activeAmps[k] * Math.exp(-((x - trueCenters[k]) ** 2) / (2 * 4 * 4)) * yWeight;
        }
        data[y * W + x] = sig;
      }
    }

    const ch = makeRawChannel(W, H, data, { sha256: 'comb8' });
    const blot = makeBlot('gel8', ch);
    const strip = makeStrip('s8', 'gel8', '800', { x: 20, y: 10, width: 280, height: 42 });
    const default3Lanes = makeLanes(['Sample 1', 'Sample 2', 'Sample 3']);

    const res = autoDetectLanesForStrip(strip, blot, default3Lanes, { detectCount: true });
    expect(res.detectedCount).toBe(8);
    expect(res.marks).toHaveLength(8);
    for (let k = 0; k < 8; k++) {
      expect(Math.abs(res.marks[k].centerXPx - trueCenters[k])).toBeLessThanOrEqual(2);
    }
  });

  it('produces strictly uniform inter-lane spacing even with 5x brightness difference and a blank lane', () => {
    const W = 220;
    const H = 60;
    const data = new Float32Array(W * H).fill(10);
    const trueCenters = [30, 62, 94, 126, 158, 190];
    // Lane 2 is slightly shifted by +2.5 px, lane 4 is blank, lane 5 is 5x brighter than lane 0
    const drawnCenters = [30, 62, 96.5, 126, 158, 190];
    const activeAmps = [200, 300, 400, 250, 0, 1000];

    for (let y = 18; y <= 40; y++) {
      const yWeight = Math.exp(-((y - 29) ** 2) / (2 * 5 * 5));
      for (let x = 0; x < W; x++) {
        let sig = 10;
        for (let k = 0; k < drawnCenters.length; k++) {
          if (activeAmps[k] <= 0) continue;
          sig += activeAmps[k] * Math.exp(-((x - drawnCenters[k]) ** 2) / (2 * 4 * 4)) * yWeight;
        }
        data[y * W + x] = sig;
      }
    }

    const ch = makeRawChannel(W, H, data, { sha256: 'combEven' });
    const blot = makeBlot('gelEven', ch);
    const strip = makeStrip('sEven', 'gelEven', '800', { x: 8, y: 10, width: 204, height: 42 });
    const lanes = makeLanes(['L1', 'L2', 'L3', 'L4', 'KO', 'L6']);

    const res = autoDetectLanesForStrip(strip, blot, lanes);
    expect(res.marks).toHaveLength(6);
    const firstStep = res.marks[1].centerXPx - res.marks[0].centerXPx;
    for (let k = 1; k < res.marks.length; k++) {
      const step = res.marks[k].centerXPx - res.marks[k - 1].centerXPx;
      expect(Math.abs(step - firstStep)).toBeLessThan(1e-4);
    }
    for (let k = 0; k < 6; k++) {
      expect(Math.abs(res.marks[k].centerXPx - trueCenters[k])).toBeLessThanOrEqual(2);
    }
  });
});

describe('cross-gel affine lane alignment in computeFigureLayout', () => {
  it('aligns strips from two different gels beneath the exact same lane label X coordinates', () => {
    const chA = makeRawChannel(200, 80, new Float32Array(200 * 80).fill(20), { sha256: 'a' });
    const chB = makeRawChannel(300, 90, new Float32Array(300 * 90).fill(20), { sha256: 'b' });
    const blotA = makeBlot('gelA', chA);
    const blotB = makeBlot('gelB', chB);

    const lanes = makeLanes(['Veh', 'Trt1', 'Trt2', 'Trt3']);
    // Gel A: lane centers pitch = 40, starting at 30
    const stripA = makeStrip(
      'targetA',
      'gelA',
      '800',
      { x: 10, y: 20, width: 180, height: 30 },
      {
        laneMarks: [30, 70, 110, 150].map((cx, i) => ({
          laneId: lanes[i].id,
          centerXPx: cx,
          widthPx: 26,
        })),
      }
    );
    // Gel B: different image size, crop, offset, and lane pitch = 55 starting at 45
    const stripB = makeStrip(
      'targetB',
      'gelB',
      '800',
      { x: 15, y: 25, width: 250, height: 40 },
      {
        laneMarks: [45, 100, 155, 210].map((cx, i) => ({
          laneId: lanes[i].id,
          centerXPx: cx,
          widthPx: 36,
        })),
      }
    );

    const settings = { ...createDefaultFigureSettings(), stripWidthPt: 300, alignStripsToLanes: true };
    const layout = computeFigureLayout([blotA, blotB], [stripA, stripB], lanes, [], settings);

    expect(layout.hasLaneAlignment).toBe(true);
    expect(layout.placedStrips).toHaveLength(2);
    const psA = layout.placedStrips[0];
    const psB = layout.placedStrips[1];
    expect(psA.laneAlignment?.isReference).toBe(true);
    expect(psB.laneAlignment?.aligned).toBe(true);

    const scaleXA = psA.imgWidth / psA.fullRotWidth;
    const scaleYA = psA.imgHeight / psA.fullRotHeight;
    const scaleXB = psB.imgWidth / psB.fullRotWidth;
    const scaleYB = psB.imgHeight / psB.fullRotHeight;

    // Isotropic aspect ratio preserved (no non-uniform warping)
    expect(scaleXA).toBeCloseTo(scaleYA, 4);
    expect(scaleXB).toBeCloseTo(scaleYB, 4);

    // Every lane center across BOTH gels matches placedLanes[i].x within < 0.5 pt
    for (let i = 0; i < lanes.length; i++) {
      const labelX = layout.placedLanes[i].x;
      const mappedA = psA.imgX + stripA.laneMarks![i].centerXPx * scaleXA;
      const mappedB = psB.imgX + stripB.laneMarks![i].centerXPx * scaleXB;
      expect(Math.abs(mappedA - labelX)).toBeLessThan(0.5);
      expect(Math.abs(mappedB - labelX)).toBeLessThan(0.5);
    }
  });
});

describe('quantification & background correction', () => {
  it('supports local_median (speckle rejection), local_average, lane_profile (gradient), user_roi, and none', () => {
    const W = 40;
    const H = 40;
    const bg = 100;
    const bandAdded = 50;
    const data = new Float32Array(W * H).fill(bg);

    // Band rect: x=10..19 (w=10), y=15..24 (h=10), area = 100 px
    for (let y = 15; y < 25; y++) {
      for (let x = 10; x < 20; x++) {
        data[y * W + x] = bg + bandAdded;
      }
    }
    // Single bright dust speckle in top border (y=13, x=15)
    data[13 * W + 15] = 20000;

    const plane = {
      width: W,
      height: H,
      data,
      isBrightBg: false,
      saturationCeiling: 65535,
    };
    const bandRect = { x: 10, y: 15, width: 10, height: 10 };
    const crop = { x: 0, y: 5, width: 40, height: 30 };

    // local_median rejects the 20000 dust speckle -> exact signal = 100 * 50 = 5000
    const med = measureBandRoi(plane, bandRect, crop, 'local_median', 'top_bottom', 3);
    expect(med.areaPx).toBe(100);
    expect(med.bgPerPx).toBeCloseTo(100, 3);
    expect(med.signal).toBeCloseTo(5000, 2);

    // local_average is pulled upward by the speckle
    const avg = measureBandRoi(plane, bandRect, crop, 'local_average', 'top_bottom', 3);
    expect(avg.bgPerPx).toBeGreaterThan(300);
    expect(avg.signal!).toBeLessThan(med.signal!);

    // user_roi on clean patch x=28..35, y=28..35
    const usr = measureBandRoi(plane, bandRect, crop, 'user_roi', 'top_bottom', 3, {
      x: 28,
      y: 28,
      width: 8,
      height: 8,
    });
    expect(usr.signal).toBeCloseTo(5000, 2);

    // none returns raw total = 100 * 150 = 15000
    const raw = measureBandRoi(plane, bandRect, crop, 'none', 'top_bottom', 3);
    expect(raw.bgTotal).toBe(0);
    expect(raw.signal).toBeCloseTo(15000, 2);

    // lane_profile removes a pure linear vertical gradient
    const gradData = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const gradBg = 50 + y * 5;
      for (let x = 0; x < W; x++) {
        gradData[y * W + x] = gradBg;
      }
    }
    for (let y = 15; y < 25; y++) {
      for (let x = 10; x < 20; x++) {
        gradData[y * W + x] += bandAdded;
      }
    }
    const gradPlane = { ...plane, data: gradData };
    const prof = measureBandRoi(gradPlane, bandRect, crop, 'lane_profile', 'top_bottom', 3);
    // Exact band signal should be close to 5000 (far closer than naive none/flat)
    expect(Math.abs(prof.signal! - 5000)).toBeLessThan(2000);
    expect(prof.bgPerPx).toBeGreaterThan(100);
  });

  it('normalizes target to loading control across control_lane, max_lane, and mean_all + computes group stats', () => {
    const W = 80;
    const H = 30;
    // 4 lanes: x=[0..20, 20..40, 40..60, 60..80], lane marks width 10 centered at 10, 30, 50, 70
    const targetData = new Float32Array(W * H).fill(10);
    const ctrlData = new Float32Array(W * H).fill(10);

    // Target added signal/px: [100, 200, 300, 400]
    // Control added signal/px: [100, 100, 200, 200]
    // -> Target/Ctrl ratios:   [1.0, 2.0, 1.5, 2.0]
    const tAmps = [100, 200, 300, 400];
    const cAmps = [100, 100, 200, 200];
    const centers = [10, 30, 50, 70];

    for (let k = 0; k < 4; k++) {
      for (let y = 10; y < 20; y++) {
        for (let x = centers[k] - 5; x < centers[k] + 5; x++) {
          targetData[y * W + x] += tAmps[k];
          ctrlData[y * W + x] += cAmps[k];
        }
      }
    }

    const chT = makeRawChannel(W, H, targetData, { channelName: '800', sha256: 't' });
    const chC = makeRawChannel(W, H, ctrlData, { channelName: '700', sha256: 'c' });
    const blot: BlotAsset = {
      id: 'b1',
      name: 'b1',
      sourceFileName: 'b1.tif',
      isPreview: false,
      width: W,
      height: H,
      channels: { '800': chT, '700': chC },
      acquisition: {},
    };
    const lanes = makeLanes(['Veh1', 'Veh2', 'Drug1', 'Drug2']);
    const laneMarks = centers.map((cx, i) => ({ laneId: lanes[i].id, centerXPx: cx, widthPx: 10 }));

    const stripT = makeStrip('sT', 'b1', '800', { x: 0, y: 0, width: W, height: H }, { name: 'pERK', laneMarks });
    const stripC = makeStrip('sC', 'b1', '700', { x: 0, y: 0, width: W, height: H }, { name: 'Tubulin', laneMarks });

    const qBase = {
      ...createDefaultQuantificationSettings(),
      backgroundMethod: 'local_median' as const,
      borderSides: 'top_bottom' as const,
      borderWidthPx: 2,
      normalizationMode: 'loading_control' as const,
      loadingControlTargetKey: makeQuantTargetKey('sC', '700'),
      referenceMode: 'control_lane' as const,
      referenceLaneIds: [lanes[0].id],
      perTarget: {
        [makeQuantTargetKey('sT', '800')]: { enabled: true, bandYPx: 10, bandHeightPx: 10, laneOverrides: {} },
        [makeQuantTargetKey('sC', '700')]: { enabled: true, bandYPx: 10, bandHeightPx: 10, laneOverrides: {} },
      },
    };

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [stripT, stripC],
      lanes,
      groups: [
        { id: 'g1', label: 'Vehicle', position: 'top', tier: 0, startLaneIdx: 0, endLaneIdx: 1, color: '#000', bold: false, showLine: true },
        { id: 'g2', label: 'Drug', position: 'top', tier: 0, startLaneIdx: 2, endLaneIdx: 3, color: '#000', bold: false, showLine: true },
      ],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: qBase,
    };

    const resCtrl = computeProjectQuantification(project);
    const tRes = resCtrl.targets.find((t) => t.target.stripId === 'sT')!;
    expect(tRes.rows.map((r) => r.foldChange)).toEqual([1, 2, 1.5, 2]);
    // Group summaries: Vehicle mean fold = (1+2)/2 = 1.5, Drug mean = (1.5+2)/2 = 1.75
    expect(tRes.groupSummaries[0].groupLabel).toBe('Vehicle');
    expect(tRes.groupSummaries[0].meanFoldChange).toBeCloseTo(1.5, 4);
    expect(tRes.groupSummaries[1].meanFoldChange).toBeCloseTo(1.75, 4);

    // max_lane baseline
    const resMax = computeProjectQuantification({
      ...project,
      quantification: { ...qBase, referenceMode: 'max_lane' },
    });
    const tMax = resMax.targets.find((t) => t.target.stripId === 'sT')!;
    expect(tMax.rows[1].foldChange).toBeCloseTo(1, 4);
    expect(tMax.rows[0].foldChange).toBeCloseTo(0.5, 4);

    // mean_all baseline: mean ratio = (1 + 2 + 1.5 + 2) / 4 = 1.625
    const resMean = computeProjectQuantification({
      ...project,
      quantification: { ...qBase, referenceMode: 'mean_all' },
    });
    const tMean = resMean.targets.find((t) => t.target.stripId === 'sT')!;
    expect(tMean.rows[0].foldChange).toBeCloseTo(1 / 1.625, 4);
  });

  it('keeps band and background pixels strictly disjoint for fractional ROIs and avoids double-counting corners', () => {
    const W = 30;
    const H = 30;
    const data = new Float32Array(W * H).fill(10);
    // Band occupies integer pixels y=[11, 17), x=[8, 14) -> area = 36, added = 10/px -> signal = 360
    for (let y = 11; y < 17; y++) {
      for (let x = 8; x < 14; x++) {
        data[y * W + x] = 20;
      }
    }
    const plane = { width: W, height: H, data, isBrightBg: false, saturationCeiling: 65535 };
    const fracRect = { x: 7.6, y: 10.6, width: 6.2, height: 6.1 };
    const crop = { x: 0, y: 0, width: W, height: H };
    const bandBounds = resolveRoiPixelBounds(fracRect, W, H);
    const bandSet = new Set<string>();
    for (let y = bandBounds.y0; y < bandBounds.y1; y++) {
      for (let x = bandBounds.x0; x < bandBounds.x1; x++) {
        bandSet.add(`${x},${y}`);
      }
    }

    for (const sides of ['top_bottom', 'left_right', 'all'] as const) {
      const borderRects = getBackgroundBorderRects(fracRect, sides, 2, W, H);
      const seenBg = new Set<string>();
      for (const r of borderRects) {
        const b = resolveRoiPixelBounds(r, W, H);
        for (let y = b.y0; y < b.y1; y++) {
          for (let x = b.x0; x < b.x1; x++) {
            const key = `${x},${y}`;
            expect(bandSet.has(key)).toBe(false);
            expect(seenBg.has(key)).toBe(false);
            seenBg.add(key);
          }
        }
      }
      const meas = measureBandRoi(plane, fracRect, crop, 'local_median', sides, 2);
      expect(meas.areaPx).toBe(36);
      expect(meas.bgPerPx).toBeCloseTo(10, 4);
      expect(meas.signal).toBeCloseTo(360, 4);
    }

    const avgMeas = measureBandRoi(plane, fracRect, crop, 'local_average', 'all', 2);
    expect(avgMeas.bgPerPx).toBeCloseTo(10, 4);
    expect(avgMeas.signal).toBeCloseTo(360, 4);

    const profMeas = measureBandRoi(plane, fracRect, crop, 'lane_profile', 'top_bottom', 2);
    expect(profMeas.bgPerPx).toBeCloseTo(10, 4);
    expect(profMeas.signal).toBeCloseTo(360, 4);
  });

  it('preserves raw sensor saturation count through a 5-degree leveling rotation', () => {
    const W = 40;
    const H = 40;
    const fluoData = new Float32Array(W * H).fill(100);
    // Single isolated saturated pixel in 16-bit fluorescence scan
    fluoData[20 * W + 20] = 65535;
    const fluoCh = makeRawChannel(W, H, fluoData, {
      channelName: '800',
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'sat_fluo_rot5',
    });
    const plane0 = sampleRotatedRawBuffer(fluoCh, 0, false, false);
    const plane5 = sampleRotatedRawBuffer(fluoCh, 5, false, false);
    const crop = { x: 0, y: 0, width: plane5.width, height: plane5.height };
    const roi = { x: 10, y: 10, width: 24, height: 24 };

    expect(measureBandRoi(plane0, roi, crop, 'none', 'top_bottom', 2).saturatedPixelCount).toBe(1);
    expect(measureBandRoi(plane5, roi, crop, 'none', 'top_bottom', 2).saturatedPixelCount).toBe(1);

    // Brightfield 8-bit saturated (0-value) isolated pixel
    const bfData = new Float32Array(W * H).fill(220);
    bfData[20 * W + 20] = 0;
    const bfCh = makeRawChannel(W, H, bfData, {
      channelName: 'gray',
      bitDepth: 8,
      sampleFormat: 1,
      sha256: 'sat_bf_rot5',
    });
    const bfPlane5 = sampleRotatedRawBuffer(bfCh, 5, false, false);
    expect(measureBandRoi(bfPlane5, roi, crop, 'none', 'top_bottom', 2).saturatedPixelCount).toBe(1);
  });

  it('omits fold change with warning when selected reference lane has zero signal or loading control disappears', () => {
    const W = 60;
    const H = 30;
    const targetData = new Float32Array(W * H).fill(10);
    // Lane 0 (Vehicle) has zero net signal; Lane 1 (Treatment) has 100/px added
    for (let y = 10; y < 20; y++) {
      for (let x = 35; x < 45; x++) targetData[y * W + x] = 110;
    }
    const ch = makeRawChannel(W, H, targetData, { channelName: '800', sha256: 'zero_ref' });
    const blot = makeBlot('bZero', ch);
    const lanes = makeLanes(['Vehicle', 'Treatment']);
    const strip = makeStrip(
      'sTarget',
      'bZero',
      '800',
      { x: 0, y: 0, width: W, height: H },
      {
        name: 'Target',
        laneMarks: [
          { laneId: lanes[0].id, centerXPx: 15, widthPx: 10 },
          { laneId: lanes[1].id, centerXPx: 40, widthPx: 10 },
        ],
      }
    );

    const zeroRefProject: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [strip],
      lanes,
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'none',
        referenceMode: 'control_lane',
        referenceLaneIds: [lanes[0].id],
        perTarget: {
          [makeQuantTargetKey('sTarget', '800')]: {
            enabled: true,
            bandYPx: 10,
            bandHeightPx: 10,
            laneOverrides: {},
          },
        },
      },
    };

    const zeroRes = computeProjectQuantification(zeroRefProject);
    const tZero = zeroRes.targets[0];
    expect(tZero.rows[0].foldChange).toBeNull();
    expect(tZero.rows[1].foldChange).toBeNull();
    expect(tZero.foldChangeWarning).toMatch(/non-positive baseline/i);

    // Configured loading control disappears -> must NOT fall back to Target
    const missingCtrlRes = computeProjectQuantification({
      ...zeroRefProject,
      quantification: {
        ...zeroRefProject.quantification!,
        normalizationMode: 'loading_control',
        loadingControlTargetKey: makeQuantTargetKey('deleted_strip', '700'),
      },
    });
    expect(missingCtrlRes.loadingControlMissing).toBe(true);
    expect(missingCtrlRes.loadingControlTarget).toBeNull();
    expect(missingCtrlRes.loadingControlWarning).toMatch(/no longer available/i);
    expect(missingCtrlRes.targets[0].rows[1].normalizedSignal).toBeNull();
    expect(missingCtrlRes.targets[0].rows[1].foldChange).toBeNull();

    // Missing reference lane ID -> must NOT fall back to lane 0
    const missingRefRes = computeProjectQuantification({
      ...zeroRefProject,
      quantification: {
        ...zeroRefProject.quantification!,
        referenceLaneIds: ['lane_deleted'],
      },
    });
    expect(missingRefRes.referenceWarning).toMatch(/no longer available/i);
    expect(missingRefRes.targets[0].rows[1].foldChange).toBeNull();
  });

  it('prevents single-target self-normalization and reorder-dependent implicit loading controls', () => {
    const W = 40;
    const H = 20;
    const d1 = new Float32Array(W * H).fill(1);
    const d2 = new Float32Array(W * H).fill(1);
    // Target A: lane 0 = 10/px, lane 1 = 30/px; Target B: constant 20/px
    for (let y = 5; y < 15; y++) {
      for (let x = 5; x < 15; x++) {
        d1[y * W + x] = 11;
        d2[y * W + x] = 21;
      }
      for (let x = 25; x < 35; x++) {
        d1[y * W + x] = 31;
        d2[y * W + x] = 21;
      }
    }
    const ch1 = makeRawChannel(W, H, d1, { channelName: '800', sha256: 'lc_a' });
    const ch2 = makeRawChannel(W, H, d2, { channelName: '700', sha256: 'lc_b' });
    const blot: BlotAsset = {
      id: 'b_lc',
      name: 'b_lc',
      sourceFileName: 'b_lc.tif',
      isPreview: false,
      width: W,
      height: H,
      channels: { '800': ch1, '700': ch2 },
      acquisition: {},
    };
    const lanes = makeLanes(['A', 'B']);
    const laneMarks = [
      { laneId: lanes[0].id, centerXPx: 10, widthPx: 10 },
      { laneId: lanes[1].id, centerXPx: 30, widthPx: 10 },
    ];
    const sA = makeStrip('sA', 'b_lc', '800', { x: 0, y: 0, width: W, height: H }, { name: 'TargetA', laneMarks });
    const sB = makeStrip('sB', 'b_lc', '700', { x: 0, y: 0, width: W, height: H }, { name: 'TargetB', laneMarks });

    // #06a: Single target with loadingControlTargetKey=null must NOT normalize to itself (1.0)
    const singleRes = computeProjectQuantification({
      schemaVersion: 1,
      blots: [blot],
      strips: [sA],
      lanes,
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'loading_control',
        loadingControlTargetKey: null,
      },
    });
    expect(singleRes.loadingControlMissing).toBe(true);
    expect(singleRes.loadingControlTarget).toBeNull();
    expect(singleRes.targets[0].rows[0].foldChange).toBeNull();
    expect(singleRes.targets[0].rows[1].foldChange).toBeNull();

    // #06b: Reordering two non-housekeeping strips must leave results invariant (unconfirmed)
    const order1 = computeProjectQuantification({
      schemaVersion: 1,
      blots: [blot],
      strips: [sA, sB],
      lanes,
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'loading_control',
        loadingControlTargetKey: null,
      },
    });
    const order2 = computeProjectQuantification({
      schemaVersion: 1,
      blots: [blot],
      strips: [sB, sA],
      lanes,
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'loading_control',
        loadingControlTargetKey: null,
      },
    });
    expect(order1.loadingControlMissing).toBe(true);
    expect(order2.loadingControlMissing).toBe(true);
    expect(order1.targets.find((t) => t.target.stripId === 'sA')!.rows[1].foldChange).toBeNull();
    expect(order2.targets.find((t) => t.target.stripId === 'sA')!.rows[1].foldChange).toBeNull();
  });

  it('requires reconfirmation when one lane of a multi-lane reference set disappears, flags missing bg/area/off-crop ROIs, and honors explicit invertSignal=false', () => {
    const W = 80;
    const H = 40;
    const data = new Float32Array(W * H).fill(1);
    for (let y = 10; y < 22; y++) {
      for (let x = 6; x < 34; x++) data[y * W + x] = 11;
      for (let x = 46; x < 74; x++) data[y * W + x] = 31;
    }
    const ch = makeRawChannel(W, H, data, { channelName: '800', sha256: 'q_edge' });
    const blot = makeBlot('bEdge', ch);
    const lanes = makeLanes(['A', 'B']);
    const laneMarks = [
      { laneId: lanes[0].id, centerXPx: 20, widthPx: 28 },
      { laneId: lanes[1].id, centerXPx: 60, widthPx: 28 },
    ];
    const strip = makeStrip('sE', 'bEdge', '800', { x: 0, y: 0, width: W, height: H }, { laneMarks });

    // #07b: Removing one of two selected reference lanes must warn & blank fold change
    const reducedRefRes = computeProjectQuantification({
      schemaVersion: 1,
      blots: [blot],
      strips: [strip],
      lanes,
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'none',
        referenceMode: 'control_lane',
        referenceLaneIds: [lanes[0].id, 'lane_removed'],
        perTarget: {
          [makeQuantTargetKey('sE', '800')]: { enabled: true, bandYPx: 10, bandHeightPx: 12, laneOverrides: {} },
        },
      },
    });
    expect(reducedRefRes.referenceWarning).toMatch(/reconfirm/i);
    expect(reducedRefRes.targets[0].rows[0].foldChange).toBeNull();
    expect(reducedRefRes.targets[0].rows[1].foldChange).toBeNull();

    // #09a: user_roi with no background box must return null background/signal (never 0)
    const plane = { width: W, height: H, data, isBrightBg: false, saturationCeiling: 65535 };
    const noBg = measureBandRoi(plane, { x: 6, y: 10, width: 28, height: 12 }, strip.crop, 'user_roi', 'top_bottom', 2);
    expect(noBg.bgTotal).toBeNull();
    expect(noBg.signal).toBeNull();
    expect(noBg.measurementWarning).toMatch(/background box/i);

    // #09b: Band starting outside image (areaPx=0) returns null signal and exports blank ''
    const outOfImg = measureBandRoi(plane, { x: 6, y: 100, width: 28, height: 12 }, strip.crop, 'local_median', 'top_bottom', 2);
    expect(outOfImg.areaPx).toBe(0);
    expect(outOfImg.signal).toBeNull();
    expect(outOfImg.measurementWarning).toMatch(/no valid pixels/i);

    const outOfImgProject: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [strip],
      lanes,
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'none',
        perTarget: {
          [makeQuantTargetKey('sE', '800')]: { enabled: true, bandYPx: 100, bandHeightPx: 12, laneOverrides: {} },
        },
      },
    };
    const outRes = computeProjectQuantification(outOfImgProject);
    expect(outRes.targets[0].roiWarning).toMatch(/no valid pixels/i);
    const exportRows = buildQuantificationExportRows(outRes);
    expect(exportRows[0][9]).toBe(''); // Net_Signal blank

    // #17: Band inside image but completely outside strip crop flags outsideStripCrop & roiWarning
    const croppedAwayProject: ProjectData = {
      ...outOfImgProject,
      strips: [{ ...strip, crop: { x: 0, y: 0, width: W, height: 8 } }],
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'none',
        perTarget: {
          [makeQuantTargetKey('sE', '800')]: { enabled: true, bandYPx: 10, bandHeightPx: 12, laneOverrides: {} },
        },
      },
    };
    const cropWarnRes = computeProjectQuantification(croppedAwayProject);
    expect(cropWarnRes.targets[0].hasOutsideCropRoi).toBe(true);
    expect(cropWarnRes.targets[0].roiWarning).toMatch(/outside the visible strip crop/i);

    // #16: Bright-background plane [230, 240, 255] with explicit invertSignal=false checks upper ceiling 255
    const bfCh = makeRawChannel(3, 1, new Float32Array([230, 240, 255]), {
      channelName: 'gray',
      bitDepth: 8,
      sampleFormat: 1,
      sha256: 'bf_inv_false',
    });
    const bf0 = sampleRotatedRawBuffer(bfCh, 0, false, false);
    const bf5 = sampleRotatedRawBuffer(bfCh, 5, false, false);
    expect(measureBandRoi(bf0, { x: 0, y: 0, width: 3, height: 1 }, { x: 0, y: 0, width: 3, height: 1 }, 'none', 'top_bottom', 1, undefined, false).saturatedPixelCount).toBe(1);
    expect(measureBandRoi(bf5, { x: 0, y: 0, width: bf5.width, height: bf5.height }, { x: 0, y: 0, width: bf5.width, height: bf5.height }, 'none', 'top_bottom', 1, undefined, false).saturatedPixelCount).toBe(1);
  });

  it('tracks shifted visibleCropPx on aligned strips in audit/supplement and suppresses stale bound numbers (#04, #13)', async () => {
    const W = 80;
    const H = 40;
    const ch = makeRawChannel(W, H, new Float32Array(W * H).fill(10), { channelName: '800', sha256: 'align_crop' });
    const blot = makeBlot('bAlign', ch);
    const lanes = makeLanes(['A', 'B']);
    const s1 = makeStrip('s1', 'bAlign', '800', { x: 10, y: 10, width: 60, height: 20 }, {
      name: 'Ref',
      laneMarks: [
        { laneId: lanes[0].id, centerXPx: 25, widthPx: 14 },
        { laneId: lanes[1].id, centerXPx: 55, widthPx: 14 },
      ],
    });
    const s2 = makeStrip('s2', 'bAlign', '800', { x: 10, y: 10, width: 60, height: 20 }, {
      name: 'Shifted',
      laneMarks: [
        { laneId: lanes[0].id, centerXPx: 33, widthPx: 14 },
        { laneId: lanes[1].id, centerXPx: 63, widthPx: 14 },
      ],
    });

    const settings = { ...createDefaultFigureSettings(), stripWidthPt: 120, alignStripsToLanes: true };
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [s1, s2],
      lanes,
      groups: [],
      annotationRows: [
        {
          id: 'bound_row',
          type: 'text',
          dock: 'bottom',
          rowLabel: 'Fold',
          cells: ['9.91', '8.81'],
          quantBinding: { targetKey: makeQuantTargetKey('s1', '800'), metric: 'foldChange', decimals: 2 },
          color: '#000000',
          bold: false,
          italic: false,
          visible: true,
        },
      ],
      figureSettings: settings,
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'loading_control',
        loadingControlTargetKey: makeQuantTargetKey('deleted_ctrl', '700'),
      },
    };

    const layout = computeFigureLayout(
      project.blots,
      project.strips,
      project.lanes,
      project.groups,
      project.figureSettings,
      project.annotationRows,
      project.quantification
    );

    // #13: Second strip shifts by 8 px -> visibleCropPx.x is ~18, revealsOutsideRequestedCrop is true
    const ps2 = layout.placedStrips[1];
    expect(ps2.visibleCropPx.x).toBeCloseTo(18, 1);
    expect(ps2.visibleCropPx.x + ps2.visibleCropPx.width).toBeCloseTo(78, 1);
    expect(ps2.revealsOutsideRequestedCrop).toBe(true);
    expect(ps2.excludesRequestedCrop).toBe(true);
    expect(ps2.cropWindowChanged).toBe(true);
    expect(ps2.laneAlignment?.clippingRisk).toBe(true);
    expect(computeAlignmentCropChangeSignature(layout)).toBeTruthy();

    // P0 #1 contraction fixture: ref [25,55], strip [15,25] reduces requested [10,70) to [10,30)
    const sContract = makeStrip('sCon', 'bAlign', '800', { x: 10, y: 10, width: 60, height: 20 }, {
      name: 'Contracted',
      rotationDeg: 2,
      flipH: true,
      laneMarks: [
        { laneId: lanes[0].id, centerXPx: 15, widthPx: 8 },
        { laneId: lanes[1].id, centerXPx: 25, widthPx: 8 },
      ],
    });
    const conLayout = computeFigureLayout(
      [blot],
      [s1, sContract],
      lanes,
      [],
      settings
    );
    const psCon = conLayout.placedStrips[1];
    expect(psCon.visibleCropPx.x + psCon.visibleCropPx.width).toBeLessThan(35);
    expect(psCon.excludesRequestedCrop).toBe(true);
    expect(psCon.cropWindowChanged).toBe(true);
    expect(psCon.laneAlignment?.clippingRisk).toBe(true);

    // Unchanged reference crop alone has cropWindowChanged === false and signature === null
    const refOnlyLayout = computeFigureLayout([blot], [s1], lanes, [], settings);
    expect(refOnlyLayout.placedStrips[0].cropWindowChanged).toBe(false);
    expect(computeAlignmentCropChangeSignature(refOnlyLayout)).toBeNull();

    // #04: Bound row with rejected/null foldChange must NEVER show stale '9.91' / '8.81'
    const boundTexts = layout.placedAnnotations
      .filter((p) => p.kind === 'text' && p.rowId === 'bound_row' && p.id !== 'bound_row_hdr')
      .map((p) => (p.kind === 'text' ? p.text : ''));
    expect(boundTexts).not.toContain('9.91');
    expect(boundTexts).not.toContain('8.81');
    expect(boundTexts).toEqual(['—', '—']);

    // Excel Audit_Trail records the actual shifted visibleCropPx and flags Reveals_Outside_Crop=YES
    const xlsx = exportAuditExcelBytes(project);
    const wb = XLSX.read(xlsx, { type: 'array' });
    const auditRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Audit_Trail']);
    expect(auditRows[1].Crop_X).toBe(18);
    expect(auditRows[1].Requested_Crop_Px).toBe('10,10,60,20');
    expect(auditRows[1].Reveals_Outside_Crop).toBe('YES');

    // Supplement PDF runs cleanly with computed visibleCropPx
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const fontDir = resolve(process.cwd(), 'public/fonts');
    const fontBytes = {
      regular: new Uint8Array(readFileSync(resolve(fontDir, 'LiberationSans-Regular.ttf'))),
      bold: new Uint8Array(readFileSync(resolve(fontDir, 'LiberationSans-Bold.ttf'))),
      italic: new Uint8Array(readFileSync(resolve(fontDir, 'LiberationSans-Italic.ttf'))),
      boldItalic: new Uint8Array(readFileSync(resolve(fontDir, 'LiberationSans-BoldItalic.ttf'))),
    };
    const supp = await exportSupplementPdf(project, {
      fontBytes,
      renderBlotPng: async () => ({ pngBytes: new Uint8Array(png1x1), width: 1, height: 1 }),
    });
    expect(supp.byteLength).toBeGreaterThan(500);
  });
});

describe('persistence: .bwz.zip and Excel Quantification sheet', () => {
  it('round-trips laneMarks and quantification in .bwz.zip and writes Quantification sheet to .xlsx', async () => {
    const W = 40;
    const H = 20;
    const data = new Float32Array(W * H).fill(10);
    for (let y = 7; y < 13; y++) {
      for (let x = 5; x < 15; x++) data[y * W + x] = 200;
      for (let x = 25; x < 35; x++) data[y * W + x] = 400;
    }
    const ch = makeRawChannel(W, H, data, { channelName: '800', sha256: 'persist1' });
    const blot = makeBlot('b1', ch);
    const lanes = makeLanes(['Ctrl', 'Trt']);
    const strip = makeStrip(
      's1',
      'b1',
      '800',
      { x: 0, y: 0, width: W, height: H },
      {
        name: 'OMA1',
        laneMarks: [
          { laneId: lanes[0].id, centerXPx: 10, widthPx: 10 },
          { laneId: lanes[1].id, centerXPx: 30, widthPx: 10 },
        ],
      }
    );

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [strip],
      lanes,
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'none',
        perTarget: {
          [makeQuantTargetKey('s1', '800')]: { enabled: true, bandYPx: 7, bandHeightPx: 6, laneOverrides: {} },
        },
      },
    };

    ch.sha256 = await sha256Hex(ch.rawBytes);
    const bundle = await exportProjectBundle(project);
    const restored = await importProjectBundle(bundle);
    expect(restored.strips[0].laneMarks).toHaveLength(2);
    expect(restored.strips[0].laneMarks![1].centerXPx).toBe(30);
    expect(restored.quantification?.normalizationMode).toBe('none');
    expect(restored.quantification?.perTarget[makeQuantTargetKey('s1', '800')].bandHeightPx).toBe(6);

    const xlsxBytes = exportAuditExcelBytes(project);
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    expect(wb.SheetNames).toContain('Quantification');
    const qRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Quantification']);
    expect(qRows).toHaveLength(2);
    expect(qRows[0].Lane_Label).toBe('Ctrl');
    expect(qRows[1].Lane_Label).toBe('Trt');
  });
});

describe('MW-style click-to-pick band, valley-bounded auto-fit, and multiple bands per strip', () => {
  it('snaps tightly to each clicked band on a tall 120px multi-band strip without oversized boxes', () => {
    const W = 90;
    const H = 120;
    const data = new Float32Array(W * H).fill(15);
    const centers = [20, 45, 70];
    // 3 bands: dominant upper band at y=25, plus two closely stacked lower bands at y=65 and y=82
    const bands = [
      { y: 25, amp: 800, sigma: 2.5 },
      { y: 65, amp: 350, sigma: 2.2 },
      { y: 82, amp: 500, sigma: 2.2 },
    ];

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = 15;
        for (const b of bands) {
          const yw = Math.exp(-((y - b.y) ** 2) / (2 * b.sigma * b.sigma));
          for (const cx of centers) {
            const xw = Math.exp(-((x - cx) ** 2) / (2 * 5 * 5));
            v += b.amp * yw * xw;
          }
        }
        data[y * W + x] = v;
      }
    }

    const ch = makeRawChannel(W, H, data, { channelName: '800', sha256: 'multiband1' });
    const blot = makeBlot('bMulti', ch);
    const lanes = makeLanes(['L1', 'L2', 'L3']);
    const laneMarks = centers.map((cx, i) => ({ laneId: lanes[i].id, centerXPx: cx, widthPx: 14 }));
    const strip = makeStrip('sMulti', 'bMulti', '800', { x: 5, y: 5, width: 80, height: 110 }, { name: 'OMA1', laneMarks });

    // autoFitBandRois snaps snugly to dominant band (y=25) with NO 0.25*cropH (28px+) inflation
    const autoFit = autoFitBandRois(strip, blot, '800', lanes);
    expect(autoFit.bandHeightPx).toBeLessThanOrEqual(22);
    expect(autoFit.bandHeightPx).toBeGreaterThanOrEqual(6);
    const autoCenter = autoFit.bandYPx + autoFit.bandHeightPx / 2;
    expect(Math.abs(autoCenter - 25)).toBeLessThanOrEqual(2.5);

    // Click near upper band (y=27) -> snaps to 25
    const pickUpper = fitBandRoisAtY(strip, blot, '800', lanes, 27);
    expect(pickUpper.bandHeightPx).toBeLessThanOrEqual(20);
    expect(Math.abs(pickUpper.bandYPx + pickUpper.bandHeightPx / 2 - 25)).toBeLessThanOrEqual(2);

    // Click near tight lower band 1 (y=67) -> snaps to 65 and stops before y=82 band
    const pickLower1 = fitBandRoisAtY(strip, blot, '800', lanes, 67);
    expect(pickLower1.bandHeightPx).toBeLessThanOrEqual(20);
    expect(Math.abs(pickLower1.bandYPx + pickLower1.bandHeightPx / 2 - 65)).toBeLessThanOrEqual(2);
    expect(pickLower1.bandYPx + pickLower1.bandHeightPx).toBeLessThanOrEqual(76);

    // Click near tight lower band 2 (y=80) -> snaps to 82 and stops after y=65 band
    const pickLower2 = fitBandRoisAtY(strip, blot, '800', lanes, 80);
    expect(pickLower2.bandHeightPx).toBeLessThanOrEqual(20);
    expect(Math.abs(pickLower2.bandYPx + pickLower2.bandHeightPx / 2 - 82)).toBeLessThanOrEqual(2);
    expect(pickLower2.bandYPx).toBeGreaterThanOrEqual(71);
  });

  it('quantifies, normalizes, persists (.bwz.zip), and exports multiple bands on the same strip', async () => {
    const W = 60;
    const H = 60;
    const data = new Float32Array(W * H).fill(10);
    // Upper band y=12..18: [100, 100] added; Lower band y=38..44: [50, 150] added
    for (let y = 12; y < 18; y++) {
      for (let x = 10; x < 20; x++) data[y * W + x] += 100;
      for (let x = 40; x < 50; x++) data[y * W + x] += 100;
    }
    for (let y = 38; y < 44; y++) {
      for (let x = 10; x < 20; x++) data[y * W + x] += 50;
      for (let x = 40; x < 50; x++) data[y * W + x] += 150;
    }

    const ch = makeRawChannel(W, H, data, { channelName: '800', sha256: 'twoBands' });
    const blot = makeBlot('b2', ch);
    const lanes = makeLanes(['Veh', 'Trt']);
    const strip = makeStrip(
      's1',
      'b2',
      '800',
      { x: 0, y: 0, width: W, height: H },
      {
        name: 'OMA1',
        laneMarks: [
          { laneId: lanes[0].id, centerXPx: 15, widthPx: 10 },
          { laneId: lanes[1].id, centerXPx: 45, widthPx: 10 },
        ],
      }
    );

    const baseKey = makeQuantTargetKey('s1', '800');
    const extraKey = makeQuantBandTargetKey('s1', '800', 'b_lower');
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [strip],
      lanes,
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        backgroundMethod: 'local_median',
        borderSides: 'top_bottom',
        borderWidthPx: 2,
        normalizationMode: 'loading_control',
        loadingControlTargetKey: baseKey, // normalize Lower band to Upper band!
        referenceMode: 'control_lane',
        referenceLaneIds: [lanes[0].id],
        extraBands: [{ id: 'b_lower', baseTargetKey: baseKey, name: 'Lower' }],
        perTarget: {
          [baseKey]: { enabled: true, bandYPx: 12, bandHeightPx: 6, laneOverrides: {} },
          [extraKey]: { enabled: true, bandYPx: 38, bandHeightPx: 6, laneOverrides: {} },
        },
      },
    };

    const res = computeProjectQuantification(project);
    expect(res.targets).toHaveLength(2);
    const lowerRes = res.targets.find((t) => t.target.key === extraKey)!;
    expect(lowerRes.target.label).toBe('OMA1 (800 nm) — Lower');
    expect(lowerRes.rows[0].ratioToControl).toBeCloseTo(0.5, 3);
    expect(lowerRes.rows[1].ratioToControl).toBeCloseTo(1.5, 3);
    expect(lowerRes.rows[0].foldChange).toBeCloseTo(1.0, 3);
    expect(lowerRes.rows[1].foldChange).toBeCloseTo(3.0, 3);

    // Round-trip through .bwz.zip
    ch.sha256 = await sha256Hex(ch.rawBytes);
    const bundle = await exportProjectBundle(project);
    const restored = await importProjectBundle(bundle);
    expect(restored.quantification?.extraBands).toHaveLength(1);
    expect(restored.quantification?.extraBands![0].name).toBe('Lower');

    // Excel export contains rows for both bands (2 targets * 2 lanes = 4 rows)
    const xlsxBytes = exportAuditExcelBytes(project);
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    const qRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Quantification']);
    expect(qRows).toHaveLength(4);
    expect(qRows.map((r) => r.Target)).toContain('OMA1 (800 nm) — Lower');
  });
});

describe('display units, narrow strip width, and effective print PPI', () => {
  it('converts cleanly between pt, mm, and in and computes exact effectivePpi down to 20 pt', () => {
    expect(unitToPt(ptToUnit(72, 'in'), 'in')).toBeCloseTo(72, 5);
    expect(unitToPt(ptToUnit(72, 'mm'), 'mm')).toBeCloseTo(72, 5);
    expect(ptToUnit(72, 'mm')).toBeCloseTo(25.4, 4);
    expect(formatDimInUnit(72, 'in')).toBe('1.00');
    expect(formatDimInUnit(72, 'mm')).toBe('25.4');
    expect(formatDimInUnit(72, 'pt')).toBe('72');

    // 150 px crop placed at 36 pt (0.5 in) -> exact 300 PPI
    const ch = makeRawChannel(200, 60, new Float32Array(200 * 60).fill(10), { sha256: 'ppi1' });
    const blot = makeBlot('bPpi', ch);
    const strip = makeStrip('sPpi', 'bPpi', '800', { x: 25, y: 10, width: 150, height: 40 });
    const lanes = makeLanes(['L1', 'L2', 'L3']);

    const layout300 = computeFigureLayout([blot], [strip], lanes, [], {
      ...createDefaultFigureSettings(),
      stripWidthPt: 36,
    });
    expect(layout300.placedStrips[0].width).toBe(36);
    expect(layout300.placedStrips[0].effectivePpi).toBeCloseTo(300, 3);

    // Narrow 20 pt width is respected (no longer clamped at 40 pt)
    const layout20 = computeFigureLayout([blot], [strip], lanes, [], {
      ...createDefaultFigureSettings(),
      stripWidthPt: 20,
    });
    expect(layout20.placedStrips[0].width).toBe(20);
    expect(layout20.placedStrips[0].effectivePpi).toBeCloseTo(540, 2);
  });
});

describe('font family picker & Unicode-safe PDF export', () => {
  it('propagates chosen fontFamily to SVG and safely falls back for Unicode in PDF', async () => {
    for (const opt of FIGURE_FONT_OPTIONS) {
      expect(getFigureFontCssStack(opt.id)).toBe(opt.cssStack);
    }

    const ch = makeRawChannel(40, 20, new Float32Array(800).fill(50), { sha256: 'font1' });
    const blot = makeBlot('bFont', ch);
    const strip = makeStrip(
      'sFont',
      'bFont',
      '800',
      { x: 0, y: 0, width: 40, height: 20 },
      { name: 'β-Tubulin' }
    );
    const lanes = makeLanes(['Veh', '1 μM']);

    // Tiny 1x1 PNG bytes for headless PDF export test
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const fontDir = resolve(process.cwd(), 'public/fonts');
    const fontBytes = {
      regular: new Uint8Array(readFileSync(resolve(fontDir, 'LiberationSans-Regular.ttf'))),
      bold: new Uint8Array(readFileSync(resolve(fontDir, 'LiberationSans-Bold.ttf'))),
      italic: new Uint8Array(readFileSync(resolve(fontDir, 'LiberationSans-Italic.ttf'))),
      boldItalic: new Uint8Array(readFileSync(resolve(fontDir, 'LiberationSans-BoldItalic.ttf'))),
    };

    for (const family of ['times', 'courier'] as const) {
      const project: ProjectData = {
        schemaVersion: 1,
        blots: [blot],
        strips: [strip],
        lanes,
        groups: [],
        figureSettings: {
          ...createDefaultFigureSettings(),
          fontFamily: family,
          proteinLabelSizePt: 8,
          laneLabelSizePt: 7,
          fontSizePt: 6.5,
        },
        metadata: createDefaultMetadata(),
      };

      const svg = exportLinkedSvg(project, {});
      expect(svg).toContain(family === 'times' ? 'Times New Roman' : 'Courier New');

      const pdfBytes = await exportLayeredVectorPdf(project, {
        fontBytes,
        renderStripPng: async () => ({ pngBytes: new Uint8Array(png1x1), width: 1, height: 1 }),
      });
      expect(pdfBytes.byteLength).toBeGreaterThan(500);
    }
  });
});
