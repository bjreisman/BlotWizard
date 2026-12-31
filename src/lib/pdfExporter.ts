import {
  PDFDocument,
  clip,
  closePath,
  degrees,
  endPath,
  fill,
  fillAndStroke,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setFillingColor,
  setLineWidth,
  setStrokingColor,
  stroke,
} from 'pdf-lib';
import type { BlotStrip, ProjectData } from '../types/project';
import { computeFigureLayout } from './figureLayout';
import { type FontBytesBundle, embedFigureFontSets, pickSafePdfFont } from './fontLoader';
import { canvasToPngBytes, renderStripFullBlotCanvas, resampleCanvasForTargetDpi } from './imageRenderer';
import type { RichTextRun } from './richText';

export interface PdfExportOptions {
  /** 'full' embeds the entire uncropped rotated blot inside the vector clipping mask. */
  clipMode?: 'full' | 'padded';
  /** Target output DPI for embedded blot rasters (defaults to figureSettings.targetDpi or 300). */
  targetDpi?: number;
  /** Optional custom PNG encoder for headless Node tests. */
  renderStripPng?: (strip: BlotStrip, project: ProjectData) => Promise<{ pngBytes: Uint8Array; width: number; height: number }>;
  /** Optional font bytes override for headless Node tests. */
  fontBytes?: FontBytesBundle;
}

export function hexToRgb(hex: string): ReturnType<typeof rgb> {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0] + clean[0], 16) / 255;
    const g = Number.parseInt(clean[1] + clean[1], 16) / 255;
    const b = Number.parseInt(clean[2] + clean[2], 16) / 255;
    return rgb(r, g, b);
  }
  if (clean.length >= 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return rgb(r, g, b);
    }
  }
  return rgb(0, 0, 0);
}

/**
 * Export the current Western blot figure as a layered vector PDF.
 * Every strip embeds the full uncropped rotated blot raster inside a true PDF
 * clipping path (`q ... re W n ... Q`) so collaborators can open it in Affinity Designer,
 * Illustrator, or Inkscape and fine-tune masks, text, and layout non-destructively.
 */
