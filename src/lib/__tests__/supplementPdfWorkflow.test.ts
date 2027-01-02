import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  type BlotAsset,
  type LevelsSettings,
  type ProjectData,
  type RawChannelBuffer,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
} from '../../types/project';
import { parseBioRadScnBytes } from '../bioradScnParser';
import { generateExcelTemplateBytes, importExcelMetadataBytes } from '../excelMetadata';
import { clearRenderCache, computeAutoLevels, renderRotatedBlotCanvas } from '../imageRenderer';
import { parseLicorZipBytes } from '../licorParser';
import { parseTiffBytesToBlotAsset } from '../multiChannelTiffParser';
import { clearRawSamplerCache, sampleRotatedRawBuffer } from '../rawSampler';
import {
  MM_TO_PT,
  SUPPLEMENT_MARGIN_PT,
  SUPPLEMENT_PAGE_H,
  SUPPLEMENT_PAGE_W,
  buildSupplementBlotPlans,
  exportSupplementPdf,
  resolveSupplementLaneKeyEntries,
  resolveUncroppedPanelSizePt,
} from '../supplementPdfExporter';
import { computeTiffPhysicalSizeMm } from '../tiffDecoder';
import { encodeTiffFromRgba } from '../tiffEncoder';
import { buildSyntheticLicorZip, encodeTiledFloat16Tiff } from './syntheticLicorFixture';

const PNG_1X1 = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
);

function loadFonts() {
  const dir = path.resolve(process.cwd(), 'public/fonts');
  return {
    regular: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Regular.ttf'))),
    bold: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Bold.ttf'))),
    italic: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Italic.ttf'))),
    boldItalic: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-BoldItalic.ttf'))),
  };
}

function makeChannel(name: string, width: number, height: number, sha = 'abcdef1234567890'): RawChannelBuffer {
  const data = new Float32Array(width * height).fill(10);
  data[0] = 0;
  data[data.length - 1] = 1000;
  return {
    channelName: name,
    width,
    height,
    data,
    min: 0,
    max: 1000,
    p01: 0,
    p15: 10,
    p50: 10,
    p99: 500,
    p996: 800,
    p999: 1000,
    bitDepth: 16,
    sampleFormat: 1,
    sha256: sha,
    originalFileName: `${name}.tif`,
    rawBytes: new Uint8Array(),
  };
}

function makeBlot(
  id: string,
  widthPx: number,
  heightPx: number,
  channels: Record<string, RawChannelBuffer>,
  widthMm?: number,
  heightMm?: number
): BlotAsset {
  return {
    id,
    name: `Membrane ${id}`,
    sourceFileName: `${id}.scn`,
    isPreview: false,
    width: widthPx,
    height: heightPx,
    channels,
    acquisition: {
      instrumentModel: 'ChemiDoc MP',
      resolution: '100 µm/px',
      widthMm,
      heightMm,
    },
  };
}

function makeStrip(
  id: string,
  blotId: string,
  channel: string,
  levels: LevelsSettings,
  overrides: Partial<ProjectData['strips'][number]> = {}
): ProjectData['strips'][number] {
  return {
    id,
    name: id,
    blotId,
    channel,
    displayMode: 'single',
    dualColorScheme: 'magenta-green',
    dualInvertBg: false,
    showReferenceOverlay: false,
    referenceOpacity: 0.45,
    referenceColor: 'red',
    levels,
    rotationDeg: 0,
    flipH: false,
    flipV: false,
    crop: { x: 40, y: 100, width: 700, height: 120 },
    mwMarkers: [
      { id: `${id}-m1`, kDa: 100, yPx: 80, visible: true },
      { id: `${id}-m2`, kDa: 50, yPx: 220, visible: true },
    ],
    visibleInFigure: true,
    xOffsetPt: 0,
    antibody: createDefaultAntibody(id),
    ...overrides,
  };
}

