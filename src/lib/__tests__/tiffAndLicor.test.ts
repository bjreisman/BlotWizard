import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLicorAcqText, parseLicorZipBytes, parseStandaloneTiffBytes } from '../licorParser';
import { encodeTiffFromRgba } from '../tiffEncoder';
import { buildSyntheticLicorZip } from './syntheticLicorFixture';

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

  it.skipIf(!BENCHMARK_ZIP || !fs.existsSync(BENCHMARK_ZIP))(
    'optionally decodes external BLOTWIZARD_BENCHMARK_ZIP dataset',
    async () => {
      const bytes = new Uint8Array(fs.readFileSync(BENCHMARK_ZIP!));
      const blots = await parseLicorZipBytes(bytes, 'benchmark.zip');
      expect(blots.length).toBeGreaterThan(0);
    }
  );
});
