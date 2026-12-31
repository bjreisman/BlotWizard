import { type ProjectData, getFigureFontCssStack } from '../types/project';
import { computeFigureLayout } from './figureLayout';

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function stripSafeFileName(index: number, name: string): string {
  const clean = name
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'strip';
  return `${String(index + 1).padStart(2, '0')}_${clean}_full.tif`;
}

/**
 * Generates a non-vendor-locked SVG with `<clipPath>` masks linking directly
 * to physical uncompressed TIFF files (`../strips/*.tif`) in the workspace folder.
 * Opens cleanly in Affinity Designer, Adobe Illustrator, and Inkscape.
 */
export function exportLinkedSvg(
  project: ProjectData,
  relativeStripPaths: Record<string, string>
): string {
  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );
  const s = project.figureSettings;

  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  const fontStack = getFigureFontCssStack(s.fontFamily).replace(/"/g, "'");
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${layout.widthPt}pt" height="${layout.heightPt}pt" viewBox="0 0 ${layout.widthPt} ${layout.heightPt}" style="font-family: ${escapeXml(fontStack)};">`
  );

  lines.push('  <defs>');
  for (const ps of layout.placedStrips) {
    lines.push(`    <clipPath id="clip_${escapeXml(ps.strip.id)}">`);
    lines.push(`      <rect x="${ps.x.toFixed(2)}" y="${ps.y.toFixed(2)}" width="${ps.width.toFixed(2)}" height="${ps.height.toFixed(2)}" />`);
    lines.push('    </clipPath>');
  }
  lines.push('  </defs>');

  lines.push(`  <rect x="0" y="0" width="${layout.widthPt}" height="${layout.heightPt}" fill="${escapeXml(layout.backgroundColor)}" />`);

  // Strips with linked TIFF files inside vector clipPaths
  for (let i = 0; i < layout.placedStrips.length; i++) {
    const ps = layout.placedStrips[i];
    const href = relativeStripPaths[ps.strip.id] || `../strips/${stripSafeFileName(i, ps.strip.name)}`;

    lines.push(`  <g id="strip_${escapeXml(ps.strip.id)}">`);
    lines.push(`    <g clip-path="url(#clip_${escapeXml(ps.strip.id)})">`);
    lines.push(
      `      <image href="${escapeXml(href)}" xlink:href="${escapeXml(href)}" x="${ps.imgX.toFixed(2)}" y="${ps.imgY.toFixed(2)}" width="${ps.imgWidth.toFixed(2)}" height="${ps.imgHeight.toFixed(2)}" preserveAspectRatio="none" />`
    );
    lines.push('    </g>');

    if (s.showStripBorders && s.borderWidthPt > 0) {
      lines.push(
        `    <rect x="${ps.x.toFixed(2)}" y="${ps.y.toFixed(2)}" width="${ps.width.toFixed(2)}" height="${ps.height.toFixed(2)}" fill="none" stroke="${escapeXml(s.borderColor)}" stroke-width="${s.borderWidthPt}" />`
      );
    }

    lines.push(
      `    <text x="${ps.proteinLabelX.toFixed(2)}" y="${ps.proteinLabelY.toFixed(2)}" font-size="${s.proteinLabelSizePt}" fill="#000000" dominant-baseline="middle" text-anchor="${ps.proteinLabelAnchor}">${escapeXml(ps.strip.name)}</text>`
    );

    for (const m of ps.mwMarkers) {
      lines.push(
        `    <line x1="${m.tickStartX.toFixed(2)}" y1="${m.y.toFixed(2)}" x2="${m.tickEndX.toFixed(2)}" y2="${m.y.toFixed(2)}" stroke="${escapeXml(s.borderColor)}" stroke-width="${Math.max(0.75, s.borderWidthPt * 0.85).toFixed(2)}" />`
      );
      lines.push(
        `    <text x="${m.textX.toFixed(2)}" y="${m.textY.toFixed(2)}" font-size="${s.mwLabelSizePt}" fill="#000000" dominant-baseline="middle" text-anchor="${m.anchor}">${escapeXml(m.label)}</text>`
      );
    }
    lines.push('  </g>');
  }

  if (layout.mwHeader) {
    lines.push(
      `  <text x="${layout.mwHeader.x.toFixed(2)}" y="${layout.mwHeader.y.toFixed(2)}" font-size="${s.mwLabelSizePt}" fill="#000000" text-anchor="${layout.mwHeader.anchor}">${escapeXml(layout.mwHeader.text)}</text>`
    );
  }

  for (const lane of layout.placedLanes) {
    lines.push(
      `  <text transform="translate(${lane.x.toFixed(2)}, ${lane.y.toFixed(2)}) rotate(${lane.angleDeg})" font-size="${s.laneLabelSizePt}" font-weight="${lane.bold ? 700 : 400}" font-style="${lane.italic ? 'italic' : 'normal'}" fill="${escapeXml(lane.color)}" text-anchor="${lane.anchor}">${escapeXml(lane.text)}</text>`
    );
  }

  for (const g of layout.placedGroups) {
    if (g.showLine) {
      lines.push(
        `  <line x1="${g.lineX1.toFixed(2)}" y1="${g.lineY.toFixed(2)}" x2="${g.lineX2.toFixed(2)}" y2="${g.lineY.toFixed(2)}" stroke="${escapeXml(g.color)}" stroke-width="${Math.max(0.85, s.borderWidthPt * 0.9).toFixed(2)}" />`
      );
    }
    lines.push(
      `  <text x="${g.textX.toFixed(2)}" y="${g.textY.toFixed(2)}" font-size="${s.groupLabelSizePt}" font-weight="${g.bold ? 700 : 400}" fill="${escapeXml(g.color)}" text-anchor="middle">${escapeXml(g.label)}</text>`
    );
  }

  if (layout.placedAnnotations.length > 0) {
    lines.push('  <g id="lane_annotations">');
    for (const prim of layout.placedAnnotations) {
      if (prim.kind === 'line') {
        lines.push(
          `    <line x1="${prim.x1.toFixed(2)}" y1="${prim.y1.toFixed(2)}" x2="${prim.x2.toFixed(2)}" y2="${prim.y2.toFixed(2)}" stroke="${escapeXml(prim.color)}" stroke-width="${prim.strokeWidthPt.toFixed(2)}" />`
        );
      } else if (prim.kind === 'polygon') {
        const pts = prim.points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
        const fillAttr = prim.fill ? escapeXml(prim.fill) : 'none';
        const strokeAttr = prim.stroke ? escapeXml(prim.stroke) : 'none';
        lines.push(
          `    <polygon points="${pts}" fill="${fillAttr}" stroke="${strokeAttr}" stroke-width="${prim.strokeWidthPt.toFixed(2)}" />`
        );
      } else {
        const transformAttr =
          Math.abs(prim.angleDeg) > 0.5
            ? ` transform="translate(${prim.x.toFixed(2)}, ${prim.y.toFixed(2)}) rotate(${prim.angleDeg})"`
            : ` x="${prim.x.toFixed(2)}" y="${prim.y.toFixed(2)}"`;
        lines.push(
          `    <text${transformAttr} font-size="${prim.fontSizePt}" font-weight="${prim.bold ? 700 : 400}" font-style="${prim.italic ? 'italic' : 'normal'}" fill="${escapeXml(prim.color)}" text-anchor="${prim.anchor}">${escapeXml(prim.text)}</text>`
        );
      }
    }
    lines.push('  </g>');
  }

  for (const line of layout.placedFooter) {
    const anchor = line.align === 'center' ? 'middle' : 'start';
    lines.push(
      `  <text x="${line.x.toFixed(2)}" y="${line.y.toFixed(2)}" font-size="${s.fontSizePt}" fill="#000000" text-anchor="${anchor}">${escapeXml(line.text)}</text>`
    );
  }

  lines.push('</svg>');
  return lines.join('\n') + '\n';
}
