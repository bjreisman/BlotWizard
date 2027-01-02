import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HistogramControl } from '../../components/HistogramControl';
import { QuantificationView } from '../../components/QuantificationView';
import { StripInspector } from '../../components/StripInspector';
import { summarizeProject } from '../../headless/projectEngine';
import { useProjectStore } from '../../store/useProjectStore';
import {
  type BlotAsset,
  type BlotStrip,
  type ProjectData,
  type RawChannelBuffer,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  createDefaultQuantificationSettings,
  makeQuantTargetKey,
} from '../../types/project';
import { buildAuditTrail } from '../auditTrail';
import {
  CLIP_OVERLAY_BACKGROUND_RGB,
  CLIP_OVERLAY_HIGHLIGHT_RGB,
  CLIP_OVERLAY_RAW_SAT_RGB,
  clearRenderCache,
  renderChannelRotatedRgba,
  renderDualChannelRotatedRgba,
  renderRotatedBlotCanvas,
} from '../imageRenderer';
import { computeProjectQuantification } from '../quantification';
import {
  clearRawSamplerCache,
  computeChannelClippingStats,
  computeStripClippingStats,
  countSaturatedPixelsInRect,
  detectSaturationCeiling,
  rawToRotatedPoint,
  sampleRotatedRawBuffer,
} from '../rawSampler';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeChannel(
  channelName: string,
  w: number,
  h: number,
  data: Float32Array,
  opts?: Partial<RawChannelBuffer>
): RawChannelBuffer {
  const sorted = Array.from(data).filter(Number.isFinite).sort((a, b) => a - b);
  const pct = (p: number) => sorted[Math.floor(p * Math.max(0, sorted.length - 1))] ?? 0;
  return {
    channelName,
    width: w,
    height: h,
    data,
    min: sorted[0] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
    p01: pct(0.01),
    p15: pct(0.15),
    p50: pct(0.5),
    p99: pct(0.99),
    p996: pct(0.996),
    p999: pct(0.999),
    bitDepth: opts?.bitDepth ?? 16,
    sampleFormat: opts?.sampleFormat ?? 1,
    sha256: opts?.sha256 ?? `sha_${channelName}_${w}x${h}`,
    originalFileName: opts?.originalFileName ?? `${channelName}.tif`,
    rawBytes: opts?.rawBytes ?? new Uint8Array([1, 2, 3, 4]),
    tiffPageIndex: opts?.tiffPageIndex,
    saturationCeiling: opts?.saturationCeiling,
  };
}

function makeBlot(id: string, name: string, channels: Record<string, RawChannelBuffer>): BlotAsset {
  const first = Object.values(channels)[0];
  return {
    id,
    name,
    sourceFileName: `${name}.tif`,
    isPreview: false,
    width: first.width,
    height: first.height,
    channels,
    acquisition: { instrumentModel: 'Odyssey DLx' },
  };
}

function makeStrip(
  id: string,
  name: string,
  blotId: string,
  channel: string,
  w: number,
  h: number,
  overrides?: Partial<BlotStrip>
): BlotStrip {
  return {
    id,
    name,
    blotId,
    channel,
    displayMode: 'single',
    dualColorScheme: 'magenta-green',
    dualInvertBg: false,
    showReferenceOverlay: false,
    referenceOpacity: 0.45,
    referenceColor: 'red',
    levels: { min: 10, max: 500, gamma: 1.0, invert: true, colormap: 'grayscale' },
    rotationDeg: 0,
    flipH: false,
    flipV: false,
    crop: { x: 0, y: 0, width: w, height: h },
    mwMarkers: [],
    visibleInFigure: true,
    xOffsetPt: 0,
    antibody: createDefaultAntibody(name),
    ...overrides,
  };
}

