import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  type BlotAsset,
  type LaneItem,
  type ProjectData,
  type RawChannelBuffer,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  createDefaultQuantificationSettings,
  makeQuantTargetKey,
} from '../../types/project';
import {
  exportAuditExcelBytes,
  generateExcelTemplateBytes,
  importExcelMetadataBytes,
} from '../excelMetadata';
import {
  type PlacedAnnotationLine,
  type PlacedAnnotationPolygon,
  type PlacedAnnotationText,
  computeFigureLayout,
} from '../figureLayout';
import type { FontBytesBundle } from '../fontLoader';
import { computeAutoLevels } from '../imageRenderer';
import {
  composeLaneDisplayLabel,
  composeLaneGroupLabel,
  computeRowSpans,
  createAnnotationRow,
  parseClipboardTableToAnnotationRows,
} from '../laneAnnotations';
import { parseLicorZipBytes } from '../licorParser';
import { exportLayeredVectorPdf } from '../pdfExporter';
import { exportProjectBundle, importProjectBundle } from '../projectBundle';
import { sha256Hex } from '../sha256';
import { computeProjectQuantification } from '../quantification';
import { exportLinkedSvg } from '../svgLinkedExporter';
import { encodeTiffFromRgba } from '../tiffEncoder';
import { buildSyntheticLicorZip } from './syntheticLicorFixture';

function loadNodeFonts(): FontBytesBundle {
  const dir = path.resolve(process.cwd(), 'public/fonts');
  return {
    regular: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Regular.ttf'))),
    bold: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Bold.ttf'))),
    italic: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Italic.ttf'))),
    boldItalic: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-BoldItalic.ttf'))),
  };
}

function makeTinyPng(width: number, height: number): Uint8Array {
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const raw = Buffer.alloc((width + 1) * height, 128);
  for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Uint8Array(
    Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
  );
}

function makeLanes(n: number, spacerIndices: number[] = []): LaneItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `l${i + 1}`,
    label: spacerIndices.includes(i) ? '' : `L${i + 1}`,
    isSpacer: spacerIndices.includes(i),
    color: '#000000',
    bold: false,
    italic: false,
  }));
}

function makeMockBlotAndProject(laneCount = 6): { blot: BlotAsset; project: ProjectData } {
  const width = 120;
  const height = 40;
  const data = new Float32Array(width * height);
  // Paint visible bands at each lane center
  for (let i = 0; i < laneCount; i++) {
    const cx = Math.round(((i + 0.5) / laneCount) * width);
    const amp = 100 + i * 25;
    for (let y = 14; y < 26; y++) {
      for (let x = Math.max(0, cx - 5); x < Math.min(width, cx + 5); x++) {
        data[y * width + x] = amp;
      }
    }
  }
  const ch: RawChannelBuffer = {
    channelName: '800',
    width,
    height,
    data,
    min: 0,
    max: 300,
    p01: 0,
    p15: 0,
    p50: 0,
    p99: 250,
    p996: 250,
    p999: 250,
    bitDepth: 16,
    sampleFormat: 1,
    sha256: 'abc',
    originalFileName: 'mock.tif',
    rawBytes: encodeTiffFromRgba(new Uint8Array(width * height * 4), width, height, 300),
  };
  const blot: BlotAsset = {
    id: 'b1',
    name: 'Mock Blot',
    sourceFileName: 'mock.tif',
    isPreview: false,
    width,
    height,
    channels: { '800': ch },
    acquisition: {},
  };
  const project: ProjectData = {
    schemaVersion: 1,
    blots: [blot],
    strips: [
      {
        id: 's1',
        name: 'TargetA',
        blotId: 'b1',
        channel: '800',
        displayMode: 'single',
        dualColorScheme: 'red-green',
        dualInvertBg: false,
        showReferenceOverlay: false,
        referenceOpacity: 0.45,
        referenceColor: 'red',
        levels: computeAutoLevels(ch),
        rotationDeg: 0,
        flipH: false,
        flipV: false,
        crop: { x: 0, y: 0, width, height },
        mwMarkers: [{ id: 'm1', kDa: 50, yPx: 20, visible: true }],
        visibleInFigure: true,
        xOffsetPt: 0,
        antibody: createDefaultAntibody('TargetA'),
      },
    ],
    lanes: makeLanes(laneCount),
    groups: [],
    annotationRows: [],
    figureSettings: {
      ...createDefaultFigureSettings(),
      stripWidthPt: 240,
      showMwHeaderKda: true,
    },
    metadata: createDefaultMetadata(),
  };
  return { blot, project };
}

