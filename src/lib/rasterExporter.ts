import { type ProjectData, getFigureFontCssStack } from '../types/project';
import { computeFigureLayout } from './figureLayout';
import { renderStripFullBlotCanvas, resampleCanvasForTargetDpi } from './imageRenderer';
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

  // 2. Lane labels
  ctx.textBaseline = 'alphabetic';
  for (const lane of layout.placedLanes) {
    const weight = lane.bold ? '700' : '400';
    const style = lane.italic ? 'italic' : 'normal';
    ctx.save();
    ctx.translate(lane.x, lane.y);
    if (Math.abs(lane.angleDeg) > 0.5) {
      ctx.rotate((lane.angleDeg * Math.PI) / 180);
    }
    ctx.font = `${style} ${weight} ${s.laneLabelSizePt}px ${FONT_STACK}`;
    ctx.fillStyle = lane.color || '#000000';
    ctx.textAlign = lane.anchor === 'middle' ? 'center' : lane.anchor === 'end' ? 'right' : 'left';
    ctx.fillText(lane.text, 0, 0);
    ctx.restore();
  }

  // 3. Group brackets
  for (const g of layout.placedGroups) {
    ctx.strokeStyle = g.color || '#000000';
    ctx.fillStyle = g.color || '#000000';
    ctx.lineWidth = Math.max(0.85, s.borderWidthPt * 0.9);
    if (g.showLine) {
      ctx.beginPath();
      ctx.moveTo(g.lineX1, g.lineY);
      ctx.lineTo(g.lineX2, g.lineY);
      ctx.stroke();
    }
    ctx.font = `${g.bold ? '700' : '400'} ${s.groupLabelSizePt}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(g.label, g.textX, g.textY);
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
      const weight = prim.bold ? '700' : '400';
      const style = prim.italic ? 'italic' : 'normal';
      ctx.save();
      ctx.translate(prim.x, prim.y);
      if (Math.abs(prim.angleDeg) > 0.5) {
        ctx.rotate((prim.angleDeg * Math.PI) / 180);
      }
      ctx.font = `${style} ${weight} ${prim.fontSizePt}px ${FONT_STACK}`;
      ctx.fillStyle = prim.color || '#000000';
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign =
        prim.anchor === 'middle' ? 'center' : prim.anchor === 'end' ? 'right' : 'left';
      ctx.fillText(prim.text, 0, 0);
      ctx.restore();
    }
  }

  // 4. Footer lines
  ctx.fillStyle = '#000000';
  ctx.font = `400 ${s.fontSizePt}px ${FONT_STACK}`;
  ctx.textBaseline = 'alphabetic';
  for (const line of layout.placedFooter) {
    ctx.textAlign = line.align === 'center' ? 'center' : 'left';
    ctx.fillText(line.text, line.x, line.y);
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
