import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotebookAndExportView } from '../../components/NotebookAndExportView';
import { createEmptyProject, upsertStripInProject } from '../../headless/projectEngine';
import { useProjectStore } from '../../store/useProjectStore';
import {
  type BlotAsset,
  type ProjectData,
  type RawChannelBuffer,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  resolveMwUnitMode,
} from '../../types/project';
import { buildAuditTrail } from '../auditTrail';
import { exportLinkedSvg } from '../svgLinkedExporter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeChannel(channelName: string, sha256: string, w = 64, h = 48): RawChannelBuffer {
  const data = new Float32Array(w * h).fill(100);
  return {
    channelName,
    width: w,
    height: h,
    data,
    min: 0,
    max: 500,
    p01: 10,
    p15: 20,
    p50: 100,
    p99: 400,
    p996: 450,
    p999: 490,
    bitDepth: 16,
    sampleFormat: 1,
    sha256,
    originalFileName: `${channelName}.tif`,
    rawBytes: new Uint8Array([1, 2, 3, 4]),
  };
}

function makeDualBlot(id = 'blot_dual'): BlotAsset {
  return {
    id,
    name: 'DualScan',
    sourceFileName: 'DualScan.zip',
    isPreview: false,
    width: 64,
    height: 48,
    channels: {
      '700': makeChannel('700', 'aaaa1111222233334444555566667777888899990000aaaa1111222233334444'),
      '800': makeChannel('800', 'bbbb9999888877776666555544443333222211110000bbbb9999888877776666'),
    },
    acquisition: { instrumentModel: 'Odyssey DLx' },
  };
}

