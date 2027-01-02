import {
  type BlotAsset,
  type BlotStrip,
  type CropRect,
  type DisplayUnit,
  type FigureFontFamily,
  type FigureSettings,
  type GroupBracket,
  type LaneAnnotationRow,
  type LaneItem,
  type QuantificationSettings,
  createDefaultMetadata,
  resolveMwUnitMode,
} from '../types/project';
import { computeRowSpans, normalizeBinaryCell } from './laneAnnotations';
import { resolveStripLaneMarks } from './laneDetection';
import { computeProjectQuantification } from './quantification';
import { type RichTextRun, parseRichTextLine, plainTextFromRuns } from './richText';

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
  clippingRisk?: boolean;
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
  /** Exact rotated-blot source rectangle exposed through the final figure clip mask (differs from strip.crop when aligned). */
  visibleCropPx: CropRect;
  /** True when the final visible source window reveals pixels outside the originally requested strip.crop. */
  revealsOutsideRequestedCrop: boolean;
  /** True when the final visible source window cuts off part of the originally requested strip.crop. */
  excludesRequestedCrop: boolean;
  /** True when the final clip window extends past the rotated blot bounds (empty background fill). */
  hasIncompleteImageCoverage: boolean;
  /** True when any edge of the final visible window differs materially from strip.crop. */
  cropWindowChanged: boolean;
  proteinLabelX: number;
  proteinLabelY: number;
  proteinLabelAnchor: 'start' | 'end';
  mwMarkers: PlacedMwMarker[];
  laneAlignment?: StripLaneAlignmentInfo;
  /** True effective native print resolution in pixels per inch at the strip's rendered physical width. */
  effectivePpi: number;
  /** Output resolution in DPI after downsampling to targetDpi (never upsampled). */
  outputDpi: number;
  /** True if native source resolution exceeds targetDpi and will be downsampled on export. */
  isDownsampled: boolean;
  /** True if native source resolution is below targetDpi (limited by the raw blot). */
  isBlotLimited: boolean;
}

export interface PlacedLaneLabel {
  id: string;
  text: string;
  runs?: RichTextRun[];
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
  runs?: RichTextRun[];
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
  runs: RichTextRun[];
  x: number;
  y: number;
  align: 'left' | 'center';
}

export interface PlacedAnnotationText {
  kind: 'text';
  id: string;
  rowId: string;
  text: string;
  runs?: RichTextRun[];
  x: number;
  y: number;
  fontSizePt: number;
  angleDeg: number;
  color: string;
  bold: boolean;
  italic: boolean;
  anchor: 'start' | 'middle' | 'end';
}

export interface PlacedAnnotationLine {
  kind: 'line';
  id: string;
  rowId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidthPt: number;
}

export interface PlacedAnnotationPolygon {
  kind: 'polygon';
  id: string;
  rowId: string;
  points: [number, number][];
  fill: string | null;
  stroke: string | null;
  strokeWidthPt: number;
}

export type PlacedAnnotationPrimitive =
  | PlacedAnnotationText
  | PlacedAnnotationLine
  | PlacedAnnotationPolygon;

