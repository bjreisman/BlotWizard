import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  type BlotAsset,
  type BlotStrip,
  type LaneItem,
  type RawChannelBuffer,
  createDefaultAntibody,
  createDefaultFigureSettings,
} from '../../types/project';
import {
  PT_PER_IN,
  computeFigureLayout,
  computeResampledStripDimensions,
  scaleFigureSettingsToTargetDimension,
  solveMinReadableStripWidth,
  solveStripWidthForTargetDimension,
  suggestReadableLaneTypography,
} from '../figureLayout';
import { computeLutTransferCurve } from '../imageRenderer';
import { injectPngDpi } from '../rasterExporter';

function makeRawChannel(width: number, height: number, sha256: string): RawChannelBuffer {
  const data = new Float32Array(width * height).fill(10);
  return {
    channelName: '800',
    width,
    height,
    data,
    min: 0,
    max: 100,
    p01: 0,
    p15: 5,
    p50: 10,
    p99: 90,
    p996: 95,
    p999: 99,
    bitDepth: 16,
    sampleFormat: 1,
    sha256,
    originalFileName: 'test.tif',
    rawBytes: new Uint8Array(0),
  };
}

function makeBlot(id: string, ch: RawChannelBuffer): BlotAsset {
  return {
    id,
    name: id,
    sourceFileName: `${id}.tif`,
    isPreview: false,
    width: ch.width,
    height: ch.height,
    channels: { [ch.channelName]: ch },
    acquisition: {},
  };
}

function makeStrip(
  id: string,
  blotId: string,
  crop: { x: number; y: number; width: number; height: number },
  name = 'Target'
): BlotStrip {
  return {
    id,
    name,
    blotId,
    channel: '800',
    displayMode: 'single',
    dualColorScheme: 'red-green',
    dualInvertBg: false,
    showReferenceOverlay: false,
    referenceOpacity: 0.45,
    referenceColor: 'red',
    levels: { min: 0, max: 100, gamma: 1, invert: true, colormap: 'grayscale' },
    rotationDeg: 0,
    flipH: false,
    flipV: false,
    crop,
    mwMarkers: [{ id: 'mw1', kDa: 50, yPx: crop.y + crop.height / 2, visible: true }],
    visibleInFigure: true,
    xOffsetPt: 0,
    antibody: createDefaultAntibody(name),
  };
}

function makeLanes(labels: string[]): LaneItem[] {
  return labels.map((label, i) => ({
    id: `l_${i}`,
    label,
    isSpacer: false,
    color: '#000000',
    bold: false,
    italic: false,
  }));
}

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildMinimalPng(width = 2, height = 2): Uint8Array {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const makeChunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(height * (1 + width * 3));
  const idat = zlib.deflateSync(raw);
  return new Uint8Array(
    Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0))])
  );
}

function parsePngChunks(bytes: Uint8Array): { type: string; data: Uint8Array; crcValid: boolean }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: { type: string; data: Uint8Array; crcValid: boolean }[] = [];
  let off = 8;
  while (off + 12 <= bytes.length) {
    const len = view.getUint32(off, false);
    const type = Buffer.from(bytes.subarray(off + 4, off + 8)).toString('ascii');
    const data = bytes.subarray(off + 8, off + 8 + len);
    const storedCrc = view.getUint32(off + 8 + len, false);
    const computedCrc = crc32(bytes.subarray(off + 4, off + 8 + len));
    chunks.push({ type, data, crcValid: storedCrc === computedCrc });
    off += 12 + len;
  }
  return chunks;
}

