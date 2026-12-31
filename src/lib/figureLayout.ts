import type {
  BlotAsset,
  BlotStrip,
  DisplayUnit,
  FigureFontFamily,
  FigureSettings,
  GroupBracket,
  LaneItem,
} from '../types/project';
import { resolveStripLaneMarks } from './laneDetection';

export const PT_PER_IN = 72;
export const PT_PER_MM = 72 / 25.4;

export function ptToUnit(pt: number, unit: DisplayUnit): number {
  if (unit === 'in') return pt / PT_PER_IN;
  if (unit === 'mm') return pt / PT_PER_MM;
  return pt;
}

export function unitToPt(val: number, unit: DisplayUnit): number {
  if (unit === 'in') return val * PT_PER_IN;
  if (unit === 'mm') return val * PT_PER_MM;
  return val;
}

export function formatDimInUnit(pt: number, unit: DisplayUnit): string {
  const v = ptToUnit(pt, unit);
  if (unit === 'in') return v.toFixed(2);
  if (unit === 'mm') return v.toFixed(1);
  return Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1);
}

export interface PlacedMwMarker {
  id: string;
  label: string;
  kDa: number;
  y: number;
  tickStartX: number;
  tickEndX: number;
  textX: number;
  textY: number;
  anchor: 'end' | 'start';
}

export interface StripLaneAlignmentInfo {
  aligned: boolean;
  isReference: boolean;
  scaleRatio: number;
  shiftPt: number;
  maxResidualPt: number;
}

export interface PlacedStrip {
  strip: BlotStrip;
  blot: BlotAsset;
  x: number;
  y: number;
  width: number;
  height: number;
  fullRotWidth: number;
  fullRotHeight: number;
  /** Full uncropped rotated blot placement in top-left pt coordinates (for clipping mask) */
  imgX: number;
  imgY: number;
  imgWidth: number;
  imgHeight: number;
  proteinLabelX: number;
  proteinLabelY: number;
  proteinLabelAnchor: 'start' | 'end';
  mwMarkers: PlacedMwMarker[];
  laneAlignment?: StripLaneAlignmentInfo;
  /** True effective print resolution in pixels per inch at the strip's rendered physical width. */
  effectivePpi: number;
}

export interface PlacedLaneLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  angleDeg: number;
  color: string;
  bold: boolean;
  italic: boolean;
  anchor: 'start' | 'middle' | 'end';
}

export interface PlacedGroupBracket {
  id: string;
  label: string;
  position: 'top' | 'bottom';
  tier: number;
  lineX1: number;
  lineX2: number;
  lineY: number;
  textX: number;
  textY: number;
  color: string;
  bold: boolean;
  showLine: boolean;
}

export interface PlacedFooterLine {
  text: string;
  x: number;
  y: number;
  align: 'left' | 'center';
}

export interface FigureLayout {
  widthPt: number;
  heightPt: number;
  stripsAreaX: number;
  stripsAreaY: number;
  stripsAreaWidth: number;
  stripsAreaHeight: number;
  mwHeader?: { text: string; x: number; y: number; anchor: 'end' | 'start' };
  placedStrips: PlacedStrip[];
  placedLanes: PlacedLaneLabel[];
  placedGroups: PlacedGroupBracket[];
  placedFooter: PlacedFooterLine[];
  backgroundColor: string;
  canonicalLaneCentersPt: number[];
  hasLaneAlignment: boolean;
}

/** Deterministic text width estimate in pt (matches Liberation Sans / Serif / Mono closely). */
export function estimateTextWidth(
  text: string,
  fontSizePt: number,
  bold = false,
  fontFamily?: FigureFontFamily
): number {
  if (fontFamily === 'courier') {
    return text.length * 0.6 * fontSizePt;
  }
  let w = 0;
  for (const ch of text) {
    if (ch === 'i' || ch === 'l' || ch === 'I' || ch === '.' || ch === ',' || ch === ':' || ch === ' ') {
      w += 0.28;
    } else if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W' || ch === 'μ') {
      w += 0.82;
    } else if (ch >= 'A' && ch <= 'Z') {
      w += 0.67;
    } else if (ch === '-' || ch === '–') {
      w += 0.34;
    } else if (ch >= '0' && ch <= '9') {
      w += 0.56;
    } else {
      w += 0.54;
    }
  }
  const familyScale = fontFamily === 'times' || fontFamily === 'georgia' ? 0.95 : 1.0;
  return w * fontSizePt * familyScale * (bold ? 1.05 : 1.0);
}