describe('Physical blot dimension extraction across formats', () => {
  it('computes mm dimensions from TIFF DPI / px-per-cm tags and rejects bogus screen defaults', () => {
    // 300 dpi inch unit: 1000x750 px -> 84.7 x 63.5 mm
    const dpi300 = computeTiffPhysicalSizeMm({
      width: 1000,
      height: 750,
      xResolution: 300,
      yResolution: 300,
      resolutionUnit: 2,
    });
    expect(dpi300).toEqual({ widthMm: 84.7, heightMm: 63.5 });

    // Centimeter unit (3): 850x650 px @ 100 px/cm -> 85.0 x 65.0 mm
    const cmUnit = computeTiffPhysicalSizeMm({
      width: 850,
      height: 650,
      xResolution: 100,
      yResolution: 100,
      resolutionUnit: 3,
    });
    expect(cmUnit).toEqual({ widthMm: 85, heightMm: 65 });

    // Unit 1 (none) -> undefined
    expect(
      computeTiffPhysicalSizeMm({
        width: 1000,
        height: 750,
        xResolution: 300,
        yResolution: 300,
        resolutionUnit: 1,
      })
    ).toBeUndefined();

    // Uncalibrated 72 dpi camera export producing > 260 mm -> rejected
    expect(
      computeTiffPhysicalSizeMm({
        width: 1600,
        height: 1200,
        xResolution: 72,
        yResolution: 72,
        resolutionUnit: 2,
      })
    ).toBeUndefined();
  });

  it('populates widthMm/heightMm when parsing calibrated TIFF bytes', async () => {
    const rgba = new Uint8ClampedArray(600 * 400 * 4).fill(128);
    const tiffBytes = encodeTiffFromRgba(rgba, 600, 400, 300);
    const asset = await parseTiffBytesToBlotAsset(tiffBytes, 'blot_chemi.tif');
    expect(asset.acquisition.widthMm).toBeCloseTo(50.8, 1);
    expect(asset.acquisition.heightMm).toBeCloseTo(33.9, 1);
  });

  it('derives LI-COR physical mm from AcqResolution µm/px and fixes cm values', async () => {
    const zipBytes = await buildSyntheticLicorZip();
    const assets = await parseLicorZipBytes(zipBytes, 'synth.zip');
    const full = assets.find((a) => !a.isPreview)!;
    // 160 px * 169 um = 27.04 mm -> 27.0 mm; 96 px * 169 um = 16.224 mm -> 16.2 mm
    expect(full.acquisition.widthMm).toBeCloseTo(27.0, 1);
    expect(full.acquisition.heightMm).toBeCloseTo(16.2, 1);

    // Also check cm cross-check when Width/Height are written in cm in _acq.txt
    const zip = new JSZip();
    const img = new Float32Array(200 * 100).fill(5);
    zip.file('scan/s_800.TIF', encodeTiledFloat16Tiff(img, 200, 100, 256, 256));
    zip.file(
      'scan/s_acq.txt',
      'AcqResolution=169um\nWidth=3.38\nHeight=1.69\nChannelNames=800\n'
    );
    const cmAssets = await parseLicorZipBytes(await zip.generateAsync({ type: 'uint8array' }), 'cm.zip');
    expect(cmAssets[0].acquisition.widthMm).toBeCloseTo(33.8, 1);
    expect(cmAssets[0].acquisition.heightMm).toBeCloseTo(16.9, 1);
  });

  it('ignores Bio-Rad SCN size_mm when known="false"', async () => {
    const boundary = 'B';
    const subBoundary = 'S';
    const headerXml =
      `<image zero_is="white"><endian>little</endian>` +
      `<size_pix width="4" height="4"/>` +
      `<size_mm known="false" width="180" height="144"/>` +
      `<scanner max_value="255"/>` +
      `<application value="Chemi"/>` +
      `</image>`;
    const rawData = new Uint8Array(16).fill(42);
    const parts = [
      'Generated by Image Lab\r\n',
      `Content-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n`,
      `--${boundary}\r\n`,
      `Content-Type: multipart/mixed; boundary="${subBoundary}"\r\n`,
      `Content-Description: ScanImageTag0\r\n\r\n`,
      `--${subBoundary}\r\n`,
      `Content-Type: text/xml\r\n`,
      `Content-Description: ImageHeader\r\n`,
      `Content-Length: ${headerXml.length}\r\n\r\n`,
      headerXml,
      `\r\n--${subBoundary}\r\n`,
      `Content-Type: application/octet-stream\r\n`,
      `Content-Description: ImageData\r\n`,
      `Content-Length: ${rawData.length}\r\n\r\n`,
    ];
    const headBytes = Buffer.from(parts.join(''), 'latin1');
    const tailBytes = Buffer.from(`\r\n--${subBoundary}--\r\n--${boundary}--\r\n`, 'latin1');
    const scnBytes = new Uint8Array(headBytes.length + rawData.length + tailBytes.length);
    scnBytes.set(headBytes, 0);
    scnBytes.set(rawData, headBytes.length);
    scnBytes.set(tailBytes, headBytes.length + rawData.length);

    const parsed = await parseBioRadScnBytes(scnBytes, 'unknown_size.scn');
    expect(parsed[0].acquisition.widthMm).toBeUndefined();
    expect(parsed[0].acquisition.heightMm).toBeUndefined();
  });
});

