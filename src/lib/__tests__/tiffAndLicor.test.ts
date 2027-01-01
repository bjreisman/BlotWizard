import fs from 'node:fs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseLicorAcqText, parseLicorZipBytes, parseStandaloneTiffBytes } from '../licorParser';
import { decodeTiff } from '../tiffDecoder';
import { encodeTiffFromRgba } from '../tiffEncoder';
import { buildSyntheticLicorZip, encodeTiledFloat16Tiff } from './syntheticLicorFixture';

const BENCHMARK_ZIP = process.env.BLOTWIZARD_BENCHMARK_ZIP;

describe('LI-COR parser & TIFF decoder', () => {
  it('converts 0-indexed LI-COR Java month to ISO date', () => {
    const sample = [
      'TimeStamp=2026, 9, 20, 9, 59, 34, 327',
      'AcqResolution=169um',
      'Quality=low',
      'InstrumentModel=Odyssey CLx',
      'InstrumentName=CLX-TEST',
      'ChannelNames=700, 800',
      '700_ChannelSettings=504, 19962, 23641, 0, 255, 0, 0',
      '800_ChannelSettings=504, 15534, 16533, 0, 0, 255, 0',
      'Remarks=DEMO-001',
    ].join('\n');

    const parsed = parseLicorAcqText(sample);
    expect(parsed.isPreview).toBe(false);
    expect(parsed.acquisition.timestamp).toBe('2026-10-20 09:59:34');
    expect(parsed.acquisition.instrumentName).toBe('CLX-TEST');
    expect(parsed.channelDefaultLevels['700'].min).toBeCloseTo(23.90625, 4);
    expect(parsed.channelDefaultLevels['700'].max).toBeCloseTo(278.25, 4);
  });

  it('decodes synthetic multi-tile IEEE float16 LI-COR zip archive', async () => {
    const zipBytes = await buildSyntheticLicorZip();
    const blots = await parseLicorZipBytes(zipBytes, 'synthetic_blots.zip');

    expect(blots).toHaveLength(2);
    const previews = blots.filter((b) => b.isPreview);
    const fullScans = blots.filter((b) => !b.isPreview);
    expect(previews).toHaveLength(1);
    expect(fullScans).toHaveLength(1);

    const scan = fullScans[0];
    expect(scan.width).toBe(160);
    expect(scan.height).toBe(96);
    expect(scan.channels['700'].data.every((v) => Number.isFinite(v))).toBe(true);
    expect(scan.channels['800'].data.every((v) => Number.isFinite(v))).toBe(true);
    expect(scan.channels['700'].sha256).toHaveLength(64);
    expect(scan.channels['800'].max).toBeGreaterThan(scan.channels['800'].p50);
    expect(scan.acquisition.timestamp).toMatch(/^2026-10-20/);
    expect(scan.acquisition.remarks).toBe('SYNTH-001-DemoBlot');
  });

  it('decodes standalone 8-bit RGB TIFF with resolution metadata', async () => {
    const w = 32;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 240;
      rgba[i * 4 + 1] = 240;
      rgba[i * 4 + 2] = 240;
      rgba[i * 4 + 3] = 255;
    }
    const bytes = encodeTiffFromRgba(rgba, w, h, 600);
    const blot = await parseStandaloneTiffBytes(bytes, 'demo-blot.tif');
    expect(blot.width).toBe(w);
    expect(blot.height).toBe(h);
    expect(blot.acquisition.resolution).toBe('600 dpi');
  });

  it('keeps multiple acquisitions in the same ZIP directory strictly separated by stem and ignores macOS junk', async () => {
    const zip = new JSZip();
    const a700 = new Float32Array(16 * 16).fill(10);
    const a800 = new Float32Array(16 * 16).fill(20);
    const b700 = new Float32Array(16 * 16).fill(100);

    zip.file('shared/ScanA_700.TIF', encodeTiledFloat16Tiff(a700, 16, 16, 16, 16));
    zip.file('shared/ScanA_800.TIF', encodeTiledFloat16Tiff(a800, 16, 16, 16, 16));
    zip.file('shared/ScanA_acq.txt', 'Remarks=ScanA\nAcqResolution=169um\nQuality=low\nChannelNames=700,800\n');
    zip.file('shared/ScanB_700.TIF', encodeTiledFloat16Tiff(b700, 16, 16, 16, 16));
    zip.file('shared/ScanB_acq.txt', 'Remarks=ScanB\nAcqResolution=84um\nQuality=medium\nChannelNames=700\n');
    // macOS AppleDouble junk must be ignored
    zip.file('__MACOSX/shared/._ScanA_700.TIF', new Uint8Array([0, 5, 22, 7]));
    zip.file('shared/._ScanB_acq.txt', 'junk');

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const blots = await parseLicorZipBytes(bytes, 'multi.zip');

    expect(blots).toHaveLength(2);
    const scanA = blots.find((b) => b.acquisition.remarks === 'ScanA')!;
    const scanB = blots.find((b) => b.acquisition.remarks === 'ScanB')!;
    expect(scanA).toBeTruthy();
    expect(scanB).toBeTruthy();
    expect(Object.keys(scanA.channels).sort()).toEqual(['700', '800']);
    expect(scanA.channels['700'].data[0]).toBeCloseTo(10, 2);
    expect(scanA.channels['800'].data[0]).toBeCloseTo(20, 2);
    expect(Object.keys(scanB.channels)).toEqual(['700']);
    expect(scanB.channels['700'].data[0]).toBeCloseTo(100, 2);
    expect(scanB.acquisition.resolution).toBe('84um');
  });

  it('rejects duplicate channels, orphan metadata mismatches, and mismatched channel dimensions', async () => {
    // Duplicate channel (case-insensitive)
    const dupZip = new JSZip();
    const img = encodeTiledFloat16Tiff(new Float32Array(16 * 16).fill(5), 16, 16, 16, 16);
    dupZip.file('dir/ScanA_700.tif', img);
    dupZip.file('dir/ScanA_700.TIF', img);
    await expect(
      parseLicorZipBytes(await dupZip.generateAsync({ type: 'uint8array' }), 'dup.zip')
    ).rejects.toThrow(/duplicate/i);

    // Mismatched dimensions within one scan
    const dimZip = new JSZip();
    dimZip.file('dir/ScanA_700.tif', encodeTiledFloat16Tiff(new Float32Array(16 * 16).fill(5), 16, 16, 16, 16));
    dimZip.file('dir/ScanA_800.tif', encodeTiledFloat16Tiff(new Float32Array(32 * 16).fill(5), 32, 16, 16, 16));
    await expect(
      parseLicorZipBytes(await dimZip.generateAsync({ type: 'uint8array' }), 'dim.zip')
    ).rejects.toThrow(/mismatched channel dimensions/i);

    // Orphan _acq.txt in same folder as un-matched TIFF stem
    const orphanZip = new JSZip();
    orphanZip.file('dir/ScanA_700.tif', img);
    orphanZip.file('dir/ScanB_acq.txt', 'Remarks=ScanB\n');
    await expect(
      parseLicorZipBytes(await orphanZip.generateAsync({ type: 'uint8array' }), 'orphan.zip')
    ).rejects.toThrow(/does not match/i);
  });

  it('rejects truncated tiled float16, stripped, IFD, and PackBits TIFF files instead of filling zeros', () => {
    // Truncated tiled float16 TIFF missing half its pixel data
    const tiled = encodeTiledFloat16Tiff(new Float32Array(64 * 64).fill(42), 64, 64, 64, 64);
    const halfTiled = tiled.subarray(0, Math.floor(tiled.byteLength / 2));
    expect(() => decodeTiff(halfTiled)).toThrow(/out of bounds|truncated/i);

    // Truncated stripped 8-bit TIFF
    const rgba = new Uint8ClampedArray(32 * 16 * 4).fill(180);
    const stripped = encodeTiffFromRgba(rgba, 32, 16, 300);
    expect(() => decodeTiff(stripped.subarray(0, stripped.byteLength - 10))).toThrow(
      /out of bounds|truncated/i
    );

    // Truncated IFD table
    expect(() => decodeTiff(tiled.subarray(0, 20))).toThrow(/truncated IFD/i);

    // Missing tile offset count mismatch (mutate TileOffsets count from 1 to 2? Construct 2-tile TIFF and truncate count)
    const twoTile = encodeTiledFloat16Tiff(new Float32Array(160 * 32).fill(12), 160, 32, 128, 32);
    const tampered = new Uint8Array(twoTile);
    const tv = new DataView(tampered.buffer);
    const ifdOff = tv.getUint32(4, true);
    const numEntries = tv.getUint16(ifdOff, true);
    for (let i = 0; i < numEntries; i++) {
      const eOff = ifdOff + 2 + i * 12;
      if (tv.getUint16(eOff, true) === 324) {
        // Reduce TileOffsets count from 2 to 1
        tv.setUint32(eOff + 4, 1, true);
      }
    }
    expect(() => decodeTiff(tampered)).toThrow(/expected 2 tile offsets\/counts/i);

    // Truncated PackBits strip (compression=32773, 4x4 8-bit gray = 16 bytes expected)
    const pb = new Uint8Array(8 + 2 + 8 * 12 + 4 + 2);
    const pv = new DataView(pb.buffer);
    pb[0] = 0x49;
    pb[1] = 0x49;
    pv.setUint16(2, 42, true);
    pv.setUint32(4, 8, true);
    pv.setUint16(8, 8, true);
    let p = 10;
    const writeTag = (id: number, type: number, count: number, val: number) => {
      pv.setUint16(p, id, true);
      pv.setUint16(p + 2, type, true);
      pv.setUint32(p + 4, count, true);
      if (type === 3 && count === 1) pv.setUint16(p + 8, val, true);
      else pv.setUint32(p + 8, val, true);
      p += 12;
    };
    const dataOff = 8 + 2 + 8 * 12 + 4;
    writeTag(256, 4, 1, 4); // width
    writeTag(257, 4, 1, 4); // height
    writeTag(258, 3, 1, 8); // bits
    writeTag(259, 3, 1, 32773); // PackBits
    writeTag(273, 4, 1, dataOff); // StripOffsets
    writeTag(277, 3, 1, 1); // SamplesPerPixel
    writeTag(278, 4, 1, 4); // RowsPerStrip
    writeTag(279, 4, 1, 2); // StripByteCounts (only 2 bytes for 16 expected bytes)
    pb[dataOff] = 0x05; // literal run of 6 bytes, but only 1 byte follows
    pb[dataOff + 1] = 0xaa;
    expect(() => decodeTiff(pb)).toThrow(/PackBits/i);
  });

  it.skipIf(!BENCHMARK_ZIP || !fs.existsSync(BENCHMARK_ZIP))(
    'optionally decodes external BLOTWIZARD_BENCHMARK_ZIP dataset',
    async () => {
      const bytes = new Uint8Array(fs.readFileSync(BENCHMARK_ZIP!));
      const blots = await parseLicorZipBytes(bytes, 'benchmark.zip');
      expect(blots.length).toBeGreaterThan(0);
    }
  );
});
