import { type ProjectData, getFigureFontCssStack } from '../types/project';
import { computeFigureLayout } from './figureLayout';
import { renderStripFullBlotCanvas, resampleCanvasForTargetDpi } from './imageRenderer';
import type { RichTextRun } from './richText';
import { encodeTiffFromRgba } from './tiffEncoder';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function crc32Bytes(data: Uint8Array, start = 0, end = data.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c ^= data[i];
    for (let j = 0; j < 8; j++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Insert (or replace) a PNG `pHYs` chunk immediately after `IHDR` so image editors
 * read the exact physical DPI (pixels per meter, unit = 1).
 */
export function injectPngDpi(pngBytes: Uint8Array, dpi: number): Uint8Array {
  if (pngBytes.length < 33) return pngBytes;
  for (let i = 0; i < 8; i++) {
    if (pngBytes[i] !== PNG_SIGNATURE[i]) return pngBytes;
  }

  const pxPerMeter = Math.max(1, Math.round(dpi / 0.0254));
  const physChunk = new Uint8Array(4 + 4 + 9 + 4);
  const physView = new DataView(physChunk.buffer);
  physView.setUint32(0, 9, false); // data length
  // "pHYs"
  physChunk[4] = 0x70;
  physChunk[5] = 0x48;
  physChunk[6] = 0x59;
  physChunk[7] = 0x73;
  physView.setUint32(8, pxPerMeter, false);
  physView.setUint32(12, pxPerMeter, false);
  physChunk[16] = 1; // meter
  const crc = crc32Bytes(physChunk, 4, 17);
  physView.setUint32(17, crc, false);

  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const chunks: Uint8Array[] = [pngBytes.subarray(0, 8)];
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= pngBytes.length) {
    const length = view.getUint32(offset, false);
    const totalLen = 12 + length;
    if (offset + totalLen > pngBytes.length) return pngBytes;

    const t0 = pngBytes[offset + 4];
    const t1 = pngBytes[offset + 5];
    const t2 = pngBytes[offset + 6];
    const t3 = pngBytes[offset + 7];
    const isPhys = t0 === 0x70 && t1 === 0x48 && t2 === 0x59 && t3 === 0x73;
    const isIhdr = t0 === 0x49 && t1 === 0x48 && t2 === 0x44 && t3 === 0x52;

    if (!isPhys) {
      chunks.push(pngBytes.subarray(offset, offset + totalLen));
    }
    if (isIhdr && !inserted) {
      chunks.push(physChunk);
      inserted = true;
    }
    offset += totalLen;
  }

  if (!inserted) return pngBytes;

  const totalSize = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Render the exact figure layout onto a high-DPI HTMLCanvasElement (defaults to figureSettings.targetDpi or 300 DPI).
 */
export function renderFigureToHighDpiCanvas(project: ProjectData, dpi?: number): HTMLCanvasElement {
  const effectiveDpi = dpi ?? project.figureSettings.targetDpi ?? 300;
  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );
  const scale = effectiveDpi / 72;
  const s = project.figureSettings;
  const FONT_STACK = getFigureFontCssStack(s.fontFamily);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(layout.widthPt * scale));
  canvas.height = Math.max(1, Math.round(layout.heightPt * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Fill white background
  ctx.fillStyle = layout.backgroundColor || '#FFFFFF';
  ctx.fillRect(0, 0, layout.widthPt, layout.heightPt);

  // 1. Clipped blot strips
  for (const ps of layout.placedStrips) {
    const fullCanvas = renderStripFullBlotCanvas(ps.strip, ps.blot);
    const { canvas: drawCanvas } = resampleCanvasForTargetDpi(
      fullCanvas,
      ps.imgWidth,
      ps.imgHeight,
      effectiveDpi
    );

    ctx.save();
    ctx.beginPath();
    ctx.rect(ps.x, ps.y, ps.width, ps.height);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(drawCanvas, ps.imgX, ps.imgY, ps.imgWidth, ps.imgHeight);
    ctx.restore();

    if (s.showStripBorders && s.borderWidthPt > 0) {
      ctx.strokeStyle = s.borderColor || '#000000';
      ctx.lineWidth = s.borderWidthPt;
      ctx.strokeRect(ps.x, ps.y, ps.width, ps.height);
    }

    // Protein label
    ctx.fillStyle = '#000000';
    ctx.font = `400 ${s.proteinLabelSizePt}px ${FONT_STACK}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = ps.proteinLabelAnchor === 'end' ? 'right' : 'left';
    ctx.fillText(ps.strip.name, ps.proteinLabelX, ps.proteinLabelY);

    // MW markers
    ctx.font = `400 ${s.mwLabelSizePt}px ${FONT_STACK}`;
    ctx.strokeStyle = s.borderColor || '#000000';
    ctx.lineWidth = Math.max(0.75, s.borderWidthPt * 0.85);
    for (const m of ps.mwMarkers) {
      ctx.beginPath();
      ctx.moveTo(m.tickStartX, m.y);
      ctx.lineTo(m.tickEndX, m.y);
      ctx.stroke();
      ctx.textAlign = m.anchor === 'end' ? 'right' : 'left';
      ctx.fillText(m.label, m.textX, m.textY);
    }
  }

  // Optional kDa header
  if (layout.mwHeader) {
    ctx.fillStyle = '#000000';
    ctx.font = `400 ${s.mwLabelSizePt}px ${FONT_STACK}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = layout.mwHeader.anchor === 'end' ? 'right' : 'left';
    ctx.fillText(layout.mwHeader.text, layout.mwHeader.x, layout.mwHeader.y);
  }

function drawRichCanvasText(
  ctx: CanvasRenderingContext2D,
  fontStack: string,
  opts: {
    text: string;
    runs?: RichTextRun[];
    x: number;
    y: number;
    fontSizePt: number;
    angleDeg: number;
    color: string;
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

  ctx.save();
  ctx.translate(opts.x, opts.y);
  if (Math.abs(opts.angleDeg) > 0.5) {
    ctx.rotate((opts.angleDeg * Math.PI) / 180);
  }
  ctx.fillStyle = opts.color || '#000000';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const baseSize = opts.fontSizePt;
  const measured = runs.map((run) => {
    const runSize = run.script ? baseSize * 0.72 : baseSize;
    const fontSpec = `${run.italic ? 'italic ' : ''}${run.bold ? 700 : 400} ${runSize}px ${fontStack}`;
    ctx.font = fontSpec;
    const width = ctx.measureText(run.text).width;
    const yOffset =
      run.script === 'sup' ? -baseSize * 0.34 : run.script === 'sub' ? baseSize * 0.2 : 0;
    return { run, fontSpec, width, yOffset };
  });

  const totalWidth = measured.reduce((sum, m) => sum + m.width, 0);
  let cursorX =
    opts.anchor === 'middle' ? -totalWidth / 2 : opts.anchor === 'end' ? -totalWidth : 0;
  for (const m of measured) {
    ctx.font = m.fontSpec;
    ctx.fillText(m.run.text, cursorX, m.yOffset);
    cursorX += m.width;
  }
  ctx.restore();
}

  // 2. Lane labels
  for (const lane of layout.placedLanes) {
    drawRichCanvasText(ctx, FONT_STACK, {
      text: lane.text,
      runs: lane.runs,
      x: lane.x,
      y: lane.y,
      fontSizePt: s.laneLabelSizePt,
      angleDeg: lane.angleDeg,
      color: lane.color || '#000000',
      anchor: lane.anchor,
      baseBold: lane.bold,
      baseItalic: lane.italic,
    });
  }

  // 3. Group brackets
  for (const g of layout.placedGroups) {
    ctx.strokeStyle = g.color || '#000000';
    ctx.lineWidth = Math.max(0.85, s.borderWidthPt * 0.9);
    if (g.showLine) {
      ctx.beginPath();
      ctx.moveTo(g.lineX1, g.lineY);
      ctx.lineTo(g.lineX2, g.lineY);
      ctx.stroke();
    }
    drawRichCanvasText(ctx, FONT_STACK, {
      text: g.label,
      runs: g.runs,
      x: g.textX,
      y: g.textY,
      fontSizePt: s.groupLabelSizePt,
      angleDeg: 0,
      color: g.color || '#000000',
      anchor: 'middle',
      baseBold: g.bold,
      baseItalic: false,
    });
  }

  // 3b. Nested multi-tier annotation table primitives
  for (const prim of layout.placedAnnotations) {
    if (prim.kind === 'line') {
      ctx.strokeStyle = prim.color || '#000000';
      ctx.lineWidth = prim.strokeWidthPt;
      ctx.beginPath();
      ctx.moveTo(prim.x1, prim.y1);
      ctx.lineTo(prim.x2, prim.y2);
      ctx.stroke();
    } else if (prim.kind === 'polygon') {
      if (prim.points.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(prim.points[0][0], prim.points[0][1]);
      for (let pi = 1; pi < prim.points.length; pi++) {
        ctx.lineTo(prim.points[pi][0], prim.points[pi][1]);
      }
      ctx.closePath();
      if (prim.fill) {
        ctx.fillStyle = prim.fill;
        ctx.fill();
      }
      if (prim.stroke) {
        ctx.strokeStyle = prim.stroke;
        ctx.lineWidth = prim.strokeWidthPt;
        ctx.stroke();
      }
    } else {
      drawRichCanvasText(ctx, FONT_STACK, {
        text: prim.text,
        runs: prim.runs,
        x: prim.x,
        y: prim.y,
        fontSizePt: prim.fontSizePt,
        angleDeg: prim.angleDeg,
        color: prim.color || '#000000',
        anchor: prim.anchor,
        baseBold: prim.bold,
        baseItalic: prim.italic,
      });
    }
  }

  // 4. Footer lines (supports rich inline runs: bold, italic, superscript, subscript)
  for (const line of layout.placedFooter) {
    drawRichCanvasText(ctx, FONT_STACK, {
      text: line.text,
      runs: line.runs,
      x: line.x,
      y: line.y,
      fontSizePt: s.fontSizePt,
      angleDeg: 0,
      color: '#000000',
      anchor: line.align === 'center' ? 'middle' : 'start',
      baseBold: false,
      baseItalic: false,
    });
  }

  return canvas;
}

export async function exportFlattenedPng(project: ProjectData, dpi?: number): Promise<Blob> {
  const effectiveDpi = dpi ?? project.figureSettings.targetDpi ?? 300;
  const canvas = renderFigureToHighDpiCanvas(project, effectiveDpi);
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to export PNG'));
    }, 'image/png');
  });
  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  const withPhys = injectPngDpi(rawBytes, effectiveDpi);
  return new Blob(
    [withPhys.buffer.slice(withPhys.byteOffset, withPhys.byteOffset + withPhys.byteLength) as ArrayBuffer],
    { type: 'image/png' }
  );
}

export function exportFlattenedTiff(project: ProjectData, dpi?: number): Uint8Array {
  const effectiveDpi = dpi ?? project.figureSettings.targetDpi ?? 300;
  const canvas = renderFigureToHighDpiCanvas(project, effectiveDpi);
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return encodeTiffFromRgba(imgData.data, canvas.width, canvas.height, effectiveDpi);
}

export function triggerDownload(data: Blob | Uint8Array, filename: string, mime?: string): void {
  const blob =
    data instanceof Blob
      ? data
      : new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer], {
          type: mime || 'application/octet-stream',
        });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
