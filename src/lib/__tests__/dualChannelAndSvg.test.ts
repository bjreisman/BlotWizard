import { describe, expect, it } from 'vitest';
import {
  type ProjectData,
  LAB_WORKFLOW_SUGGESTIONS,
  LADDER_PRESETS,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  parseFilenameSuggestions,
} from '../../types/project';
import { mixDualChannelRgba, renderChannelRotatedRgba } from '../imageRenderer';
import { renderChannelRotatedRgba as headlessRenderChannelRotatedRgba } from '../../headless/headlessRenderer';
import { parseLicorZipBytes } from '../licorParser';
import { exportLinkedSvg } from '../svgLinkedExporter';
import { buildSyntheticLicorZip } from './syntheticLicorFixture';

describe('Dual-channel mixer, linked SVG, blank defaults & filename suggestions', () => {
  it('mixes 700 nm red and 800 nm green accurately on black and white backgrounds', () => {
    const ch700 = new Float32Array([0, 100, 0, 100]);
    const ch800 = new Float32Array([0, 0, 100, 100]);
    const l = { min: 0, max: 100, gamma: 1, invert: false, colormap: 'grayscale' as const };

    // Classic dark fluorescence background
    const dark = mixDualChannelRgba(ch700, l, true, ch800, l, true, 'red-green', false);
    expect(Array.from(dark.slice(0, 4))).toEqual([0, 0, 0, 255]); // bg black
    expect(Array.from(dark.slice(4, 8))).toEqual([255, 0, 0, 255]); // 700 only = red
    expect(Array.from(dark.slice(8, 12))).toEqual([0, 255, 0, 255]); // 800 only = green
    expect(Array.from(dark.slice(12, 16))).toEqual([255, 255, 0, 255]); // overlap = yellow

    // Subtractive white print background
    const white = mixDualChannelRgba(ch700, l, true, ch800, l, true, 'red-green', true);
    expect(Array.from(white.slice(0, 4))).toEqual([255, 255, 255, 255]); // bg white
    expect(Array.from(white.slice(4, 8))).toEqual([255, 0, 0, 255]); // 700 = red ink
    expect(Array.from(white.slice(8, 12))).toEqual([0, 255, 0, 255]); // 800 = green ink
  });

  it('defaults experiment and antibody metadata to strictly blank strings', () => {
    const meta = createDefaultMetadata();
    expect(Object.values(meta).every((v) => v === '')).toBe(true);
    const ab = createDefaultAntibody('');
    expect(Object.values(ab).every((v) => v === '')).toBe(true);
  });

  it('provides standard lab workflow auto-suggestions without pre-filling defaults', () => {
    expect(LAB_WORKFLOW_SUGGESTIONS.transferConditions).toContain('iBlot3');
    expect(LAB_WORKFLOW_SUGGESTIONS.transferConditions).toContain('BroadRange');
    expect(LAB_WORKFLOW_SUGGESTIONS.gelType).toContain('4–20% Bio-Rad TGX');
    expect(LAB_WORKFLOW_SUGGESTIONS.gelType).toContain('4–15% Bio-Rad TGX');
    expect(LAB_WORKFLOW_SUGGESTIONS.standardProtocolMetadata.gelType).toBe('4–20% Bio-Rad TGX');
    expect(LADDER_PRESETS.biorad_all_blue.kDas).toEqual([250, 150, 100, 75, 50, 37, 25, 20, 15, 10]);
    expect(LAB_WORKFLOW_SUGGESTIONS.blockingBuffer).toContain('Intercept TBS');
    expect(LAB_WORKFLOW_SUGGESTIONS.secondaryAb).toContain('LiCor 800 CW');
    expect(LAB_WORKFLOW_SUGGESTIONS.secondaryAb).toContain('Invitrogen AlexaFluor 680+');
    expect(LAB_WORKFLOW_SUGGESTIONS.secondaryDilution).toContain('1:20000');
    expect(LAB_WORKFLOW_SUGGESTIONS.standardSecondaries.ch800).toEqual({
      ab: 'LiCor 800 CW',
      dilution: '1:20000',
    });
    expect(LAB_WORKFLOW_SUGGESTIONS.standardSecondaries.ch700).toEqual({
      ab: 'Invitrogen AlexaFluor 680+',
      dilution: '1:20000',
    });
  });

  it('extracts optional filename suggestions without polluting blanks', () => {
    const s = parseFilenameSuggestions('20261020_NB12345_Blots.zip', 'NB12345-Target', '2026-10-20 11:00:00');
    expect(s.date).toBe('2026-10-20');
    expect(s.notebookId).toBe('NB12345');
    expect(s.title).toBe('NB12345-Target');
  });

  it('generates linked SVG with <clipPath> and relative ../strips/*.tif references', async () => {
    const zipBytes = await buildSyntheticLicorZip();
    const blots = await parseLicorZipBytes(zipBytes, 'demo.zip');
    const scan = blots.find((b) => !b.isPreview)!;

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [scan],
      strips: [
        {
          id: 'st_dual',
          name: 'Dual Target',
          blotId: scan.id,
          channel: '800',
          displayMode: 'dual',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: { min: 1, max: 10, gamma: 1, invert: true, colormap: 'grayscale' },
          rotationDeg: 0,
          flipH: false,
          flipV: false,
          crop: { x: 20, y: 20, width: 120, height: 40 },
          mwMarkers: [{ id: 'mw1', kDa: 50, yPx: 34, visible: true }],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: createDefaultAntibody(''),
        },
      ],
      lanes: [{ id: 'l1', label: 'Ctrl', isSpacer: false, color: '#000000', bold: false, italic: false }],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    };

    const svg = exportLinkedSvg(project, { st_dual: '../strips/01_Dual_Target_full.tif' });
    expect(svg).toContain('<clipPath id="clip_st_dual">');
    expect(svg).toContain('href="../strips/01_Dual_Target_full.tif"');
    expect(svg).toContain('Dual Target');
  });

  it('produces bit-for-bit identical rotated pixels between shared GUI and CLI renderers at 3.5 deg with clipped highlights (P1)', () => {
    const w = 24;
    const h = 24;
    const data = new Float32Array(w * h).fill(10);
    // Strong bright highlight well above display max=100
    for (let y = 8; y < 16; y++) {
      for (let x = 8; x < 16; x++) data[y * w + x] = 2000;
    }
    const ch = {
      channelName: '800',
      width: w,
      height: h,
      data,
      min: 10,
      max: 2000,
      p01: 10,
      p15: 10,
      p50: 10,
      p99: 2000,
      p996: 2000,
      p999: 2000,
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'parity35',
      originalFileName: 'p.tif',
      rawBytes: new Uint8Array(),
    };
    const levels = { min: 0, max: 100, gamma: 1, invert: true, colormap: 'grayscale' as const };
    const gui = renderChannelRotatedRgba(ch, levels, 3.5, false, false);
    const cli = headlessRenderChannelRotatedRgba(ch, levels, 3.5, false, false);
    expect(cli.width).toBe(gui.width);
    expect(cli.height).toBe(gui.height);
    expect(Array.from(cli.data)).toEqual(Array.from(gui.data));
  });
});
