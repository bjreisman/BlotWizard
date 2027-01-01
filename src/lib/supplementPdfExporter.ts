import { PDFDocument, rgb } from 'pdf-lib';
import {
  type BlotAsset,
  type BlotStrip,
  type ProjectData,
  formatChannelDisplayName,
  formatStripChannelHashes,
  formatStripChannelLabel,
  getStripAntibodyForChannel,
  getStripChannelHashes,
  getStripContributingChannels,
  isStripLinear,
} from '../types/project';
import { computeFigureLayout } from './figureLayout';
import { type FontBytesBundle, embedFontSet } from './fontLoader';
import { canvasToPngBytes, computeAutoLevels, renderRotatedBlotCanvas } from './imageRenderer';
import { projectCropCornersToView } from './rawSampler';

export interface SupplementPdfOptions {
  renderBlotPng?: (
    blot: BlotAsset,
    channel: string,
    rotationDeg: number,
    flipH: boolean,
    flipV: boolean
  ) => Promise<{ pngBytes: Uint8Array; width: number; height: number }>;
  fontBytes?: FontBytesBundle;
}

/**
 * Generates a Journal Source-Data & Reproducibility Audit Supplement PDF.
 * - Page 1: Experiment metadata, antibody registry (including dual-channel secondary targets), and provenance table.
 * - Page 2+: Full uncropped source blots (all channels used, including dual-channel 700 & 800 nm) with red dashed crop boxes.
 */
