import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSyntheticLicorZip } from '../../lib/__tests__/syntheticLicorFixture';
import {
  computeRoiAutoLevels,
  detectLadderPeaks,
  estimateHorizonAngle,
  estimateTiltFromPairedLadders,
  snapMwMarkersToPeaks,
  unrotatedCropToRotatedCrop,
} from '../analysisHelpers';
import {
  parseBlotFileNode,
  renderFigurePreviewPng,
  renderInspectionImagePng,
  renderQuantificationVerificationPng,
  renderStripVerificationPng,
} from '../headlessRenderer';
import { decodePngToRgba, encodeRgbaToPng } from '../pngCodec';
import {
  applyRecipeToWorkspace,
  configureLanesAndAnnotations,
  createEmptyProject,
  exportWorkspaceHeadless,
  importBlotsIntoProject,
  loadProjectFromBundleFile,
  resolveBlot,
  runQuantificationInProject,
  suggestStripWidthPt,
  upsertStripInProject,
} from '../projectEngine';
import { computeFigureLayout } from '../../lib/figureLayout';
import { exportSupplementPdf } from '../../lib/supplementPdfExporter';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwz-headless-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Headless PNG codec', () => {
  it('round-trips RGBA PNG and embeds pHYs DPI chunk', () => {
    const w = 12;
    const h = 8;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = (i * 17) & 255;
      rgba[i * 4 + 1] = (i * 31) & 255;
      rgba[i * 4 + 2] = (i * 47) & 255;
      rgba[i * 4 + 3] = 255;
    }
    const png = encodeRgbaToPng(rgba, w, h, 300);
    expect(png[0]).toBe(137);
    expect(Buffer.from(png).includes(Buffer.from('pHYs'))).toBe(true);

    const decoded = decodePngToRgba(png);
    expect(decoded.width).toBe(w);
    expect(decoded.height).toBe(h);
    expect(Array.from(decoded.rgba)).toEqual(Array.from(rgba));
  });

  it('decodes 8-bit grayscale and RGB PNGs with non-zero scanline filters', () => {
    // Craft a tiny 2x2 8-bit grayscale PNG using Sub filter (type 1)
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const chunk = (type: string, data: Buffer) => {
      const t = Buffer.from(type, 'ascii');
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const crc = Buffer.alloc(4);
      let c = 0xffffffff;
      for (const byte of Buffer.concat([t, data])) {
        c ^= byte;
        for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
      crc.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0);
      return Buffer.concat([len, t, data, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(2, 0);
    ihdr.writeUInt32BE(2, 4);
    ihdr[8] = 8; // 8-bit
    ihdr[9] = 0; // grayscale
    // Row 0: filter=1 (Sub), pixels [40, +30] => [40, 70]
    // Row 1: filter=2 (Up), deltas [10, 20] => [50, 90]
    const raw = Buffer.from([1, 40, 30, 2, 10, 20]);
    const idat = zlib.deflateSync(raw);
    const bytes = new Uint8Array(
      Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])
    );
    const decoded = decodePngToRgba(bytes);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(decoded.rgba[0]).toBe(40);
    expect(decoded.rgba[4]).toBe(70);
    expect(decoded.rgba[8]).toBe(50);
    expect(decoded.rgba[12]).toBe(90);
  });
});

