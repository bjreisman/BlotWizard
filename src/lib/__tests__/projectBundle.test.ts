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
});