export async function exportLayeredVectorPdf(
  project: ProjectData,
  options: PdfExportOptions = {}
): Promise<Uint8Array> {
  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(project.metadata.title || 'BlotWizard Western Blot Figure');
  pdfDoc.setAuthor(project.metadata.researcher || 'BlotWizard');
  pdfDoc.setCreator('BlotWizard (Reproducible Western Blot Figure Builder)');
  pdfDoc.setSubject(
    `Notebook: ${project.metadata.notebookId || 'N/A'} | Date: ${project.metadata.date || ''}`
  );

  const s = project.figureSettings;
  const fontSets = await embedFigureFontSets(pdfDoc, s.fontFamily, options.fontBytes);
  const page = pdfDoc.addPage([layout.widthPt, layout.heightPt]);
  const H = layout.heightPt;

  // Fill page background
  page.drawRectangle({
    x: 0,
    y: 0,
    width: layout.widthPt,
    height: layout.heightPt,
    color: hexToRgb(layout.backgroundColor),
  });

  // 1. Embedded uncropped blot images inside true vector clipping masks
  const borderCol = hexToRgb(s.borderColor || '#000000');
  const clipMode = options.clipMode ?? 'full';
  const targetDpi = options.targetDpi ?? s.targetDpi ?? 300;

  for (const ps of layout.placedStrips) {
    let pngBytes: Uint8Array;
    if (options.renderStripPng) {
      const res = await options.renderStripPng(ps.strip, project);
      pngBytes = res.pngBytes;
    } else {
      const fullCanvas = renderStripFullBlotCanvas(ps.strip, ps.blot);
      const { canvas: resampledCanvas } = resampleCanvasForTargetDpi(
        fullCanvas,
        ps.imgWidth,
        ps.imgHeight,
        targetDpi
      );
      pngBytes = await canvasToPngBytes(resampledCanvas);
    }

    const img = await pdfDoc.embedPng(pngBytes);

    const pdfStripBottomY = H - (ps.y + ps.height);

    // Optional padded crop mode trims excessive outer margin while preserving generous reveal room
    let drawImgX = ps.imgX;
    let drawImgY = H - (ps.imgY + ps.imgHeight);
    let drawImgW = ps.imgWidth;
    let drawImgH = ps.imgHeight;

    if (clipMode === 'padded' && options.renderStripPng === undefined) {
      // Keep full image coordinates intact when full mode (default) or padded fallback
      drawImgX = ps.imgX;
      drawImgY = H - (ps.imgY + ps.imgHeight);
      drawImgW = ps.imgWidth;
      drawImgH = ps.imgHeight;
    }

    // Emit PDF graphics state with vector rectangular clipping path (re W n)
    page.pushOperators(
      pushGraphicsState(),
      rectangle(ps.x, pdfStripBottomY, ps.width, ps.height),
      clip(),
      endPath()
    );
    page.drawImage(img, {
      x: drawImgX,
      y: drawImgY,
      width: drawImgW,
      height: drawImgH,
    });
    page.pushOperators(popGraphicsState());

    // Crisp vector border rectangle on top
    if (s.showStripBorders && s.borderWidthPt > 0) {
      page.drawRectangle({
        x: ps.x,
        y: pdfStripBottomY,
        width: ps.width,
        height: ps.height,
        borderColor: borderCol,
        borderWidth: s.borderWidthPt,
      });
    }

    // Protein label (vertically centered next to strip)
    const pFont = pickSafePdfFont(fontSets, ps.strip.name, false, false);
    const pSize = s.proteinLabelSizePt;
    const pW = pFont.widthOfTextAtSize(ps.strip.name, pSize);
    const pCapHeight = pFont.heightAtSize(pSize, { descender: false });
    const pY = H - ps.proteinLabelY - pCapHeight * 0.36;
    const pX = ps.proteinLabelAnchor === 'end' ? ps.proteinLabelX - pW : ps.proteinLabelX;
    page.drawText(ps.strip.name, {
      x: pX,
      y: pY,
      size: pSize,
      font: pFont,
      color: rgb(0, 0, 0),
    });

    // Molecular weight ticks + labels
    const mwSize = s.mwLabelSizePt;
    for (const m of ps.mwMarkers) {
      const my = H - m.y;
      page.drawLine({
        start: { x: m.tickStartX, y: my },
        end: { x: m.tickEndX, y: my },
        thickness: Math.max(0.75, s.borderWidthPt * 0.85),
        color: borderCol,
      });
      const mwFont = pickSafePdfFont(fontSets, m.label, false, false);
      const mwCapH = mwFont.heightAtSize(mwSize, { descender: false });
      const tw = mwFont.widthOfTextAtSize(m.label, mwSize);
      const tx = m.anchor === 'end' ? m.textX - tw : m.textX;
      page.drawText(m.label, {
        x: tx,
        y: my - mwCapH * 0.35,
        size: mwSize,
        font: mwFont,
        color: rgb(0, 0, 0),
      });
    }
  }

  // Optional kDa header
  if (layout.mwHeader) {
    const f = pickSafePdfFont(fontSets, layout.mwHeader.text, false, false);
    const size = s.mwLabelSizePt;
    const tw = f.widthOfTextAtSize(layout.mwHeader.text, size);
    const x = layout.mwHeader.anchor === 'end' ? layout.mwHeader.x - tw : layout.mwHeader.x;
    page.drawText(layout.mwHeader.text, {
      x,
      y: H - layout.mwHeader.y,
      size,
      font: f,
      color: rgb(0, 0, 0),
    });
  }

function drawRichPdfText(
  page: ReturnType<PDFDocument['addPage']>,
  fontSets: Awaited<ReturnType<typeof embedFigureFontSets>>,
  opts: {
    text: string;
    runs?: RichTextRun[];
    x: number;
    yPdf: number;
    fontSizePt: number;
    angleDeg: number;
    color: ReturnType<typeof rgb>;
    anchor: 'start' | 'middle' | 'end';
    baseBold: boolean;
    baseItalic: boolean;
  }
): void {
  const runs: RichTextRun[] =
    opts.runs && opts.runs.length > 0
      ? opts.runs
      : opts.text
        ? [{ text: opts.text, bold: opts.baseBold, italic: opts.baseItalic }]
        : [];
  if (runs.length === 0) return;

  const baseSize = opts.fontSizePt;
  const measured = runs.map((run) => {
    const font = pickSafePdfFont(fontSets, run.text, run.bold, run.italic);
    const runSize = run.script ? baseSize * 0.72 : baseSize;
    const width = font.widthOfTextAtSize(run.text, runSize);
    const yOffset =
      run.script === 'sup' ? baseSize * 0.34 : run.script === 'sub' ? -baseSize * 0.2 : 0;
    return { run, font, runSize, width, yOffset };
  });

  const totalWidth = measured.reduce((sum, m) => sum + m.width, 0);
  // Screen/Canvas uses clockwise-positive; PDF uses CCW-positive
  const pdfAngle = -opts.angleDeg;
  const hasAngle = Math.abs(pdfAngle) > 0.5;
  const radPdf = (pdfAngle * Math.PI) / 180;
  const cosA = hasAngle ? Math.cos(radPdf) : 1;
  const sinA = hasAngle ? Math.sin(radPdf) : 0;

  let sCur =
    opts.anchor === 'middle' ? -totalWidth / 2 : opts.anchor === 'end' ? -totalWidth : 0;
  for (const m of measured) {
    const runX = opts.x + sCur * cosA - m.yOffset * sinA;
    const runY = opts.yPdf + sCur * sinA + m.yOffset * cosA;
    page.drawText(m.run.text, {
      x: runX,
      y: runY,
      size: m.runSize,
      font: m.font,
      color: opts.color,
      rotate: hasAngle ? degrees(pdfAngle) : undefined,
    });
    sCur += m.width;
  }
}

  // 2. Lane labels (angled or horizontal, styled color/bold/italic + rich inline runs)
  for (const lane of layout.placedLanes) {
    drawRichPdfText(page, fontSets, {
      text: lane.text,
      runs: lane.runs,
      x: lane.x,
      yPdf: H - lane.y,
      fontSizePt: s.laneLabelSizePt,
      angleDeg: lane.angleDeg,
      color: hexToRgb(lane.color),
      anchor: lane.anchor,
      baseBold: lane.bold,
      baseItalic: lane.italic,
    });
  }

  // 3. Top and Bottom Group Brackets
  for (const g of layout.placedGroups) {
    const col = hexToRgb(g.color);
    const lineY = H - g.lineY;
    if (g.showLine) {
      page.drawLine({
        start: { x: g.lineX1, y: lineY },
        end: { x: g.lineX2, y: lineY },
        thickness: Math.max(0.85, s.borderWidthPt * 0.9),
        color: col,
      });
    }
    drawRichPdfText(page, fontSets, {
      text: g.label,
      runs: g.runs,
      x: g.textX,
      yPdf: H - g.textY,
      fontSizePt: s.groupLabelSizePt,
      angleDeg: 0,
      color: col,
      anchor: 'middle',
      baseBold: g.bold,
      baseItalic: false,
    });
  }

  // 3b. Nested multi-tier annotation table primitives
  for (const prim of layout.placedAnnotations) {
    if (prim.kind === 'line') {
      page.drawLine({
        start: { x: prim.x1, y: H - prim.y1 },
        end: { x: prim.x2, y: H - prim.y2 },
        thickness: prim.strokeWidthPt,
        color: hexToRgb(prim.color),
      });
    } else if (prim.kind === 'polygon') {
      if (prim.points.length < 2) continue;
      const ops = [pushGraphicsState()];
      if (prim.fill) ops.push(setFillingColor(hexToRgb(prim.fill)));
      if (prim.stroke) {
        ops.push(setStrokingColor(hexToRgb(prim.stroke)));
        ops.push(setLineWidth(prim.strokeWidthPt));
      }
      ops.push(moveTo(prim.points[0][0], H - prim.points[0][1]));
      for (let pi = 1; pi < prim.points.length; pi++) {
        ops.push(lineTo(prim.points[pi][0], H - prim.points[pi][1]));
      }
      ops.push(closePath());
      if (prim.fill && prim.stroke) ops.push(fillAndStroke());
      else if (prim.fill) ops.push(fill());
      else if (prim.stroke) ops.push(stroke());
      else ops.push(endPath());
      ops.push(popGraphicsState());
      page.pushOperators(...ops);
    } else {
      drawRichPdfText(page, fontSets, {
        text: prim.text,
        runs: prim.runs,
        x: prim.x,
        yPdf: H - prim.y,
        fontSizePt: prim.fontSizePt,
        angleDeg: prim.angleDeg,
        color: hexToRgb(prim.color),
        anchor: prim.anchor,
        baseBold: prim.bold,
        baseItalic: prim.italic,
      });
    }
  }

  // 4. Footer / caption block (supports rich inline runs: bold, italic, superscript, subscript)
  for (const line of layout.placedFooter) {
    drawRichPdfText(page, fontSets, {
      text: line.text,
      runs: line.runs,
      x: line.x,
      yPdf: H - line.y,
      fontSizePt: s.fontSizePt,
      angleDeg: 0,
      color: rgb(0, 0, 0),
      anchor: line.align === 'center' ? 'middle' : 'start',
      baseBold: false,
      baseItalic: false,
    });
  }

  return pdfDoc.save();
}
