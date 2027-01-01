import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  type ProjectData,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
} from '../../types/project';
import { computeAutoLevels } from '../imageRenderer';
import { parseLicorZipBytes } from '../licorParser';
import { exportProjectBundle, importProjectBundle } from '../projectBundle';
import { sha256Hex } from '../sha256';
import { encodeTiffFromRgba } from '../tiffEncoder';
import { buildSyntheticLicorZip } from './syntheticLicorFixture';

describe('projectBundle (.bwz.zip)', () => {
  it('round-trips raw data, strips, layout, and metadata', async () => {
    const zipBytes = await buildSyntheticLicorZip();
    const blots = await parseLicorZipBytes(zipBytes, 'synthetic_blots.zip');
    const scan = blots.find((b) => !b.isPreview)!;

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [scan],
      strips: [
        {
          id: 'strip_target',
          name: 'Target',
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
          rotationDeg: -0.5,
          flipH: false,
          flipV: false,
          crop: { x: 20, y: 20, width: 120, height: 30 },
          mwMarkers: [{ id: 'mw1', kDa: 37, yPx: 34, visible: true, sourceChannel: '700' }],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: {
            ...createDefaultAntibody('Target'),
            primaryVendor: 'Example Vendor',
            primaryCatalog: 'AB-1234',
          },
        },
      ],
      lanes: [{ id: 'l1', label: 'c01', isSpacer: false, color: '#000000', bold: false, italic: false }],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: { ...createDefaultMetadata(), notebookId: 'NB-001', title: 'Demo Blot' },
    };

    const bundle = await exportProjectBundle(project);
    const restored = await importProjectBundle(bundle);

    expect(restored.schemaVersion).toBe(1);
    expect(restored.metadata.notebookId).toBe('NB-001');
    expect(restored.blots).toHaveLength(1);
    expect(restored.blots[0].channels['800'].data.length).toBe(scan.channels['800'].data.length);
    expect(restored.blots[0].channels['800'].sha256).toBe(scan.channels['800'].sha256);
    expect(restored.strips[0].antibody.primaryCatalog).toBe('AB-1234');
    expect(restored.strips[0].mwMarkers[0].kDa).toBe(37);
  });

  it('rejects tampered raw TIFF SHA-256 mismatch and recomputes fresh pixel statistics on reopen', async () => {
    const w = 16;
    const h = 16;
    const origRgba = new Uint8ClampedArray(w * h * 4).fill(200);
    const origBytes = encodeTiffFromRgba(origRgba, w, h, 300);
    const origHash = await sha256Hex(origBytes);
    const origProject: ProjectData = {
      schemaVersion: 1,
      blots: [
        {
          id: 'b1',
          name: 'Blot1',
          sourceFileName: 'b1.tif',
          isPreview: false,
          width: w,
          height: h,
          acquisition: {},
          channels: {
            '800': {
              channelName: '800',
              width: w,
              height: h,
              data: new Float32Array(w * h).fill(200),
              min: 200,
              max: 200,
              p01: 200,
              p15: 200,
              p50: 200,
              p99: 200,
              p996: 200,
              p999: 200,
              bitDepth: 8,
              sampleFormat: 1,
              sha256: origHash,
              originalFileName: 'b1.tif',
              rawBytes: origBytes,
            },
          },
        },
      ],
      strips: [],
      lanes: [{ id: 'l1', label: 'A', isSpacer: false, color: '#000000', bold: false, italic: false }],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    };

    const bundleBytes = await exportProjectBundle(origProject);

    // Replace TIFF inside copy without updating checksum -> must throw SHA-256 mismatch
    const replacementRgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      replacementRgba[i * 4] = 42;
      replacementRgba[i * 4 + 1] = 42;
      replacementRgba[i * 4 + 2] = 42;
      replacementRgba[i * 4 + 3] = 255;
    }
    const replacementBytes = encodeTiffFromRgba(replacementRgba, w, h, 300);
    const tamperedZip = await JSZip.loadAsync(bundleBytes);
    const rawEntryName = Object.keys(tamperedZip.files).find((k) => k.endsWith('.tif'))!;
    tamperedZip.file(rawEntryName, replacementBytes);
    await expect(
      importProjectBundle(await tamperedZip.generateAsync({ type: 'uint8array' }))
    ).rejects.toThrow(/SHA-256 mismatch/i);

    // Update SHA-256 in project.json but leave stale max=200 -> reopen must recompute max=42 from pixels
    const staleStatsZip = await JSZip.loadAsync(bundleBytes);
    staleStatsZip.file(rawEntryName, replacementBytes);
    const pj = JSON.parse(await staleStatsZip.file('project.json')!.async('string'));
    pj.blots[0].channels['800'].sha256 = await sha256Hex(replacementBytes);
    pj.blots[0].channels['800'].max = 9999;
    staleStatsZip.file('project.json', JSON.stringify(pj));
    const reopened = await importProjectBundle(
      await staleStatsZip.generateAsync({ type: 'uint8array' })
    );
    expect(reopened.blots[0].channels['800'].max).toBeCloseTo(42, 2);
    expect(reopened.blots[0].channels['800'].min).toBeCloseTo(42, 2);
  });

  it('rejects legacy bundles with duplicate or missing dual-channel keys (P1 #14)', async () => {
    const w = 8;
    const h = 8;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    const rawBytes = encodeTiffFromRgba(rgba, w, h, 300);
    const hash = await sha256Hex(rawBytes);
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [
        {
          id: 'b1',
          name: 'B1',
          sourceFileName: 'b1.tif',
          isPreview: false,
          width: w,
          height: h,
          acquisition: {},
          channels: {
            '800': {
              channelName: '800',
              width: w,
              height: h,
              data: new Float32Array(w * h).fill(255),
              min: 255,
              max: 255,
              p01: 255,
              p15: 255,
              p50: 255,
              p99: 255,
              p996: 255,
              p999: 255,
              bitDepth: 8,
              sampleFormat: 1,
              sha256: hash,
              originalFileName: 'b1.tif',
              rawBytes,
            },
          },
        },
      ],
      strips: [
        {
          id: 's_dup',
          name: 'DupDual',
          blotId: 'b1',
          channel: '800',
          displayMode: 'dual',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          dualChannels: {
            ch700Key: '800',
            ch800Key: '800',
            show700: true,
            show800: true,
            levels700: { min: 0, max: 255, gamma: 1, invert: false, colormap: 'red' },
            levels800: { min: 0, max: 255, gamma: 1, invert: false, colormap: 'green' },
          },
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: { min: 0, max: 255, gamma: 1, invert: true, colormap: 'grayscale' },
          rotationDeg: 0,
          flipH: false,
          flipV: false,
          crop: { x: 0, y: 0, width: w, height: h },
          mwMarkers: [],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: createDefaultAntibody(''),
        },
      ],
      lanes: [{ id: 'l1', label: 'A', isSpacer: false, color: '#000', bold: false, italic: false }],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    };
    const bytes = await exportProjectBundle(project);
    await expect(importProjectBundle(bytes)).rejects.toThrow(/dual-channel/i);
  });
});