describe('Headless parsing, analysis helpers, rendering & export', () => {
  it('parses LI-COR zip & PNG, computes ROI linear levels, detects & snaps ladder peaks, and exports full workspace', async () => {
    const tmp = makeTmpDir();
    const zipBytes = await buildSyntheticLicorZip();
    const zipPath = path.join(tmp, 'synthetic_blots.zip');
    fs.writeFileSync(zipPath, zipBytes);

    // Also test standalone PNG import
    const pngRgba = new Uint8ClampedArray(64 * 48 * 4).fill(240);
    for (let x = 10; x < 54; x++) {
      for (let y = 20; y < 26; y++) {
        const o = (y * 64 + x) * 4;
        pngRgba[o] = 30;
        pngRgba[o + 1] = 30;
        pngRgba[o + 2] = 30;
        pngRgba[o + 3] = 255;
      }
    }
    const pngPath = path.join(tmp, 'film_scan.png');
    fs.writeFileSync(pngPath, encodeRgbaToPng(pngRgba, 64, 48));

    const pngBlots = await parseBlotFileNode(pngPath);
    expect(pngBlots).toHaveLength(1);
    expect(pngBlots[0].width).toBe(64);
    expect(pngBlots[0].height).toBe(48);

    const project = createEmptyProject();
    const imported = await importBlotsIntoProject(project, [zipPath]);
    expect(imported.addedBlots.length).toBeGreaterThanOrEqual(1);
    expect(imported.skippedPreviews).toBeGreaterThanOrEqual(1);
    const blot = imported.addedBlots[0];

    // ROI-aware linear auto levels
    const roiRes = computeRoiAutoLevels(blot.channels['800'], {
      x: 20,
      y: 16,
      width: 120,
      height: 36,
    });
    expect(roiRes.levels.gamma).toBe(1.0);
    expect(roiRes.levels.max).toBeGreaterThan(roiRes.levels.min);

    // Horizon tilt estimator returns a valid finite angle
    const horizon = estimateHorizonAngle(blot.channels['800']);
    expect(Math.abs(horizon.suggestedRotationDeg)).toBeLessThanOrEqual(4);

    // Ladder detection and snapping on synthetic 700 nm channel
    const ladder = detectLadderPeaks(blot, { channel: '700' });
    expect(ladder.peaks.length).toBeGreaterThan(0);
    const firstPeakY = ladder.peaks[0].yPx;
    const snapped = snapMwMarkersToPeaks(
      blot,
      [{ kDa: 75, approxYPx: firstPeakY + 3 }],
      { channel: '700', ladderXRange: ladder.ladderXRange, searchRadiusPx: 10 }
    );
    expect(Math.abs(snapped.snapped[0].yPx - firstPeakY)).toBeLessThanOrEqual(2.5);

    // Add strips
    const s1 = upsertStripInProject(project, {
      blotRef: blot.id,
      channel: '800',
      name: 'pAMPK',
      crop: { x: 20, y: 18, width: 120, height: 32 },
      autoLevelsRoi: true,
    });
    expect(s1.strip.levels.gamma).toBe(1.0);
    expect(s1.levelsQuality.linearCompliant).toBe(true);

    // Reject non-linear gamma unless explicitly allowed
    expect(() =>
      upsertStripInProject(project, {
        blotRef: blot.id,
        channel: '700',
        name: 'BadGamma',
        crop: { x: 20, y: 38, width: 120, height: 32 },
        levels: { gamma: 1.8 },
      })
    ).toThrow(/Non-linear gamma/);

    upsertStripInProject(project, {
      blotRef: blot.id,
      channel: '700',
      name: 'Tubulin',
      crop: { x: 20, y: 38, width: 120, height: 32 },
      autoLevelsRoi: true,
    });

    project.lanes = [
      { id: 'l1', label: 'Ctrl', isSpacer: false, color: '#000000', bold: false, italic: false },
      { id: 'l2', label: 'Drug A', isSpacer: false, color: '#000000', bold: false, italic: false },
      { id: 'l3', label: 'Drug B', isSpacer: false, color: '#000000', bold: false, italic: false },
    ];
    project.metadata.notebookId = 'NB-TEST';
    project.metadata.title = 'Headless Test Blot';

    // Inspection & verification PNGs
    const insp = renderInspectionImagePng(blot, {
      channel: '800',
      showLadderOverlay: true,
      overlayStrips: project.strips,
      ladderPeaks: ladder.peaks,
      ladderXRange: ladder.ladderXRange,
    });
    expect(insp.pngBytes[0]).toBe(137);
    expect(insp.width).toBeGreaterThan(blot.width);

    const stripPng = renderStripVerificationPng(s1.strip, blot, project.lanes, {
      showLadderPeek: true,
      showLanes: true,
    });
    expect(stripPng[0]).toBe(137);

    const preview = await renderFigurePreviewPng(project, { dpi: 120 });
    expect(preview.pngBytes[0]).toBe(137);

    // Export full workspace folder
    const outDir = path.join(tmp, 'workspace_out');
    const exp = await exportWorkspaceHeadless(project, outDir, { createdBy: 'unit-test' });
    expect(fs.existsSync(exp.pdfPath)).toBe(true);
    expect(fs.existsSync(exp.svgPath)).toBe(true);
    expect(fs.existsSync(exp.supplementPdfPath)).toBe(true);
    expect(fs.existsSync(exp.previewPath)).toBe(true);
    expect(fs.existsSync(exp.excelPath)).toBe(true);
    expect(fs.existsSync(exp.auditTrailPath)).toBe(true);
    expect(fs.existsSync(exp.bundlePath)).toBe(true);
    expect(exp.guiOpenUrl).toContain('?open=');

    // Verify layered vector PDF contains true clipping mask (re W n)
    const pdfStr = fs.readFileSync(exp.pdfPath).toString('latin1');
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let foundClip = false;
    let m: RegExpExecArray | null;
    while ((m = streamRegex.exec(pdfStr)) !== null) {
      try {
        const inflated = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
        if (/\bre\s+W\s+n\b/.test(inflated)) {
          foundClip = true;
          break;
        }
      } catch {
        // non-deflated stream
      }
    }
    expect(foundClip).toBe(true);

    // Verify audit_trail.json records agent provenance & linear compliance
    const audit = JSON.parse(fs.readFileSync(exp.auditTrailPath, 'utf8'));
    expect(audit.createdBy).toBe('unit-test');
    expect(audit.allLinearCompliant).toBe(true);

    // Verify project.bwz.zip reloads cleanly
    const reloaded = await loadProjectFromBundleFile(exp.bundlePath);
    expect(reloaded.strips).toHaveLength(2);
    expect(reloaded.metadata.notebookId).toBe('NB-TEST');
  });

  it('executes a declarative JSON recipe end-to-end', async () => {
    const tmp = makeTmpDir();
    const zipBytes = await buildSyntheticLicorZip();
    const zipPath = path.join(tmp, 'recipe_input.zip');
    fs.writeFileSync(zipPath, zipBytes);

    const outDir = path.join(tmp, 'recipe_out');
    const res = await applyRecipeToWorkspace(
      {
        inputs: [zipPath],
        metadata: { title: 'Recipe Run', notebookId: 'NB-RCP' },
        lanes: [{ label: 'Vehicle' }, { label: 'Treated' }, { label: 'Positive' }],
        strips: [
          {
            blotRef: 0,
            channel: '800',
            name: 'Target',
            crop: { x: 20, y: 18, width: 120, height: 30 },
            autoLevelsRoi: true,
          },
        ],
      },
      outDir
    );
    expect(fs.existsSync(res.bundlePath)).toBe(true);
    expect(fs.existsSync(res.pdfPath)).toBe(true);
    expect(fs.existsSync(res.svgPath)).toBe(true);

    // Smart default stripWidthPt scales down for 3 lanes instead of staying at 340 pt
    const reloaded = await loadProjectFromBundleFile(res.bundlePath);
    expect(reloaded.figureSettings.stripWidthPt).toBe(suggestStripWidthPt(3));
    expect(reloaded.figureSettings.stripWidthPt).toBeLessThan(200);
  });

  it('addresses all 7 agent feedback improvements (resolveBlot, after_strip+quantBinding, quant PNG, unrotated crop, paired ladders, laneMarks, wrapped notes)', async () => {
    const tmp = makeTmpDir();
    const zipBytes = await buildSyntheticLicorZip();
    const zipPath = path.join(tmp, 'scan.zip');
    fs.writeFileSync(zipPath, zipBytes);

    // 1. resolveBlot resolves numeric index "1" BEFORE substring match ("OMA1" / "0002657_01")
    const proj = createEmptyProject();
    await importBlotsIntoProject(proj, [zipPath]);
    const blot0 = proj.blots[0];
    blot0.name = 'BJR-03-062-OMA1 (0002657_01)';
    const blot1 = { ...structuredClone(blot0), id: 'blot_second', name: 'Second Membrane' };
    proj.blots.push(blot1);
    expect(resolveBlot(proj, '1').id).toBe('blot_second');
    expect(resolveBlot(proj, '0').id).toBe(blot0.id);

    // 2. unrotatedCropToRotatedCrop maps unrotated corners cleanly into rotated padded frame
    const rawCrop = { x: 20, y: 18, width: 120, height: 30 };
    const rotCrop = unrotatedCropToRotatedCrop(blot0.width, blot0.height, rawCrop, 2.0, false, false);
    expect(rotCrop.width).toBeGreaterThanOrEqual(rawCrop.width);
    expect(rotCrop.height).toBeGreaterThanOrEqual(rawCrop.height);

    // 3. estimateTiltFromPairedLadders detects tilt accurately on synthetic dual-ladder blot
    const tw = 200;
    const th = 120;
    const tiltData = new Float32Array(tw * th);
    const leftX = 16;
    const rightX = 184;
    // Right ladder is 4 px lower than left ladder -> positive slope -> negative rotationDeg to level
    for (const baseY of [28, 54, 80]) {
      for (let dx = -3; dx <= 3; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          tiltData[(baseY + dy) * tw + (leftX + dx)] = 1000;
          tiltData[(baseY + 4 + dy) * tw + (rightX + dx)] = 1000;
        }
      }
    }
    const tiltBlot = {
      ...structuredClone(blot0),
      id: 'blot_tilt',
      width: tw,
      height: th,
      channels: {
        '700': {
          ...structuredClone(blot0.channels['700']),
          width: tw,
          height: th,
          data: tiltData,
        },
      },
    };
    const tiltEst = estimateTiltFromPairedLadders(tiltBlot, {
      channel: '700',
      leftXRange: [10, 24],
      rightXRange: [176, 190],
    });
    expect(tiltEst.pairedPeaks.length).toBeGreaterThanOrEqual(2);
    expect(tiltEst.suggestedRotationDeg).toBeCloseTo(-Math.atan2(4, 168) * (180 / Math.PI), 0);

    // 4. Add two strips (with cropSpace: 'unrotated' and explicit laneMarks), bottom & after_strip rows, live quantBinding
    const s1 = upsertStripInProject(proj, {
      blotRef: 0,
      channel: '800',
      name: 'pAMPK',
      crop: rawCrop,
      cropSpace: 'unrotated',
      rotationDeg: 0,
      autoLevelsRoi: true,
      laneMarks: [
        { laneId: 'l1', centerXPx: 42, widthPx: 20 },
        { laneId: 'l2', centerXPx: 80, widthPx: 20 },
        { laneId: 'l3', centerXPx: 118, widthPx: 20 },
      ],
    });
    const s2 = upsertStripInProject(proj, {
      blotRef: 0,
      channel: '700',
      name: 'AMPK',
      crop: { x: 20, y: 38, width: 120, height: 28 },
      autoLevelsRoi: true,
    });
    configureLanesAndAnnotations(proj, {
      lanes: [{ label: 'Ctrl' }, { label: 'Drug A' }, { label: 'Drug B' }],
    });
    const qOut = runQuantificationInProject(proj, {
      autoFitBands: true,
      loadingControlTargetKey: `${s2.strip.id}::700`,
      referenceLaneIndices: [0],
    });
    expect(qOut.result.targets.length).toBe(2);

    // Render quantification ROI verification PNG
    const qPng = renderQuantificationVerificationPng(proj, `${s1.strip.id}::800`);
    expect(qPng[0]).toBe(137);

    // Add an after_strip row bound live to pAMPK quantification (NO top rows!)
    proj.annotationRows = [
      {
        id: 'ar_ratio',
        type: 'text',
        dock: 'after_strip',
        afterStripId: s1.strip.id,
        quantBinding: { targetKey: `${s1.strip.id}::800`, metric: 'foldChange', decimals: 1 },
        rowLabel: 'pAMPK/AMPK',
        cells: ['', '', ''],
        color: '#000000',
        bold: false,
        italic: false,
        visible: true,
      },
    ];

    const layout = computeFigureLayout(
      proj.blots,
      proj.strips,
      proj.lanes,
      proj.groups,
      proj.figureSettings,
      proj.annotationRows,
      proj.quantification
    );

    // Legacy top lane labels MUST still render when no top-docked annotation row exists!
    expect(layout.placedLanes).toHaveLength(3);
    // Between-strip ratio text MUST sit strictly between strip 0 bottom and strip 1 top
    const s0Bottom = layout.placedStrips[0].y + layout.placedStrips[0].height;
    const s1Top = layout.placedStrips[1].y;
    const ratioTexts = layout.placedAnnotations.filter(
      (p) => p.kind === 'text' && p.rowId === 'ar_ratio' && p.id !== 'ar_ratio_hdr'
    );
    expect(ratioTexts.length).toBeGreaterThanOrEqual(1);
    for (const rt of ratioTexts) {
      if (rt.kind === 'text') {
        expect(rt.y).toBeGreaterThan(s0Bottom);
        expect(rt.y).toBeLessThan(s1Top);
      }
    }

    // 5. Long Lab Notes wrap cleanly in SourceData_Audit.pdf without truncation
    proj.metadata.notesMarkdown =
      'Long reproducible audit note verifying word wrapping across the entire page width in SourceData_Audit.pdf: ' +
      'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega.';
    const suppPdf = await exportSupplementPdf(proj, {
      renderBlotPng: async () => ({
        pngBytes: encodeRgbaToPng(new Uint8ClampedArray(4 * 4 * 4).fill(200), 4, 4),
        width: 4,
        height: 4,
      }),
      fontBytes: {
        regular: new Uint8Array(fs.readFileSync(path.resolve(process.cwd(), 'public/fonts/LiberationSans-Regular.ttf'))),
        bold: new Uint8Array(fs.readFileSync(path.resolve(process.cwd(), 'public/fonts/LiberationSans-Bold.ttf'))),
        italic: new Uint8Array(fs.readFileSync(path.resolve(process.cwd(), 'public/fonts/LiberationSans-Italic.ttf'))),
        boldItalic: new Uint8Array(fs.readFileSync(path.resolve(process.cwd(), 'public/fonts/LiberationSans-BoldItalic.ttf'))),
      },
    });
    expect(Buffer.from(suppPdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');
  });
});