export interface LabelCollisionInfo {
  source: 'lane' | 'annotation_row';
  rowId?: string;
  rowLabel?: string;
  leftLabel: string;
  rightLabel: string;
  spacingPt: number;
  requiredPt: number;
  overlapPt: number;
  angleDeg: number;
  fontSizePt: number;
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
  placedAnnotations: PlacedAnnotationPrimitive[];
  placedFooter: PlacedFooterLine[];
  backgroundColor: string;
  canonicalLaneCentersPt: number[];
  hasLaneAlignment: boolean;
  targetDpi: number;
  minNativePpi: number;
  minOutputDpi: number;
  anyBlotLimited: boolean;
  labelCollisions: LabelCollisionInfo[];
  hasLabelCollisions: boolean;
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

function estimateRichTextWidth(
  raw: string,
  fontSizePt: number,
  baseBold: boolean,
  baseItalic: boolean,
  fontFamily?: FigureFontFamily
): number {
  const runs = parseRichTextLine(raw, { bold: baseBold, italic: baseItalic });
  return runs.reduce(
    (sum, r) =>
      sum +
      estimateTextWidth(
        r.text,
        r.script ? fontSizePt * 0.72 : fontSizePt,
        r.bold,
        fontFamily
      ),
    0
  );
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
  settings: FigureSettings,
  annotationRows?: LaneAnnotationRow[],
  quantification?: QuantificationSettings
): FigureLayout {
  const blotMap = new Map(blots.map((b) => [b.id, b]));
  const visibleStrips = strips.filter((s) => s.visibleInFigure && blotMap.has(s.blotId));

  const stripW = Math.max(16, settings.stripWidthPt);
  const pad = Math.max(0, settings.paddingPt);
  const tickLen = settings.mwTickLengthPt;
  const targetDpi = settings.targetDpi ?? 300;

  const rawVisibleRows = (annotationRows ?? []).filter((r) => r.visible);
  // Lazily resolve live quantification bindings so ratio rows stay synced with densitometry
  const needsQuant = rawVisibleRows.some((r) => Boolean(r.quantBinding?.targetKey));
  const quantResult = needsQuant
    ? computeProjectQuantification({
        schemaVersion: 1,
        blots,
        strips,
        lanes,
        groups,
        annotationRows,
        figureSettings: settings,
        metadata: createDefaultMetadata(),
        quantification,
      })
    : null;

  const resolveBoundCells = (row: LaneAnnotationRow): string[] => {
    const qb = row.quantBinding;
    if (!qb?.targetKey || !quantResult) return row.cells;
    const targetRes = quantResult.targets.find((t) => t.target.key === qb.targetKey);
    if (!targetRes) {
      return lanes.map((lane) => (lane.isSpacer ? '' : '—'));
    }
    const metric = qb.metric ?? 'foldChange';
    const decimals = qb.decimals ?? 1;
    return lanes.map((lane, i) => {
      if (lane.isSpacer) return '';
      const qRow = targetRes.rows[i];
      if (!qRow) return '—';
      let val: number | null = null;
      if (metric === 'foldChange') val = qRow.foldChange;
      else if (metric === 'ratioToControl') val = qRow.ratioToControl;
      else if (metric === 'normalizedSignal') val = qRow.normalizedSignal;
      else if (metric === 'signal') val = qRow.measurement?.signal ?? null;
      if (val === null || !Number.isFinite(val)) return '—';
      return val.toFixed(decimals);
    });
  };

  const visibleAnnotationRows: LaneAnnotationRow[] = rawVisibleRows.map((r) =>
    r.quantBinding?.targetKey ? { ...r, cells: resolveBoundCells(r) } : r
  );

  const useTable = visibleAnnotationRows.length > 0;
  const topRows = visibleAnnotationRows.filter((r) => r.dock === 'top');
  const bottomRows: LaneAnnotationRow[] = visibleAnnotationRows.filter((r) => r.dock === 'bottom');
  const afterStripRowsByStripId = new Map<string, LaneAnnotationRow[]>();
  for (const r of visibleAnnotationRows) {
    if (r.dock !== 'after_strip') continue;
    const targetStrip = visibleStrips.find(
      (s) =>
        s.id === r.afterStripId ||
        (r.afterStripId && s.name.toLowerCase() === r.afterStripId.toLowerCase())
    );
    if (targetStrip) {
      const list = afterStripRowsByStripId.get(targetStrip.id) ?? [];
      list.push(r);
      afterStripRowsByStripId.set(targetStrip.id, list);
    } else {
      bottomRows.push(r);
    }
  }
  const hasTopTable = topRows.length > 0;
  const hasBottomTable = bottomRows.length > 0;
  const defaultRowLabelSide = settings.annotationRowLabelSide ?? 'left';
  const rowGapPt = settings.annotationRowGapPt ?? 3.5;

  // Measure left and right margins dynamically from MW labels, protein names, and table row headers
  const mwUnitMode = resolveMwUnitMode(settings);
  const formatMwLabel = (kDa: number) =>
    mwUnitMode === 'inline' ? `${kDa} kDa` : String(kDa);
  let maxMwLabelW = 0;
  let maxProteinLabelW = 0;
  let hasVisibleMwMarkers = false;

  for (const s of visibleStrips) {
    maxProteinLabelW = Math.max(
      maxProteinLabelW,
      estimateTextWidth(s.name, settings.proteinLabelSizePt, false, settings.fontFamily)
    );
    for (const m of s.mwMarkers) {
      if (!m.visible) continue;
      if (m.yPx < s.crop.y - 6 || m.yPx > s.crop.y + s.crop.height + 6) continue;
      hasVisibleMwMarkers = true;
      maxMwLabelW = Math.max(
        maxMwLabelW,
        estimateTextWidth(formatMwLabel(m.kDa), settings.mwLabelSizePt, false, settings.fontFamily)
      );
    }
  }
  if (hasVisibleMwMarkers && mwUnitMode === 'header') {
    maxMwLabelW = Math.max(
      maxMwLabelW,
      estimateTextWidth('kDa', settings.mwLabelSizePt, false, settings.fontFamily)
    );
  }

  let leftRowHeaderW = 0;
  let rightRowHeaderW = 0;
  if (useTable) {
    for (const r of visibleAnnotationRows) {
      const lbl = r.rowLabel.trim();
      if (!lbl) continue;
      const fs =
        r.fontSizePt ??
        (r.type === 'group' || r.type === 'wedge'
          ? settings.groupLabelSizePt
          : settings.laneLabelSizePt);
      const w = estimateRichTextWidth(lbl, fs, r.bold, false, settings.fontFamily) + 10;
      const side = r.rowLabelSide ?? defaultRowLabelSide;
      if (side === 'left') leftRowHeaderW = Math.max(leftRowHeaderW, w);
      else rightRowHeaderW = Math.max(rightRowHeaderW, w);
    }
  }

  const mwColW = maxMwLabelW > 0 ? maxMwLabelW + tickLen + 8 : 0;
  const proteinColW = maxProteinLabelW > 0 ? maxProteinLabelW + 12 : 0;

  const stripLeftColW =
    (settings.mwSide === 'left' ? mwColW : 0) +
    (settings.proteinLabelSide === 'left' ? proteinColW : 0);
  const stripRightColW =
    (settings.mwSide === 'right' ? mwColW : 0) +
    (settings.proteinLabelSide === 'right' ? proteinColW : 0);

  const leftMargin = pad + Math.max(stripLeftColW, leftRowHeaderW);
  const rightMargin = pad + Math.max(stripRightColW, rightRowHeaderW);

  // Measure legacy top/bottom group brackets & angled lane labels independently of each dock
  const topGroups = hasTopTable ? [] : groups.filter((g) => g.position === 'top');
  const bottomGroups = hasBottomTable ? [] : groups.filter((g) => g.position === 'bottom');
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

  const getRowFontSize = (row: LaneAnnotationRow): number =>
    row.fontSizePt ??
    (row.type === 'group' || row.type === 'wedge'
      ? settings.groupLabelSizePt
      : settings.laneLabelSizePt);

  const measureTableRowHeight = (row: LaneAnnotationRow): number => {
    const fs = getRowFontSize(row);
    if (row.type === 'group') {
      const style = row.lineStyle ?? 'line';
      const hasLine = style !== 'none';
      const tickH = style === 'bracket' ? 3 : 0;
      return fs + (hasLine ? 5 + tickH : 2);
    }
    if (row.type === 'binary') {
      return fs + 2.5;
    }
    if (row.type === 'wedge') {
      const wedgeH = row.wedgeHeightPt ?? 8;
      return Math.max(wedgeH, fs) + 2;
    }
    if (row.type === 'divider') {
      return 5;
    }
    // text row
    const rAngle = row.angleDeg ?? 0;
    if (Math.abs(rAngle) <= 1) {
      let maxLines = 1;
      for (let i = 0; i < lanes.length; i++) {
        if (lanes[i].isSpacer) continue;
        const raw = (row.cells[i] ?? '').trim();
        if (!raw) continue;
        maxLines = Math.max(maxLines, raw.split(/\r?\n/).length);
      }
      return maxLines * fs * 1.18 + 1.5;
    }
    const rRad = (Math.abs(rAngle) * Math.PI) / 180;
    const sinA = Math.sin(rRad);
    const cosA = Math.cos(rRad);
    let maxW = 0;
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i].isSpacer) continue;
      const raw = (row.cells[i] ?? '').trim();
      if (!raw) continue;
      const tw = estimateRichTextWidth(raw, fs, row.bold, row.italic, settings.fontFamily);
      maxW = Math.max(maxW, tw);
      const cx = getCanonicalLocalX(i);
      if (row.dock === 'top') {
        if (rAngle < -1) {
          const endX = cx + tw * cosA;
          if (endX > stripW) laneRightOverhang = Math.max(laneRightOverhang, endX - stripW + 6);
        } else if (rAngle > 1) {
          const startX = cx - tw * cosA;
          if (startX < 0) laneLeftOverhang = Math.max(laneLeftOverhang, -startX + 6);
        }
      } else {
        // bottom dock: text radiates downward away from blot
        if (rAngle < -1) {
          const startX = cx - tw * cosA;
          if (startX < 0) laneLeftOverhang = Math.max(laneLeftOverhang, -startX + 6);
        } else if (rAngle > 1) {
          const endX = cx + tw * cosA;
          if (endX > stripW) laneRightOverhang = Math.max(laneRightOverhang, endX - stripW + 6);
        }
      }
    }
    return maxW * sinA + fs * cosA + 4;
  };

  let topTableH = 0;
  let topRowHeights: number[] = [];
  let bottomRowHeights: number[] = [];

  if (hasTopTable) {
    topRowHeights = topRows.map(measureTableRowHeight);
    topTableH =
      topRowHeights.reduce((a, b) => a + b, 0) +
      Math.max(0, topRows.length - 1) * rowGapPt +
      5;
  } else if (nonSpacerLanes.length > 0) {
    let maxLaneTextW = 0;
    for (const l of nonSpacerLanes) {
      maxLaneTextW = Math.max(
        maxLaneTextW,
        estimateRichTextWidth(l.label, settings.laneLabelSizePt, l.bold, l.italic, settings.fontFamily)
      );
    }
    const sinA = Math.sin(angleRad);
    const cosA = Math.cos(angleRad);
    laneLabelsH = maxLaneTextW * sinA + settings.laneLabelSizePt * cosA + 8;
    // Account for rightmost angled lane text extending past strip right edge
    if (angleDeg < -1) {
      for (let i = 0; i < lanes.length; i++) {
        if (lanes[i].isSpacer || !lanes[i].label.trim()) continue;
        const tw = estimateRichTextWidth(lanes[i].label, settings.laneLabelSizePt, lanes[i].bold, lanes[i].italic, settings.fontFamily);
        const cx = getCanonicalLocalX(i);
        const endX = cx + tw * cosA;
        if (endX > stripW) {
          laneRightOverhang = Math.max(laneRightOverhang, endX - stripW + 6);
        }
      }
    } else if (angleDeg > 1) {
      for (let i = 0; i < lanes.length; i++) {
        if (lanes[i].isSpacer || !lanes[i].label.trim()) continue;
        const tw = estimateRichTextWidth(lanes[i].label, settings.laneLabelSizePt, lanes[i].bold, lanes[i].italic, settings.fontFamily);
        const cx = getCanonicalLocalX(i);
        const startX = cx - tw * cosA;
        if (startX < 0) {
          laneLeftOverhang = Math.max(laneLeftOverhang, -startX + 6);
        }
      }
    }
  }

  if (hasBottomTable) {
    bottomRowHeights = bottomRows.map(measureTableRowHeight);
  }
  // Pre-measure between-strip rows for any overhang contributions
  const afterRowHeightsByStripId = new Map<string, number[]>();
  for (const [sid, rows] of afterStripRowsByStripId.entries()) {
    afterRowHeightsByStripId.set(sid, rows.map(measureTableRowHeight));
  }

  const stripsAreaX = Math.max(leftMargin, pad + laneLeftOverhang);
  const mwHeaderReserve =
    hasVisibleMwMarkers && mwUnitMode === 'header' ? settings.mwLabelSizePt + 5 : 0;
  const bottomTopRowHasSameSideLabel =
    hasTopTable &&
    (() => {
      const last = topRows[topRows.length - 1];
      return (
        Boolean(last?.rowLabel.trim()) &&
        (last.rowLabelSide ?? defaultRowLabelSide) === settings.mwSide
      );
    })();
  const baseTopH = hasTopTable ? topTableH : topGroupsH + laneLabelsH;
  const effectiveTopH = bottomTopRowHasSameSideLabel
    ? baseTopH + mwHeaderReserve
    : Math.max(baseTopH, mwHeaderReserve);
  const stripsAreaY = pad + effectiveTopH;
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
  const afterStripPlacements: {
    rows: LaneAnnotationRow[];
    heights: number[];
    startY: number;
  }[] = [];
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
        const shiftPt = imgX - (sx - s.crop.x * alpha);
        let clippingRisk = Math.abs(shiftPt) > Math.max(8, minNeighborDist * 0.45);
        for (let k = 0; k < lanes.length; k++) {
          if (lanes[k].isSpacer) continue;
          const m = stripMarks[k];
          if (!m) continue;
          const placedX = imgX + m.centerXPx * alpha;
          if (placedX < sx + 2 || placedX > sx + stripW - 2) {
            clippingRisk = true;
            break;
          }
        }
        laneAlignment = {
          aligned: true,
          isReference: isRef,
          scaleRatio: alpha / Math.max(1e-6, baseScaleX),
          shiftPt,
          maxResidualPt: maxRes,
          clippingRisk,
        };
      }
    }

    // Full uncropped rotated blot placement (so clip rect [sx, sy, stripW, stripH] reveals visibleCropPx exactly)
    const imgY = sy - s.crop.y * scaleY;
    const imgWidth = rotDims.width * scaleX;
    const imgHeight = rotDims.height * scaleY;

    // Derive exact visible source window exposed by the final clip mask [sx, sy, stripW, stripH]
    const rawVisX0 = (sx - imgX) / Math.max(1e-9, scaleX);
    const rawVisY0 = (sy - imgY) / Math.max(1e-9, scaleY);
    const rawVisX1 = (sx + stripW - imgX) / Math.max(1e-9, scaleX);
    const rawVisY1 = (sy + stripH - imgY) / Math.max(1e-9, scaleY);
    const visX0 = Math.max(0, Math.min(rotDims.width, rawVisX0));
    const visY0 = Math.max(0, Math.min(rotDims.height, rawVisY0));
    const visX1 = Math.max(visX0, Math.min(rotDims.width, rawVisX1));
    const visY1 = Math.max(visY0, Math.min(rotDims.height, rawVisY1));
    const visibleCropPx: CropRect = {
      x: visX0,
      y: visY0,
      width: visX1 - visX0,
      height: visY1 - visY0,
    };
    const tolPx = 0.5;
    const revealsOutsideRequestedCrop =
      visX0 < s.crop.x - tolPx ||
      visY0 < s.crop.y - tolPx ||
      visX1 > s.crop.x + s.crop.width + tolPx ||
      visY1 > s.crop.y + s.crop.height + tolPx;
    const excludesRequestedCrop =
      visX0 > s.crop.x + tolPx ||
      visY0 > s.crop.y + tolPx ||
      visX1 < s.crop.x + s.crop.width - tolPx ||
      visY1 < s.crop.y + s.crop.height - tolPx;
    const hasIncompleteImageCoverage =
      rawVisX0 < -tolPx ||
      rawVisY0 < -tolPx ||
      rawVisX1 > rotDims.width + tolPx ||
      rawVisY1 > rotDims.height + tolPx;
    const cropWindowChanged =
      revealsOutsideRequestedCrop || excludesRequestedCrop || hasIncompleteImageCoverage;
    if (laneAlignment && cropWindowChanged) {
      laneAlignment.clippingRisk = true;
    }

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
          label: formatMwLabel(m.kDa),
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
          label: formatMwLabel(m.kDa),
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

    const effectivePpi = (rotDims.width / Math.max(1e-6, imgWidth)) * PT_PER_IN;
    const outputDpi = Math.min(targetDpi, effectivePpi);
    const isDownsampled = effectivePpi > targetDpi + 0.5;
    const isBlotLimited = effectivePpi < targetDpi - 0.5;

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
      visibleCropPx,
      revealsOutsideRequestedCrop,
      excludesRequestedCrop,
      hasIncompleteImageCoverage,
      cropWindowChanged,
      proteinLabelX,
      proteinLabelY: sy + stripH / 2,
      proteinLabelAnchor,
      mwMarkers,
      laneAlignment,
      effectivePpi,
      outputDpi,
      isDownsampled,
      isBlotLimited,
    });

    const afterRows = afterStripRowsByStripId.get(s.id);
    const afterHeights = afterRowHeightsByStripId.get(s.id);
    cursorY += stripH;
    if (afterRows && afterRows.length > 0 && afterHeights) {
      cursorY += 3;
      // Record vertical slots so we emit between-strip primitives right after emitRowPrimitives is defined
      afterStripPlacements.push({ rows: afterRows, heights: afterHeights, startY: cursorY });
      cursorY +=
        afterHeights.reduce((a, b) => a + b, 0) +
        Math.max(0, afterRows.length - 1) * rowGapPt;
    }
    if (i < visibleStrips.length - 1) {
      cursorY += settings.stripGapPt;
    }
  }

  const stripsAreaHeight = Math.max(0, cursorY - stripsAreaY);

  // Place legacy lane labels & group brackets, OR nested multi-tier annotation table primitives
  const placedLanes: PlacedLaneLabel[] = [];
  const placedGroups: PlacedGroupBracket[] = [];
  const placedAnnotations: PlacedAnnotationPrimitive[] = [];
  let bottomExtraH = 0;

  if (useTable) {
    const strokeW = Math.max(0.85, settings.borderWidthPt * 0.9);
    const dividerStrokeW = Math.max(0.5, settings.borderWidthPt * 0.55);

    const emitRowHeader = (row: LaneAnnotationRow, baselineY: number, fs: number) => {
      const lbl = row.rowLabel.trim();
      if (!lbl) return;
      const side = row.rowLabelSide ?? defaultRowLabelSide;
      const runs = parseRichTextLine(lbl, { bold: row.bold, italic: false });
      placedAnnotations.push({
        kind: 'text',
        id: `${row.id}_hdr`,
        rowId: row.id,
        text: plainTextFromRuns(runs),
        runs,
        x: side === 'left' ? stripsAreaX - 8 : stripsAreaX + stripW + 8,
        y: baselineY,
        fontSizePt: fs,
        angleDeg: 0,
        color: row.color || '#000000',
        bold: row.bold,
        italic: false,
        anchor: side === 'left' ? 'end' : 'start',
      });
    };

    const emitRowPrimitives = (
      row: LaneAnnotationRow,
      rowTop: number,
      rowH: number,
      spans: { startIdx: number; endIdx: number; label: string }[]
    ) => {
      const fs = getRowFontSize(row);
      const col = row.color || '#000000';

      if (row.type === 'divider') {
        const ly = rowTop + rowH / 2;
        placedAnnotations.push({
          kind: 'line',
          id: `${row.id}_div`,
          rowId: row.id,
          x1: stripsAreaX,
          y1: ly,
          x2: stripsAreaX + stripW,
          y2: ly,
          color: col,
          strokeWidthPt: dividerStrokeW,
        });
        return;
      }

      if (row.type === 'group') {
        const style = row.lineStyle ?? 'line';
        const hasLine = style !== 'none';
        const tickH = style === 'bracket' ? 3 : 0;

        let lineY = 0;
        let textY = 0;
        if (row.dock === 'top') {
          textY = hasLine ? rowTop + fs * 0.85 : rowTop + fs * 0.9;
          lineY = rowTop + fs + 3.5;
        } else {
          lineY = rowTop + tickH + 1;
          textY = hasLine ? lineY + fs + 2.5 : rowTop + fs * 0.9;
        }

        emitRowHeader(row, textY, fs);

        spans.forEach((sp, si) => {
          const [x1, x2] = getCanonicalSpanX(sp.startIdx, sp.endIdx);
          if (hasLine) {
            placedAnnotations.push({
              kind: 'line',
              id: `${row.id}_ln_${si}`,
              rowId: row.id,
              x1,
              y1: lineY,
              x2,
              y2: lineY,
              color: col,
              strokeWidthPt: strokeW,
            });
            if (style === 'bracket') {
              const tickEndY = row.dock === 'top' ? lineY + tickH : lineY - tickH;
              placedAnnotations.push({
                kind: 'line',
                id: `${row.id}_tkL_${si}`,
                rowId: row.id,
                x1,
                y1: lineY,
                x2: x1,
                y2: tickEndY,
                color: col,
                strokeWidthPt: strokeW,
              });
              placedAnnotations.push({
                kind: 'line',
                id: `${row.id}_tkR_${si}`,
                rowId: row.id,
                x1: x2,
                y1: lineY,
                x2,
                y2: tickEndY,
                color: col,
                strokeWidthPt: strokeW,
              });
            }
          }
          const spRuns = parseRichTextLine(sp.label, { bold: row.bold, italic: row.italic });
          placedAnnotations.push({
            kind: 'text',
            id: `${row.id}_tx_${si}`,
            rowId: row.id,
            text: plainTextFromRuns(spRuns),
            runs: spRuns,
            x: (x1 + x2) / 2,
            y: textY,
            fontSizePt: fs,
            angleDeg: 0,
            color: col,
            bold: row.bold,
            italic: row.italic,
            anchor: 'middle',
          });
        });
        return;
      }

      if (row.type === 'wedge') {
        const wedgeH = row.wedgeHeightPt ?? 8;
        const yBot = rowTop + rowH - 1;
        const yTop = yBot - wedgeH;
        const dir = row.wedgeDirection ?? 'asc';
        const fillStyle = row.wedgeFill ?? 'filled';
        emitRowHeader(row, rowTop + rowH / 2 + fs * 0.32, fs);

        spans.forEach((sp, si) => {
          const [x1, x2] = getCanonicalSpanX(sp.startIdx, sp.endIdx);
          const points: [number, number][] =
            dir === 'desc'
              ? [
                  [x1, yBot],
                  [x2, yBot],
                  [x1, yTop],
                ]
              : [
                  [x1, yBot],
                  [x2, yBot],
                  [x2, yTop],
                ];
          placedAnnotations.push({
            kind: 'polygon',
            id: `${row.id}_wg_${si}`,
            rowId: row.id,
            points,
            fill: fillStyle === 'filled' ? col : null,
            stroke: col,
            strokeWidthPt: Math.max(0.75, strokeW * 0.85),
          });
        });
        return;
      }

      if (row.type === 'binary') {
        const textY = rowTop + fs * 0.9;
        const style = row.binaryStyle ?? 'plus-minus';
        emitRowHeader(row, textY, fs);
        for (let i = 0; i < lanes.length; i++) {
          if (lanes[i].isSpacer) continue;
          const sym = normalizeBinaryCell(row.cells[i] ?? '', style);
          if (!sym) continue;
          const cx = canonicalLaneCentersPt[i] ?? getLaneCenterX(i, lanes, stripsAreaX, stripW);
          placedAnnotations.push({
            kind: 'text',
            id: `${row.id}_bn_${i}`,
            rowId: row.id,
            text: sym,
            x: cx,
            y: textY,
            fontSizePt: fs,
            angleDeg: 0,
            color: col,
            bold: row.bold,
            italic: row.italic,
            anchor: 'middle',
          });
        }
        return;
      }

      // text row
      const rAngle = row.angleDeg ?? 0;
      if (Math.abs(rAngle) <= 1) {
        const lineH = fs * 1.18;
        const firstBaseline = rowTop + fs * 0.9;
        emitRowHeader(row, firstBaseline, fs);
        for (let i = 0; i < lanes.length; i++) {
          if (lanes[i].isSpacer) continue;
          const raw = (row.cells[i] ?? '').trim();
          if (!raw) continue;
          const cx = canonicalLaneCentersPt[i] ?? getLaneCenterX(i, lanes, stripsAreaX, stripW);
          const lines = raw.split(/\r?\n/);
          lines.forEach((lineText, li) => {
            const cellRuns = parseRichTextLine(lineText, { bold: row.bold, italic: row.italic });
            placedAnnotations.push({
              kind: 'text',
              id: `${row.id}_tx_${i}_${li}`,
              rowId: row.id,
              text: plainTextFromRuns(cellRuns),
              runs: cellRuns,
              x: cx,
              y: firstBaseline + li * lineH,
              fontSizePt: fs,
              angleDeg: 0,
              color: col,
              bold: row.bold,
              italic: row.italic,
              anchor: 'middle',
            });
          });
        }
      } else {
        const isTop = row.dock === 'top';
        const baselineY = isTop ? rowTop + rowH - 2 : rowTop + fs * 0.9 + 1;
        let anchor: 'start' | 'end' = 'start';
        if (isTop) anchor = rAngle < -1 ? 'start' : 'end';
        else anchor = rAngle < -1 ? 'end' : 'start';
        emitRowHeader(row, baselineY, fs);
        for (let i = 0; i < lanes.length; i++) {
          if (lanes[i].isSpacer) continue;
          const raw = (row.cells[i] ?? '').trim();
          if (!raw) continue;
          const cx = canonicalLaneCentersPt[i] ?? getLaneCenterX(i, lanes, stripsAreaX, stripW);
          const cellRuns = parseRichTextLine(raw, { bold: row.bold, italic: row.italic });
          placedAnnotations.push({
            kind: 'text',
            id: `${row.id}_tx_${i}`,
            rowId: row.id,
            text: plainTextFromRuns(cellRuns),
            runs: cellRuns,
            x: cx,
            y: baselineY,
            fontSizePt: fs,
            angleDeg: rAngle,
            color: col,
            bold: row.bold,
            italic: row.italic,
            anchor,
          });
        }
      }
    };

    // Compute & place TOP rows (outer -> inner, top -> bottom visually)
    if (hasTopTable) {
      const topParentBoundaries = new Set<number>();
      let topCursorY = pad;
      for (let ri = 0; ri < topRows.length; ri++) {
        const row = topRows[ri];
        const rh = topRowHeights[ri];
        let spans: { startIdx: number; endIdx: number; label: string }[] = [];
        if (row.type === 'group' || row.type === 'wedge') {
          const activeParent = row.respectParentSpans !== false ? topParentBoundaries : undefined;
          const computed = computeRowSpans(row.cells, lanes, activeParent);
          spans = computed.spans;
          if (row.type === 'group') {
            for (const b of computed.boundaries) topParentBoundaries.add(b);
          }
        }
        emitRowPrimitives(row, topCursorY, rh, spans);
        topCursorY += rh + (ri < topRows.length - 1 ? rowGapPt : 0);
      }
    }

    // Emit BETWEEN-STRIP (after_strip) rows anchored below their target strip
    for (const block of afterStripPlacements) {
      let midCursorY = block.startY;
      const midParentBoundaries = new Set<number>();
      for (let ri = 0; ri < block.rows.length; ri++) {
        const row = block.rows[ri];
        const rh = block.heights[ri];
        let spans: { startIdx: number; endIdx: number; label: string }[] = [];
        if (row.type === 'group' || row.type === 'wedge') {
          const activeParent = row.respectParentSpans !== false ? midParentBoundaries : undefined;
          const computed = computeRowSpans(row.cells, lanes, activeParent);
          spans = computed.spans;
          if (row.type === 'group') {
            for (const b of computed.boundaries) midParentBoundaries.add(b);
          }
        }
        emitRowPrimitives(row, midCursorY, rh, spans);
        midCursorY += rh + (ri < block.rows.length - 1 ? rowGapPt : 0);
      }
    }

    // Compute BOTTOM spans OUTER -> INNER (reverse order of bottomRows), then place top -> bottom
    if (hasBottomTable) {
      const bottomParentBoundaries = new Set<number>();
      const bottomSpansByIdx: { startIdx: number; endIdx: number; label: string }[][] =
        bottomRows.map(() => []);
      for (let ri = bottomRows.length - 1; ri >= 0; ri--) {
        const row = bottomRows[ri];
        if (row.type === 'group' || row.type === 'wedge') {
          const activeParent = row.respectParentSpans !== false ? bottomParentBoundaries : undefined;
          const computed = computeRowSpans(row.cells, lanes, activeParent);
          bottomSpansByIdx[ri] = computed.spans;
          if (row.type === 'group') {
            for (const b of computed.boundaries) bottomParentBoundaries.add(b);
          }
        }
      }
      let botCursorY = cursorY + 6;
      for (let ri = 0; ri < bottomRows.length; ri++) {
        const row = bottomRows[ri];
        const rh = bottomRowHeights[ri];
        emitRowPrimitives(row, botCursorY, rh, bottomSpansByIdx[ri]);
        botCursorY += rh + (ri < bottomRows.length - 1 ? rowGapPt : 0);
      }
      bottomExtraH = botCursorY - cursorY + 2;
    }
  }

  // Emit legacy top lane labels & top group brackets whenever no top-docked annotation row exists
  if (!hasTopTable) {
    const laneBaselineY = stripsAreaY - 5;
    for (let i = 0; i < lanes.length; i++) {
      const l = lanes[i];
      if (l.isSpacer || !l.label.trim()) continue;
      const cx = canonicalLaneCentersPt[i] ?? getLaneCenterX(i, lanes, stripsAreaX, stripW);
      let anchor: 'start' | 'middle' | 'end' = 'middle';
      if (angleDeg < -1) anchor = 'start';
      else if (angleDeg > 1) anchor = 'end';
      const laneRuns = parseRichTextLine(l.label, { bold: l.bold, italic: l.italic });
      placedLanes.push({
        id: l.id,
        text: plainTextFromRuns(laneRuns),
        runs: laneRuns,
        x: cx,
        y: laneBaselineY,
        angleDeg,
        color: l.color || '#000000',
        bold: l.bold,
        italic: l.italic,
        anchor,
      });
    }

    for (const g of topGroups) {
      const [x1, x2] = getCanonicalSpanX(g.startLaneIdx, g.endLaneIdx);
      const lineY = pad + topGroupsH - g.tier * groupRowH - 4;
      const gRuns = parseRichTextLine(g.label, { bold: g.bold, italic: false });
      placedGroups.push({
        id: g.id,
        label: plainTextFromRuns(gRuns),
        runs: gRuns,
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
  }

  // Emit legacy bottom group brackets whenever no bottom-docked annotation row exists
  if (!hasBottomTable) {
    for (const g of bottomGroups) {
      const [x1, x2] = getCanonicalSpanX(g.startLaneIdx, g.endLaneIdx);
      const lineY = cursorY + 7 + g.tier * groupRowH;
      const gRuns = parseRichTextLine(g.label, { bold: g.bold, italic: false });
      placedGroups.push({
        id: g.id,
        label: plainTextFromRuns(gRuns),
        runs: gRuns,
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

    bottomExtraH = maxBottomTier > 0 ? maxBottomTier * groupRowH + 8 : 0;
  }

  // Footer lines (e.g. "MOLM-14\n30 min" with optional inline **bold**, *italic*, _italic_, ^sup^, ~sub~)
  const footerRaw = settings.footerText.trim();
  const placedFooter: PlacedFooterLine[] = [];
  let footerH = 0;
  let footerRightEdge = 0;
  if (footerRaw.length > 0) {
    const lines = footerRaw.split(/\r?\n/);
    const lineH = settings.fontSizePt * 1.28;
    const footerStartY = cursorY + bottomExtraH + settings.fontSizePt + 5;
    for (let i = 0; i < lines.length; i++) {
      const runs = parseRichTextLine(lines[i]);
      const lineText = plainTextFromRuns(runs);
      const lx = settings.footerAlign === 'center' ? stripsAreaX + stripW / 2 : stripsAreaX;
      const lineW = runs.reduce(
        (sum, r) =>
          sum +
          estimateTextWidth(
            r.text,
            r.script ? settings.fontSizePt * 0.72 : settings.fontSizePt,
            r.bold,
            settings.fontFamily
          ),
        0
      );
      footerRightEdge = Math.max(
        footerRightEdge,
        settings.footerAlign === 'center' ? lx + lineW / 2 : lx + lineW
      );
      placedFooter.push({
        text: lineText,
        runs,
        x: lx,
        y: footerStartY + i * lineH,
        align: settings.footerAlign,
      });
    }
    footerH = lines.length * lineH + 8;
  }

  const hasPlacedMwMarkers = placedStrips.some((ps) => ps.mwMarkers.length > 0);
  const mwHeader =
    mwUnitMode === 'header' && hasPlacedMwMarkers
      ? settings.mwSide === 'left'
        ? {
            text: 'kDa',
            x: stripsAreaX - tickLen - 3,
            y: stripsAreaY - 4,
            anchor: 'end' as const,
          }
        : {
            text: 'kDa',
            x: stripsAreaX + stripW + tickLen + 3,
            y: stripsAreaY - 4,
            anchor: 'start' as const,
          }
      : undefined;

  const totalW = Math.max(
    stripsAreaX + stripW + Math.max(rightMargin, pad + laneRightOverhang),
    footerRightEdge > 0 ? footerRightEdge + pad : 0
  );
  const totalH = cursorY + bottomExtraH + footerH + pad;

  const hasVisibleStrips = placedStrips.length > 0;
  const minNativePpi = hasVisibleStrips
    ? placedStrips.reduce((m, ps) => Math.min(m, ps.effectivePpi), Infinity)
    : targetDpi;
  const minOutputDpi = hasVisibleStrips
    ? placedStrips.reduce((m, ps) => Math.min(m, ps.outputDpi), Infinity)
    : targetDpi;
  const anyBlotLimited = hasVisibleStrips && placedStrips.some((ps) => ps.isBlotLimited);

  const labelCollisions = detectAllLabelCollisions(
    placedLanes,
    placedAnnotations,
    settings,
    annotationRows
  );

  return {
    widthPt: Math.max(36, Math.ceil(totalW * 10) / 10),
    heightPt: Math.max(24, Math.ceil(totalH * 10) / 10),
    stripsAreaX,
    stripsAreaY,
    stripsAreaWidth: stripW,
    stripsAreaHeight,
    mwHeader,
    placedStrips,
    placedLanes,
    placedGroups,
    placedAnnotations,
    placedFooter,
    backgroundColor: settings.backgroundColor || '#FFFFFF',
    canonicalLaneCentersPt,
    hasLaneAlignment,
    targetDpi,
    minNativePpi,
    minOutputDpi,
    anyBlotLimited,
    labelCollisions,
    hasLabelCollisions: labelCollisions.length > 0,
  };
}

export interface ResampledStripDimensions {
  width: number;
  height: number;
  effectiveDpiX: number;
  effectiveDpiY: number;
  downsampled: boolean;
}

/**
 * Compute target pixel dimensions for a placed blot image at targetDpi.
 * High-resolution blots are downsampled; blot-limited images are never upsampled.
 */
export function computeResampledStripDimensions(
  origW: number,
  origH: number,
  placedWidthPt: number,
  placedHeightPt: number,
  targetDpi: number
): ResampledStripDimensions {
  const safeOrigW = Math.max(1, Math.round(origW));
  const safeOrigH = Math.max(1, Math.round(origH));
  const targetW = Math.max(1, Math.round((placedWidthPt / PT_PER_IN) * targetDpi));
  const targetH = Math.max(1, Math.round((placedHeightPt / PT_PER_IN) * targetDpi));

  const width = Math.min(safeOrigW, targetW);
  const height = Math.min(safeOrigH, targetH);
  const effectiveDpiX = (width / Math.max(1e-6, placedWidthPt)) * PT_PER_IN;
  const effectiveDpiY = (height / Math.max(1e-6, placedHeightPt)) * PT_PER_IN;
  const downsampled = width < safeOrigW || height < safeOrigH;

  return { width, height, effectiveDpiX, effectiveDpiY, downsampled };
}

export interface FigureSizeRange {
  minWidthPt: number;
  maxWidthPt: number;
  minHeightPt: number;
  maxHeightPt: number;
}

export function getFigureSizeRange(
  blots: BlotAsset[],
  strips: BlotStrip[],
  lanes: LaneItem[],
  groups: GroupBracket[],
  settings: FigureSettings,
  annotationRows?: LaneAnnotationRow[]
): FigureSizeRange {
  const minLayout = computeFigureLayout(
    blots,
    strips,
    lanes,
    groups,
    { ...settings, stripWidthPt: 16 },
    annotationRows
  );
  const maxLayout = computeFigureLayout(
    blots,
    strips,
    lanes,
    groups,
    { ...settings, stripWidthPt: 600 },
    annotationRows
  );
  return {
    minWidthPt: minLayout.widthPt,
    maxWidthPt: maxLayout.widthPt,
    minHeightPt: minLayout.heightPt,
    maxHeightPt: maxLayout.heightPt,
  };
}

/**
 * Binary-search stripWidthPt in [16, 1200] so the final figure matches targetPt
 * on the requested dimension ('width' or 'height').
 */
export function solveStripWidthForTargetDimension(
  blots: BlotAsset[],
  strips: BlotStrip[],
  lanes: LaneItem[],
  groups: GroupBracket[],
  settings: FigureSettings,
  dimension: 'width' | 'height',
  targetPt: number,
  annotationRows?: LaneAnnotationRow[]
): number {
  let lo = 16;
  let hi = 1200;
  let bestMid = Math.max(lo, Math.min(hi, settings.stripWidthPt));
  let bestErr = Infinity;

  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const layout = computeFigureLayout(
      blots,
      strips,
      lanes,
      groups,
      { ...settings, stripWidthPt: mid },
      annotationRows
    );
    const actual = dimension === 'width' ? layout.widthPt : layout.heightPt;
    const err = Math.abs(actual - targetPt);
    if (err < bestErr) {
      bestErr = err;
      bestMid = mid;
    }
    if (actual < targetPt) lo = mid;
    else hi = mid;
  }

  return Math.round(bestMid * 100) / 100;
}

function clampRound1(val: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, val)) * 10) / 10;
}

/**
 * Proportionally scale strip width, spacing, border/tick strokes, and font sizes
 * so the entire figure fits targetPt on the requested dimension.
 */
export function scaleFigureSettingsToTargetDimension(
  blots: BlotAsset[],
  strips: BlotStrip[],
  lanes: LaneItem[],
  groups: GroupBracket[],
  settings: FigureSettings,
  dimension: 'width' | 'height',
  targetPt: number,
  annotationRows?: LaneAnnotationRow[]
): Partial<FigureSettings> {
  const buildScaled = (k: number): Partial<FigureSettings> => ({
    stripWidthPt: Math.round(Math.max(16, Math.min(1200, settings.stripWidthPt * k)) * 100) / 100,
    stripGapPt: clampRound1(settings.stripGapPt * k, 0.5, 40),
    paddingPt: clampRound1(settings.paddingPt * k, 0, 48),
    borderWidthPt: Math.round(Math.max(0.25, Math.min(4, settings.borderWidthPt * k)) * 100) / 100,
    mwTickLengthPt: clampRound1(settings.mwTickLengthPt * k, 1.5, 10),
    annotationRowGapPt: clampRound1((settings.annotationRowGapPt ?? 3.5) * k, 1, 16),
    fontSizePt: clampRound1(settings.fontSizePt * k, 4, 36),
    proteinLabelSizePt: clampRound1(settings.proteinLabelSizePt * k, 4, 36),
    mwLabelSizePt: clampRound1(settings.mwLabelSizePt * k, 4, 36),
    laneLabelSizePt: clampRound1(settings.laneLabelSizePt * k, 4, 36),
    groupLabelSizePt: clampRound1(settings.groupLabelSizePt * k, 4, 36),
  });

  let lo = 0.05;
  let hi = 6.0;
  let bestPatch = buildScaled(1);
  let bestErr = Infinity;

  for (let i = 0; i < 20; i++) {
    const k = (lo + hi) / 2;
    const patch = buildScaled(k);
    const layout = computeFigureLayout(
      blots,
      strips,
      lanes,
      groups,
      { ...settings, ...patch },
      annotationRows
    );
    const actual = dimension === 'width' ? layout.widthPt : layout.heightPt;
    const err = Math.abs(actual - targetPt);
    if (err < bestErr) {
      bestErr = err;
      bestPatch = patch;
    }
    if (actual < targetPt) lo = k;
    else hi = k;
  }

  return bestPatch;
}

/**
 * Deterministic signature of all strips whose final aligned clip window differs materially
 * from their originally requested crop. Returns null when no strip's crop window changed.
 */
export function computeAlignmentCropChangeSignature(layout: FigureLayout): string | null {
  const parts: string[] = [];
  for (const ps of layout.placedStrips) {
    if (!ps.cropWindowChanged) continue;
    const req = ps.strip.crop;
    const vis = ps.visibleCropPx;
    parts.push(
      `${ps.strip.id}:${Math.round(req.x)},${Math.round(req.y)},${Math.round(req.width)},${Math.round(req.height)}->${Math.round(vis.x)},${Math.round(vis.y)},${Math.round(vis.width)},${Math.round(vis.height)}:${ps.revealsOutsideRequestedCrop ? 1 : 0}${ps.excludesRequestedCrop ? 1 : 0}${ps.hasIncompleteImageCoverage ? 1 : 0}`
    );
  }
  return parts.length > 0 ? parts.join('|') : null;
}

interface LabelCollisionItem {
  text: string;
  runs?: RichTextRun[];
  x: number;
  angleDeg: number;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  anchor: 'start' | 'middle' | 'end';
}

function measureLabelSpanWidth(item: LabelCollisionItem, fontFamily?: FigureFontFamily): number {
  if (item.runs && item.runs.length > 0) {
    return item.runs.reduce(
      (sum, r) =>
        sum +
        estimateTextWidth(
          r.text,
          r.script ? item.fontSizePt * 0.72 : item.fontSizePt,
          r.bold,
          fontFamily
        ),
      0
    );
  }
  return estimateRichTextWidth(
    item.text,
    item.fontSizePt,
    item.bold,
    item.italic,
    fontFamily
  );
}

function detectRowLabelCollisions(
  items: LabelCollisionItem[],
  source: 'lane' | 'annotation_row',
  fontFamily?: FigureFontFamily,
  meta?: { rowId?: string; rowLabel?: string }
): LabelCollisionInfo[] {
  if (items.length < 2) return [];
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const out: LabelCollisionInfo[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (!a.text.trim() || !b.text.trim()) continue;
    const dx = b.x - a.x;
    const angleDeg = a.angleDeg;
    const fs = Math.max(a.fontSizePt, b.fontSizePt);
    const widthA = measureLabelSpanWidth(a, fontFamily);
    const widthB = measureLabelSpanWidth(b, fontFamily);

    if (Math.abs(angleDeg) < 5) {
      const aLeft =
        a.anchor === 'start' ? a.x : a.anchor === 'end' ? a.x - widthA : a.x - widthA / 2;
      const aRight = aLeft + widthA;
      const bLeft =
        b.anchor === 'start' ? b.x : b.anchor === 'end' ? b.x - widthB : b.x - widthB / 2;
      const minGap = Math.max(1.5, fs * 0.2);
      const overlapPt = aRight + minGap - bLeft;
      if (overlapPt > 0.25) {
        out.push({
          source,
          ...(meta?.rowId ? { rowId: meta.rowId } : {}),
          ...(meta?.rowLabel ? { rowLabel: meta.rowLabel } : {}),
          leftLabel: a.text,
          rightLabel: b.text,
          spacingPt: bLeft - aRight,
          requiredPt: minGap,
          overlapPt,
          angleDeg,
          fontSizePt: fs,
        });
      }
    } else {
      const rad = (Math.abs(angleDeg) * Math.PI) / 180;
      const perpSpacing = dx * Math.sin(rad);
      const requiredPerp = fs * 1.02;
      const alongDist = dx * Math.cos(rad);
      const alongThreshold =
        a.anchor === 'middle' || b.anchor === 'middle'
          ? 0.5 * (widthA + widthB) + 1.0
          : angleDeg < 0
            ? widthA + 1.0
            : widthB + 1.0;
      const overlapsAlong = dx <= 0 || alongDist < alongThreshold;
      if (overlapsAlong && perpSpacing < requiredPerp - 0.15) {
        out.push({
          source,
          ...(meta?.rowId ? { rowId: meta.rowId } : {}),
          ...(meta?.rowLabel ? { rowLabel: meta.rowLabel } : {}),
          leftLabel: a.text,
          rightLabel: b.text,
          spacingPt: perpSpacing,
          requiredPt: requiredPerp,
          overlapPt: requiredPerp - perpSpacing,
          angleDeg,
          fontSizePt: fs,
        });
      }
    }
  }

  return out;
}

function detectAllLabelCollisions(
  placedLanes: PlacedLaneLabel[],
  placedAnnotations: PlacedAnnotationPrimitive[],
  settings: FigureSettings,
  annotationRows?: LaneAnnotationRow[]
): LabelCollisionInfo[] {
  const collisions: LabelCollisionInfo[] = [];

  if (placedLanes.length >= 2) {
    collisions.push(
      ...detectRowLabelCollisions(
        placedLanes.map((l) => ({
          text: l.text,
          runs: l.runs,
          x: l.x,
          angleDeg: l.angleDeg,
          fontSizePt: settings.laneLabelSizePt,
          bold: l.bold,
          italic: l.italic,
          anchor: l.anchor,
        })),
        'lane',
        settings.fontFamily
      )
    );
  }

  const rowMap = new Map((annotationRows ?? []).map((r) => [r.id, r]));
  const grouped = new Map<string, { rowId: string; rowLabel?: string; items: LabelCollisionItem[] }>();
  for (const prim of placedAnnotations) {
    if (prim.kind !== 'text') continue;
    if (prim.id.endsWith('_hdr')) continue;
    const key = `${prim.rowId}::${Math.round(prim.y * 2)}`;
    let entry = grouped.get(key);
    if (!entry) {
      const row = rowMap.get(prim.rowId);
      entry = {
        rowId: prim.rowId,
        rowLabel: row?.rowLabel,
        items: [],
      };
      grouped.set(key, entry);
    }
    entry.items.push({
      text: prim.text,
      runs: prim.runs,
      x: prim.x,
      angleDeg: prim.angleDeg,
      fontSizePt: prim.fontSizePt,
      bold: prim.bold,
      italic: prim.italic,
      anchor: prim.anchor,
    });
  }

  for (const g of grouped.values()) {
    if (g.items.length < 2) continue;
    collisions.push(
      ...detectRowLabelCollisions(g.items, 'annotation_row', settings.fontFamily, {
        rowId: g.rowId,
        rowLabel: g.rowLabel,
      })
    );
  }

  return collisions;
}

/**
 * Deterministic signature of all overlapping lane/annotation label pairs.
 * Returns null when no label collisions exist.
 */
export function computeLabelCollisionSignature(layout: FigureLayout): string | null {
  if (!layout.labelCollisions.length) return null;
  return layout.labelCollisions
    .map(
      (c) =>
        `${c.source}:${c.rowId ?? ''}:${c.leftLabel}|${c.rightLabel}:${c.angleDeg}:${c.fontSizePt.toFixed(1)}:${c.overlapPt.toFixed(1)}`
    )
    .join(';');
}

/**
 * Suggest minimal typography adjustments (angle & font size, keeping stripWidthPt intact when
 * possible) to eliminate lane-label collisions. Falls back to widening stripWidthPt if no
 * readable angle/font >= 5 pt fits at the current width.
 */
export function suggestReadableLaneTypography(
  blots: BlotAsset[],
  strips: BlotStrip[],
  lanes: LaneItem[],
  groups: GroupBracket[],
  settings: FigureSettings,
  annotationRows?: LaneAnnotationRow[],
  quantification?: QuantificationSettings
): { patch: Partial<FigureSettings>; resolvedAll: boolean; widenedStrip: boolean } | null {
  const initial = computeFigureLayout(
    blots,
    strips,
    lanes,
    groups,
    settings,
    annotationRows,
    quantification
  );
  if (!initial.hasLabelCollisions) return null;

  const candidateAngles = Array.from(
    new Set([settings.laneLabelAngleDeg, -45, -60, -90])
  );
  const startFs = Math.max(5.0, Math.round(settings.laneLabelSizePt * 2) / 2);

  // Strategy 1: keep current stripWidthPt, prioritizing font >= 6.0 pt before 5.0–5.5 pt
  const fontCandidatesPrimary: number[] = [];
  for (let fs = startFs; fs >= 6.0 - 1e-6; fs -= 0.5) {
    fontCandidatesPrimary.push(Math.round(fs * 10) / 10);
  }
  const fontCandidatesCompact: number[] = [];
  for (const fs of [5.5, 5.0]) {
    if (fs <= startFs + 1e-6) fontCandidatesCompact.push(fs);
  }

  for (const fs of [...fontCandidatesPrimary, ...fontCandidatesCompact]) {
    for (const angle of candidateAngles) {
      const candidate: FigureSettings = {
        ...settings,
        laneLabelAngleDeg: angle,
        laneLabelSizePt: fs,
      };
      const testLayout = computeFigureLayout(
        blots,
        strips,
        lanes,
        groups,
        candidate,
        annotationRows,
        quantification
      );
      if (!testLayout.hasLabelCollisions) {
        return {
          patch: { laneLabelAngleDeg: angle, laneLabelSizePt: fs },
          resolvedAll: true,
          widenedStrip: false,
        };
      }
    }
  }

  // Strategy 2: widen stripWidthPt using -90° labels at <= 6.5 pt
  const targetFs = Math.min(settings.laneLabelSizePt, 6.5);
  const basePatch: FigureSettings = {
    ...settings,
    laneLabelAngleDeg: -90,
    laneLabelSizePt: targetFs,
  };
  let lo = Math.max(16, settings.stripWidthPt);
  let hi = 1200;
  let best = hi;
  const maxTest = computeFigureLayout(
    blots,
    strips,
    lanes,
    groups,
    { ...basePatch, stripWidthPt: hi },
    annotationRows,
    quantification
  );
  if (maxTest.hasLabelCollisions) {
    return {
      patch: { laneLabelAngleDeg: -90, laneLabelSizePt: targetFs, stripWidthPt: hi },
      resolvedAll: false,
      widenedStrip: true,
    };
  }
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const test = computeFigureLayout(
      blots,
      strips,
      lanes,
      groups,
      { ...basePatch, stripWidthPt: mid },
      annotationRows,
      quantification
    );
    if (!test.hasLabelCollisions) {
      best = mid;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  const solvedW = Math.ceil(best * 100) / 100;
  return {
    patch: { laneLabelAngleDeg: -90, laneLabelSizePt: targetFs, stripWidthPt: solvedW },
    resolvedAll: true,
    widenedStrip: true,
  };
}

/**
 * Find the minimum stripWidthPt that eliminates all label collisions while keeping the user's
 * current laneLabelAngleDeg and laneLabelSizePt unchanged.
 */
export function solveMinReadableStripWidth(
  blots: BlotAsset[],
  strips: BlotStrip[],
  lanes: LaneItem[],
  groups: GroupBracket[],
  settings: FigureSettings,
  annotationRows?: LaneAnnotationRow[],
  quantification?: QuantificationSettings
): number | null {
  const initial = computeFigureLayout(
    blots,
    strips,
    lanes,
    groups,
    settings,
    annotationRows,
    quantification
  );
  if (!initial.hasLabelCollisions) return null;

  let lo = Math.max(16, settings.stripWidthPt);
  let hi = 1200;
  const maxTest = computeFigureLayout(
    blots,
    strips,
    lanes,
    groups,
    { ...settings, stripWidthPt: hi },
    annotationRows,
    quantification
  );
  if (maxTest.hasLabelCollisions) return hi;

  let best = hi;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const test = computeFigureLayout(
      blots,
      strips,
      lanes,
      groups,
      { ...settings, stripWidthPt: mid },
      annotationRows,
      quantification
    );
    if (!test.hasLabelCollisions) {
      best = mid;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return Math.ceil(best * 100) / 100;
}