export async function exportSupplementPdf(
  project: ProjectData,
  options: SupplementPdfOptions = {}
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`${project.metadata.title || 'BlotWizard'} — Source Data Supplement`);
  pdfDoc.setCreator('BlotWizard (Reproducible Western Blot Figure Builder)');

  const fonts = await embedFontSet(pdfDoc, options.fontBytes);
  const PAGE_W = 612;
  const PAGE_H = 792;
  const M = 40;

  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - M;

  const drawText = (
    text: string,
    x: number,
    yPos: number,
    size: number,
    bold = false,
    color = rgb(0.1, 0.12, 0.16)
  ) => {
    page.drawText(text, {
      x,
      y: yPos,
      size,
      font: bold ? fonts.bold : fonts.regular,
      color,
    });
  };

  drawText('BlotWizard — Source Data & Reproducibility Audit', M, y, 16, true, rgb(0.05, 0.25, 0.42));
  y -= 18;
  drawText(project.metadata.title || 'Untitled Western Blot', M, y, 12, true);
  y -= 14;
  page.drawLine({
    start: { x: M, y },
    end: { x: PAGE_W - M, y },
    thickness: 1,
    color: rgb(0.75, 0.8, 0.85),
  });
  y -= 18;

  const metaRows: [string, string][] = [
    ['Notebook ID', project.metadata.notebookId || '—'],
    ['Date', project.metadata.date || '—'],
    ['Researcher', project.metadata.researcher || '—'],
    ['Cell Lines / Samples', project.metadata.cellLines || '—'],
    ['Treatment / Timepoint', [project.metadata.treatment, project.metadata.timepoint].filter(Boolean).join(' · ') || '—'],
    ['Lysis Buffer', project.metadata.lysisBuffer || '—'],
    ['Protein Load (μg)', project.metadata.proteinLoadUg || '—'],
    ['Gel / Membrane', [project.metadata.gelType, project.metadata.membrane].filter(Boolean).join(' · ') || '—'],
    ['Blocking / Transfer', [project.metadata.blockingBuffer, project.metadata.transferConditions].filter(Boolean).join(' · ') || '—'],
  ];

  drawText('1. Experiment Metadata', M, y, 11, true);
  y -= 14;
  for (const [label, value] of metaRows) {
    drawText(label + ':', M + 6, y, 8.5, true, rgb(0.3, 0.35, 0.42));
    drawText(value.slice(0, 78), M + 130, y, 8.5, false);
    y -= 12.5;
  }

  y -= 10;
  drawText('2. Antibody & Probing Registry', M, y, 11, true);
  y -= 14;
  const abCols = [M, M + 80, M + 205, M + 258, M + 345];
  drawText('Target (Ch)', abCols[0], y, 8, true);
  drawText('Primary Ab (Vendor / Cat#)', abCols[1], y, 8, true);
  drawText('Dilution', abCols[2], y, 8, true);
  drawText('Incubation', abCols[3], y, 8, true);
  drawText('Secondary Ab (Dilution)', abCols[4], y, 8, true);
  y -= 4;
  page.drawLine({ start: { x: M, y }, end: { x: PAGE_W - M, y }, thickness: 0.5, color: rgb(0.7, 0.74, 0.78) });
  y -= 11;

  const drawAbRow = (targetLabel: string, ab: BlotStrip['antibody']) => {
    if (y < 90) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - M;
    }
    const primaryDesc =
      [ab.primaryVendor, ab.primaryCatalog, ab.primaryHost ? `(${ab.primaryHost})` : '']
        .filter(Boolean)
        .join(' ') || '—';
    const secondaryText = ab.secondaryAb
      ? [ab.secondaryAb, ab.secondaryDilution ? `(${ab.secondaryDilution})` : ''].filter(Boolean).join(' ')
      : '—';
    drawText(targetLabel.slice(0, 18), abCols[0], y, 7.5, true);
    drawText(primaryDesc.slice(0, 28), abCols[1], y, 7.5);
    drawText((ab.primaryDilution || '—').slice(0, 12), abCols[2], y, 7.5);
    drawText((ab.primaryIncubation || '—').slice(0, 20), abCols[3], y, 7.5);
    drawText(secondaryText.slice(0, 40), abCols[4], y, 7.5);
    y -= 12;
  };

  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );
  const placedMap = new Map(layout.placedStrips.map((ps) => [ps.strip.id, ps]));

  for (const strip of project.strips) {
    if (strip.displayMode === 'dual' && strip.dualChannels) {
      for (const chKey of getStripContributingChannels(strip)) {
        const ab = getStripAntibodyForChannel(strip, chKey);
        drawAbRow(`${ab.target || ''} (${chKey})`.trim(), ab);
      }
    } else {
      const ab = getStripAntibodyForChannel(strip, strip.channel);
      drawAbRow(`${ab.target || strip.name} (${strip.channel})`, ab);
    }
  }

  y -= 10;
  drawText('3. Image Processing & Provenance Trail', M, y, 11, true);
  y -= 14;
  const pCols = [M, M + 72, M + 150, M + 206, M + 286, M + 402, M + 462];
  drawText('Strip', pCols[0], y, 7.2, true);
  drawText('Channel / Mode', pCols[1], y, 7.2, true);
  drawText('Rot / Flip', pCols[2], y, 7.2, true);
  drawText('Crop (x,y,w,h)', pCols[3], y, 7.2, true);
  drawText('Levels (Min/Max/K)', pCols[4], y, 7.2, true);
  drawText('LUT', pCols[5], y, 7.2, true);
  drawText('SHA-256 (12)', pCols[6], y, 7.2, true);
  y -= 4;
  page.drawLine({ start: { x: M, y }, end: { x: PAGE_W - M, y }, thickness: 0.5, color: rgb(0.7, 0.74, 0.78) });
  y -= 11;

  const blotMap = new Map(project.blots.map((b) => [b.id, b]));
  for (const strip of project.strips) {
    if (y < 90) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - M;
    }
    const blot = blotMap.get(strip.blotId);
    const chHashes = getStripChannelHashes(strip, blot);
    const ps = placedMap.get(strip.id);
    const visCrop = ps?.visibleCropPx ?? strip.crop;
    const linear = isStripLinear(strip);
    const flips = [strip.flipH ? 'H' : '', strip.flipV ? 'V' : ''].filter(Boolean).join('') || 'none';
    const levelsText =
      strip.displayMode === 'dual' && strip.dualChannels
        ? `700:${strip.dualChannels.levels700.min.toPrecision(2)}-${strip.dualChannels.levels700.max.toPrecision(2)} 800:${strip.dualChannels.levels800.min.toPrecision(2)}-${strip.dualChannels.levels800.max.toPrecision(2)}`
        : `${strip.levels.min.toPrecision(3)} / ${strip.levels.max.toPrecision(3)} / ${strip.levels.gamma.toFixed(2)}`;

    drawText(strip.name.slice(0, 15), pCols[0], y, 7.2, true);
    drawText(formatStripChannelLabel(strip).slice(0, 19), pCols[1], y, 7.0);
    drawText(`${strip.rotationDeg.toFixed(1)}°/${flips}`, pCols[2], y, 7.0);
    drawText(
      `${Math.round(visCrop.x)},${Math.round(visCrop.y)},${Math.round(visCrop.width)},${Math.round(visCrop.height)}`,
      pCols[3],
      y,
      7.0
    );
    drawText(levelsText.slice(0, 29), pCols[4], y, 6.8);
    drawText(
      linear ? 'Linear' : 'Non-linear',
      pCols[5],
      y,
      7.0,
      !linear,
      linear ? rgb(0.35, 0.38, 0.42) : rgb(0.75, 0.35, 0.0)
    );
    drawText(formatStripChannelHashes(chHashes, 12) || '—', pCols[6], y, 6.2);
    y -= 12;
  }

  if (project.metadata.notesMarkdown.trim()) {
    y -= 10;
    if (y < 120) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - M;
    }
    drawText('4. Lab Notes', M, y, 11, true);
    y -= 14;
    const maxNoteWidth = PAGE_W - M * 2 - 8;
    const wrappedLines: string[] = [];
    for (const rawLine of project.metadata.notesMarkdown.trim().split(/\r?\n/)) {
      if (!rawLine.trim()) {
        wrappedLines.push('');
        continue;
      }
      const words = rawLine.split(/\s+/);
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (fonts.regular.widthOfTextAtSize(candidate, 8) <= maxNoteWidth) {
          current = candidate;
        } else {
          if (current) wrappedLines.push(current);
          if (fonts.regular.widthOfTextAtSize(word, 8) <= maxNoteWidth) {
            current = word;
          } else {
            // Hard-break unusually long tokens (e.g., long file paths/hashes)
            let chunk = '';
            for (const ch of word) {
              const next = chunk + ch;
              if (fonts.regular.widthOfTextAtSize(next, 8) <= maxNoteWidth) {
                chunk = next;
              } else {
                if (chunk) wrappedLines.push(chunk);
                chunk = ch;
              }
            }
            current = chunk;
          }
        }
      }
      if (current) wrappedLines.push(current);
    }

    for (const line of wrappedLines) {
      if (y < 48) {
        page = pdfDoc.addPage([PAGE_W, PAGE_H]);
        y = PAGE_H - M;
      }
      if (line) {
        drawText(line, M + 4, y, 8);
      }
      y -= 11;
    }
  }

  // --- Pages 2+: Uncropped Full Source Blots (include both channels for dual-channel strips!) ---
  const groups = new Map<string, { blot: BlotAsset; channel: string; strips: BlotStrip[] }>();
  const addToGroup = (blot: BlotAsset, channel: string, strip: BlotStrip) => {
    if (!blot.channels[channel]) return;
    const key = `${blot.id}::${channel}`;
    if (!groups.has(key)) {
      groups.set(key, { blot, channel, strips: [] });
    }
    const g = groups.get(key)!;
    if (!g.strips.some((s) => s.id === strip.id)) {
      g.strips.push(strip);
    }
  };

  for (const strip of project.strips) {
    const blot = blotMap.get(strip.blotId);
    if (!blot) continue;
    if (strip.displayMode === 'dual' && strip.dualChannels) {
      if (strip.dualChannels.show700) addToGroup(blot, strip.dualChannels.ch700Key, strip);
      if (strip.dualChannels.show800) addToGroup(blot, strip.dualChannels.ch800Key, strip);
    } else {
      addToGroup(blot, strip.channel, strip);
    }
  }

  for (const grp of groups.values()) {
    page = pdfDoc.addPage([PAGE_W, PAGE_H]);
    let py = PAGE_H - M;
    const ch = grp.blot.channels[grp.channel];
    const acq = grp.blot.acquisition;

    drawText(
      `Uncropped Source Blot — ${grp.blot.name} (${formatChannelDisplayName(grp.channel)})`,
      M,
      py,
      12.5,
      true,
      rgb(0.05, 0.25, 0.42)
    );
    py -= 14;
    const metaLine = [
      acq.instrumentModel,
      acq.instrumentName,
      acq.resolution,
      acq.timestamp,
      `${ch.width}×${ch.height} px`,
      `SHA-256: ${ch.sha256.slice(0, 16)}…`,
    ]
      .filter(Boolean)
      .join('  ·  ');
    drawText(metaLine, M, py, 7.5, false, rgb(0.35, 0.4, 0.45));
    py -= 14;

    const rep = grp.strips[0];
    let pngBytes: Uint8Array;
    let imgW: number;
    let imgH: number;

    if (options.renderBlotPng) {
      const res = await options.renderBlotPng(grp.blot, grp.channel, 0, false, false);
      pngBytes = res.pngBytes;
      imgW = res.width;
      imgH = res.height;
    } else {
      const viewLevels =
        rep.displayMode === 'dual' && rep.dualChannels
          ? grp.channel === rep.dualChannels.ch700Key
            ? { ...rep.dualChannels.levels700, invert: true, colormap: 'grayscale' as const }
            : { ...rep.dualChannels.levels800, invert: true, colormap: 'grayscale' as const }
          : rep.levels ?? computeAutoLevels(ch);
      const canvas = renderRotatedBlotCanvas(ch, viewLevels, 0, false, false);
      pngBytes = await canvasToPngBytes(canvas);
      imgW = canvas.width;
      imgH = canvas.height;
    }

    const embedded = await pdfDoc.embedPng(pngBytes);
    const maxDrawW = PAGE_W - M * 2;
    const maxDrawH = py - M - 40;
    const scale = Math.min(maxDrawW / imgW, maxDrawH / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const drawX = M + (maxDrawW - drawW) / 2;
    const drawY = py - drawH;

    page.drawImage(embedded, { x: drawX, y: drawY, width: drawW, height: drawH });
    page.drawRectangle({
      x: drawX,
      y: drawY,
      width: drawW,
      height: drawH,
      borderColor: rgb(0.2, 0.2, 0.2),
      borderWidth: 0.75,
    });

    const scaleX = drawW / ch.width;
    const scaleY = drawH / ch.height;

    for (const st of grp.strips) {
      const visCrop = placedMap.get(st.id)?.visibleCropPx ?? st.crop;
      const corners = projectCropCornersToView(visCrop, ch.width, ch.height, {
        rotationDeg: st.rotationDeg,
        flipH: st.flipH,
        flipV: st.flipV,
      });
      const pdfCorners = corners.map((c) => ({
        x: drawX + c.x * scaleX,
        y: drawY + (ch.height - c.y) * scaleY,
      }));

      for (let i = 0; i < 4; i++) {
        page.drawLine({
          start: pdfCorners[i],
          end: pdfCorners[(i + 1) % 4],
          thickness: 1.4,
          color: rgb(0.88, 0.12, 0.12),
          dashArray: [5, 3],
        });
      }

      const label = `${st.name} (${formatChannelDisplayName(grp.channel)})`;
      const lw = fonts.bold.widthOfTextAtSize(label, 8) + 6;
      const minX = Math.min(...pdfCorners.map((p) => p.x));
      const maxY = Math.max(...pdfCorners.map((p) => p.y));
      const labelX = Math.max(drawX, Math.min(drawX + drawW - lw, minX));
      const labelY = maxY + 1;
      page.drawRectangle({
        x: labelX,
        y: labelY,
        width: lw,
        height: 11,
        color: rgb(0.88, 0.12, 0.12),
      });
      page.drawText(label, {
        x: labelX + 3,
        y: labelY + 2.5,
        size: 8,
        font: fonts.bold,
        color: rgb(1, 1, 1),
      });
    }

    drawText(
      'Dashed red outlines indicate the exact non-destructive crop windows mapped onto the unrotated raw blot.',
      M,
      M - 6,
      8,
      false,
      rgb(0.4, 0.44, 0.48)
    );
  }

  return pdfDoc.save();
}