describe('Tier 1.3 cross-blot normalization warnings & multi-blot audit trail', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    container = null;
    root = null;
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  function makeCrossBlotProject(): ProjectData {
    const w = 60;
    const h = 30;
    const makeBandData = (bg: number, bandA: number, bandB: number) => {
      const d = new Float32Array(w * h).fill(bg);
      for (let y = 10; y < 20; y++) {
        for (let x = 8; x < 22; x++) d[y * w + x] = bandA;
        for (let x = 38; x < 52; x++) d[y * w + x] = bandB;
      }
      return d;
    };

    const blotA = makeBlot('blotA', 'Membrane A', {
      '800': makeChannel('800', w, h, makeBandData(10, 200, 400), { sha256: 'sha_a_800' }),
      '700': makeChannel('700', w, h, makeBandData(10, 300, 300), { sha256: 'sha_a_700' }),
    });
    const blotB = makeBlot('blotB', 'Membrane B', {
      '800': makeChannel('800', w, h, makeBandData(10, 250, 500), { sha256: 'sha_b_800' }),
    });

    const lanes = [
      { id: 'l1', label: 'Ctrl', isSpacer: false, color: '#000000', bold: false, italic: false },
      { id: 'l2', label: 'Trt', isSpacer: false, color: '#000000', bold: false, italic: false },
    ];
    const sTargetA = makeStrip('sA', 'pAKT', 'blotA', '800', w, h);
    const sCtrlA = makeStrip('sCtrl', 'GAPDH', 'blotA', '700', w, h);
    const sTargetB = makeStrip('sB', 'ERK', 'blotB', '800', w, h);

    return {
      schemaVersion: 1,
      blots: [blotA, blotB],
      strips: [sTargetA, sCtrlA, sTargetB],
      lanes,
      groups: [],
      annotationRows: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'loading_control',
        loadingControlTargetKey: makeQuantTargetKey('sCtrl', '700'),
        referenceMode: 'control_lane',
        referenceLaneIds: ['l1'],
      },
    };
  }

  it('flags cross-blot loading controls selectively and clears when disabled or normalization is none', () => {
    const project = makeCrossBlotProject();

    const res = computeProjectQuantification(project);
    const tA = res.targets.find((t) => t.target.stripId === 'sA')!;
    const tCtrl = res.targets.find((t) => t.target.stripId === 'sCtrl')!;
    const tB = res.targets.find((t) => t.target.stripId === 'sB')!;

    expect(tA.crossBlotControl).toBe(false);
    expect(tA.crossBlotWarning).toBeNull();
    expect(tCtrl.crossBlotControl).toBe(false);
    expect(tCtrl.crossBlotWarning).toBeNull();
    expect(tB.crossBlotControl).toBe(true);
    expect(tB.crossBlotWarning).toMatch(/Cross-blot normalization/i);
    expect(tB.crossBlotWarning).toContain('Membrane A');
    expect(tB.crossBlotWarning).toContain('Membrane B');
    expect(tB.crossBlotWarning).not.toContain('Journals (Nature, Cell Press, JBC)');
    expect(res.crossBlotTargetKeys).toEqual([makeQuantTargetKey('sB', '800')]);
    expect(res.crossBlotWarning).toBe(tB.crossBlotWarning);

    // Multi-target cross-blot project produces concise count-based warning
    const twoCrossProject: ProjectData = {
      ...project,
      blots: [
        ...project.blots,
        makeBlot('blotC', 'Membrane C', {
          '800': makeChannel('800', 60, 30, new Float32Array(60 * 30).fill(50)),
        }),
      ],
      strips: [
        ...project.strips,
        makeStrip('sC', 'Target C', 'blotC', '800', 60, 30),
      ],
    };
    const resTwo = computeProjectQuantification(twoCrossProject);
    expect(resTwo.crossBlotTargetKeys).toEqual([
      makeQuantTargetKey('sB', '800'),
      makeQuantTargetKey('sC', '800'),
    ]);
    expect(resTwo.crossBlotWarning).toBe(
      'Cross-blot normalization: 2 targets normalized to "GAPDH (700 nm)" (Membrane A). Use a same-membrane control or disclose parallel gels.'
    );
    expect(resTwo.crossBlotWarning).not.toContain('Journals (Nature, Cell Press, JBC)');

    // Disable cross-blot target -> project-level warning clears
    const disabledCross: ProjectData = {
      ...project,
      quantification: {
        ...project.quantification!,
        perTarget: {
          [makeQuantTargetKey('sB', '800')]: {
            enabled: false,
            bandYPx: 8,
            bandHeightPx: 14,
            laneOverrides: {},
          },
        },
      },
    };
    const resDisabled = computeProjectQuantification(disabledCross);
    expect(resDisabled.crossBlotTargetKeys).toEqual([]);
    expect(resDisabled.crossBlotWarning).toBeNull();

    // Switch normalization to 'none' -> clears per-target and project-level warnings
    const resNone = computeProjectQuantification({
      ...project,
      quantification: { ...project.quantification!, normalizationMode: 'none' },
    });
    expect(resNone.crossBlotTargetKeys).toEqual([]);
    expect(resNone.crossBlotWarning).toBeNull();
    expect(resNone.targets.every((t) => !t.crossBlotControl && !t.crossBlotWarning)).toBe(true);
  });

  it('renders amber cross-blot warning in QuantificationView', () => {
    const origImageData = globalThis.ImageData;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;

    class FakeImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    }

    (globalThis as unknown as { ImageData: typeof FakeImageData }).ImageData = FakeImageData;
    HTMLCanvasElement.prototype.getContext = (() => ({
      putImageData: () => {},
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';

    try {
      const project = makeCrossBlotProject();
      useProjectStore.setState({
        blots: project.blots,
        strips: project.strips,
        lanes: project.lanes,
        groups: project.groups,
        annotationRows: project.annotationRows,
        figureSettings: project.figureSettings,
        metadata: project.metadata,
        quantification: project.quantification!,
      });

      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);

      act(() => {
        root!.render(React.createElement(QuantificationView));
      });

      const text = container.textContent ?? '';
      expect(text).toContain('Diff. blot');
      expect(text).toContain('1 target uses a loading control from another blot.');
      expect(text).not.toContain('Journals (Nature, Cell Press, JBC)');
      const titledWarning = container.querySelector('[title^="Cross-blot normalization:"]');
      expect(titledWarning).not.toBeNull();
      expect(titledWarning?.getAttribute('title')).toContain('Membrane A');
      expect(titledWarning?.getAttribute('title')).toContain('Membrane B');
    } finally {
      (globalThis as unknown as { ImageData: unknown }).ImageData = origImageData;
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toDataURL = origToDataURL;
    }
  });

  it('records sourceBlotCount, multiBlotFigure, clippingStats, and cross-blot fields identically in auditTrail and summarizeProject', () => {
    const project = makeCrossBlotProject();
    // Hide the strip from Membrane B -> only Membrane A visible in figure
    const hiddenB: ProjectData = {
      ...project,
      strips: project.strips.map((s) =>
        s.id === 'sB' ? { ...s, visibleInFigure: false } : s
      ),
    };
    const trailSingle = buildAuditTrail(hiddenB, {
      outputFolder: '/tmp/out',
      generatedAt: '2027-01-02T00:00:00.000Z',
    });
    expect(trailSingle.sourceBlotCount).toBe(1);
    expect(trailSingle.multiBlotFigure).toBe(false);

    // Put a float32 channel with Infinity ceiling on sB to verify JSON-safe null serialization
    const floatData = new Float32Array(60 * 30).fill(0.5);
    const floatBlot = makeBlot('blotFloat', 'FloatScan', {
      '800': makeChannel('800', 60, 30, floatData, {
        bitDepth: 32,
        sampleFormat: 3,
        sha256: 'sha_float',
      }),
    });
    const fullProject: ProjectData = {
      ...project,
      blots: [...project.blots, floatBlot],
      strips: [
        ...project.strips,
        makeStrip('sFloat', 'FloatBand', 'blotFloat', '800', 60, 30, {
          levels: { min: 0.9, max: 1.5, gamma: 1.0, invert: true, colormap: 'grayscale' },
        }),
      ],
    };

    const guiTrail = buildAuditTrail(fullProject, {
      outputFolder: '/tmp/out',
      createdBy: 'blotwizard-gui',
      generatedAt: '2027-01-02T00:00:00.000Z',
    });
    const headlessTrail = buildAuditTrail(fullProject, {
      outputFolder: '/tmp/out',
      createdBy: 'blotwizard-headless',
      generatedAt: '2027-01-02T00:00:00.000Z',
    });

    expect({ ...guiTrail, createdBy: 'same' }).toEqual({ ...headlessTrail, createdBy: 'same' });
    expect(guiTrail.sourceBlotCount).toBe(3);
    expect(guiTrail.multiBlotFigure).toBe(true);
    expect(guiTrail.hasExcessiveBackgroundClipping).toBe(true);
    expect(guiTrail.quantification?.crossBlotNormalization).toBe(true);
    expect(guiTrail.quantification?.crossBlotTargetKeys).toEqual([
      makeQuantTargetKey('sB', '800'),
      makeQuantTargetKey('sFloat', '800'),
    ]);
    expect(guiTrail.quantification?.warnings.some((w) => /Cross-blot normalization/i.test(w))).toBe(true);

    const floatAudit = guiTrail.strips.find((s) => s.id === 'sFloat')!;
    expect(floatAudit.clippingStats?.channels['800'].saturationCeiling).toBeNull();
    expect(floatAudit.clippingStats?.hasExcessiveBackgroundClipping).toBe(true);

    const summary = summarizeProject(fullProject);
    expect(summary.sourceBlotCount).toBe(3);
    expect(summary.multiBlotFigure).toBe(true);
    expect(summary.warnings.some((w) => /Cross-blot normalization/i.test(w))).toBe(true);
    expect(summary.warnings.some((w) => /clips .* background/i.test(w))).toBe(true);
  });
});