describe('Tier 0 defaults, MW unit modes, dual-channel hashes, and shared audit trail', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    useProjectStore.setState({
      blots: [],
      strips: [],
      selectedStripId: null,
      groups: [],
      annotationRows: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    });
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

  it('defaults newly created dual-channel strips to colorblind-safe magenta-green in GUI store and headless engine', () => {
    const blot = makeDualBlot();

    // GUI store
    useProjectStore.setState({ blots: [blot] });
    useProjectStore.getState().createStripFromBlot(blot.id, '800', { displayMode: 'dual' });
    const guiStrip = useProjectStore.getState().strips[0];
    expect(guiStrip.displayMode).toBe('dual');
    expect(guiStrip.dualColorScheme).toBe('magenta-green');

    // Headless engine
    const project = createEmptyProject();
    project.blots.push(blot);
    const { strip: headlessStrip } = upsertStripInProject(project, {
      blotRef: blot.id,
      displayMode: 'dual',
      crop: { x: 4, y: 4, width: 40, height: 24 },
    });
    expect(headlessStrip.displayMode).toBe('dual');
    expect(headlessStrip.dualColorScheme).toBe('magenta-green');
  });

  it('resolves mwUnitMode cleanly, gives new projects explicit header mode, and preserves legacy showMwHeaderKda: false layouts as none', () => {
    const defaults = createDefaultFigureSettings();
    expect(defaults.mwUnitMode).toBe('header');
    expect(resolveMwUnitMode(defaults)).toBe('header');
    expect(resolveMwUnitMode({ ...defaults, showMwHeaderKda: true })).toBe('inline');
    expect(resolveMwUnitMode({ ...defaults, mwUnitMode: 'none' })).toBe('none');

    // Legacy saved project (pre-mwUnitMode) with showMwHeaderKda: false MUST stay 'none' (no kDa header added)
    const { mwUnitMode: _omitted, ...legacyOffSettings } = defaults;
    expect(resolveMwUnitMode(legacyOffSettings)).toBe('none');
    expect(resolveMwUnitMode({ ...legacyOffSettings, showMwHeaderKda: true })).toBe('inline');

    const blot = makeDualBlot();
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [blot],
      strips: [
        {
          id: 's1',
          name: 'pAKT',
          blotId: blot.id,
          channel: '800',
          displayMode: 'single',
          dualColorScheme: 'magenta-green',
          dualInvertBg: false,
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: { min: 10, max: 400, gamma: 1.0, invert: true, colormap: 'grayscale' },
          rotationDeg: 0,
          flipH: false,
          flipV: false,
          crop: { x: 4, y: 4, width: 56, height: 40 },
          mwMarkers: [{ id: 'mw1', kDa: 60, yPx: 24, visible: true }],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: createDefaultAntibody('pAKT'),
        },
      ],
      lanes: [
        { id: 'l1', label: 'Ctrl', isSpacer: false, color: '#000000', bold: false, italic: false },
      ],
      groups: [],
      figureSettings: defaults,
      metadata: createDefaultMetadata(),
    };

    const svgDefault = exportLinkedSvg(project, { s1: '../strips/01_pAKT_full.tif' });
    expect(svgDefault).toContain('>kDa</text>');
    expect(svgDefault).toContain('>60</text>');

    const svgLegacyOff = exportLinkedSvg(
      { ...project, figureSettings: legacyOffSettings },
      { s1: '../strips/01_pAKT_full.tif' }
    );
    expect(svgLegacyOff).not.toContain('>kDa</text>');
    expect(svgLegacyOff).toContain('>60</text>');

    const svgNone = exportLinkedSvg(
      { ...project, figureSettings: { ...defaults, mwUnitMode: 'none' } },
      { s1: '../strips/01_pAKT_full.tif' }
    );
    expect(svgNone).not.toContain('>kDa</text>');
  });

  it('produces schema-identical audit_trail objects with allLinearCompliant, createdBy, and multi-channel SHA-256 hashes', () => {
    const blot = makeDualBlot();
    const project = createEmptyProject();
    project.blots.push(blot);
    upsertStripInProject(project, {
      blotRef: blot.id,
      name: 'DualTarget',
      displayMode: 'dual',
      crop: { x: 4, y: 4, width: 48, height: 32 },
    });

    const guiTrail = buildAuditTrail(project, {
      outputFolder: '/tmp/out',
      createdBy: 'blotwizard-gui',
      generatedAt: '2027-01-01T00:00:00.000Z',
    });
    const headlessTrail = buildAuditTrail(project, {
      outputFolder: '/tmp/out',
      createdBy: 'blotwizard-headless',
      generatedAt: '2027-01-01T00:00:00.000Z',
    });

    expect(guiTrail.allLinearCompliant).toBe(true);
    expect(guiTrail.createdBy).toBe('blotwizard-gui');
    expect(headlessTrail.createdBy).toBe('blotwizard-headless');
    expect(guiTrail.strips[0].channelSha256).toEqual({
      '700': blot.channels['700'].sha256,
      '800': blot.channels['800'].sha256,
    });
    expect(guiTrail.strips[0].rawSha256).toContain(`700:${blot.channels['700'].sha256}`);
    expect(guiTrail.strips[0].rawSha256).toContain(`800:${blot.channels['800'].sha256}`);
    expect({ ...guiTrail, createdBy: 'same' }).toEqual({ ...headlessTrail, createdBy: 'same' });
  });

  it('displays both channel SHA-256 prefixes for dual-channel strips in NotebookAndExportView', () => {
    const blot = makeDualBlot();
    useProjectStore.setState({ blots: [blot] });
    useProjectStore.getState().createStripFromBlot(blot.id, '800', {
      displayMode: 'dual',
      name: 'DualMerge',
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(React.createElement(NotebookAndExportView));
    });

    // Expand the collapsible Audit Trail section
    const auditBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Reproducibility & Raw Data Audit Trail')
    );
    expect(auditBtn).toBeDefined();
    act(() => {
      auditBtn!.click();
    });

    const text = container.textContent ?? '';
    expect(text).toContain('700:aaaa11112222');
    expect(text).toContain('800:bbbb99998888');
  });
});