function getRotatedDims(w: number, h: number, deg: number): { width: number; height: number } {
  const norm = ((deg % 360) + 360) % 360;
  if (Math.abs(norm) < 1e-4 || Math.abs(norm - 180) < 1e-4) return { width: w, height: h };
  if (Math.abs(norm - 90) < 1e-4 || Math.abs(norm - 270) < 1e-4) return { width: h, height: w };
  const rad = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return { width: Math.ceil(w * c + h * s), height: Math.ceil(w * s + h * c) };
}

export function getLaneCenterX(
  laneIndex: number,
  lanes: LaneItem[],
  stripX: number,
  stripWidth: number
): number {
  const lane = lanes[laneIndex];
  if (lane && lane.xNormalized !== undefined && Number.isFinite(lane.xNormalized)) {
    return stripX + lane.xNormalized * stripWidth;
  }
  const n = Math.max(1, lanes.length);
  return stripX + ((laneIndex + 0.5) / n) * stripWidth;
}

export function getLaneSpanX(
  startIdx: number,
  endIdx: number,
  lanes: LaneItem[],
  stripX: number,
  stripWidth: number
): [number, number] {
  const n = Math.max(1, lanes.length);
  const s = Math.max(0, Math.min(n - 1, startIdx));
  const e = Math.max(s, Math.min(n - 1, endIdx));
  const slotW = stripWidth / n;
  const c1 = getLaneCenterX(s, lanes, stripX, stripWidth);
  const c2 = getLaneCenterX(e, lanes, stripX, stripWidth);
  const pad = Math.min(slotW * 0.42, 14);
  return [Math.max(stripX, c1 - pad), Math.min(stripX + stripWidth, c2 + pad)];
}