describe('Tier 1.2 three-state saturation and background-clipping diagnostics', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  it('classifies dark-bg 16-bit pixels into mutually exclusive states and computes safe preserveBackgroundLevel', () => {
    // 100 pixels: 60 background (10), 20 mid (100), 15 display highlight (600), 5 raw saturated (65535)
    const data = new Float32Array(100);
    data.fill(10, 0, 60);
    data.fill(100, 60, 80);
    data.fill(600, 80, 95);
    data.fill(65535, 95, 100);

    const ch = makeChannel('800', 10, 10, data, { bitDepth: 16, sampleFormat: 1, sha256: 'dark16' });
    const stats = computeChannelClippingStats(ch, { min: 50, max: 500 });

    expect(stats.isBrightBg).toBe(false);
    expect(stats.totalPixels).toBe(100);
    expect(stats.rawSaturatedPx).toBe(5);
    expect(stats.displayHighlightClippedPx).toBe(15);
    expect(stats.backgroundClippedPx).toBe(60);
    expect(stats.rawSaturatedPx + stats.displayHighlightClippedPx + stats.backgroundClippedPx).toBe(80);
    expect(stats.excessiveBackgroundClipping).toBe(true);
    expect(stats.preserveBackgroundLevel).not.toBeNull();

    const restored = computeChannelClippingStats(ch, {
      min: stats.preserveBackgroundLevel!,
      max: 500,
    });
    expect(restored.backgroundClippedPct).toBeLessThan(10);
  });

  it('classifies bright-bg colorimetric pixels with inverted highlight/background clipping and preserves levels.max', () => {
    // 100 pixels, median near 240 (> (0+255)/2) -> bright-bg
    const data = new Float32Array(100);
    data.fill(245, 0, 65); // background clipped when max=220
    data.fill(120, 65, 85); // normal signal
    data.fill(20, 85, 96); // display highlight clipped when min=30
    data.fill(0, 96, 100); // raw saturated

    const ch = makeChannel('colorimetric', 10, 10, data, {
      bitDepth: 8,
      sampleFormat: 1,
      sha256: 'bright8',
    });
    const stats = computeChannelClippingStats(ch, { min: 30, max: 220 });

    expect(stats.isBrightBg).toBe(true);
    expect(stats.rawSaturatedPx).toBe(4);
    expect(stats.displayHighlightClippedPx).toBe(11);
    expect(stats.backgroundClippedPx).toBe(65);
    expect(stats.excessiveBackgroundClipping).toBe(true);
    expect(stats.preserveBackgroundLevel).not.toBeNull();

    const restored = computeChannelClippingStats(ch, {
      min: 30,
      max: stats.preserveBackgroundLevel!,
    });
    expect(restored.backgroundClippedPct).toBeLessThan(10);
  });

  it('preserves a single-pixel raw sensor spike under 3.5 deg rotation in both stats and rendered overlay', () => {
    const w = 24;
    const h = 24;
    const data = new Float32Array(w * h).fill(100);
    const sx = 12;
    const sy = 12;
    data[sy * w + sx] = 65535;
    const ch = makeChannel('800', w, h, data, { bitDepth: 16, sampleFormat: 1, sha256: 'rot_spike' });

    const stats = computeChannelClippingStats(
      ch,
      { min: 10, max: 500 },
      undefined,
      { rotationDeg: 3.5, flipH: false, flipV: false }
    );
    expect(stats.rawSaturatedPx).toBe(1);

    const rendered = renderChannelRotatedRgba(
      ch,
      { min: 10, max: 500, gamma: 1.0, invert: true, colormap: 'grayscale' },
      3.5,
      false,
      false,
      { showSaturation: true }
    );
    const mapped = rawToRotatedPoint(sx + 0.5, sy + 0.5, w, h, 3.5, false, false);
    const dx = Math.floor(mapped.x);
    const dy = Math.floor(mapped.y);
    const o = (dy * rendered.width + dx) * 4;
    expect(Array.from(rendered.data.slice(o, o + 4))).toEqual([...CLIP_OVERLAY_RAW_SAT_RGB, 255]);
  });

  it('applies Red > Yellow > Blue precedence in dual-channel 3-state clipping overlay', () => {
    // 4 pixels:
    // 0: ch700 raw_sat, ch800 background -> RED
    // 1: ch700 background, ch800 display_highlight -> YELLOW
    // 2: ch700 background, ch800 normal -> BLUE
    // 3: both normal -> NOT overlay color
    const d700 = new Float32Array([65535, 5, 5, 200]);
    const d800 = new Float32Array([5, 600, 200, 200]);
    const ch700 = makeChannel('700', 2, 2, d700, { bitDepth: 16, sampleFormat: 1, sha256: 'd7' });
    const ch800 = makeChannel('800', 2, 2, d800, { bitDepth: 16, sampleFormat: 1, sha256: 'd8' });
    const lv = { min: 50, max: 500, gamma: 1.0, invert: true, colormap: 'grayscale' as const };

    const out = renderDualChannelRotatedRgba(
      ch700,
      lv,
      true,
      ch800,
      lv,
      true,
      'magenta-green',
      true,
      0,
      false,
      false,
      { showSaturation: true }
    );
    expect(Array.from(out.data.slice(0, 4))).toEqual([...CLIP_OVERLAY_RAW_SAT_RGB, 255]);
    expect(Array.from(out.data.slice(4, 8))).toEqual([...CLIP_OVERLAY_HIGHLIGHT_RGB, 255]);
    expect(Array.from(out.data.slice(8, 12))).toEqual([...CLIP_OVERLAY_BACKGROUND_RGB, 255]);
    // Pixel 3 is normal signal, should not be painted with any clip overlay color
    const p3 = Array.from(out.data.slice(12, 15));
    expect(p3).not.toEqual([...CLIP_OVERLAY_RAW_SAT_RGB]);
    expect(p3).not.toEqual([...CLIP_OVERLAY_HIGHLIGHT_RGB]);
    expect(p3).not.toEqual([...CLIP_OVERLAY_BACKGROUND_RGB]);

    // Verify strip wrapper summarizes dual mode cleanly
    const blot = makeBlot('bDual', 'Dual', { '700': ch700, '800': ch800 });
    const strip = makeStrip('sDual', 'DualStrip', 'bDual', '800', 2, 2, {
      displayMode: 'dual',
      dualChannels: {
        ch700Key: '700',
        ch800Key: '800',
        show700: true,
        show800: true,
        levels700: lv,
        levels800: lv,
      },
    });
    const stripStats = computeStripClippingStats(strip, blot);
    expect(stripStats.hasRawSaturation).toBe(true);
    expect(stripStats.totalRawSaturatedPx).toBe(1);
    expect(stripStats.hasDisplayHighlightClipping).toBe(true);
    expect(stripStats.hasExcessiveBackgroundClipping).toBe(true);
  });

  it('HistogramControl shows raw sat & background clipping alerts, triggers Preserve Background with undo, and re-renders on crop/tiffPageIndex changes', () => {
    const dataA = new Float32Array(100);
    dataA.fill(10, 0, 70);
    dataA.fill(200, 70, 95);
    dataA.fill(65535, 95, 100);
    const chPage0 = makeChannel('800', 10, 10, dataA, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'shared_tiff_sha',
      tiffPageIndex: 0,
    });

    const dataB = new Float32Array(100).fill(200);
    const chPage1 = makeChannel('800', 10, 10, dataB, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'shared_tiff_sha',
      tiffPageIndex: 1,
    });

    const onChange = vi.fn();
    const levels = { min: 50, max: 500, gamma: 1.0, invert: true, colormap: 'grayscale' as const };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        React.createElement(HistogramControl, {
          channel: chPage0,
          levels,
          onChange,
          crop: { x: 0, y: 0, width: 10, height: 10 },
        })
      );
    });

    expect(container.textContent).toContain('Raw sensor saturation: 5 px');
    expect(container.textContent).toContain('Background clipped (70.0% of crop)');

    const preserveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Preserve Background')
    );
    expect(preserveBtn).toBeDefined();
    act(() => {
      preserveBtn!.click();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    const [patch, recordUndo] = onChange.mock.calls[0];
    expect(recordUndo).toBe(true);
    expect(typeof patch.min).toBe('number');
    expect(patch.min).toBeLessThanOrEqual(10);

    // Crop down to rows 7..9 (only signal + raw sat, no background) -> bg clip alert disappears
    act(() => {
      root!.render(
        React.createElement(HistogramControl, {
          channel: chPage0,
          levels,
          onChange,
          crop: { x: 0, y: 7, width: 10, height: 3 },
        })
      );
    });
    expect(container.textContent).not.toContain('Background clipped');
    expect(container.textContent).toContain('Raw sensor saturation: 5 px');

    // Switch to tiffPageIndex: 1 with identical sha256 -> memo comparator updates and raw sat disappears
    act(() => {
      root!.render(
        React.createElement(HistogramControl, {
          channel: chPage1,
          levels,
          onChange,
          crop: { x: 0, y: 0, width: 10, height: 10 },
        })
      );
    });
    expect(container.textContent).not.toContain('Raw sensor saturation');
    expect(container.textContent).not.toContain('Background clipped');
  });

  it('rebinds HistogramControl Preserve Background when only onChange changes (P1)', () => {
    const data = new Float32Array(100);
    data.fill(10, 0, 80);
    data.fill(200, 80, 100);
    const ch = makeChannel('800', 10, 10, data, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'shared_strip_sha',
    });
    const levels = { min: 50, max: 500, gamma: 1.0, invert: true, colormap: 'grayscale' as const };
    const crop = { x: 0, y: 0, width: 10, height: 10 };
    const transform = { rotationDeg: 0, flipH: false, flipV: false };
    const onChangeA = vi.fn();
    const onChangeB = vi.fn();

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        React.createElement(HistogramControl, {
          channel: ch,
          levels,
          onChange: onChangeA,
          crop,
          transform,
        })
      );
    });

    // Switch strips sharing identical channel, levels, crop, and transform; only onChange changes
    act(() => {
      root!.render(
        React.createElement(HistogramControl, {
          channel: ch,
          levels,
          onChange: onChangeB,
          crop,
          transform,
        })
      );
    });

    const preserveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Preserve Background')
    );
    expect(preserveBtn).toBeDefined();
    act(() => {
      preserveBtn!.click();
    });

    expect(onChangeA).not.toHaveBeenCalled();
    expect(onChangeB).toHaveBeenCalledTimes(1);
    expect(onChangeB.mock.calls[0][1]).toBe(true);
  });

  it('does not double-count rotated raw-saturated pixels replacing background pixels and matches overlay 1:1 (P2)', () => {
    const w = 24;
    const h = 24;
    const data = new Float32Array(w * h).fill(10);
    data[12 * w + 12] = 65535;
    const ch = makeChannel('800', w, h, data, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'rot_bg_replace',
    });
    const levels = {
      min: 50000,
      max: 60000,
      gamma: 1.0,
      invert: true,
      colormap: 'grayscale' as const,
    };

    const stats = computeChannelClippingStats(
      ch,
      levels,
      undefined,
      { rotationDeg: 3.5, flipH: false, flipV: false }
    );
    expect(stats.rawSaturatedPx).toBe(1);
    expect(
      stats.rawSaturatedPx + stats.displayHighlightClippedPx + stats.backgroundClippedPx
    ).toBe(stats.totalPixels);

    const plane = sampleRotatedRawBuffer(ch, 3.5, false, false);
    const rendered = renderChannelRotatedRgba(ch, levels, 3.5, false, false, {
      showSaturation: true,
    });
    let redPx = 0;
    let yellowPx = 0;
    let bluePx = 0;
    for (let i = 0; i < plane.data.length; i++) {
      if (!Number.isFinite(plane.data[i])) continue;
      const o = i * 4;
      const r = rendered.data[o];
      const g = rendered.data[o + 1];
      const b = rendered.data[o + 2];
      if (
        r === CLIP_OVERLAY_RAW_SAT_RGB[0] &&
        g === CLIP_OVERLAY_RAW_SAT_RGB[1] &&
        b === CLIP_OVERLAY_RAW_SAT_RGB[2]
      ) {
        redPx++;
      } else if (
        r === CLIP_OVERLAY_HIGHLIGHT_RGB[0] &&
        g === CLIP_OVERLAY_HIGHLIGHT_RGB[1] &&
        b === CLIP_OVERLAY_HIGHLIGHT_RGB[2]
      ) {
        yellowPx++;
      } else if (
        r === CLIP_OVERLAY_BACKGROUND_RGB[0] &&
        g === CLIP_OVERLAY_BACKGROUND_RGB[1] &&
        b === CLIP_OVERLAY_BACKGROUND_RGB[2]
      ) {
        bluePx++;
      }
    }

    expect(redPx).toBe(stats.rawSaturatedPx);
    expect(yellowPx).toBe(stats.displayHighlightClippedPx);
    expect(bluePx).toBe(stats.backgroundClippedPx);
  });

  it('avoids false sensor saturation on generic float32 scans while honoring float16 and explicit ceilings (P2)', () => {
    const f32Data = new Float32Array([100, 100, 70000, 90000]);
    const f32 = makeChannel('800', 2, 2, f32Data, {
      bitDepth: 32,
      sampleFormat: 3,
      sha256: 'generic_f32',
    });
    expect(detectSaturationCeiling(f32)).toBe(Infinity);
    const f32Stats = computeChannelClippingStats(f32, { min: 10, max: 100000 });
    expect(f32Stats.rawSaturatedPx).toBe(0);

    const f16Data = new Float32Array([100, 100, 500, 65504]);
    const f16 = makeChannel('800', 2, 2, f16Data, {
      bitDepth: 16,
      sampleFormat: 3,
      sha256: 'licor_f16',
    });
    expect(detectSaturationCeiling(f16)).toBe(65500);
    const f16Stats = computeChannelClippingStats(f16, { min: 10, max: 60000 });
    expect(f16Stats.rawSaturatedPx).toBe(1);

    const f32Explicit = makeChannel('800', 2, 2, f32Data, {
      bitDepth: 32,
      sampleFormat: 3,
      sha256: 'explicit_f32',
      saturationCeiling: 65500,
    });
    expect(detectSaturationCeiling(f32Explicit)).toBe(65500);
    const f32ExplicitStats = computeChannelClippingStats(f32Explicit, { min: 10, max: 60000 });
    expect(f32ExplicitStats.rawSaturatedPx).toBe(2);
  });

  it('preserves inverted float32 quantification signal without assuming a saturation ceiling (P1)', () => {
    const w = 60;
    const h = 30;
    const data = new Float32Array(w * h).fill(60000);
    // Dark bands on bright float32 background: signal = (60000 - band)
    for (let y = 10; y < 20; y++) {
      for (let x = 8; x < 22; x++) data[y * w + x] = 30000;
      for (let x = 38; x < 52; x++) data[y * w + x] = 40000;
    }

    const ch = makeChannel('800', w, h, data, {
      bitDepth: 32,
      sampleFormat: 3,
      sha256: 'inv_f32_quant',
    });
    expect(detectSaturationCeiling(ch)).toBe(Infinity);
    expect(computeChannelClippingStats(ch, { min: 10000, max: 60000 }).rawSaturatedPx).toBe(0);

    const lanes = [
      { id: 'l1', label: 'A', isSpacer: false, color: '#000000', bold: false, italic: false },
      { id: 'l2', label: 'B', isSpacer: false, color: '#000000', bold: false, italic: false },
    ];
    const strip = makeStrip('sInv', 'InvertedFloat32', 'bInv', '800', w, h, {
      laneMarks: [
        { laneId: 'l1', centerXPx: 15, widthPx: 14 },
        { laneId: 'l2', centerXPx: 45, widthPx: 14 },
      ],
    });
    const tKey = makeQuantTargetKey('sInv', '800');
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [makeBlot('bInv', 'Float32Blot', { '800': ch })],
      strips: [strip],
      lanes,
      groups: [],
      annotationRows: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        backgroundMethod: 'local_median',
        borderSides: 'top_bottom',
        borderWidthPx: 2,
        normalizationMode: 'none',
        perTarget: {
          [tKey]: {
            enabled: true,
            bandYPx: 10,
            bandHeightPx: 10,
            laneOverrides: {},
            invertSignal: true,
          },
        },
      },
    };

    const res = computeProjectQuantification(project);
    const tRes = res.targets[0];
    expect(tRes.rows[0].measurement?.areaPx).toBe(140);
    expect(tRes.rows[0].measurement?.signal).toBeCloseTo(30000 * 140, 1);
    expect(tRes.rows[1].measurement?.signal).toBeCloseTo(20000 * 140, 1);
    expect(
      (tRes.rows[0].measurement?.signal ?? 0) / (tRes.rows[1].measurement?.signal ?? 1)
    ).toBeCloseTo(1.5, 4);
  });

  it('retains raw-source saturation count for an edge pixel mapped into a padded NaN pixel under 5 deg rotation (P2)', () => {
    const w = 24;
    const h = 16;
    const rotDeg = 5;
    const probe = makeChannel('800', w, h, new Float32Array(w * h).fill(10), {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'edge_probe_5deg',
    });
    const probePlane = sampleRotatedRawBuffer(probe, rotDeg, false, false);

    let edgeX = -1;
    let edgeY = -1;
    for (let sy = 0; sy < h && edgeX < 0; sy++) {
      for (let sx = 0; sx < w; sx++) {
        if (sy !== 0 && sy !== h - 1 && sx !== 0 && sx !== w - 1) continue;
        const m = rawToRotatedPoint(sx + 0.5, sy + 0.5, w, h, rotDeg, false, false);
        const dx = Math.floor(m.x);
        const dy = Math.floor(m.y);
        if (
          dx >= 0 &&
          dx < probePlane.width &&
          dy >= 0 &&
          dy < probePlane.height &&
          Number.isNaN(probePlane.data[dy * probePlane.width + dx])
        ) {
          edgeX = sx;
          edgeY = sy;
          break;
        }
      }
    }
    expect(edgeX).toBeGreaterThanOrEqual(0);

    const data = new Float32Array(w * h).fill(10);
    data[edgeY * w + edgeX] = 65535;
    const ch = makeChannel('800', w, h, data, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'edge_sat_5deg',
    });
    const stats = computeChannelClippingStats(
      ch,
      { min: 50000, max: 60000 },
      undefined,
      { rotationDeg: rotDeg, flipH: false, flipV: false }
    );

    expect(stats.rawSaturatedPx).toBe(1);
    expect(stats.displayHighlightClippedPx).toBe(0);
    expect(stats.backgroundClippedPx).toBe(stats.totalPixels);
    expect(stats.rawSaturatedPct).toBeGreaterThan(0);
    expect(stats.rawSaturatedPct).toBeLessThan(1);
  });

  it('does not reuse stale saturationCeiling from raw or browser canvas caches when ceiling is supplied later (P2)', () => {
    clearRawSamplerCache();
    clearRenderCache();

    const origDocument = globalThis.document;
    const origImageData = globalThis.ImageData;
    const storedPixels = new WeakMap<object, Uint8ClampedArray>();

    class FakeImageData {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    }

    (globalThis as unknown as { ImageData: typeof FakeImageData }).ImageData = FakeImageData;
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            putImageData: (imgData: FakeImageData) => {
              storedPixels.set(canvas, new Uint8ClampedArray(imgData.data));
            },
          }),
        };
        return canvas;
      },
    };

    try {
      const w = 6;
      const h = 6;
      const data = new Float32Array(w * h).fill(100);
      data[3 * w + 3] = 70000;
      const levels = {
        min: 10,
        max: 100000,
        gamma: 1.0,
        invert: true,
        colormap: 'grayscale' as const,
      };

      const chNoCeiling = makeChannel('800', w, h, data, {
        bitDepth: 32,
        sampleFormat: 3,
        sha256: 'f32_ceiling_cache_test',
      });
      const statsBefore = computeChannelClippingStats(chNoCeiling, levels, undefined, {
        rotationDeg: 5,
        flipH: false,
        flipV: false,
      });
      const cBefore = renderRotatedBlotCanvas(chNoCeiling, levels, 5, false, false, {
        showSaturation: true,
      });

      expect(statsBefore.rawSaturatedPx).toBe(0);
      const countRed = (pixels: Uint8ClampedArray) => {
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (
            pixels[i] === CLIP_OVERLAY_RAW_SAT_RGB[0] &&
            pixels[i + 1] === CLIP_OVERLAY_RAW_SAT_RGB[1] &&
            pixels[i + 2] === CLIP_OVERLAY_RAW_SAT_RGB[2]
          ) {
            count++;
          }
        }
        return count;
      };
      expect(countRed(storedPixels.get(cBefore)!)).toBe(0);

      // Same sha256/dimensions/rotation, now with explicit ceiling and NO cache clearing
      const chWithCeiling: RawChannelBuffer = {
        ...chNoCeiling,
        saturationCeiling: 65500,
      };
      const statsAfter = computeChannelClippingStats(chWithCeiling, levels, undefined, {
        rotationDeg: 5,
        flipH: false,
        flipV: false,
      });
      const cAfter = renderRotatedBlotCanvas(chWithCeiling, levels, 5, false, false, {
        showSaturation: true,
      });

      expect(statsAfter.rawSaturatedPx).toBe(1);
      expect(cAfter).not.toBe(cBefore);
      expect(countRed(storedPixels.get(cAfter)!)).toBe(1);
    } finally {
      clearRawSamplerCache();
      clearRenderCache();
      (globalThis as unknown as { document: unknown }).document = origDocument;
      (globalThis as unknown as { ImageData: unknown }).ImageData = origImageData;
    }
  });

  it('does not inflate one saturated corner pixel at 30 deg rotation on a 6x6 scan (P2)', () => {
    const w = 6;
    const h = 6;
    const data = new Float32Array(w * h).fill(10);
    data[0] = 65535;
    const ch = makeChannel('800', w, h, data, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'corner_6x6_30deg',
    });

    const stats = computeChannelClippingStats(
      ch,
      { min: 50000, max: 60000 },
      undefined,
      { rotationDeg: 30, flipH: false, flipV: false }
    );
    expect(stats.rawSaturatedPx).toBe(1);
    expect(stats.rawSaturatedPct).toBe(2.78);
    expect(stats.displayHighlightClippedPx).toBe(0);
    expect(
      stats.rawSaturatedPct + stats.displayHighlightClippedPct + stats.backgroundClippedPct
    ).toBeLessThanOrEqual(100);
  });

  it('guards rounded clipping percentages against exceeding 100.00% (P2)', () => {
    // 7 pixels: 1 raw saturated (14.29%), 3 highlight (42.86%), 3 background (42.86%) -> 100.01% raw sum
    const d7 = new Float32Array([65535, 600, 600, 600, 10, 10, 10]);
    const ch7 = makeChannel('800', 7, 1, d7, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'round_7px',
    });
    const s7 = computeChannelClippingStats(ch7, { min: 50, max: 500 });
    expect(s7.rawSaturatedPct + s7.displayHighlightClippedPct + s7.backgroundClippedPct).toBeLessThanOrEqual(100);

    // 20,000 pixels: 1 raw saturated (0.01%) + 19,999 background (100.00%) -> 100.01% raw sum
    const d20k = new Float32Array(200 * 100).fill(10);
    d20k[0] = 65535;
    const ch20k = makeChannel('800', 200, 100, d20k, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'round_20kpx',
    });
    const s20k = computeChannelClippingStats(ch20k, { min: 50, max: 500 });
    expect(s20k.rawSaturatedPct).toBe(0.01);
    expect(
      s20k.rawSaturatedPct + s20k.displayHighlightClippedPct + s20k.backgroundClippedPct
    ).toBeLessThanOrEqual(100);
  });

  it('countSaturatedPixelsInRect fast path matches rotated saturated/unsaturated ROIs and Infinity ceiling (P2)', () => {
    const w = 24;
    const h = 24;
    const data = new Float32Array(w * h).fill(100);
    data[12 * w + 12] = 65535;
    const ch = makeChannel('800', w, h, data, {
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'fast_sat_rect_16',
    });
    const plane = sampleRotatedRawBuffer(ch, 3.5, false, false);
    const m = rawToRotatedPoint(12.5, 12.5, w, h, 3.5, false, false);
    const mx = Math.floor(m.x);
    const my = Math.floor(m.y);

    expect(countSaturatedPixelsInRect(plane, mx - 2, my - 2, mx + 3, my + 3)).toBe(1);
    expect(countSaturatedPixelsInRect(plane, 0, 0, 6, 6)).toBe(0);

    const f32 = makeChannel('800', w, h, data, {
      bitDepth: 32,
      sampleFormat: 3,
      sha256: 'fast_sat_rect_f32',
    });
    const f32Plane = sampleRotatedRawBuffer(f32, 3.5, false, false);
    expect(f32Plane.saturationCeiling).toBe(Infinity);
    expect(countSaturatedPixelsInRect(f32Plane, 0, 0, f32Plane.width, f32Plane.height)).toBe(0);
  });

  it('shows Imager Default button in StripInspector only for verified imager provenance with accurate tooltip', () => {
    const data = new Float32Array(60 * 30).fill(500);
    const chBioRad = makeChannel('chemi', 60, 30, data, { sha256: 'biorad_levels_sha' });
    chBioRad.defaultLevels = {
      min: 100,
      max: 5000,
      gamma: 1.0,
      invert: true,
      source: 'imager',
      linearGammaEnforced: true,
    };
    const chLicor = makeChannel('700', 60, 30, data, { sha256: 'licor_levels_sha' });
    chLicor.defaultLevels = {
      min: 10,
      max: 250,
      gamma: 1.25,
      invert: true,
      source: 'imager',
    };
    const chLegacyUnverified = makeChannel('chemi', 60, 30, data, { sha256: 'legacy_levels_sha' });
    chLegacyUnverified.defaultLevels = { min: 100, max: 5000, gamma: 1.0, invert: true };
    const chPlain = makeChannel('chemi', 60, 30, data, { sha256: 'plain_levels_sha' });

    const blotBioRad: BlotAsset = {
      ...makeBlot('bBio', 'ChemiScan', { chemi: chBioRad }),
      acquisition: { instrumentModel: 'ChemiDoc MP' },
    };
    const blotLicor: BlotAsset = {
      ...makeBlot('bLic', 'LicorScan', { '700': chLicor }),
      acquisition: { instrumentModel: 'Odyssey CLx' },
    };
    const blotLegacy: BlotAsset = {
      ...makeBlot('bLeg', 'LegacyTiff', { chemi: chLegacyUnverified }),
      acquisition: {},
    };
    const blotPlain: BlotAsset = {
      ...makeBlot('bPlain', 'PlainTiff', { chemi: chPlain }),
      acquisition: {},
    };
    const stripBio = makeStrip('sBio', 'BioRad Target', 'bBio', 'chemi', 60, 30);
    const stripLic = makeStrip('sLic', 'Licor Target', 'bLic', '700', 60, 30);
    const stripLeg = makeStrip('sLeg', 'Legacy Target', 'bLeg', 'chemi', 60, 30);
    const stripPlain = makeStrip('sPlain', 'Plain Target', 'bPlain', 'chemi', 60, 30);

    useProjectStore.setState({
      blots: [blotBioRad, blotLicor, blotLegacy, blotPlain],
      strips: [stripBio, stripLic, stripLeg, stripPlain],
      lanes: [
        { id: 'l1', label: 'Ctrl', isSpacer: false, color: '#000000', bold: false, italic: false },
      ],
      groups: [],
      annotationRows: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      selectedStripId: 'sBio',
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(React.createElement(StripInspector));
    });

    const getButtons = () =>
      Array.from(container!.querySelectorAll('button')).map((b) => ({
        el: b,
        text: b.textContent?.trim(),
        title: b.getAttribute('title'),
      }));

    // 1. Bio-Rad verified embedded defaults with linear gamma enforced
    const bioButtons = getButtons();
    expect(bioButtons.some((b) => b.text === 'Auto Levels')).toBe(true);
    const bioImagerBtn = bioButtons.find((b) => b.text === 'Imager Default');
    expect(bioImagerBtn).toBeDefined();
    expect(bioImagerBtn?.title).toBe(
      'Reset to ChemiDoc MP embedded min/max with linear γ = 1.0'
    );
    expect(container.textContent).not.toContain('LI-COR Default');
    expect(container.querySelector('[title="Gamma / K display curve (1.0 = linear)"]')).not.toBeNull();

    // Clicking Imager Default must not leak provenance fields onto strip.levels
    act(() => {
      bioImagerBtn!.el.click();
    });
    const updatedBioLevels = useProjectStore.getState().strips.find((s) => s.id === 'sBio')!.levels;
    expect(updatedBioLevels).toEqual({
      min: 100,
      max: 5000,
      gamma: 1.0,
      invert: true,
      colormap: stripBio.levels.colormap,
    });
    expect('source' in updatedBioLevels).toBe(false);
    expect('linearGammaEnforced' in updatedBioLevels).toBe(false);

    // 2. LI-COR verified embedded defaults preserve standard tooltip
    act(() => {
      useProjectStore.setState({ selectedStripId: 'sLic' });
    });
    const licorImagerBtn = getButtons().find((b) => b.text === 'Imager Default');
    expect(licorImagerBtn).toBeDefined();
    expect(licorImagerBtn?.title).toBe('Reset to Odyssey CLx embedded display levels');

    // 3. Legacy unverified defaultLevels without source: 'imager' -> button omitted
    act(() => {
      useProjectStore.setState({ selectedStripId: 'sLeg' });
    });
    const legacyButtonTexts = getButtons().map((b) => b.text);
    expect(legacyButtonTexts).toContain('Auto Levels');
    expect(legacyButtonTexts).not.toContain('Imager Default');
    expect(legacyButtonTexts).not.toContain('LI-COR Default');

    // 4. Plain strip without defaultLevels -> button omitted
    act(() => {
      useProjectStore.setState({ selectedStripId: 'sPlain' });
    });
    const plainButtonTexts = getButtons().map((b) => b.text);
    expect(plainButtonTexts).toContain('Auto Levels');
    expect(plainButtonTexts).not.toContain('Imager Default');
    expect(plainButtonTexts).not.toContain('LI-COR Default');
  });
});