describe('Supplement PDF actual-size wrapping layout, reference ladder, and per-strip levels', () => {
  it('lays out 3 strips from an 85x65 mm mini-gel at exact 1:1 size on Portrait US Letter, wrapping strip 3 onto row 2', () => {
    const ch800 = makeChannel('800', 850, 650, 'sha800aaaaaaaaaa');
    const chColor = makeChannel('colorimetric', 850, 650, 'shacolorbbbbbbbb');
    const blot = makeBlot('b1', 850, 650, { '800': ch800, colorimetric: chColor }, 85, 65);

    const lv1: LevelsSettings = { min: 5, max: 120, gamma: 1, invert: true, colormap: 'grayscale' };
    const lv2: LevelsSettings = { min: 10, max: 400, gamma: 1, invert: true, colormap: 'grayscale' };
    const lv3: LevelsSettings = { min: 2, max: 50, gamma: 1, invert: true, colormap: 'grayscale' };

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [
        makeStrip('pAMPK', 'b1', '800', lv1, { referenceChannel: 'colorimetric' }),
        makeStrip('AMPK', 'b1', '800', lv2, { referenceChannel: 'colorimetric', crop: { x: 40, y: 260, width: 700, height: 120 } }),
        makeStrip('Actin', 'b1', '800', lv3, { referenceChannel: 'colorimetric', crop: { x: 40, y: 420, width: 700, height: 120 } }),
      ],
      lanes: [
        { id: 'l1', label: 'Vehicle', isSpacer: false, color: '#000', bold: false, italic: false },
        { id: 'l2', label: 'Drug A', isSpacer: false, color: '#000', bold: false, italic: false },
      ],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: { ...createDefaultMetadata(), title: 'Mini-gel Audit', figurePanel: 'Fig. 2C' },
    };

    const plans = buildSupplementBlotPlans(project);
    expect(plans).toHaveLength(1);
    // 3 strip panels + 1 auto-included colorimetric reference ladder panel = 4 panels
    expect(plans[0].pages).toHaveLength(1);
    const panels = plans[0].pages[0].panels;
    expect(panels).toHaveLength(4);
    expect(panels.map((p) => p.spec.kind)).toEqual(['strip', 'strip', 'strip', 'reference']);
    expect(panels[3].spec.channel).toBe('colorimetric');

    // Every single panel renders at exact 1:1 physical size (85 x 65 mm) without shrinking
    for (const p of panels) {
      expect(p.size.hasPhysicalSize).toBe(true);
      expect(p.size.scale).toBeCloseTo(1, 4);
      expect(p.imgW).toBeCloseTo(85 * MM_TO_PT, 1);
      expect(p.imgH).toBeCloseTo(65 * MM_TO_PT, 1);
    }

    // Row 1: panels 0 and 1 side-by-side
    expect(panels[0].cardX).toBeCloseTo(SUPPLEMENT_MARGIN_PT, 2);
    expect(panels[1].cardX).toBeGreaterThan(panels[0].cardX + panels[0].cardW);
    expect(panels[1].cardTopY).toBeCloseTo(panels[0].cardTopY, 2);

    // Row 2: panel 2 wraps cleanly to left margin below Row 1, and panel 3 (ladder) sits beside it
    expect(panels[2].cardX).toBeCloseTo(SUPPLEMENT_MARGIN_PT, 2);
    expect(panels[2].cardTopY).toBeLessThan(panels[0].cardTopY - panels[0].cardH);
    expect(panels[3].cardTopY).toBeCloseTo(panels[2].cardTopY, 2);
    expect(panels[3].cardX).toBeGreaterThan(panels[2].cardX + panels[2].cardW);
  });

  it('wraps onto continuation Portrait pages when vertical height fills up rather than shrinking', () => {
    const ch = makeChannel('800', 850, 650);
    const blot = makeBlot('b1', 850, 650, { '800': ch }, 85, 65);
    const lv: LevelsSettings = { min: 0, max: 500, gamma: 1, invert: true, colormap: 'grayscale' };
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: Array.from({ length: 7 }, (_, i) => makeStrip(`S${i + 1}`, 'b1', '800', lv)),
      lanes: [],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    };

    const plans = buildSupplementBlotPlans(project);
    expect(plans[0].pages.length).toBeGreaterThanOrEqual(2);
    const allPanels = plans[0].pages.flatMap((pg) => pg.panels);
    expect(allPanels).toHaveLength(7);
    for (const p of allPanels) {
      expect(p.size.scale).toBeCloseTo(1, 4);
    }
  });

  it('scales down only when a single FOV blot exceeds Portrait page bounds, and handles missing physical size', () => {
    const hugeCh = makeChannel('chemi', 2400, 1800);
    const hugeBlot = makeBlot('big', 2400, 1800, { chemi: hugeCh }, 240, 180);
    const bigSize = resolveUncroppedPanelSizePt(hugeBlot, 'chemi', 516, 560);
    expect(bigSize.hasPhysicalSize).toBe(true);
    expect(bigSize.scale).toBeLessThan(1);
    expect(bigSize.imgW).toBeLessThanOrEqual(516.01);

    const uncalBlot = makeBlot('uncal', 1000, 600, { gray: makeChannel('gray', 1000, 600) });
    const uncalSize = resolveUncroppedPanelSizePt(uncalBlot, 'gray', 516, 560);
    expect(uncalSize.hasPhysicalSize).toBe(false);
    expect(uncalSize.imgW).toBeCloseTo(85 * MM_TO_PT, 1);
  });

  it('passes exact per-strip levels to renderBlotPng, deduplicates identical LUTs, includes ladder channel, and emits Portrait US Letter PDF', async () => {
    const fonts = loadFonts();
    const ch800 = makeChannel('800', 850, 650, 'sha8001111111111');
    const chColor = makeChannel('colorimetric', 850, 650, 'shacol2222222222');
    const blot = makeBlot('b1', 850, 650, { '800': ch800, colorimetric: chColor }, 85, 65);

    const lvA: LevelsSettings = { min: 5, max: 120, gamma: 1, invert: true, colormap: 'grayscale' };
    const lvB: LevelsSettings = { min: 15, max: 600, gamma: 1, invert: true, colormap: 'grayscale' };

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [
        makeStrip('pAMPK', 'b1', '800', lvA, { referenceChannel: 'colorimetric' }),
        // Same LUT as pAMPK -> should reuse cached PNG embed
        makeStrip('pAMPK_dup', 'b1', '800', { ...lvA }, { referenceChannel: 'colorimetric' }),
        // Distinct LUT -> should trigger its own renderBlotPng call with lvB
        makeStrip('tAMPK', 'b1', '800', lvB, { referenceChannel: 'colorimetric' }),
      ],
      lanes: [
        { id: 'l1', label: 'DMSO', isSpacer: false, color: '#000', bold: false, italic: false },
        { id: 'l2', label: 'Compound 1', isSpacer: false, color: '#000', bold: false, italic: false },
        { id: 'l3', label: 'Compound 2', isSpacer: false, color: '#000', bold: false, italic: false },
      ],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: {
        ...createDefaultMetadata(),
        title: 'Kinase Panel',
        figurePanel: 'Fig. 2C',
        notebookId: 'NB-109',
      },
    };

    const renderCalls: { channel: string; max?: number }[] = [];
    const pdfBytes = await exportSupplementPdf(project, {
      fontBytes: fonts,
      renderBlotPng: async (_b, channel, _rot, _fh, _fv, levels) => {
        renderCalls.push({ channel, max: levels?.max });
        return { pngBytes: PNG_1X1, width: 1, height: 1 };
      },
    });

    // Expect 3 unique renders: 800@lvA (shared by 2 strips), 800@lvB, and colorimetric reference ladder
    expect(renderCalls).toHaveLength(3);
    expect(renderCalls.map((c) => c.channel)).toEqual(['800', '800', 'colorimetric']);
    expect(renderCalls[0].max).toBe(120);
    expect(renderCalls[1].max).toBe(600);
    expect(renderCalls[2].max).toBe(computeAutoLevels(chColor).max);

    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getTitle()).toContain('Fig. 2C');
    // Page 1 (metadata/audit) + Page 2 (all 4 panels fit on one 2x2 portrait page at 1:1)
    expect(loaded.getPageCount()).toBe(2);
    for (const pg of loaded.getPages()) {
      expect(pg.getWidth()).toBe(SUPPLEMENT_PAGE_W);
      expect(pg.getHeight()).toBe(SUPPLEMENT_PAGE_H);
    }
  });

  it('round-trips figurePanel through Excel metadata template export and import', () => {
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [],
      strips: [],
      lanes: [],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: {
        ...createDefaultMetadata(),
        title: 'Signal Transduction',
        figurePanel: 'Extended Data Fig. 4a',
        notebookId: 'NB-77',
      },
    };
    const xlsxBytes = generateExcelTemplateBytes(project);
    const parsed = importExcelMetadataBytes(xlsxBytes);
    expect(parsed.experiment.figurePanel).toBe('Extended Data Fig. 4a');
    expect(parsed.experiment.title).toBe('Signal Transduction');
    expect(parsed.experiment.notebookId).toBe('NB-77');
  });

  it('uses active annotationRows instead of stale legacy lane.label for the Lane Key and ignores quant-bound ratio rows (P1)', () => {
    const lanes: ProjectData['lanes'] = [
      { id: 'l1', label: 'Legacy Placeholder 1', isSpacer: false, color: '#000', bold: false, italic: false },
      { id: 'l2', label: 'Spacer', isSpacer: true, color: '#000', bold: false, italic: false },
      { id: 'l3', label: 'Legacy Placeholder 2', isSpacer: false, color: '#000', bold: false, italic: false },
    ];
    const annotationRows: NonNullable<ProjectData['annotationRows']> = [
      {
        id: 'row_tx',
        type: 'text',
        dock: 'top',
        visible: true,
        rowLabel: 'Treatment',
        cells: ['Vehicle', '', '**Drug A** 1 μM'],
        color: '#000',
        bold: false,
        italic: false,
      },
      {
        id: 'row_quant',
        type: 'text',
        dock: 'bottom',
        visible: true,
        rowLabel: 'pAMPK/AMPK',
        quantBinding: { targetKey: 's1::800', metric: 'foldChange', decimals: 1 },
        cells: ['1.0', '', '6.4'],
        color: '#000',
        bold: false,
        italic: false,
      },
    ];

    const entries = resolveSupplementLaneKeyEntries(lanes, annotationRows);
    expect(entries).toEqual(['1: Vehicle', '2: Drug A 1 μM']);
    expect(entries.join(' ')).not.toContain('Legacy Placeholder');
    expect(entries.join(' ')).not.toContain('6.4');
  });

  it('retains a shared 700 nm ladder reference panel for 800 nm strips even when another strip already renders 700 nm, and deduplicates identical PNGs (P1)', async () => {
    const fonts = loadFonts();
    const ch700 = makeChannel('700', 850, 650, 'sha700shared1111');
    const ch800 = makeChannel('800', 850, 650, 'sha800shared2222');
    const blot = makeBlot('b1', 850, 650, { '700': ch700, '800': ch800 }, 85, 65);
    const auto700 = computeAutoLevels(ch700);
    const lv800: LevelsSettings = { min: 2, max: 120, gamma: 1, invert: true, colormap: 'grayscale' };

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [
        makeStrip('pAMPK', 'b1', '800', lv800, { referenceChannel: '700' }),
        // Primary 700 nm strip with auto-populated opposite referenceChannel='800' (not a ladder link)
        makeStrip('Actin', 'b1', '700', { ...auto700 }, { referenceChannel: '800' }),
      ],
      lanes: [],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    };

    const plans = buildSupplementBlotPlans(project);
    const panels = plans[0].pages.flatMap((pg) => pg.panels);
    expect(panels.map((p) => `${p.spec.kind}:${p.spec.channel}`)).toEqual([
      'strip:800',
      'strip:700',
      'reference:700',
    ]);
    // The 700 nm reference panel retains pAMPK's crop/markers and does not emit a spurious 800 nm reference panel
    expect(panels[2].spec.strips.map((s) => s.id)).toEqual(['pAMPK']);

    // Because Actin (700) and Ladder/Reference (700) share exact identical auto700 levels, PNG rendering is deduplicated
    const calls: string[] = [];
    await exportSupplementPdf(project, {
      fontBytes: fonts,
      renderBlotPng: async (_b, ch) => {
        calls.push(ch);
        return { pngBytes: PNG_1X1, width: 1, height: 1 };
      },
    });
    expect(calls).toEqual(['800', '700']);
  });

  it('honors anisotropic calibrated widthMm and heightMm on both axes without silently rewriting heightMm (P2)', () => {
    const ch = makeChannel('800', 850, 650);
    const anisoBlot = makeBlot('aniso', 850, 650, { '800': ch }, 85, 50);
    const size = resolveUncroppedPanelSizePt(anisoBlot, '800', 516, 560);
    expect(size.hasPhysicalSize).toBe(true);
    expect(size.scale).toBeCloseTo(1, 4);
    expect(size.widthMm).toBe(85);
    expect(size.heightMm).toBe(50);
    expect(size.imgW).toBeCloseTo(85 * MM_TO_PT, 2);
    expect(size.imgH).toBeCloseTo(50 * MM_TO_PT, 2);
  });

  it('does not collide distinct contrast windows in the PNG cache due to precision rounding (P2)', async () => {
    const fonts = loadFonts();
    const ch800 = makeChannel('800', 400, 300, 'shacache12345678');
    const blot = makeBlot('b1', 400, 300, { '800': ch800 }, 70, 52.5);

    const lv1: LevelsSettings = { min: 1.0000001, max: 100.00001, gamma: 1.00001, invert: true, colormap: 'grayscale' };
    const lv2: LevelsSettings = { min: 1.0000002, max: 100.00002, gamma: 1.00002, invert: true, colormap: 'grayscale' };

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [
        makeStrip('S1', 'b1', '800', lv1),
        makeStrip('S2', 'b1', '800', lv2),
      ],
      lanes: [],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    };

    const renderedMaxes: number[] = [];
    await exportSupplementPdf(project, {
      fontBytes: fonts,
      renderBlotPng: async (_b, _ch, _r, _fh, _fv, lv) => {
        renderedMaxes.push(lv!.max);
        return { pngBytes: PNG_1X1, width: 1, height: 1 };
      },
    });
    expect(renderedMaxes).toEqual([100.00001, 100.00002]);
  });

  it('does not collide distinct small-magnitude contrast windows in the browser canvas cache (grayscale 191 vs 64)', () => {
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
      const ch = makeChannel('800', 2, 2, 'shabrowsercache1');
      ch.data.fill(0.000003);

      // Both min and max values previously rounded to '0.00000' under toFixed(5)
      const lv191: LevelsSettings = {
        min: 0,
        max: 0.000004,
        gamma: 1,
        invert: false,
        colormap: 'grayscale',
      };
      const lv64: LevelsSettings = {
        min: 0.0000025,
        max: 0.0000045,
        gamma: 1,
        invert: false,
        colormap: 'grayscale',
      };

      const c1 = renderRotatedBlotCanvas(ch, lv191, 0, false, false);
      const c2 = renderRotatedBlotCanvas(ch, lv64, 0, false, false);

      expect(c1).not.toBe(c2);
      expect(storedPixels.get(c1)?.[0]).toBe(191);
      expect(storedPixels.get(c2)?.[0]).toBe(64);
    } finally {
      clearRenderCache();
      (globalThis as unknown as { document: unknown }).document = origDocument;
      (globalThis as unknown as { ImageData: unknown }).ImageData = origImageData;
    }
  });

  it('does not collide multi-page TIFF channels sharing the same file sha256 in browser canvas or raw sampler caches', () => {
    clearRenderCache();
    clearRawSamplerCache();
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
      const sharedFileSha = 'multipage_tiff_shared_sha256_0001';
      const page0: RawChannelBuffer = {
        ...makeChannel('chemi', 4, 4, sharedFileSha),
        tiffPageIndex: 0,
      };
      page0.data.fill(20);
      const page1: RawChannelBuffer = {
        ...makeChannel('colorimetric', 4, 4, sharedFileSha),
        tiffPageIndex: 1,
      };
      page1.data.fill(200);

      // Provenance hash remains identical (the source multi-page TIFF container hash)
      expect(page0.sha256).toBe(page1.sha256);

      const sameLevels: LevelsSettings = {
        min: 0,
        max: 255,
        gamma: 1,
        invert: false,
        colormap: 'grayscale',
      };

      // 0 deg path (base: cache)
      const c0 = renderRotatedBlotCanvas(page0, sameLevels, 0, false, false);
      const c1 = renderRotatedBlotCanvas(page1, sameLevels, 0, false, false);
      expect(c0).not.toBe(c1);
      expect(storedPixels.get(c0)?.[0]).toBe(20);
      expect(storedPixels.get(c1)?.[0]).toBe(200);

      // Rotated path (rot: canvas cache + raw: sampler cache)
      const r0 = sampleRotatedRawBuffer(page0, 90, false, false);
      const r1 = sampleRotatedRawBuffer(page1, 90, false, false);
      expect(r0.data[0]).toBeCloseTo(20, 3);
      expect(r1.data[0]).toBeCloseTo(200, 3);

      const rc0 = renderRotatedBlotCanvas(page0, sameLevels, 90, false, false);
      const rc1 = renderRotatedBlotCanvas(page1, sameLevels, 90, false, false);
      expect(rc0).not.toBe(rc1);
      expect(storedPixels.get(rc0)?.[0]).toBe(20);
      expect(storedPixels.get(rc1)?.[0]).toBe(200);
    } finally {
      clearRenderCache();
      clearRawSamplerCache();
      (globalThis as unknown as { document: unknown }).document = origDocument;
      (globalThis as unknown as { ImageData: unknown }).ImageData = origImageData;
    }
  });
});

