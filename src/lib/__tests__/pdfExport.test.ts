import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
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
import type { FontBytesBundle } from '../fontLoader';
import { computeAutoLevels } from '../imageRenderer';
import { parseLicorZipBytes } from '../licorParser';
import { exportLayeredVectorPdf } from '../pdfExporter';
import {
  projectCropCornersToView,
  rawToRotatedPoint,
  rotatedToRawPoint,
  sampleRotatedRawBuffer,
} from '../rawSampler';
import { exportSupplementPdf } from '../supplementPdfExporter';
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

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeChannelToGrayPng(ch: RawChannelBuffer, levels: LevelsSettings): Uint8Array {
  const { width, height, data } = ch;
  const raw = Buffer.alloc((width + 1) * height);
  const lo = levels.min;
  const invRange = 1 / Math.max(1e-6, levels.max - lo);
  const invGamma = 1 / Math.max(0.1, levels.gamma || 1);

  for (let y = 0; y < height; y++) {
    const rowOff = y * (width + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < width; x++) {
      let t = (data[y * width + x] - lo) * invRange;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      if (levels.gamma !== 1) t = Math.pow(t, invGamma);
      if (levels.invert) t = 1 - t;
      raw[rowOff + 1 + x] = Math.round(t * 255);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Uint8Array(
    Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', Buffer.alloc(0))])
  );
}

describe('Layered Vector PDF & Journal Supplement PDF export', () => {
  it('exports vector-clipped PDF with Unicode labels and Source-Data Supplement PDF', async () => {
    const fonts = loadNodeFonts();
    const zipBytes = await buildSyntheticLicorZip();
    const blots = await parseLicorZipBytes(zipBytes, 'synthetic_blots.zip');
    const scan = blots.find((b) => !b.isPreview)!;

    const renderFull = async (blot: BlotAsset, chName: string, levels: LevelsSettings) => {
      const ch = blot.channels[chName];
      return { pngBytes: encodeChannelToGrayPng(ch, levels), width: ch.width, height: ch.height };
    };

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [scan],
      strips: [
        {
          id: 's_target',
          name: 'pAMPK',
          blotId: scan.id,
          channel: '800',
          displayMode: 'single',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          referenceChannel: '700',
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: computeAutoLevels(scan.channels['800']),
          rotationDeg: 0,
          flipH: false,
          flipV: false,
          crop: { x: 24, y: 20, width: 112, height: 28 },
          mwMarkers: [{ id: 'mw_75', kDa: 75, yPx: 34, visible: true, sourceChannel: '700' }],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: {
            ...createDefaultAntibody('pAMPK (T172)'),
            primaryVendor: 'CST',
            primaryCatalog: '#2535',
            primaryHost: 'Rabbit',
            secondaryAb: 'IRDye 800CW anti-Rb',
          },
        },
        {
          id: 's_loading',
          name: 'β-Tubulin',
          blotId: scan.id,
          channel: '700',
          displayMode: 'single',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          referenceChannel: '800',
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'green',
          levels: computeAutoLevels(scan.channels['700']),
          rotationDeg: 0,
          flipH: false,
          flipV: false,
          crop: { x: 24, y: 42, width: 112, height: 28 },
          mwMarkers: [{ id: 'mw_50', kDa: 50, yPx: 56, visible: true, sourceChannel: '700' }],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: {
            ...createDefaultAntibody('β-Tubulin'),
            primaryVendor: 'CST',
            primaryCatalog: '#2128',
            primaryHost: 'Rabbit',
            secondaryAb: 'IRDye 680RD anti-Rb',
          },
        },
      ],
      lanes: [
        { id: 'l1', label: 'Vehicle', isSpacer: false, color: '#000000', bold: false, italic: false },
        { id: 'l2', label: 'Drug A - 1 μM', isSpacer: false, color: '#dc2626', bold: false, italic: true },
        { id: 'l3', label: 'Drug B - 2.5 μM', isSpacer: false, color: '#000000', bold: true, italic: false },
      ],
      groups: [
        { id: 'g1', label: 'Treatment', position: 'top', tier: 0, startLaneIdx: 1, endLaneIdx: 2, color: '#000000', bold: false, showLine: true },
        { id: 'g2', label: 'Cell Line A', position: 'bottom', tier: 0, startLaneIdx: 0, endLaneIdx: 2, color: '#000000', bold: false, showLine: true },
      ],
      figureSettings: {
        ...createDefaultFigureSettings(),
        stripWidthPt: 160,
        stripGapPt: 8,
        laneLabelAngleDeg: -45,
        footerText: 'Cell Line A\n30 min',
      },
      metadata: {
        ...createDefaultMetadata(),
        title: 'Synthetic Demo Western Blot',
        notebookId: 'NB-001',
        date: '2026-10-20',
        researcher: 'Demo User',
        notesMarkdown: 'Probed on 800 nm (target) and 700 nm (loading control + ladder).',
      },
    };

    const layeredPdf = await exportLayeredVectorPdf(project, {
      fontBytes: fonts,
      renderStripPng: async (st) => renderFull(scan, st.channel, st.levels),
    });
    expect(Buffer.from(layeredPdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');

    // Verify true PDF clipping mask operators (re W n) exist in decompressed content stream
    const pdfStr = Buffer.from(layeredPdf).toString('latin1');
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let foundClipOp = false;
    let m: RegExpExecArray | null;
    while ((m = streamRegex.exec(pdfStr)) !== null) {
      try {
        const inflated = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
        if (/\bre\s+W\s+n\b/.test(inflated)) {
          foundClipOp = true;
          break;
        }
      } catch {
        // non-deflated or image stream
      }
    }
    expect(foundClipOp).toBe(true);

    const suppPdf = await exportSupplementPdf(project, {
      fontBytes: fonts,
      renderBlotPng: async (blot, ch) => renderFull(blot, ch, computeAutoLevels(blot.channels[ch])),
    });
    expect(Buffer.from(suppPdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');
    expect(suppPdf.byteLength).toBeGreaterThan(10_000);
  });

  it('round-trips rotated/flipped coordinates and maps rotated crop centers onto exact raw pixels', () => {
    const srcW = 120;
    const srcH = 90;
    const cases = [
      { rotationDeg: 2.0, flipH: false, flipV: false },
      { rotationDeg: -13.5, flipH: true, flipV: false },
      { rotationDeg: 90, flipH: false, flipV: true },
      { rotationDeg: 180, flipH: true, flipV: true },
    ];
    for (const t of cases) {
      const fwd = rawToRotatedPoint(97.25, 31.75, srcW, srcH, t.rotationDeg, t.flipH, t.flipV);
      const back = rotatedToRawPoint(fwd.x, fwd.y, srcW, srcH, t.rotationDeg, t.flipH, t.flipV);
      expect(back.x).toBeCloseTo(97.25, 6);
      expect(back.y).toBeCloseTo(31.75, 6);
    }

    // Verify directly against sampleRotatedRawBuffer using a single bright marker pixel
    const data = new Float32Array(srcW * srcH);
    const markerX = 95;
    const markerY = 28;
    data[markerY * srcW + markerX] = 1000;
    const ch: RawChannelBuffer = {
      channelName: '800',
      width: srcW,
      height: srcH,
      data,
      min: 0,
      max: 1000,
      p01: 0,
      p15: 0,
      p50: 0,
      p99: 0,
      p996: 0,
      p999: 0,
      bitDepth: 16,
      sampleFormat: 3,
      sha256: 'marker_test_sha',
      originalFileName: 'marker.tif',
      rawBytes: new Uint8Array(),
    };
    const tf = { rotationDeg: 2.0, flipH: false, flipV: false };
    const rotated = sampleRotatedRawBuffer(ch, tf.rotationDeg, tf.flipH, tf.flipV);
    let peakIdx = -1;
    let peakVal = -Infinity;
    for (let i = 0; i < rotated.data.length; i++) {
      const v = rotated.data[i];
      if (Number.isFinite(v) && v > peakVal) {
        peakVal = v;
        peakIdx = i;
      }
    }
    expect(peakIdx).toBeGreaterThanOrEqual(0);
    const peakX = (peakIdx % rotated.width) + 0.5;
    const peakY = Math.floor(peakIdx / rotated.width) + 0.5;

    const corners = projectCropCornersToView(
      { x: peakX - 10, y: peakY - 6, width: 20, height: 12 },
      srcW,
      srcH,
      tf
    );
    const centerX = (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4;
    const centerY = (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4;
    expect(Math.abs(centerX - (markerX + 0.5))).toBeLessThan(0.75);
    expect(Math.abs(centerY - (markerY + 0.5))).toBeLessThan(0.75);
  });

  it('renders unrotated source blot at 0 deg and draws dashed outlines for strips with distinct rotations', async () => {
    const fonts = loadNodeFonts();
    const zipBytes = await buildSyntheticLicorZip();
    const assets = await parseLicorZipBytes(zipBytes, 'mixed_rot.zip');
    const blot = assets.find((b) => !b.isPreview)!;
    const ch800 = blot.channels['800'];
    const lv = computeAutoLevels(ch800);

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [
        {
          id: 's1',
          name: 'pAMPK',
          blotId: blot.id,
          channel: '800',
          displayMode: 'single',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: lv,
          rotationDeg: 1.0,
          flipH: false,
          flipV: false,
          crop: { x: 10, y: 12, width: 40, height: 20 },
          mwMarkers: [],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: createDefaultAntibody('pAMPK'),
        },
        {
          id: 's2',
          name: 'AMPK',
          blotId: blot.id,
          channel: '800',
          displayMode: 'single',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: lv,
          rotationDeg: 2.0,
          flipH: false,
          flipV: false,
          crop: { x: 55, y: 14, width: 40, height: 20 },
          mwMarkers: [],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: createDefaultAntibody('AMPK'),
        },
      ],
      lanes: [
        { id: 'l1', label: 'Ctrl', isSpacer: false, color: '#000', bold: false, italic: false },
        { id: 'l2', label: 'Tx', isSpacer: false, color: '#000', bold: false, italic: false },
      ],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: { ...createDefaultMetadata(), title: 'Mixed Rotation Audit' },
    };

    const calls: { rot: number; flipH: boolean; flipV: boolean }[] = [];
    const suppPdf = await exportSupplementPdf(project, {
      fontBytes: fonts,
      renderBlotPng: async (b, ch, rot, flipH, flipV) => {
        calls.push({ rot, flipH, flipV });
        const chan = b.channels[ch];
        return {
          pngBytes: encodeChannelToGrayPng(chan, computeAutoLevels(chan)),
          width: chan.width,
          height: chan.height,
        };
      },
    });

    expect(calls.length).toBe(1);
    expect(calls[0]).toEqual({ rot: 0, flipH: false, flipV: false });

    const pdfStr = Buffer.from(suppPdf).toString('latin1');
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let foundDash = false;
    let m: RegExpExecArray | null;
    while ((m = streamRegex.exec(pdfStr)) !== null) {
      try {
        const inflated = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
        if (/\[\s*5\s+3\s*\]\s*0\s+d/.test(inflated)) {
          foundDash = true;
          break;
        }
      } catch {
        // non-deflated or image stream
      }
    }
    expect(foundDash).toBe(true);
  });
});
