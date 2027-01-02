import { PDFDocument, type PDFImage, rgb } from 'pdf-lib';
import {
  type BlotAsset,
  type BlotStrip,
  type LevelsSettings,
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
import { composeLaneDisplayLabel } from './laneAnnotations';
import { resolveStripLaneMarks } from './laneDetection';
import { projectCropCornersToView, rotatedToRawPoint } from './rawSampler';
import { stripRichTextMarkup } from './richText';

export const SUPPLEMENT_PAGE_W = 612; // US Letter Portrait width (8.5 in)
export const SUPPLEMENT_PAGE_H = 792; // US Letter Portrait height (11 in)
export const SUPPLEMENT_MARGIN_PT = 36; // 0.5 in margin -> 540 pt (190.5 mm) usable width
export const MM_TO_PT = 72 / 25.4;

const CONTENT_W = SUPPLEMENT_PAGE_W - SUPPLEMENT_MARGIN_PT * 2; // 540 pt
const DEFAULT_UNCALIBRATED_WIDTH_MM = 85; // Standard mini-gel width fallback when physical size is absent
const PANEL_GAP_X = 10;
const PANEL_GAP_Y = 16;
const PANEL_HEADER_H = 22;
const MW_GUTTER_W = 24;
const MIN_CARD_W = 132;

export interface SupplementPdfOptions {
  renderBlotPng?: (
    blot: BlotAsset,
    channel: string,
    rotationDeg: number,
    flipH: boolean,
    flipV: boolean,
    levels?: LevelsSettings
  ) => Promise<{ pngBytes: Uint8Array; width: number; height: number }>;
  fontBytes?: FontBytesBundle;
}

export interface ResolvedUncroppedPanelSize {
  imgW: number;
  imgH: number;
  /** Ratio of drawn size to physical 1:1 size (1.0 when physical size fits on page without scaling). */
  scale: number;
  hasPhysicalSize: boolean;
  widthMm?: number;
  heightMm?: number;
}

export interface SupplementPanelSpec {
  kind: 'strip' | 'reference';
  blot: BlotAsset;
  channel: string;
  title: string;
  levels: LevelsSettings;
  linear: boolean;
  strips: BlotStrip[];
  primaryStrip?: BlotStrip;
  hasMwMarkers: boolean;
}

export interface PlacedSupplementPanel {
  spec: SupplementPanelSpec;
  size: ResolvedUncroppedPanelSize;
  /** Outer card top-left X in PDF points. */
  cardX: number;
  /** Outer card top Y in PDF points (PDF Y grows upward). */
  cardTopY: number;
  cardW: number;
  cardH: number;
  /** Drawn uncropped blot image rectangle (bottom-left origin in PDF coords). */
  imgX: number;
  imgY: number;
  imgW: number;
  imgH: number;
  mwSide: 'left' | 'right';
  mwGutterLeft: number;
  mwGutterRight: number;
}

export interface SupplementBlotPagePlan {
  blot: BlotAsset;
  pages: { panels: PlacedSupplementPanel[] }[];
}

function formatCompactNumber(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const abs = Math.abs(v);
  if (abs === 0) return '0';
  if (abs >= 1000) return String(Math.round(v));
  if (abs >= 10) return Number(v.toFixed(1)).toString();
  if (abs >= 1) return Number(v.toFixed(2)).toString();
  return Number(v.toPrecision(3)).toString();
}

function levelsCacheKey(blotId: string, channel: string, levels: LevelsSettings): string {
  return [
    blotId,
    channel,
    String(levels.min),
    String(levels.max),
    String(levels.gamma),
    levels.invert ? '1' : '0',
    levels.colormap,
  ].join('|');
}

function truncateTextToWidth(
  text: string,
  maxWidth: number,
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  size: number
): string {
  if (!text) return '';
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  const ell = '…';
  const ellW = font.widthOfTextAtSize(ell, size);
  if (ellW >= maxWidth) return '';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (font.widthOfTextAtSize(text.slice(0, mid), size) + ellW <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, lo) + ell;
}

/**
 * Resolve numbered Lane Key strings for non-spacer lanes using the same active annotation-row
 * composer as Figure Composer and quantification (excluding quant-bound ratio rows and stripping rich text).
 */
export function resolveSupplementLaneKeyEntries(
  lanes: ProjectData['lanes'],
  annotationRows?: ProjectData['annotationRows']
): string[] {
  const nonSpacerLanes = lanes
    .map((lane, idx) => ({ lane, origIdx: idx }))
    .filter(({ lane }) => !lane.isSpacer);
  const labelAnnotationRows = annotationRows?.filter((r) => !r.quantBinding?.targetKey);
  return nonSpacerLanes.map(({ origIdx }, i) => {
    const rawLabel = composeLaneDisplayLabel(origIdx, lanes, labelAnnotationRows);
    const cleanLabel = stripRichTextMarkup(rawLabel).trim();
    return `${i + 1}: ${cleanLabel || `Lane ${i + 1}`}`;
  });
}

/**
 * Resolve the drawn PDF point dimensions for an uncropped source blot panel.
 * Uses true 1:1 physical size (mm -> pt) when valid physical metadata is available,
 * scaling down only if a single blot itself exceeds the available page box.
 */
export function resolveUncroppedPanelSizePt(
  blot: BlotAsset,
  channelKey: string,
  maxImgW: number,
  maxImgH: number
): ResolvedUncroppedPanelSize {
  const ch = blot.channels[channelKey];
  const pxW = Math.max(1, ch?.width ?? blot.width ?? 1);
  const pxH = Math.max(1, ch?.height ?? blot.height ?? 1);
  const aspect = pxH / pxW;

  const rawW = blot.acquisition?.widthMm;
  const rawH = blot.acquisition?.heightMm;
  const hasW = rawW !== undefined && Number.isFinite(rawW) && rawW > 0;
  const hasH = rawH !== undefined && Number.isFinite(rawH) && rawH > 0;
  if (hasW || hasH) {
    const widthMm = hasW ? rawW : rawH! / Math.max(1e-4, aspect);
    const heightMm = hasH ? rawH : rawW! * aspect;
    const naturalW = widthMm * MM_TO_PT;
    const naturalH = heightMm * MM_TO_PT;
    const scale = Math.min(1, maxImgW / Math.max(1e-4, naturalW), maxImgH / Math.max(1e-4, naturalH));
    return {
      imgW: naturalW * scale,
      imgH: naturalH * scale,
      scale,
      hasPhysicalSize: true,
      widthMm: Math.round(widthMm * 10) / 10,
      heightMm: Math.round(heightMm * 10) / 10,
    };
  }

  const targetW = Math.min(DEFAULT_UNCALIBRATED_WIDTH_MM * MM_TO_PT, maxImgW);
  const targetH = targetW * aspect;
  const fit = Math.min(1, maxImgH / Math.max(1e-4, targetH));
  return {
    imgW: targetW * fit,
    imgH: targetH * fit,
    scale: fit,
    hasPhysicalSize: false,
  };
}

/**
 * Build the ordered list of uncropped panels per blot and lay them out on Portrait US Letter pages
 * at true 1:1 physical size (wrapping onto subsequent rows / continuation pages rather than shrinking).
 */
export function buildSupplementBlotPlans(
  project: ProjectData,
  bodyTopY = SUPPLEMENT_PAGE_H - SUPPLEMENT_MARGIN_PT - 34,
  bottomLimitY = SUPPLEMENT_MARGIN_PT + 42
): SupplementBlotPagePlan[] {
  const blotMap = new Map(project.blots.map((b) => [b.id, b]));
  const mwSide = project.figureSettings.mwSide ?? 'left';

  // Group strips by blot in order of first appearance
  const blotOrder: BlotAsset[] = [];
  const blotStrips = new Map<string, BlotStrip[]>();
  for (const strip of project.strips) {
    const blot = blotMap.get(strip.blotId);
    if (!blot) continue;
    if (!blotStrips.has(blot.id)) {
      blotStrips.set(blot.id, []);
      blotOrder.push(blot);
    }
    blotStrips.get(blot.id)!.push(strip);
  }

  const plans: SupplementBlotPagePlan[] = [];
  const maxBodyH = Math.max(120, bodyTopY - bottomLimitY);

  for (const blot of blotOrder) {
    const strips = blotStrips.get(blot.id) ?? [];
    const specs: SupplementPanelSpec[] = [];
    const primaryChannelsShown = new Set<string>();

    for (const strip of strips) {
      const hasMw = strip.mwMarkers.some((m) => m.visible);
      if (strip.displayMode === 'dual' && strip.dualChannels) {
        const dc = strip.dualChannels;
        if (dc.show700 && blot.channels[dc.ch700Key]) {
          primaryChannelsShown.add(dc.ch700Key);
          const ab = getStripAntibodyForChannel(strip, dc.ch700Key);
          const label = ab.target?.trim() || strip.name;
          const lv: LevelsSettings = {
            ...dc.levels700,
            invert: true,
            colormap: 'grayscale',
          };
          specs.push({
            kind: 'strip',
            blot,
            channel: dc.ch700Key,
            title: `${label} (${formatChannelDisplayName(dc.ch700Key)})`,
            levels: lv,
            linear: Math.abs(lv.gamma - 1) <= 0.01,
            strips: [strip],
            primaryStrip: strip,
            hasMwMarkers: hasMw,
          });
        }
        if (dc.show800 && blot.channels[dc.ch800Key]) {
          primaryChannelsShown.add(dc.ch800Key);
          const ab = getStripAntibodyForChannel(strip, dc.ch800Key);
          const label = ab.target?.trim() || strip.name;
          const lv: LevelsSettings = {
            ...dc.levels800,
            invert: true,
            colormap: 'grayscale',
          };
          specs.push({
            kind: 'strip',
            blot,
            channel: dc.ch800Key,
            title: `${label} (${formatChannelDisplayName(dc.ch800Key)})`,
            levels: lv,
            linear: Math.abs(lv.gamma - 1) <= 0.01,
            strips: [strip],
            primaryStrip: strip,
            hasMwMarkers: hasMw,
          });
        }
      } else if (blot.channels[strip.channel]) {
        primaryChannelsShown.add(strip.channel);
        const ch = blot.channels[strip.channel];
        const lv = strip.levels ?? computeAutoLevels(ch);
        specs.push({
          kind: 'strip',
          blot,
          channel: strip.channel,
          title: `${strip.name} (${formatChannelDisplayName(strip.channel)})`,
          levels: lv,
          linear: Math.abs(lv.gamma - 1) <= 0.01,
          strips: [strip],
          primaryStrip: strip,
          hasMwMarkers: hasMw,
        });
      }
    }

    // Auto-include reference / ladder channels so every strip that relies on a separate ladder
    // channel retains its crop box and MW marker link on that channel — even when another strip
    // on the same blot already displays that channel at its own target contrast.
    const LIKELY_LADDER_CHANNELS = new Set([
      '700',
      '680',
      'colorimetric',
      'marker',
      'ladder',
      'mw',
      'visible',
      'white',
      'brightfield',
    ]);
    const refChannelStrips = new Map<string, BlotStrip[]>();
    const addRefChannel = (
      refCh: string | undefined,
      strip: BlotStrip,
      explicitLink: boolean
    ) => {
      if (!refCh || !blot.channels[refCh]) return;
      // Skip if this strip already renders refCh itself (single or dual mode)
      const ownChannels = getStripContributingChannels(strip);
      if (ownChannels.includes(refCh)) return;
      // If another strip already displays refCh as a primary channel, only add a reference
      // link when this strip actively uses refCh as its ladder/overlay (avoiding spurious
      // reference panels from BlotWizard's auto-populated opposite channel on 2-channel scans).
      if (primaryChannelsShown.has(refCh)) {
        const isKnownLadder = LIKELY_LADDER_CHANNELS.has(refCh.toLowerCase());
        const hasVisibleMw = strip.mwMarkers.some((m) => m.visible);
        if (!explicitLink && !(isKnownLadder && hasVisibleMw)) return;
      }
      if (!refChannelStrips.has(refCh)) refChannelStrips.set(refCh, []);
      const list = refChannelStrips.get(refCh)!;
      if (!list.includes(strip)) list.push(strip);
    };
    for (const strip of strips) {
      addRefChannel(strip.referenceChannel, strip, Boolean(strip.showReferenceOverlay));
      for (const m of strip.mwMarkers) {
        if (m.visible && m.sourceChannel) {
          addRefChannel(m.sourceChannel, strip, true);
        }
      }
    }
    for (const [refCh, refStrips] of refChannelStrips.entries()) {
      const ch = blot.channels[refCh];
      const lv = computeAutoLevels(ch);
      const hasMw = refStrips.some((s) => s.mwMarkers.some((m) => m.visible));
      specs.push({
        kind: 'reference',
        blot,
        channel: refCh,
        title: `Ladder / Reference (${formatChannelDisplayName(refCh)})`,
        levels: lv,
        linear: Math.abs(lv.gamma - 1) <= 0.01,
        strips: refStrips,
        hasMwMarkers: hasMw,
      });
    }

    if (specs.length === 0) continue;

    // Flow panels left-to-right at true 1:1 physical size, wrapping onto next row / continuation page
    const pages: { panels: PlacedSupplementPanel[] }[] = [{ panels: [] }];
    let curX = SUPPLEMENT_MARGIN_PT;
    let curY = bodyTopY;
    let rowMaxH = 0;

    for (const spec of specs) {
      const mwGutterLeft = spec.hasMwMarkers && mwSide === 'left' ? MW_GUTTER_W : 0;
      const mwGutterRight = spec.hasMwMarkers && mwSide === 'right' ? MW_GUTTER_W : 0;
      const maxImgW = Math.max(40, CONTENT_W - mwGutterLeft - mwGutterRight);
      const maxImgH = Math.max(60, maxBodyH - PANEL_HEADER_H - 6);
      const size = resolveUncroppedPanelSizePt(blot, spec.channel, maxImgW, maxImgH);

      const contentCardW = mwGutterLeft + size.imgW + mwGutterRight;
      const cardW = Math.min(CONTENT_W, Math.max(contentCardW, MIN_CARD_W));
      const cardH = PANEL_HEADER_H + size.imgH + 4;

      // Wrap to next row if this panel doesn't fit horizontally on the current row
      if (curX > SUPPLEMENT_MARGIN_PT + 0.5 && curX + cardW > SUPPLEMENT_MARGIN_PT + CONTENT_W + 0.5) {
        curX = SUPPLEMENT_MARGIN_PT;
        curY -= rowMaxH + PANEL_GAP_Y;
        rowMaxH = 0;
      }

      // Start a continuation page if this row overflows vertically (and current page isn't empty)
      const activePage = pages[pages.length - 1];
      if (activePage.panels.length > 0 && curY - cardH < bottomLimitY - 0.5) {
        pages.push({ panels: [] });
        curX = SUPPLEMENT_MARGIN_PT;
        curY = bodyTopY;
        rowMaxH = 0;
      }

      const imgX = curX + mwGutterLeft;
      const imgY = curY - PANEL_HEADER_H - size.imgH;

      pages[pages.length - 1].panels.push({
        spec,
        size,
        cardX: curX,
        cardTopY: curY,
        cardW,
        cardH,
        imgX,
        imgY,
        imgW: size.imgW,
        imgH: size.imgH,
        mwSide,
        mwGutterLeft,
        mwGutterRight,
      });

      curX += cardW + PANEL_GAP_X;
      rowMaxH = Math.max(rowMaxH, cardH);
    }

    plans.push({ blot, pages });
  }

  return plans;
}

/**
 * Generates a Journal Source-Data & Reproducibility Audit Supplement PDF (Portrait US Letter).
 * - Page 1: Experiment metadata (including Figure / Panel), antibody registry, provenance table, and lab notes.
 * - Page 2+: Uncropped full source blots grouped by membrane, drawn at true 1:1 physical size (wrapping cleanly
 *   across rows and pages rather than shrinking), with one panel per strip at its exact final-figure contrast levels,
 *   auto-included ladder/reference channels, red dashed crop boxes, projected MW (kDa) markers, and lane keys.
 */
export async function exportSupplementPdf(
  project: ProjectData,
  options: SupplementPdfOptions = {}
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const figurePanel = project.metadata.figurePanel?.trim() || '';
  const docTitleParts = [figurePanel, project.metadata.title || 'BlotWizard'].filter(Boolean);
  pdfDoc.setTitle(`${docTitleParts.join(' — ')} — Source Data Supplement`);
  pdfDoc.setCreator('BlotWizard (Reproducible Western Blot Figure Builder)');

  const fonts = await embedFontSet(pdfDoc, options.fontBytes);
  const PAGE_W = SUPPLEMENT_PAGE_W;
  const PAGE_H = SUPPLEMENT_PAGE_H;
  const M = SUPPLEMENT_MARGIN_PT;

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
  const headingLine = [figurePanel, project.metadata.title || 'Untitled Western Blot']
    .filter(Boolean)
    .join('  ·  ');
  drawText(headingLine, M, y, 12, true);
  y -= 14;
  page.drawLine({
    start: { x: M, y },
    end: { x: PAGE_W - M, y },
    thickness: 1,
    color: rgb(0.75, 0.8, 0.85),
  });
  y -= 18;

  const metaRows: [string, string][] = [
    ...(figurePanel ? [['Figure / Panel', figurePanel] as [string, string]] : []),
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
  const abCols = [M, M + 108, M + 235, M + 286, M + 368];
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
    drawText(truncateTextToWidth(targetLabel, abCols[1] - abCols[0] - 6, fonts.bold, 7.5), abCols[0], y, 7.5, true);
    drawText(truncateTextToWidth(primaryDesc, abCols[2] - abCols[1] - 6, fonts.regular, 7.5), abCols[1], y, 7.5);
    drawText(truncateTextToWidth(ab.primaryDilution || '—', abCols[3] - abCols[2] - 6, fonts.regular, 7.5), abCols[2], y, 7.5);
    drawText(truncateTextToWidth(ab.primaryIncubation || '—', abCols[4] - abCols[3] - 6, fonts.regular, 7.5), abCols[3], y, 7.5);
    drawText(truncateTextToWidth(secondaryText, PAGE_W - M - abCols[4], fonts.regular, 7.5), abCols[4], y, 7.5);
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
  const pCols = [M, M + 74, M + 152, M + 208, M + 288, M + 404, M + 464];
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
        ? `700:${formatCompactNumber(strip.dualChannels.levels700.min)}-${formatCompactNumber(strip.dualChannels.levels700.max)} 800:${formatCompactNumber(strip.dualChannels.levels800.min)}-${formatCompactNumber(strip.dualChannels.levels800.max)}`
        : `${formatCompactNumber(strip.levels.min)} / ${formatCompactNumber(strip.levels.max)} / ${strip.levels.gamma.toFixed(2)}`;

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

  // --- Pages 2+: Uncropped Full Source Blots (Portrait US Letter, actual 1:1 size with row wrapping) ---

  // Pre-wrap compact Lane Key lines using the same annotation-row resolver as Figure Composer & quantification
  const nonSpacerLanes = project.lanes
    .map((lane, idx) => ({ lane, origIdx: idx }))
    .filter(({ lane }) => !lane.isSpacer);
  const laneKeyEntries = resolveSupplementLaneKeyEntries(project.lanes, project.annotationRows);
  const laneKeyLines: string[] = [];
  if (laneKeyEntries.length > 0) {
    const maxKeyW = CONTENT_W - 12;
    let cur = 'Lanes: ';
    for (let i = 0; i < laneKeyEntries.length; i++) {
      const piece = (i === 0 ? '' : '  ·  ') + laneKeyEntries[i];
      if (fonts.regular.widthOfTextAtSize(cur + piece, 6.8) <= maxKeyW) {
        cur += piece;
      } else {
        laneKeyLines.push(cur);
        cur = laneKeyEntries[i];
      }
    }
    if (cur) laneKeyLines.push(cur);
  }
  const visibleLaneKeyLines = laneKeyLines.slice(0, 4);
  if (laneKeyLines.length > 4) {
    visibleLaneKeyLines[3] = truncateTextToWidth(
      visibleLaneKeyLines[3] + ' …',
      CONTENT_W - 12,
      fonts.regular,
      6.8
    );
  }

  const laneKeyBoxH = visibleLaneKeyLines.length > 0 ? visibleLaneKeyLines.length * 9 + 10 : 0;
  const legendH = 14;
  const bottomLimitY = M + legendH + (laneKeyBoxH > 0 ? laneKeyBoxH + 6 : 0) + 8;
  const bodyTopY = PAGE_H - M - 38;

  const blotPlans = buildSupplementBlotPlans(project, bodyTopY, bottomLimitY);

  // Deduplicate rendered PNG XObjects across panels sharing the exact same (blot, channel, levels)
  const embeddedPngCache = new Map<string, { embedded: PDFImage; imgW: number; imgH: number }>();

  const getEmbeddedBlotImage = async (
    blot: BlotAsset,
    channel: string,
    levels: LevelsSettings
  ): Promise<{ embedded: PDFImage; imgW: number; imgH: number }> => {
    const key = levelsCacheKey(blot.id, channel, levels);
    const cached = embeddedPngCache.get(key);
    if (cached) return cached;

    let pngBytes: Uint8Array;
    let imgW: number;
    let imgH: number;

    if (options.renderBlotPng) {
      const res = await options.renderBlotPng(blot, channel, 0, false, false, levels);
      pngBytes = res.pngBytes;
      imgW = res.width;
      imgH = res.height;
    } else {
      const ch = blot.channels[channel];
      const canvas = renderRotatedBlotCanvas(ch, levels, 0, false, false);
      pngBytes = await canvasToPngBytes(canvas);
      imgW = canvas.width;
      imgH = canvas.height;
    }

    const embedded = await pdfDoc.embedPng(pngBytes);
    const entry = { embedded, imgW, imgH };
    embeddedPngCache.set(key, entry);
    return entry;
  };

  for (const plan of blotPlans) {
    const { blot } = plan;
    const acq = blot.acquisition;

    // Collect distinct channels shown for this blot to list their SHA-256 hashes in the header
    const blotChannelList: string[] = [];
    for (const pg of plan.pages) {
      for (const p of pg.panels) {
        if (!blotChannelList.includes(p.spec.channel)) {
          blotChannelList.push(p.spec.channel);
        }
      }
    }

    for (let pageIdx = 0; pageIdx < plan.pages.length; pageIdx++) {
      const pgPlan = plan.pages[pageIdx];
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      let py = PAGE_H - M;

      const contSuffix = plan.pages.length > 1 ? ` (${pageIdx + 1}/${plan.pages.length})` : '';
      const panelPrefix = figurePanel ? `${figurePanel} · ` : '';
      const pageTitle = truncateTextToWidth(
        `Uncropped Source Blot — ${panelPrefix}${blot.name}${contSuffix}`,
        CONTENT_W,
        fonts.bold,
        12
      );
      drawText(pageTitle, M, py, 12, true, rgb(0.05, 0.25, 0.42));
      py -= 13;

      const repSize = pgPlan.panels[0]?.size;
      const scaleNote = repSize?.hasPhysicalSize
        ? Math.abs(repSize.scale - 1) < 0.005
          ? `Scale 1:1 (${repSize.widthMm}×${repSize.heightMm} mm)`
          : `Scale ${repSize.scale.toFixed(2)}× (${repSize.widthMm}×${repSize.heightMm} mm fitted)`
        : 'Physical size N/A (fitted)';

      const hashSummary = blotChannelList
        .map((chKey) => {
          const h = blot.channels[chKey]?.sha256;
          return h ? `${formatChannelDisplayName(chKey)}:${h.slice(0, 10)}` : '';
        })
        .filter(Boolean)
        .join(', ');

      const metaLine = truncateTextToWidth(
        [
          acq.instrumentModel,
          acq.instrumentName,
          acq.resolution,
          acq.timestamp,
          `${blot.width}×${blot.height} px`,
          scaleNote,
          hashSummary ? `SHA-256 ${hashSummary}` : '',
        ]
          .filter(Boolean)
          .join('  ·  '),
        CONTENT_W,
        fonts.regular,
        7.0
      );
      drawText(metaLine, M, py, 7.0, false, rgb(0.35, 0.4, 0.45));
      py -= 6;
      page.drawLine({
        start: { x: M, y: py },
        end: { x: PAGE_W - M, y: py },
        thickness: 0.5,
        color: rgb(0.82, 0.85, 0.89),
      });

      // Draw every placed membrane panel on this page
      for (const placed of pgPlan.panels) {
        const { spec, imgX, imgY, imgW, imgH, cardX, cardTopY, cardW, mwSide } = placed;
        const ch = blot.channels[spec.channel];
        if (!ch) continue;

        // 1. Panel Header (Title + Exact Contrast Levels, aligned with blot frame so MW kDa header never overlaps)
        const headerX = mwSide === 'left' ? imgX : cardX;
        const headerMaxW =
          mwSide === 'right' && placed.mwGutterRight > 0
            ? Math.max(60, imgW - 2)
            : Math.max(60, cardX + cardW - headerX);
        const titleStr = truncateTextToWidth(spec.title, headerMaxW, fonts.bold, 8.2);
        drawText(titleStr, headerX, cardTopY - 8.5, 8.2, true, rgb(0.1, 0.14, 0.2));

        const lv = spec.levels;
        const levelsSummary =
          spec.kind === 'reference'
            ? `Auto (${formatCompactNumber(lv.min)}–${formatCompactNumber(lv.max)}, K=${lv.gamma.toFixed(2)})`
            : `Min ${formatCompactNumber(lv.min)} · Max ${formatCompactNumber(lv.max)} · K=${lv.gamma.toFixed(2)}${spec.linear ? '' : ' (Non-linear)'}`;
        const subStr = truncateTextToWidth(levelsSummary, headerMaxW, fonts.regular, 6.6);
        drawText(
          subStr,
          headerX,
          cardTopY - 17.5,
          6.6,
          false,
          spec.linear ? rgb(0.38, 0.42, 0.48) : rgb(0.76, 0.35, 0.0)
        );

        // 2. Uncropped Membrane Image + Border
        const { embedded } = await getEmbeddedBlotImage(blot, spec.channel, lv);
        page.drawImage(embedded, { x: imgX, y: imgY, width: imgW, height: imgH });
        page.drawRectangle({
          x: imgX,
          y: imgY,
          width: imgW,
          height: imgH,
          borderColor: rgb(0.22, 0.24, 0.28),
          borderWidth: 0.65,
        });

        const scaleX = imgW / Math.max(1, ch.width);
        const scaleY = imgH / Math.max(1, ch.height);

        const rawToPdf = (rx: number, ry: number) => ({
          x: imgX + rx * scaleX,
          y: imgY + (ch.height - ry) * scaleY,
        });

        // 3. Projected Red Dashed Crop Box(es) + Lane Numbers
        const mwItems: { kDa: number; pdfY: number; anchorPdfX: number }[] = [];
        const seenMwKeys = new Set<string>();

        for (const st of spec.strips) {
          const visCrop = placedMap.get(st.id)?.visibleCropPx ?? st.crop;
          const tf = {
            rotationDeg: st.rotationDeg,
            flipH: st.flipH,
            flipV: st.flipV,
          };
          const corners = projectCropCornersToView(visCrop, ch.width, ch.height, tf);
          const pdfCorners = corners.map((c) => rawToPdf(c.x, c.y));

          for (let i = 0; i < 4; i++) {
            page.drawLine({
              start: pdfCorners[i],
              end: pdfCorners[(i + 1) % 4],
              thickness: 1.2,
              color: rgb(0.88, 0.12, 0.12),
              dashArray: [5, 3],
            });
          }

          // For reference/ladder panels showing multiple strips, add a small compact red tag per crop box
          if (spec.kind === 'reference') {
            const tag = truncateTextToWidth(st.name, Math.max(36, imgW * 0.65), fonts.bold, 6.2);
            const tw = fonts.bold.widthOfTextAtSize(tag, 6.2) + 4;
            const minX = Math.min(...pdfCorners.map((p) => p.x));
            const minY = Math.min(...pdfCorners.map((p) => p.y));
            const tx = Math.max(imgX, Math.min(imgX + imgW - tw, minX));
            const ty = Math.max(imgY, minY - 9);
            page.drawRectangle({
              x: tx,
              y: ty,
              width: tw,
              height: 8.5,
              color: rgb(0.88, 0.12, 0.12),
            });
            page.drawText(tag, {
              x: tx + 2,
              y: ty + 1.8,
              size: 6.2,
              font: fonts.bold,
              color: rgb(1, 1, 1),
            });
          }

          // Projected lane numbers (1, 2, 3...) along the top edge of this strip's crop window
          if (spec.kind === 'strip' && project.lanes.length > 0) {
            const resolvedMarks = resolveStripLaneMarks(st, project.lanes);
            const markByLaneId = new Map(resolvedMarks.map((m) => [m.laneId, m]));
            const lanePoints: { num: string; x: number; y: number }[] = [];

            nonSpacerLanes.forEach(({ lane }, idx) => {
              const mark = markByLaneId.get(lane.id);
              if (!mark) return;
              if (mark.centerXPx < visCrop.x - 1 || mark.centerXPx > visCrop.x + visCrop.width + 1) {
                return;
              }
              const rawTop = rotatedToRawPoint(
                mark.centerXPx,
                visCrop.y,
                ch.width,
                ch.height,
                tf.rotationDeg,
                tf.flipH,
                tf.flipV
              );
              const rawBot = rotatedToRawPoint(
                mark.centerXPx,
                visCrop.y + visCrop.height,
                ch.width,
                ch.height,
                tf.rotationDeg,
                tf.flipH,
                tf.flipV
              );
              const pTop = rawToPdf(rawTop.x, rawTop.y);
              const pBot = rawToPdf(rawBot.x, rawBot.y);
              const dx = pTop.x - pBot.x;
              const dy = pTop.y - pBot.y;
              const len = Math.hypot(dx, dy);
              const ux = len > 1e-3 ? dx / len : 0;
              const uy = len > 1e-3 ? dy / len : 1;
              const lx = Math.max(imgX + 3, Math.min(imgX + imgW - 3, pTop.x + ux * 5.2));
              const ly = Math.max(imgY + 2, Math.min(imgY + imgH - 6.5, pTop.y + uy * 5.2));
              lanePoints.push({ num: String(idx + 1), x: lx, y: ly });
            });

            // Only draw lane numbers when they have enough horizontal separation to stay crisp
            let minDist = Infinity;
            for (let i = 1; i < lanePoints.length; i++) {
              minDist = Math.min(
                minDist,
                Math.hypot(lanePoints[i].x - lanePoints[i - 1].x, lanePoints[i].y - lanePoints[i - 1].y)
              );
            }
            const laneFontSize = minDist < 8 ? 4.8 : 5.6;
            if (lanePoints.length > 0 && minDist >= 4.2) {
              for (const lp of lanePoints) {
                const nw = fonts.bold.widthOfTextAtSize(lp.num, laneFontSize);
                page.drawRectangle({
                  x: lp.x - nw / 2 - 1.2,
                  y: lp.y - 1.0,
                  width: nw + 2.4,
                  height: laneFontSize + 1.8,
                  color: rgb(1, 1, 1),
                  opacity: 0.82,
                });
                page.drawText(lp.num, {
                  x: lp.x - nw / 2,
                  y: lp.y,
                  size: laneFontSize,
                  font: fonts.bold,
                  color: rgb(0.75, 0.1, 0.1),
                });
              }
            }
          }

          // Compute strip lane pitch (px in rotated strip space) so MW markers can be positioned
          // one lane past the crop edge (just outside the adjacent ladder lane, leaving the ladder 100% visible)
          // while falling back cleanly to the outer blot margin when the ladder sits near the blot edge.
          const resolvedLaneMarks =
            project.lanes.length > 0 ? resolveStripLaneMarks(st, project.lanes) : [];
          let lanePitchPx =
            project.lanes.length > 0
              ? visCrop.width / Math.max(1, project.lanes.length)
              : Math.min(28, ch.width * 0.08);
          if (resolvedLaneMarks.length >= 2) {
            const sortedX = resolvedLaneMarks
              .map((m) => m.centerXPx)
              .sort((a, b) => a - b);
            const diffs: number[] = [];
            for (let i = 1; i < sortedX.length; i++) {
              const d = sortedX[i] - sortedX[i - 1];
              if (d > 2) diffs.push(d);
            }
            if (diffs.length > 0) {
              diffs.sort((a, b) => a - b);
              lanePitchPx = diffs[Math.floor(diffs.length / 2)];
            }
          }
          lanePitchPx = Math.max(10, Math.min(ch.width * 0.18, lanePitchPx));

          // Anchor one full lane outside the mwSide crop edge (clearing the adjacent ladder lane)
          const edgeX = mwSide === 'left' ? visCrop.x : visCrop.x + visCrop.width;
          const anchorRotX =
            mwSide === 'left' ? visCrop.x - lanePitchPx : visCrop.x + visCrop.width + lanePitchPx;

          for (const m of st.mwMarkers) {
            if (!m.visible) continue;
            const rawEdgePt = rotatedToRawPoint(
              edgeX,
              m.yPx,
              ch.width,
              ch.height,
              tf.rotationDeg,
              tf.flipH,
              tf.flipV
            );
            const rawAnchorPt = rotatedToRawPoint(
              anchorRotX,
              m.yPx,
              ch.width,
              ch.height,
              tf.rotationDeg,
              tf.flipH,
              tf.flipV
            );
            if (rawEdgePt.y < -8 || rawEdgePt.y > ch.height + 8) continue;
            const clampedY = Math.max(0, Math.min(ch.height, rawEdgePt.y));
            const pdfY = imgY + (ch.height - clampedY) * scaleY;
            const dedupeKey = `${m.kDa}:${Math.round(pdfY)}`;
            if (seenMwKeys.has(dedupeKey)) continue;
            seenMwKeys.add(dedupeKey);
            mwItems.push({
              kDa: m.kDa,
              pdfY,
              anchorPdfX: imgX + rawAnchorPt.x * scaleX,
            });
          }
        }

        // 4. Projected Molecular Weight (kDa) Ticks & Labels:
        // Place just outside the adjacent ladder lane (~1 lane past crop edge) when it fits cleanly inside the blot;
        // otherwise place in the outer blot margin when the ladder is at the extreme left/right edge.
        if (mwItems.length > 0) {
          mwItems.sort((a, b) => b.pdfY - a.pdfY);
          const mwFontSize = 5.8;
          const minGap = 6.6;
          const placedLabelY: number[] = mwItems.map((it) => it.pdfY);
          for (let i = 1; i < placedLabelY.length; i++) {
            if (placedLabelY[i - 1] - placedLabelY[i] < minGap) {
              placedLabelY[i] = placedLabelY[i - 1] - minGap;
            }
          }
          const minYAllowed = imgY + 2;
          if (placedLabelY[placedLabelY.length - 1] < minYAllowed) {
            placedLabelY[placedLabelY.length - 1] = minYAllowed;
            for (let i = placedLabelY.length - 2; i >= 0; i--) {
              if (placedLabelY[i] - placedLabelY[i + 1] < minGap) {
                placedLabelY[i] = placedLabelY[i + 1] + minGap;
              }
            }
          }

          const edgePdfX = mwSide === 'left' ? imgX : imgX + imgW;
          const tickDir = mwSide === 'left' ? -1 : 1;
          const maxLabelW = Math.max(
            fonts.bold.widthOfTextAtSize('kDa', 5.5),
            ...mwItems.map((it) => fonts.bold.widthOfTextAtSize(String(it.kDa), mwFontSize))
          );
          const avgAnchorPdfX =
            mwItems.reduce((acc, it) => acc + it.anchorPdfX, 0) / mwItems.length;
          const inlineTickLen = 2.4;
          const inlineTextGap = 1.8;
          const neededSpace = maxLabelW + inlineTextGap + 3.0;

          // Fits inside the blot past the ladder lane without clipping the outer blot border
          // (for shared multi-strip reference ladder panels, keep kDa in the outer margin rather than averaging distinct strip X positions)
          const fitsInsidePastLadder =
            !(spec.kind === 'reference' && spec.strips.length > 1) &&
            (mwSide === 'left'
              ? avgAnchorPdfX - neededSpace >= imgX + 1.5 && avgAnchorPdfX + inlineTickLen <= imgX + imgW - 1
              : avgAnchorPdfX + neededSpace <= imgX + imgW - 1.5 && avgAnchorPdfX - inlineTickLen >= imgX + 1);

          if (fitsInsidePastLadder) {
            const topY = placedLabelY[0];
            const kdaW = fonts.bold.widthOfTextAtSize('kDa', 5.5);
            const kdaX =
              mwSide === 'left'
                ? Math.max(imgX + 1.5, avgAnchorPdfX - inlineTextGap - kdaW)
                : Math.min(imgX + imgW - kdaW - 1.5, avgAnchorPdfX + inlineTextGap);
            const kdaY = Math.min(imgY + imgH - 6.5, topY + 5.5);
            page.drawRectangle({
              x: kdaX - 1.2,
              y: kdaY - 1.0,
              width: kdaW + 2.4,
              height: 6.8,
              color: rgb(1, 1, 1),
              opacity: 0.86,
            });
            page.drawText('kDa', {
              x: kdaX,
              y: kdaY,
              size: 5.5,
              font: fonts.bold,
              color: rgb(0.32, 0.36, 0.44),
            });

            for (let i = 0; i < mwItems.length; i++) {
              const item = mwItems[i];
              const labelY = placedLabelY[i];
              // Short tick pointing inward toward (but stopping outside) the ladder lane
              const tickStartX = item.anchorPdfX;
              const tickEndX = item.anchorPdfX - tickDir * inlineTickLen;
              page.drawLine({
                start: { x: tickStartX, y: item.pdfY },
                end: { x: tickEndX, y: item.pdfY },
                thickness: 0.8,
                color: rgb(0.18, 0.22, 0.28),
              });
              const label = String(item.kDa);
              const lw = fonts.bold.widthOfTextAtSize(label, mwFontSize);
              const lx =
                mwSide === 'left'
                  ? Math.max(imgX + 1.5, item.anchorPdfX - inlineTextGap - lw)
                  : Math.min(imgX + imgW - lw - 1.5, item.anchorPdfX + inlineTextGap);
              const ly = labelY - mwFontSize * 0.34;
              page.drawRectangle({
                x: lx - 1.2,
                y: ly - 0.8,
                width: lw + 2.4,
                height: mwFontSize + 1.6,
                color: rgb(1, 1, 1),
                opacity: 0.86,
              });
              page.drawText(label, {
                x: lx,
                y: ly,
                size: mwFontSize,
                font: fonts.bold,
                color: rgb(0.14, 0.17, 0.22),
              });
            }
          } else {
            // Ladder sits at the extreme left/right edge of the blot -> place cleanly in the outer margin
            const kdaW = fonts.bold.widthOfTextAtSize('kDa', 5.8);
            const kdaX =
              mwSide === 'left'
                ? Math.max(cardX, edgePdfX - 4 - kdaW)
                : edgePdfX + 4;
            page.drawText('kDa', {
              x: kdaX,
              y: imgY + imgH + 1.5,
              size: 5.8,
              font: fonts.bold,
              color: rgb(0.35, 0.4, 0.48),
            });

            for (let i = 0; i < mwItems.length; i++) {
              const item = mwItems[i];
              const labelY = placedLabelY[i];
              page.drawLine({
                start: { x: edgePdfX, y: item.pdfY },
                end: { x: edgePdfX + tickDir * 3.2, y: item.pdfY },
                thickness: 0.75,
                color: rgb(0.18, 0.22, 0.28),
              });
              const label = String(item.kDa);
              const lw = fonts.bold.widthOfTextAtSize(label, mwFontSize);
              const lx =
                mwSide === 'left'
                  ? Math.max(cardX, edgePdfX - 4.5 - lw)
                  : edgePdfX + 4.5;
              page.drawText(label, {
                x: lx,
                y: labelY - mwFontSize * 0.34,
                size: mwFontSize,
                font: fonts.bold,
                color: rgb(0.15, 0.18, 0.24),
              });
            }
          }
        }
      }

      // Page Footer: Compact Lane Key box + Audit Legend
      if (visibleLaneKeyLines.length > 0) {
        const boxY = M + legendH + 4;
        page.drawRectangle({
          x: M,
          y: boxY,
          width: CONTENT_W,
          height: laneKeyBoxH,
          color: rgb(0.965, 0.972, 0.98),
          borderColor: rgb(0.84, 0.87, 0.9),
          borderWidth: 0.5,
        });
        visibleLaneKeyLines.forEach((line, idx) => {
          drawText(
            line,
            M + 6,
            boxY + laneKeyBoxH - 9 - idx * 9,
            6.8,
            false,
            rgb(0.22, 0.26, 0.32)
          );
        });
      }

      drawText(
        'Dashed red outlines map exact non-destructive crop windows onto unrotated raw blots at each strip’s final figure contrast levels.',
        M,
        M + 2,
        6.9,
        false,
        rgb(0.42, 0.46, 0.5)
      );
    }
  }

  return pdfDoc.save();
}
