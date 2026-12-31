import type { ProjectData } from '../types/project';
import { computeFigureLayout } from './figureLayout';
import { renderRotatedBlotCanvas } from './imageRenderer';
import { encodeTiffFromRgba } from './tiffEncoder';

const FONT_STACK = '"Liberation Sans", "Helvetica Neue", Arial, Helvetica, sans-serif';

/**
 * Render the exact figure layout onto a high-DPI HTMLCanvasElement (300 or 600 DPI).
 */
export function renderFigureToHighDpiCanvas(project: ProjectData, dpi = 300): HTMLCanvasElement {
  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings
  );
  const scale = dpi / 72;
  const s = project.figureSettings;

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
    const ch = ps.blot.channels[ps.strip.channel];
    const fullCanvas = renderRotatedBlotCanvas(
      ch,
      ps.strip.levels,
      ps.strip.rotationDeg,
      ps.strip.flipH,
      ps.strip.flipV
    );

    ctx.save();
    ctx.beginPath();
    ctx.rect(ps.x, ps.y, ps.width, ps.height);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(fullCanvas, ps.imgX, ps.imgY, ps.imgWidth, ps.imgHeight);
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

export async function exportFlattenedPng(project: ProjectData, dpi = 300): Promise<Blob> {
  const canvas = renderFigureToHighDpiCanvas(project, dpi);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to export PNG'));
    }, 'image/png');
  });
}

export function exportFlattenedTiff(project: ProjectData, dpi = 300): Uint8Array {
  const canvas = renderFigureToHighDpiCanvas(project, dpi);
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return encodeTiffFromRgba(imgData.data, canvas.width, canvas.height, dpi);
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