describe('Nested lane annotations', () => {
  it('breaks child spans at parent boundaries and spacer lanes', () => {
    const lanes = makeLanes(6);
    const parent = computeRowSpans(['HeLa', 'HeLa', 'HeLa', 'HEK293', 'HEK293', 'HEK293'], lanes);
    expect(parent.spans).toEqual([
      { startIdx: 0, endIdx: 2, label: 'HeLa' },
      { startIdx: 3, endIdx: 5, label: 'HEK293' },
    ]);
    // Adjacent identical 'WT' across lane 2->3 MUST split because of parent boundary
    const child = computeRowSpans(['KO', 'WT', 'WT', 'WT', 'WT', 'KO'], lanes, parent.boundaries);
    expect(child.spans).toEqual([
      { startIdx: 0, endIdx: 0, label: 'KO' },
      { startIdx: 1, endIdx: 2, label: 'WT' },
      { startIdx: 3, endIdx: 4, label: 'WT' },
      { startIdx: 5, endIdx: 5, label: 'KO' },
    ]);

    // Spacer lane splits otherwise contiguous values
    const lanesWithSpacer = makeLanes(4, [2]);
    const spaced = computeRowSpans(['Drug', 'Drug', 'Drug', 'Drug'], lanesWithSpacer);
    expect(spaced.spans).toEqual([
      { startIdx: 0, endIdx: 1, label: 'Drug' },
      { startIdx: 3, endIdx: 3, label: 'Drug' },
    ]);
  });

  it('lays out multi-tier top and bottom annotation tables with row headers, brackets, wedges, and angled bottom labels', () => {
    const { blot, project } = makeMockBlotAndProject(6);
    const rows = [
      createAnnotationRow('group', 6, 'top', {
        rowLabel: 'VeryLongCellLineHeader',
        cells: ['HeLa', 'HeLa', 'HeLa', 'HEK293', 'HEK293', 'HEK293'],
        lineStyle: 'bracket',
        bold: true,
      }),
      createAnnotationRow('group', 6, 'top', {
        rowLabel: 'Clone',
        cells: ['WT', 'WT', 'KO', 'KO', 'WT', 'WT'],
        respectParentSpans: true,
      }),
      createAnnotationRow('binary', 6, 'top', {
        rowLabel: 'Drug A',
        cells: ['-', '+', '-', '+', '-', '+'],
        binaryStyle: 'plus-minus',
      }),
      createAnnotationRow('wedge', 6, 'top', {
        rowLabel: 'Dose',
        cells: ['', 'A', 'A', '', 'B', 'B'],
        wedgeDirection: 'asc',
        wedgeFill: 'filled',
        respectParentSpans: false,
      }),
      createAnnotationRow('divider', 6, 'top'),
      createAnnotationRow('text', 6, 'top', {
        rowLabel: 'Time (h)',
        cells: ['0', '1', '4', '0', '1', '4'],
        angleDeg: 0,
      }),
      // Bottom stack: inner row first, outer row last!
      createAnnotationRow('group', 6, 'bottom', {
        rowLabel: 'SubFraction',
        cells: ['Cyt', 'Cyt', 'Cyt', 'Cyt', 'Nuc', 'Nuc'],
        respectParentSpans: true,
      }),
      createAnnotationRow('group', 6, 'bottom', {
        rowLabel: 'FractionGrp',
        cells: ['G1', 'G1', 'G1', 'G2', 'G2', 'G2'],
        lineStyle: 'line',
      }),
      createAnnotationRow('text', 6, 'bottom', {
        rowLabel: 'Notes',
        cells: ['LongBottomLabelOne', 'B', 'C', 'D', 'E', 'F'],
        angleDeg: -45,
      }),
    ];

    const layout = computeFigureLayout(
      [blot],
      project.strips,
      project.lanes,
      [],
      project.figureSettings,
      rows
    );

    expect(layout.placedLanes).toHaveLength(0);
    expect(layout.placedGroups).toHaveLength(0);
    expect(layout.placedAnnotations.length).toBeGreaterThan(20);

    // Every text primitive must remain inside the artboard (no negative X/Y)
    const texts = layout.placedAnnotations.filter(
      (p): p is PlacedAnnotationText => p.kind === 'text'
    );
    expect(texts.every((t) => t.x >= 0 && t.y >= 0 && t.x <= layout.widthPt && t.y <= layout.heightPt)).toBe(true);

    // Top row header widened left margin cleanly
    expect(layout.stripsAreaX).toBeGreaterThan(100);

    // Top binary row emits true Unicode minus (−, U+2212)
    expect(texts.some((t) => t.text === '\u2212')).toBe(true);

    // Bottom inner 'Cyt' span MUST be split at G1|G2 boundary (lane 2 -> 3)
    const subRowId = rows[6].id;
    const cytTexts = texts.filter((t) => t.rowId === subRowId && t.text === 'Cyt');
    expect(cytTexts).toHaveLength(2);

    // Bottom angled text (-45°) uses anchor 'end' so it radiates down-and-left away from blot
    const botTextRowId = rows[8].id;
    const botAngled = texts.find((t) => t.rowId === botTextRowId && t.text === 'LongBottomLabelOne');
    expect(botAngled?.anchor).toBe('end');

    // Wedge emits exact 3-point ascending polygons
    const wedges = layout.placedAnnotations.filter(
      (p): p is PlacedAnnotationPolygon => p.kind === 'polygon'
    );
    expect(wedges).toHaveLength(2);
    expect(wedges[0].points).toHaveLength(3);
    // Ascending wedge: peak (third point) is at x2 (right side) and higher (smaller y) than base
    const [[x1, yBot1], [x2, yBot2], [xPeak, yTop]] = wedges[0].points;
    expect(yBot1).toBeCloseTo(yBot2);
    expect(xPeak).toBeCloseTo(x2);
    expect(x2).toBeGreaterThan(x1);
    expect(yTop).toBeLessThan(yBot1);

    // Top bracket emits 1 horizontal + 2 vertical ticks per span (2 spans -> 6 lines)
    const topBracketLines = layout.placedAnnotations.filter(
      (p): p is PlacedAnnotationLine => p.kind === 'line' && p.rowId === rows[0].id
    );
    expect(topBracketLines).toHaveLength(6);
  });

  it('exports linked SVG and layered vector PDF with Unicode symbols, rotated bottom labels, and wedges', async () => {
    const fonts = loadNodeFonts();
    const zipBytes = await buildSyntheticLicorZip();
    const blots = await parseLicorZipBytes(zipBytes, 'synthetic.zip');
    const scan = blots.find((b) => !b.isPreview)!;

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [scan],
      strips: [
        {
          id: 's1',
          name: 'pERK',
          blotId: scan.id,
          channel: '800',
          displayMode: 'single',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: computeAutoLevels(scan.channels['800']),
          rotationDeg: 0,
          flipH: false,
          flipV: false,
          crop: { x: 20, y: 20, width: 100, height: 28 },
          mwMarkers: [],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: createDefaultAntibody('pERK'),
        },
      ],
      lanes: makeLanes(4),
      groups: [],
      annotationRows: [
        createAnnotationRow('group', 4, 'top', {
          rowLabel: 'Line',
          cells: ['HeLa', 'HeLa', 'HEK', 'HEK'],
          lineStyle: 'bracket',
          bold: true,
        }),
        createAnnotationRow('binary', 4, 'top', {
          rowLabel: 'Drug',
          cells: ['-', '+', '-', '+'],
          binaryStyle: 'plus-minus',
        }),
        createAnnotationRow('binary', 4, 'top', {
          rowLabel: 'Stim',
          cells: ['0', '1', '0', '1'],
          binaryStyle: 'dots',
        }),
        createAnnotationRow('wedge', 4, 'top', {
          rowLabel: 'Dose',
          cells: ['', 'D', 'D', 'D'],
          wedgeDirection: 'desc',
          wedgeFill: 'outline',
        }),
        createAnnotationRow('text', 4, 'bottom', {
          rowLabel: 'Frac',
          cells: ['WCE', 'Cyt', 'Nuc', 'Mem'],
          angleDeg: -45,
        }),
      ],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    };

    const svg = exportLinkedSvg(project, { s1: '../strips/01_pERK_full.tif' });
    expect(svg).toContain('<g id="lane_annotations">');
    expect(svg).toContain('<polygon');
    expect(svg).toContain('<line');
    expect(svg).toContain('\u2212'); // Unicode minus
    expect(svg).toContain('\u25CF'); // filled dot
    expect(svg).toContain('\u25CB'); // hollow dot

    const pdfBytes = await exportLayeredVectorPdf(project, {
      fontBytes: fonts,
      renderStripPng: async () => ({
        pngBytes: makeTinyPng(100, 28),
        width: 100,
        height: 28,
      }),
    });
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii')).toBe('%PDF-');
    expect(pdfBytes.byteLength).toBeGreaterThan(2000);
  });

  it('parses normal and transposed Excel TSV pastes and auto-classifies rows', () => {
    const tsv = [
      'Cell Line\tHeLa\tHeLa\tHEK293\tHEK293',
      'Drug A\t-\t+\t-\t+',
      'Time (h)\t0\t4\t8\t24',
    ].join('\n');

    const parsed = parseClipboardTableToAnnotationRows(tsv, {
      hasRowHeaders: 'auto',
      expectedLaneCount: 4,
      dock: 'top',
    });
    expect(parsed.usedRowHeaders).toBe(true);
    expect(parsed.laneCount).toBe(4);
    expect(parsed.rows.map((r) => r.type)).toEqual(['group', 'binary', 'text']);
    expect(parsed.rows[0].rowLabel).toBe('Cell Line');
    expect(parsed.rows[1].cells).toEqual(['-', '+', '-', '+']);

    const transposedTsv = [
      'Cell Line\tDrug A\tTime (h)',
      'HeLa\t-\t0',
      'HeLa\t+\t4',
      'HEK293\t-\t8',
      'HEK293\t+\t24',
    ].join('\n');
    const tp = parseClipboardTableToAnnotationRows(transposedTsv, {
      transpose: true,
      hasRowHeaders: true,
      dock: 'bottom',
    });
    expect(tp.rows).toHaveLength(3);
    expect(tp.laneCount).toBe(4);
    expect(tp.rows[0].dock).toBe('bottom');
    expect(tp.rows.map((r) => r.type)).toEqual(['group', 'binary', 'text']);
  });

  it('round-trips annotationRows through .bwz.zip bundle and Excel Lane_Table sheet', async () => {
    const { project } = makeMockBlotAndProject(4);
    project.annotationRows = [
      createAnnotationRow('group', 4, 'top', {
        rowLabel: 'Cell',
        cells: ['HeLa', 'HeLa', 'HEK', 'HEK'],
        lineStyle: 'bracket',
        bold: true,
      }),
      createAnnotationRow('binary', 4, 'top', {
        rowLabel: 'Drug',
        cells: ['-', '+', '-', '+'],
        binaryStyle: 'dots',
      }),
      createAnnotationRow('group', 4, 'bottom', {
        rowLabel: 'Fraction',
        cells: ['Cyt', 'Cyt', 'Nuc', 'Nuc'],
      }),
    ];

    // Excel template + audit round-trip
    const tplBytes = generateExcelTemplateBytes(project);
    const tplWb = XLSX.read(tplBytes, { type: 'array' });
    expect(tplWb.SheetNames).toContain('Lane_Table');
    const importedTpl = importExcelMetadataBytes(tplBytes);
    expect(importedTpl.annotationRows).toHaveLength(3);
    expect(importedTpl.annotationRows![0].lineStyle).toBe('bracket');
    expect(importedTpl.annotationRows![1].binaryStyle).toBe('dots');
    expect(importedTpl.annotationRows![2].dock).toBe('bottom');
    expect(importedTpl.annotationRows![2].cells).toEqual(['Cyt', 'Cyt', 'Nuc', 'Nuc']);

    const auditBytes = exportAuditExcelBytes(project);
    const auditWb = XLSX.read(auditBytes, { type: 'array' });
    expect(auditWb.SheetNames).toContain('Lane_Table');

    // .bwz.zip bundle round-trip
    for (const ch of Object.values(project.blots[0].channels)) {
      ch.sha256 = await sha256Hex(ch.rawBytes);
    }
    const zipBytes = await exportProjectBundle(project);
    const restored = await importProjectBundle(zipBytes);
    expect(restored.annotationRows).toHaveLength(3);
    expect(restored.annotationRows![0].cells).toEqual(['HeLa', 'HeLa', 'HEK', 'HEK']);
    expect(restored.annotationRows![2].dock).toBe('bottom');
  });

  it('derives quantification lane labels and group summaries from annotationRows', () => {
    const { project } = makeMockBlotAndProject(4);
    project.annotationRows = [
      createAnnotationRow('group', 4, 'top', {
        rowLabel: 'Cell',
        cells: ['HeLa', 'HeLa', 'HEK', 'HEK'],
      }),
      createAnnotationRow('binary', 4, 'top', {
        rowLabel: 'Drug',
        cells: ['-', '+', '-', '+'],
      }),
      createAnnotationRow('group', 4, 'bottom', {
        rowLabel: 'Frac',
        cells: ['WCE', 'WCE', 'Cyt', 'Cyt'],
      }),
    ];
    project.quantification = {
      ...createDefaultQuantificationSettings(),
      normalizationMode: 'none',
      perTarget: {
        [makeQuantTargetKey('s1', '800')]: {
          enabled: true,
          bandYPx: 12,
          bandHeightPx: 16,
          laneOverrides: {},
        },
      },
    };

    expect(composeLaneDisplayLabel(0, project.lanes, project.annotationRows)).toBe(
      'HeLa · \u2212Drug · WCE'
    );
    expect(composeLaneDisplayLabel(1, project.lanes, project.annotationRows)).toBe(
      'HeLa · +Drug · WCE'
    );
    expect(composeLaneGroupLabel(3, project.groups, project.annotationRows)).toBe('HEK / Cyt');

    const qRes = computeProjectQuantification(project);
    expect(qRes.targets).toHaveLength(1);
    expect(qRes.targets[0].rows[1].laneLabel).toBe('HeLa · +Drug · WCE');
    expect(qRes.targets[0].rows[2].groupLabel).toBe('HEK / Cyt');
    expect(qRes.targets[0].groupSummaries.map((s) => s.groupLabel)).toEqual([
      'HeLa / WCE',
      'HEK / Cyt',
    ]);
  });
});