describe('figure size control and target DPI behavior', () => {
  it('caps outputDpi at 300 while resizing high-res blots and reports native effectivePpi', () => {
    // 1200 px wide blot -> at 1 in (72 pt) it is 1200 PPI native; at 2 in (144 pt) it is 600 PPI native
    const ch = makeRawChannel(1200, 400, 'hi_res');
    const blot = makeBlot('b_hi', ch);
    const strip = makeStrip('s_hi', 'b_hi', { x: 0, y: 0, width: 1200, height: 400 });
    const lanes = makeLanes(['Ctrl', 'Tx']);

    const layout1in = computeFigureLayout([blot], [strip], lanes, [], {
      ...createDefaultFigureSettings(),
      stripWidthPt: 72,
      targetDpi: 300,
    });
    const ps1 = layout1in.placedStrips[0];
    expect(ps1.effectivePpi).toBeCloseTo(1200, 2);
    expect(ps1.outputDpi).toBe(300);
    expect(ps1.isDownsampled).toBe(true);
    expect(ps1.isBlotLimited).toBe(false);
    expect(layout1in.minOutputDpi).toBe(300);
    expect(layout1in.anyBlotLimited).toBe(false);

    const layout2in = computeFigureLayout([blot], [strip], lanes, [], {
      ...createDefaultFigureSettings(),
      stripWidthPt: 144,
      targetDpi: 300,
    });
    const ps2 = layout2in.placedStrips[0];
    expect(ps2.effectivePpi).toBeCloseTo(600, 2);
    expect(ps2.outputDpi).toBe(300);
    expect(ps2.isDownsampled).toBe(true);
    expect(ps2.isBlotLimited).toBe(false);
    expect(layout2in.minOutputDpi).toBe(300);
    expect(layout2in.anyBlotLimited).toBe(false);
  });

  it('drops outputDpi gracefully to native blot PPI when figure size exceeds 300 DPI pixel budget', () => {
    // 300 px wide blot placed at 2 in (144 pt) -> 150 PPI native (< 300)
    const ch = makeRawChannel(300, 100, 'lo_res');
    const blot = makeBlot('b_lo', ch);
    const strip = makeStrip('s_lo', 'b_lo', { x: 0, y: 0, width: 300, height: 100 });
    const lanes = makeLanes(['Ctrl', 'Tx']);

    const layout = computeFigureLayout([blot], [strip], lanes, [], {
      ...createDefaultFigureSettings(),
      stripWidthPt: 144,
      targetDpi: 300,
    });
    const ps = layout.placedStrips[0];
    expect(ps.effectivePpi).toBeCloseTo(150, 2);
    expect(ps.outputDpi).toBeCloseTo(150, 2);
    expect(ps.isBlotLimited).toBe(true);
    expect(ps.isDownsampled).toBe(false);
    expect(layout.anyBlotLimited).toBe(true);
    expect(layout.minOutputDpi).toBeCloseTo(150, 2);
  });

  it('computeResampledStripDimensions downsamples to ~300 DPI and never upsamples', () => {
    // High-res: 1200x600 placed at 2x1 in (144x72 pt) @ 300 DPI -> 600x300
    const down = computeResampledStripDimensions(1200, 600, 2 * PT_PER_IN, 1 * PT_PER_IN, 300);
    expect(down.width).toBe(600);
    expect(down.height).toBe(300);
    expect(down.effectiveDpiX).toBeCloseTo(300, 2);
    expect(down.effectiveDpiY).toBeCloseTo(300, 2);
    expect(down.downsampled).toBe(true);

    // Low-res: 200x100 placed at 2x1 in (144x72 pt) @ 300 DPI -> stays 200x100 (100 DPI)
    const noUp = computeResampledStripDimensions(200, 100, 2 * PT_PER_IN, 1 * PT_PER_IN, 300);
    expect(noUp.width).toBe(200);
    expect(noUp.height).toBe(100);
    expect(noUp.effectiveDpiX).toBeCloseTo(100, 2);
    expect(noUp.effectiveDpiY).toBeCloseTo(100, 2);
    expect(noUp.downsampled).toBe(false);
  });

  it('solveStripWidthForTargetDimension hits target final width and height accurately', () => {
    const ch = makeRawChannel(600, 200, 'solve1');
    const blot = makeBlot('b_s', ch);
    const strip = makeStrip('s_s', 'b_s', { x: 0, y: 0, width: 600, height: 200 }, 'pAMPK');
    const lanes = makeLanes(['Vehicle', 'Drug A - 1 μM', 'Drug B - 2 μM']);

    for (const paddingPt of [0, 10]) {
      const settings = {
        ...createDefaultFigureSettings(),
        paddingPt,
        laneLabelAngleDeg: -45,
      };

      const targetW = 144; // 2 in
      const solvedW = solveStripWidthForTargetDimension(
        [blot],
        [strip],
        lanes,
        [],
        settings,
        'width',
        targetW
      );
      const layoutW = computeFigureLayout([blot], [strip], lanes, [], {
        ...settings,
        stripWidthPt: solvedW,
      });
      expect(Math.abs(layoutW.widthPt - targetW)).toBeLessThan(0.5);

      const targetH = 120;
      const solvedH = solveStripWidthForTargetDimension(
        [blot],
        [strip],
        lanes,
        [],
        settings,
        'height',
        targetH
      );
      const layoutH = computeFigureLayout([blot], [strip], lanes, [], {
        ...settings,
        stripWidthPt: solvedH,
      });
      expect(Math.abs(layoutH.heightPt - targetH)).toBeLessThan(0.5);
    }
  });

  it('scaleFigureSettingsToTargetDimension scales down to 1 in wide while respecting min font clamps', () => {
    const ch = makeRawChannel(800, 200, 'scale1');
    const blot = makeBlot('b_sc', ch);
    const strip = makeStrip('s_sc', 'b_sc', { x: 0, y: 0, width: 800, height: 200 }, 'Actin');
    const lanes = makeLanes(['C', 'T']);
    const settings = {
      ...createDefaultFigureSettings(),
      stripWidthPt: 340,
      proteinLabelSizePt: 11,
      mwLabelSizePt: 9.5,
      laneLabelSizePt: 9.5,
      groupLabelSizePt: 10,
      fontSizePt: 10,
      paddingPt: 10,
    };

    const patch = scaleFigureSettingsToTargetDimension(
      [blot],
      [strip],
      lanes,
      [],
      settings,
      'width',
      72 // 1 in
    );
    const scaledLayout = computeFigureLayout([blot], [strip], lanes, [], {
      ...settings,
      ...patch,
    });
    expect(Math.abs(scaledLayout.widthPt - 72)).toBeLessThan(1.5);
    expect(patch.proteinLabelSizePt!).toBeGreaterThanOrEqual(4);
    expect(patch.mwLabelSizePt!).toBeGreaterThanOrEqual(4);
    expect(patch.laneLabelSizePt!).toBeGreaterThanOrEqual(4);
    expect(patch.groupLabelSizePt!).toBeGreaterThanOrEqual(4);
    expect(patch.fontSizePt!).toBeGreaterThanOrEqual(4);
    expect(patch.stripWidthPt!).toBeLessThan(settings.stripWidthPt);
  });

  it('injectPngDpi inserts valid pHYs chunk after IHDR and replaces existing pHYs chunks', () => {
    const raw = buildMinimalPng(4, 4);
    const with300 = injectPngDpi(raw, 300);
    const chunks300 = parsePngChunks(with300);

    expect(chunks300[0].type).toBe('IHDR');
    expect(chunks300[1].type).toBe('pHYs');
    expect(chunks300[1].crcValid).toBe(true);
    const v300 = new DataView(
      chunks300[1].data.buffer,
      chunks300[1].data.byteOffset,
      chunks300[1].data.byteLength
    );
    expect(v300.getUint32(0, false)).toBe(11811);
    expect(v300.getUint32(4, false)).toBe(11811);
    expect(chunks300[1].data[8]).toBe(1);

    // Re-inject at 600 DPI — must replace the previous pHYs chunk (only 1 pHYs chunk present)
    const with600 = injectPngDpi(with300, 600);
    const chunks600 = parsePngChunks(with600);
    const physChunks = chunks600.filter((c) => c.type === 'pHYs');
    expect(physChunks).toHaveLength(1);
    expect(chunks600[1].type).toBe('pHYs');
    expect(chunks600[1].crcValid).toBe(true);
    const v600 = new DataView(
      chunks600[1].data.buffer,
      chunks600[1].data.byteOffset,
      chunks600[1].data.byteLength
    );
    expect(v600.getUint32(0, false)).toBe(23622);
    expect(v600.getUint32(4, false)).toBe(23622);
    expect(chunks600[1].data[8]).toBe(1);
  });

  it('computeLutTransferCurve produces exact linear and gamma-curved transfer coordinates', () => {
    const linear = computeLutTransferCurve({ min: 20, max: 80, gamma: 1.0 }, 0, 100, 200, 50, 40, 2);
    expect(linear.xMin).toBeCloseTo(40, 4);
    expect(linear.xMax).toBeCloseTo(160, 4);
    expect(linear.yBottom).toBeCloseTo(48, 4);
    expect(linear.yTop).toBeCloseTo(2, 4);
    expect(linear.points[0].x).toBeCloseTo(40, 4);
    expect(linear.points[0].y).toBeCloseTo(48, 4);
    expect(linear.points[40].x).toBeCloseTo(160, 4);
    expect(linear.points[40].y).toBeCloseTo(2, 4);
    const midYLinear = (linear.yBottom + linear.yTop) / 2;
    expect(linear.points[20].y).toBeCloseTo(midYLinear, 4);

    // gamma = 2.0 brightens midtones: t = 0.5^(1/2) > 0.5 -> higher on SVG (smaller y)
    const bright = computeLutTransferCurve({ min: 20, max: 80, gamma: 2.0 }, 0, 100, 200, 50, 40, 2);
    expect(bright.points[20].y).toBeLessThan(midYLinear);
    expect(bright.points[20].y).toBeCloseTo(48 - Math.pow(0.5, 0.5) * 46, 4);

    // gamma = 0.5 darkens midtones: t = 0.5^2 < 0.5 -> lower on SVG (larger y)
    const dark = computeLutTransferCurve({ min: 20, max: 80, gamma: 0.5 }, 0, 100, 200, 50, 40, 2);
    expect(dark.points[20].y).toBeGreaterThan(midYLinear);
    expect(dark.points[20].y).toBeCloseTo(48 - Math.pow(0.5, 2) * 46, 4);
  });

  it('shows kDa header by default and supports inline and none MW unit modes', () => {
    const ch = makeRawChannel(600, 200, 'sha_kda');
    const blot = makeBlot('b1', ch);
    const strip = makeStrip('s1', 'b1', { x: 0, y: 0, width: 600, height: 100 });
    const lanes = makeLanes(['L1', 'L2', 'L3', 'L4']);
    const baseSettings = { ...createDefaultFigureSettings(), mwSide: 'left' as const };

    // Default (header mode): bare numeric ticks + 'kDa' column header above top strip
    const layoutHeader = computeFigureLayout([blot], [strip], lanes, [], baseSettings);
    expect(layoutHeader.mwHeader).toBeDefined();
    expect(layoutHeader.mwHeader?.text).toBe('kDa');
    expect(layoutHeader.mwHeader?.anchor).toBe('end');
    expect(layoutHeader.mwHeader?.y).toBeCloseTo(layoutHeader.stripsAreaY - 4, 4);
    expect(layoutHeader.placedStrips[0].mwMarkers[0].label).toBe('50');

    // Backwards-compatible legacy showMwHeaderKda: true -> inline mode
    const layoutInline = computeFigureLayout([blot], [strip], lanes, [], {
      ...baseSettings,
      showMwHeaderKda: true,
    });
    expect(layoutInline.mwHeader).toBeUndefined();
    expect(layoutInline.placedStrips[0].mwMarkers[0].label).toBe('50 kDa');
    expect(layoutInline.stripsAreaX).toBeGreaterThan(layoutHeader.stripsAreaX);

    // Explicit mwUnitMode: 'none' -> bare numbers with no header
    const layoutNone = computeFigureLayout([blot], [strip], lanes, [], {
      ...baseSettings,
      mwUnitMode: 'none',
    });
    expect(layoutNone.mwHeader).toBeUndefined();
    expect(layoutNone.placedStrips[0].mwMarkers[0].label).toBe('50');

    // Legacy saved project (mwUnitMode omitted, showMwHeaderKda: false) preserves bare numbers with no header
    const { mwUnitMode: _omitted, ...legacySettings } = baseSettings;
    const layoutLegacy = computeFigureLayout([blot], [strip], lanes, [], legacySettings);
    expect(layoutLegacy.mwHeader).toBeUndefined();
    expect(layoutLegacy.placedStrips[0].mwMarkers[0].label).toBe('50');
    expect(layoutLegacy.stripsAreaY).toBe(layoutNone.stripsAreaY);

    // Reserves top space when there are no lane labels so 'kDa' never clips the top edge
    const noLanesLayout = computeFigureLayout([blot], [strip], [], [], baseSettings);
    expect(noLanesLayout.mwHeader).toBeDefined();
    expect(noLanesLayout.mwHeader!.y).toBeGreaterThanOrEqual(baseSettings.paddingPt + baseSettings.mwLabelSizePt);

    // Adds clearance below a same-side top annotation row label to prevent overlap
    const topRow = {
      id: 'row_1',
      type: 'binary' as const,
      dock: 'top' as const,
      rowLabel: 'Drug',
      rowLabelSide: 'left' as const,
      cells: ['-', '+', '-', '+'],
      color: '#000000',
      bold: false,
      italic: false,
      visible: true,
    };
    const withTopLabelHeader = computeFigureLayout([blot], [strip], lanes, [], baseSettings, [topRow]);
    const withTopLabelNone = computeFigureLayout(
      [blot],
      [strip],
      lanes,
      [],
      { ...baseSettings, mwUnitMode: 'none' },
      [topRow]
    );
    expect(withTopLabelHeader.mwHeader).toBeDefined();
    expect(withTopLabelHeader.stripsAreaY).toBeGreaterThan(withTopLabelNone.stripsAreaY);
  });

  it('detects overlapping angled lane labels at Fit 300 width and resolves them without widening when possible (P1)', () => {
    const ch = makeRawChannel(123, 27, 'sha_p1_mfn1');
    const blot = makeBlot('b_mfn1', ch);
    const strip = makeStrip('s_mfn1', 'b_mfn1', { x: 0, y: 0, width: 123, height: 27 }, 'MFN1');
    const lanes = makeLanes(['Control', 'VEN', 'FT709', 'VEN + FT709']);
    const fit300WidthPt = (123 / 300) * PT_PER_IN; // 29.52 pt (~10.4 mm)

    const settings = {
      ...createDefaultFigureSettings(),
      stripWidthPt: fit300WidthPt,
      laneLabelAngleDeg: -45,
      laneLabelSizePt: 10,
    };

    const layout = computeFigureLayout([blot], [strip], lanes, [], settings);
    expect(layout.hasLabelCollisions).toBe(true);
    expect(layout.labelCollisions.length).toBeGreaterThanOrEqual(3);

    const fix = suggestReadableLaneTypography([blot], [strip], lanes, [], settings);
    expect(fix).not.toBeNull();
    expect(fix!.resolvedAll).toBe(true);
    expect(fix!.widenedStrip).toBe(false);

    const fixedLayout = computeFigureLayout([blot], [strip], lanes, [], {
      ...settings,
      ...fix!.patch,
    });
    expect(fixedLayout.hasLabelCollisions).toBe(false);
    expect(fixedLayout.labelCollisions).toHaveLength(0);

    // Well-spaced figure at default width has zero false positives
    const wideLayout = computeFigureLayout([blot], [strip], lanes, [], {
      ...createDefaultFigureSettings(),
      stripWidthPt: 340,
      laneLabelAngleDeg: -45,
      laneLabelSizePt: 10,
    });
    expect(wideLayout.hasLabelCollisions).toBe(false);
    expect(wideLayout.labelCollisions).toHaveLength(0);

    // Widen Strip helper preserves user angle & font while resolving collisions
    const minReadableW = solveMinReadableStripWidth([blot], [strip], lanes, [], settings);
    expect(minReadableW).not.toBeNull();
    const widenedLayout = computeFigureLayout([blot], [strip], lanes, [], {
      ...settings,
      stripWidthPt: minReadableW!,
    });
    expect(widenedLayout.hasLabelCollisions).toBe(false);
  });

  it('detects and resolves horizontal (0 deg) overlapping lane labels (P1)', () => {
    const ch = makeRawChannel(200, 40, 'sha_p1_h');
    const blot = makeBlot('b_h', ch);
    const strip = makeStrip('s_h', 'b_h', { x: 0, y: 0, width: 200, height: 40 }, 'Actin');
    const lanes = makeLanes(['Control Sample', 'Treated A', 'Treated B', 'Combo']);
    const settings = {
      ...createDefaultFigureSettings(),
      stripWidthPt: 90,
      laneLabelAngleDeg: 0,
      laneLabelSizePt: 9.5,
    };

    const layout = computeFigureLayout([blot], [strip], lanes, [], settings);
    expect(layout.hasLabelCollisions).toBe(true);

    const fix = suggestReadableLaneTypography([blot], [strip], lanes, [], settings);
    expect(fix).not.toBeNull();
    expect(fix!.resolvedAll).toBe(true);
    const fixedLayout = computeFigureLayout([blot], [strip], lanes, [], {
      ...settings,
      ...fix!.patch,
    });
    expect(fixedLayout.hasLabelCollisions).toBe(false);
  });
});