export function computeFigureLayout(
  blots: BlotAsset[],
  strips: BlotStrip[],
  lanes: LaneItem[],
  groups: GroupBracket[],
  settings: FigureSettings
): FigureLayout {
  const blotMap = new Map(blots.map((b) => [b.id, b]));
  const visibleStrips = strips.filter((s) => s.visibleInFigure && blotMap.has(s.blotId));

  const stripW = Math.max(16, settings.stripWidthPt);
  const pad = Math.max(4, settings.paddingPt);
  const tickLen = settings.mwTickLengthPt;

  // Measure left and right margins dynamically from MW labels and protein names
  let maxMwLabelW = settings.showMwHeaderKda
    ? estimateTextWidth('kDa', settings.mwLabelSizePt, false, settings.fontFamily)
    : 0;
  let maxProteinLabelW = 0;

  for (const s of visibleStrips) {
    maxProteinLabelW = Math.max(
      maxProteinLabelW,
      estimateTextWidth(s.name, settings.proteinLabelSizePt, false, settings.fontFamily)
    );
    for (const m of s.mwMarkers) {
      if (!m.visible) continue;
      maxMwLabelW = Math.max(
        maxMwLabelW,
        estimateTextWidth(String(m.kDa), settings.mwLabelSizePt, false, settings.fontFamily)
      );
    }
  }

  const mwColW = maxMwLabelW > 0 ? maxMwLabelW + tickLen + 8 : 0;
  const proteinColW = maxProteinLabelW > 0 ? maxProteinLabelW + 12 : 0;

  const leftMargin =
    pad +
    (settings.mwSide === 'left' ? mwColW : 0) +
    (settings.proteinLabelSide === 'left' ? proteinColW : 0);
  const rightMargin =
    pad +
    (settings.mwSide === 'right' ? mwColW : 0) +
    (settings.proteinLabelSide === 'right' ? proteinColW : 0);

  // Measure top group brackets & angled lane labels
  const topGroups = groups.filter((g) => g.position === 'top');
  const bottomGroups = groups.filter((g) => g.position === 'bottom');
  const maxTopTier = topGroups.length > 0 ? Math.max(...topGroups.map((g) => g.tier)) + 1 : 0;
  const maxBottomTier = bottomGroups.length > 0 ? Math.max(...bottomGroups.map((g) => g.tier)) + 1 : 0;

  const groupRowH = settings.groupLabelSizePt + 8;
  const topGroupsH = maxTopTier > 0 ? maxTopTier * groupRowH + 4 : 0;

  const nonSpacerLanes = lanes.filter((l) => !l.isSpacer && l.label.trim().length > 0);
  const angleDeg = settings.laneLabelAngleDeg;
  const angleRad = (Math.abs(angleDeg) * Math.PI) / 180;
  let laneLabelsH = 0;
  let laneRightOverhang = 0;
  let laneLeftOverhang = 0;

  // Determine canonical normalized lane centers [0..1] when cross-gel lane alignment is active
  const alignEnabled = settings.alignStripsToLanes !== false;
  const markedStrips = alignEnabled
    ? visibleStrips.filter((s) => s.laneMarks && s.laneMarks.length > 0)
    : [];
  const refStrip = markedStrips.length > 0 && lanes.length > 0 ? markedStrips[0] : null;
  const hasLaneAlignment = refStrip !== null;
  const canonicalU: number[] = [];

  if (refStrip) {
    const refMarks = resolveStripLaneMarks(refStrip, lanes);
    const refCropW = Math.max(1, refStrip.crop.width);
    for (let i = 0; i < lanes.length; i++) {
      const m = refMarks[i];
      if (m && Number.isFinite(m.centerXPx)) {
        canonicalU.push((m.centerXPx - refStrip.crop.x) / refCropW);
      } else {
        canonicalU.push((i + 0.5) / Math.max(1, lanes.length));
      }
    }
  } else {
    const n = Math.max(1, lanes.length);
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i];
      if (lane && lane.xNormalized !== undefined && Number.isFinite(lane.xNormalized)) {
        canonicalU.push(lane.xNormalized);
      } else {
        canonicalU.push((i + 0.5) / n);
      }
    }
  }

  const getCanonicalLocalX = (idx: number): number => {
    const u = canonicalU[idx];
    if (u !== undefined && Number.isFinite(u)) return u * stripW;
    return ((idx + 0.5) / Math.max(1, lanes.length)) * stripW;
  };

  if (nonSpacerLanes.length > 0) {
    let maxLaneTextW = 0;
    for (const l of nonSpacerLanes) {
      maxLaneTextW = Math.max(
        maxLaneTextW,
        estimateTextWidth(l.label, settings.laneLabelSizePt, l.bold, settings.fontFamily)
      );
    }
    const sinA = Math.sin(angleRad);
    const cosA = Math.cos(angleRad);
    laneLabelsH = maxLaneTextW * sinA + settings.laneLabelSizePt * cosA + 8;
    // Account for rightmost angled lane text extending past strip right edge
    if (angleDeg < -1) {
      for (let i = 0; i < lanes.length; i++) {
        if (lanes[i].isSpacer || !lanes[i].label.trim()) continue;
        const tw = estimateTextWidth(lanes[i].label, settings.laneLabelSizePt, lanes[i].bold, settings.fontFamily);
        const cx = getCanonicalLocalX(i);
        const endX = cx + tw * cosA;
        if (endX > stripW) {
          laneRightOverhang = Math.max(laneRightOverhang, endX - stripW + 6);
        }
      }
    } else if (angleDeg > 1) {
      for (let i = 0; i < lanes.length; i++) {
        if (lanes[i].isSpacer || !lanes[i].label.trim()) continue;
        const tw = estimateTextWidth(lanes[i].label, settings.laneLabelSizePt, lanes[i].bold, settings.fontFamily);
        const cx = getCanonicalLocalX(i);
        const startX = cx - tw * cosA;
        if (startX < 0) {
          laneLeftOverhang = Math.max(laneLeftOverhang, -startX + 6);
        }
      }
    }
  }

  const stripsAreaX = Math.max(leftMargin, pad + laneLeftOverhang);
  const stripsAreaY = pad + topGroupsH + laneLabelsH;
  const canonicalLaneCentersPt = canonicalU.map((u) => stripsAreaX + u * stripW);

  // Compute smart horizontal pad for group brackets using canonical spacing
  let minNeighborDist = stripW / Math.max(1, lanes.length);
  if (canonicalLaneCentersPt.length >= 2) {
    const sortedC = [...canonicalLaneCentersPt].sort((a, b) => a - b);
    let minD = Infinity;
    for (let i = 1; i < sortedC.length; i++) {
      const d = sortedC[i] - sortedC[i - 1];
      if (d > 0.5 && d < minD) minD = d;
    }
    if (Number.isFinite(minD)) minNeighborDist = minD;
  }
  const getCanonicalSpanX = (startIdx: number, endIdx: number): [number, number] => {
    const n = Math.max(1, lanes.length);
    const sIdx = Math.max(0, Math.min(n - 1, startIdx));
    const eIdx = Math.max(sIdx, Math.min(n - 1, endIdx));
    if (!hasLaneAlignment) {
      return getLaneSpanX(sIdx, eIdx, lanes, stripsAreaX, stripW);
    }
    const c1 = canonicalLaneCentersPt[sIdx] ?? stripsAreaX;
    const c2 = canonicalLaneCentersPt[eIdx] ?? stripsAreaX + stripW;
    const gPad = Math.min(minNeighborDist * 0.42, 14);
    return [Math.max(stripsAreaX, Math.min(c1, c2) - gPad), Math.min(stripsAreaX + stripW, Math.max(c1, c2) + gPad)];
  };

  // Stack strips vertically
  const placedStrips: PlacedStrip[] = [];
  let cursorY = stripsAreaY;

  for (let i = 0; i < visibleStrips.length; i++) {
    const s = visibleStrips[i];
    const blot = blotMap.get(s.blotId)!;
    const ch = blot.channels[s.channel];
    const rotDims = getRotatedDims(ch.width, ch.height, s.rotationDeg);

    const cropW = Math.max(1, s.crop.width);
    const cropH = Math.max(1, s.crop.height);
    const baseScaleX = stripW / cropW;
    const sx = stripsAreaX + s.xOffsetPt;
    const sy = cursorY;

    let scaleX = baseScaleX;
    let stripH =
      s.customHeightPt && s.customHeightPt > 8 ? s.customHeightPt : (cropH / cropW) * stripW;
    let scaleY = stripH / cropH;
    let imgX = sx - s.crop.x * scaleX;
    let laneAlignment: StripLaneAlignmentInfo | undefined;

    if (refStrip && s.laneMarks && s.laneMarks.length > 0 && lanes.length > 0) {
      const stripMarks = resolveStripLaneMarks(s, lanes);
      const pairs: { x: number; X: number }[] = [];
      for (let k = 0; k < lanes.length; k++) {
        const m = stripMarks[k];
        const targetX = canonicalLaneCentersPt[k];
        if (m && Number.isFinite(m.centerXPx) && Number.isFinite(targetX)) {
          pairs.push({ x: m.centerXPx, X: targetX });
        }
      }

      const isRef = s.id === refStrip.id;
      let alpha = baseScaleX;
      let beta = sx - s.crop.x * baseScaleX;
      let aligned = false;

      if (pairs.length >= 2) {
        let sumX = 0;
        let sumY = 0;
        for (const p of pairs) {
          sumX += p.x;
          sumY += p.X;
        }
        const meanX = sumX / pairs.length;
        const meanY = sumY / pairs.length;
        let varX = 0;
        let covXY = 0;
        for (const p of pairs) {
          const dx = p.x - meanX;
          varX += dx * dx;
          covXY += dx * (p.X - meanY);
        }
        if (varX > 1e-6) {
          const fitAlpha = covXY / varX;
          if (
            Number.isFinite(fitAlpha) &&
            fitAlpha >= 0.25 * baseScaleX &&
            fitAlpha <= 4 * baseScaleX
          ) {
            alpha = fitAlpha;
            beta = meanY - alpha * meanX;
            aligned = true;
          }
        }
      } else if (pairs.length === 1) {
        alpha = baseScaleX;
        beta = pairs[0].X - alpha * pairs[0].x;
        aligned = true;
      }

      if (aligned) {
        scaleX = alpha;
        scaleY =
          s.customHeightPt && s.customHeightPt > 8 ? s.customHeightPt / cropH : alpha;
        stripH =
          s.customHeightPt && s.customHeightPt > 8 ? s.customHeightPt : cropH * alpha;
        imgX = beta + s.xOffsetPt;

        let maxRes = 0;
        for (const p of pairs) {
          const res = Math.abs(beta + alpha * p.x - p.X);
          if (res > maxRes) maxRes = res;
        }
        laneAlignment = {
          aligned: true,
          isReference: isRef,
          scaleRatio: alpha / Math.max(1e-6, baseScaleX),
          shiftPt: imgX - (sx - s.crop.x * alpha),
          maxResidualPt: maxRes,
        };
      }
    }

    // Full uncropped rotated blot placement (so clip rect [sx, sy, stripW, stripH] reveals crop exactly)
    const imgY = sy - s.crop.y * scaleY;
    const imgWidth = rotDims.width * scaleX;
    const imgHeight = rotDims.height * scaleY;

    // MW markers mapped from full rotated blot yPx into strip height
    const mwMarkers: PlacedMwMarker[] = [];
    for (const m of s.mwMarkers) {
      if (!m.visible) continue;
      // Allow slight edge margin so markers sitting on crop border still show nicely
      if (m.yPx < s.crop.y - 6 || m.yPx > s.crop.y + s.crop.height + 6) continue;
      const relY = Math.max(0, Math.min(1, (m.yPx - s.crop.y) / cropH));
      const my = sy + relY * stripH;
      if (settings.mwSide === 'left') {
        mwMarkers.push({
          id: m.id,
          label: String(m.kDa),
          kDa: m.kDa,
          y: my,
          tickStartX: sx - tickLen,
          tickEndX: sx,
          textX: sx - tickLen - 3,
          textY: my,
          anchor: 'end',
        });
      } else {
        mwMarkers.push({
          id: m.id,
          label: String(m.kDa),
          kDa: m.kDa,
          y: my,
          tickStartX: sx + stripW,
          tickEndX: sx + stripW + tickLen,
          textX: sx + stripW + tickLen + 3,
          textY: my,
          anchor: 'start',
        });
      }
    }

    const proteinLabelX =
      settings.proteinLabelSide === 'right' ? sx + stripW + 9 : sx - 9;
    const proteinLabelAnchor = settings.proteinLabelSide === 'right' ? 'start' : 'end';

    placedStrips.push({
      strip: s,
      blot,
      x: sx,
      y: sy,
      width: stripW,
      height: stripH,
      fullRotWidth: rotDims.width,
      fullRotHeight: rotDims.height,
      imgX,
      imgY,
      imgWidth,
      imgHeight,
      proteinLabelX,
      proteinLabelY: sy + stripH / 2,
      proteinLabelAnchor,
      mwMarkers,
      laneAlignment,
      effectivePpi: (rotDims.width / Math.max(1e-6, imgWidth)) * PT_PER_IN,
    });

    cursorY += stripH + (i < visibleStrips.length - 1 ? settings.stripGapPt : 0);
  }

  const stripsAreaHeight = Math.max(0, cursorY - stripsAreaY);

  // Place lane labels right above the first strip
  const placedLanes: PlacedLaneLabel[] = [];
  const laneBaselineY = stripsAreaY - 5;
  for (let i = 0; i < lanes.length; i++) {
    const l = lanes[i];
    if (l.isSpacer || !l.label.trim()) continue;
    const cx = canonicalLaneCentersPt[i] ?? getLaneCenterX(i, lanes, stripsAreaX, stripW);
    let anchor: 'start' | 'middle' | 'end' = 'middle';
    if (angleDeg < -1) anchor = 'start';
    else if (angleDeg > 1) anchor = 'end';
    placedLanes.push({
      id: l.id,
      text: l.label,
      x: cx,
      y: laneBaselineY,
      angleDeg,
      color: l.color || '#000000',
      bold: l.bold,
      italic: l.italic,
      anchor,
    });
  }

  // Place group brackets
  const placedGroups: PlacedGroupBracket[] = [];
  for (const g of topGroups) {
    const [x1, x2] = getCanonicalSpanX(g.startLaneIdx, g.endLaneIdx);
    const lineY = pad + topGroupsH - g.tier * groupRowH - 4;
    placedGroups.push({
      id: g.id,
      label: g.label,
      position: 'top',
      tier: g.tier,
      lineX1: x1,
      lineX2: x2,
      lineY,
      textX: (x1 + x2) / 2,
      textY: lineY - 3.5,
      color: g.color || '#000000',
      bold: g.bold,
      showLine: g.showLine,
    });
  }

  for (const g of bottomGroups) {
    const [x1, x2] = getCanonicalSpanX(g.startLaneIdx, g.endLaneIdx);
    const lineY = cursorY + 7 + g.tier * groupRowH;
    placedGroups.push({
      id: g.id,
      label: g.label,
      position: 'bottom',
      tier: g.tier,
      lineX1: x1,
      lineX2: x2,
      lineY,
      textX: (x1 + x2) / 2,
      textY: lineY + settings.groupLabelSizePt + 2.5,
      color: g.color || '#000000',
      bold: g.bold,
      showLine: g.showLine,
    });
  }

  const bottomGroupsH = maxBottomTier > 0 ? maxBottomTier * groupRowH + 8 : 0;

  // Footer lines (e.g. "MOLM-14\n30 min")
  const footerRaw = settings.footerText.trim();
  const placedFooter: PlacedFooterLine[] = [];
  let footerH = 0;
  if (footerRaw.length > 0) {
    const lines = footerRaw.split(/\r?\n/);
    const lineH = settings.fontSizePt * 1.28;
    const footerStartY = cursorY + bottomGroupsH + settings.fontSizePt + 5;
    for (let i = 0; i < lines.length; i++) {
      placedFooter.push({
        text: lines[i],
        x: settings.footerAlign === 'center' ? stripsAreaX + stripW / 2 : stripsAreaX,
        y: footerStartY + i * lineH,
        align: settings.footerAlign,
      });
    }
    footerH = lines.length * lineH + 8;
  }

  const mwHeader =
    settings.showMwHeaderKda && visibleStrips.length > 0
      ? {
          text: 'kDa',
          x:
            settings.mwSide === 'left'
              ? stripsAreaX - tickLen - 3
              : stripsAreaX + stripW + tickLen + 3,
          y: stripsAreaY - 5,
          anchor: (settings.mwSide === 'left' ? 'end' : 'start') as 'end' | 'start',
        }
      : undefined;

  const totalW = stripsAreaX + stripW + Math.max(rightMargin, pad + laneRightOverhang);
  const totalH = cursorY + bottomGroupsH + footerH + pad;

  return {
    widthPt: Math.max(60, Math.ceil(totalW)),
    heightPt: Math.max(40, Math.ceil(totalH)),
    stripsAreaX,
    stripsAreaY,
    stripsAreaWidth: stripW,
    stripsAreaHeight,
    mwHeader,
    placedStrips,
    placedLanes,
    placedGroups,
    placedFooter,
    backgroundColor: settings.backgroundColor || '#FFFFFF',
    canonicalLaneCentersPt,
    hasLaneAlignment,
  };
}
