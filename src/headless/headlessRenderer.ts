import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BlotAsset,
  BlotStrip,
  CropRect,
  LaneItem,
  LevelsSettings,
  MwMarker,
  ProjectData,
  RawChannelBuffer,
  ReferenceColor,
  StripLaneMark,
} from '../types/project';
import { parseBioRadScnBytes } from '../lib/bioradScnParser';
import { computeFigureLayout, computeResampledStripDimensions } from '../lib/figureLayout';
import type { FontBytesBundle } from '../lib/fontLoader';
import {
  computeAutoLevels,
  mixDualChannelRgba,
  renderChannelRotatedRgba as sharedRenderChannelRotatedRgba,
  renderDualChannelRotatedRgba as sharedRenderDualChannelRotatedRgba,
} from '../lib/imageRenderer';
import { resolveStripLaneMarks } from '../lib/laneDetection';
import {
  IBRIGHT_G2I_UNSUPPORTED_MESSAGE,
  parseLicorZipBytes,
  parseStandaloneTiffBytes,
} from '../lib/licorParser';
import {
  type TiffBatchInput,
  parseTiffBatchToBlotAssets,
} from '../lib/multiChannelTiffParser';
import { exportLayeredVectorPdf } from '../lib/pdfExporter';
import {
  computeProjectQuantification,
  getBackgroundBorderRects,
  getLaneBandRect,
} from '../lib/quantification';
import {
  detectIsBrightBg,
  projectCropCornersToView,
  sampleRotatedRawBuffer,
} from '../lib/rawSampler';
import { sha256Hex } from '../lib/sha256';
import { computeChannelStats } from '../lib/tiffDecoder';
import {
  type RgbaColor,
  type RgbaImage,
  blitImage,
  createRgbaImage,
  downsampleRgba,
  drawBitmapText,
  drawDashedPolygon,
  drawDashedRect,
  drawLine,
  drawRectOutline,
  fillRect,
  measureBitmapText,
} from './pixelDraw';
import { decodePngToRgba, encodeRgbaToPng } from './pngCodec';

function toUint8Copy(buf: Buffer): Uint8Array {
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

function getModuleDir(): string {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
}

/**
 * Load bundled Liberation Sans TTF font bytes from disk for headless PDF generation.
 */
export function loadBundledFontBytesNode(fontsDir?: string): FontBytesBundle {
  const modDir = getModuleDir();
  const candidates = [
    fontsDir,
    process.env.BLOTWIZARD_FONTS_DIR,
    path.join(modDir, 'fonts'),
    path.join(process.cwd(), 'public/fonts'),
    path.join(modDir, '../public/fonts'),
    path.join(modDir, '../../public/fonts'),
  ].filter((p): p is string => Boolean(p));

  const resolved = candidates.find((dir) =>
    fs.existsSync(path.join(dir, 'LiberationSans-Regular.ttf'))
  );
  if (!resolved) {
    throw new Error(
      `Could not locate bundled LiberationSans TTF fonts. Searched: ${candidates.join(', ')}`
    );
  }
  return {
    regular: toUint8Copy(fs.readFileSync(path.join(resolved, 'LiberationSans-Regular.ttf'))),
    bold: toUint8Copy(fs.readFileSync(path.join(resolved, 'LiberationSans-Bold.ttf'))),
    italic: toUint8Copy(fs.readFileSync(path.join(resolved, 'LiberationSans-Italic.ttf'))),
    boldItalic: toUint8Copy(fs.readFileSync(path.join(resolved, 'LiberationSans-BoldItalic.ttf'))),
  };
}

/**
 * Decode a LI-COR `.zip`, Bio-Rad `.scn`/`.mscn`, standalone/multi-page `.tif`/`.tiff`,
 * or `.png` file from disk into `BlotAsset[]`.
 */
export async function parseBlotFileNode(filePath: string): Promise<BlotAsset[]> {
  const fullPath = path.resolve(filePath);
  const baseName = path.basename(fullPath);
  const lower = baseName.toLowerCase();
  const rawBytes = toUint8Copy(fs.readFileSync(fullPath));

  if (lower.endsWith('.g2i')) {
    throw new Error(IBRIGHT_G2I_UNSUPPORTED_MESSAGE);
  }

  if (lower.endsWith('.scn') || lower.endsWith('.mscn')) {
    const assets = await parseBioRadScnBytes(rawBytes, baseName);
    return assets.map((a) => ({ ...a, sourceFullPath: fullPath }));
  }

  if (lower.endsWith('.zip')) {
    const assets = await parseLicorZipBytes(rawBytes, baseName);
    return assets.map((a) => ({ ...a, sourceFullPath: fullPath }));
  }

  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) {
    const asset = await parseStandaloneTiffBytes(rawBytes, baseName);
    return [{ ...asset, sourceFullPath: fullPath }];
  }

  if (lower.endsWith('.png')) {
    const decoded = decodePngToRgba(rawBytes);
    const data = new Float32Array(decoded.width * decoded.height);
    for (let i = 0; i < data.length; i++) {
      const o = i * 4;
      data[i] =
        0.2126 * decoded.rgba[o] +
        0.7152 * decoded.rgba[o + 1] +
        0.0722 * decoded.rgba[o + 2];
    }
    const stats = computeChannelStats(data);
    const isBrightBg = stats.p50 > (stats.min + stats.max) * 0.5;
    const sha256 = await sha256Hex(rawBytes);
    const channel: RawChannelBuffer = {
      channelName: 'gray',
      width: decoded.width,
      height: decoded.height,
      data,
      ...stats,
      bitDepth: 8,
      sampleFormat: 1,
      sha256,
      originalFileName: baseName,
      rawBytes,
      defaultLevels: {
        min: isBrightBg ? stats.p01 : stats.p15,
        max: isBrightBg ? stats.p999 : stats.p996,
        gamma: 1.0,
        invert: !isBrightBg,
      },
    };
    return [
      {
        id: `blot_${sha256.slice(0, 10)}`,
        name: baseName.replace(/\.png$/i, ''),
        sourceFileName: baseName,
        sourceFullPath: fullPath,
        isPreview: false,
        width: decoded.width,
        height: decoded.height,
        channels: { gray: channel },
        acquisition: { remarks: baseName },
      },
    ];
  }

  throw new Error(
    `Unsupported blot file format: ${baseName} (supported: .zip, .scn, .mscn, .tif, .tiff, .png)`
  );
}

const SUPPORTED_NODE_EXT_RE = /\.(zip|scn|mscn|tiff?|png)$/i;

/**
 * Decode multiple blot files (and/or directories containing blot files) from disk.
 * Standalone TIFF files sharing a directory + stem + dimensions with distinct recognized
 * channel names (e.g. Thermo iBright Analysis TIFF exports) are grouped into a single BlotAsset.
 */
export async function parseBlotFilesNode(filePaths: string[]): Promise<BlotAsset[]> {
  const expanded: string[] = [];
  let sawG2i = false;
  for (const fp of filePaths) {
    const resolved = path.resolve(fp);
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const entries = fs.readdirSync(resolved).sort();
      for (const name of entries) {
        if (name.startsWith('._') || name.startsWith('.')) continue;
        const full = path.join(resolved, name);
        if (!fs.statSync(full).isFile()) continue;
        if (/\.g2i$/i.test(name)) {
          sawG2i = true;
          continue;
        }
        if (SUPPORTED_NODE_EXT_RE.test(name)) {
          expanded.push(full);
        }
      }
    } else if (/\.g2i$/i.test(path.basename(resolved))) {
      sawG2i = true;
    } else {
      expanded.push(resolved);
    }
  }

  if (expanded.length === 0 && sawG2i) {
    throw new Error(IBRIGHT_G2I_UNSUPPORTED_MESSAGE);
  }

  const results: { order: number; assets: BlotAsset[] }[] = [];
  const tiffItems: { order: number; input: TiffBatchInput }[] = [];

  for (let i = 0; i < expanded.length; i++) {
    const fullPath = expanded[i];
    const baseName = path.basename(fullPath);
    const lower = baseName.toLowerCase();
    if (lower.endsWith('.tif') || lower.endsWith('.tiff')) {
      const rawBytes = toUint8Copy(fs.readFileSync(fullPath));
      tiffItems.push({
        order: i,
        input: {
          rawBytes,
          fileName: baseName,
          folder: path.dirname(fullPath),
          fullPath,
        },
      });
    } else {
      results.push({ order: i, assets: await parseBlotFileNode(fullPath) });
    }
  }

  if (tiffItems.length > 0) {
    const grouped = await parseTiffBatchToBlotAssets(tiffItems.map((t) => t.input));
    results.push({ order: tiffItems[0].order, assets: grouped });
  }

  results.sort((a, b) => a.order - b.order);
  return results.flatMap((r) => r.assets);
}

function refTintRgb(color: ReferenceColor): [number, number, number] {
  switch (color) {
    case 'red':
      return [239, 68, 68];
    case 'cyan':
      return [6, 182, 212];
    case 'magenta':
      return [217, 70, 239];
    case 'green':
      return [34, 197, 94];
  }
}

/**
 * Render a single rotated/flipped raw channel into an RGBA image using the exact same
 * shared pixel renderer as the browser GUI (`src/lib/imageRenderer.ts`).
 */
export function renderChannelRotatedRgba(
  channel: RawChannelBuffer,
  levels: LevelsSettings,
  rotationDeg = 0,
  flipH = false,
  flipV = false,
  options?: { showSaturation?: boolean }
): RgbaImage {
  return sharedRenderChannelRotatedRgba(channel, levels, rotationDeg, flipH, flipV, options);
}

/**
 * Render a strip's full uncropped rotated blot into an RGBA image (single or dual channel).
 */
export function renderStripFullBlotRgba(
  strip: BlotStrip,
  blot: BlotAsset,
  options?: { showSaturation?: boolean; showReferenceOverlay?: boolean }
): RgbaImage {
  const showSat = Boolean(options?.showSaturation);
  let base: RgbaImage;

  if (strip.displayMode === 'dual' && strip.dualChannels) {
    const dc = strip.dualChannels;
    const ch700 = blot.channels[dc.ch700Key];
    const ch800 = blot.channels[dc.ch800Key];
    if (ch700 && ch800) {
      return sharedRenderDualChannelRotatedRgba(
        ch700,
        dc.levels700,
        dc.show700,
        ch800,
        dc.levels800,
        dc.show800,
        strip.dualColorScheme,
        strip.dualInvertBg,
        strip.rotationDeg,
        strip.flipH,
        strip.flipV,
        { showSaturation: showSat }
      );
    }
  }

  const primary = blot.channels[strip.channel] ?? Object.values(blot.channels)[0];
  base = renderChannelRotatedRgba(
    primary,
    strip.levels,
    strip.rotationDeg,
    strip.flipH,
    strip.flipV,
    { showSaturation: showSat }
  );

  const wantRef = options?.showReferenceOverlay ?? false;
  if (
    wantRef &&
    strip.referenceChannel &&
    strip.referenceChannel !== strip.channel &&
    blot.channels[strip.referenceChannel]
  ) {
    const refCh = blot.channels[strip.referenceChannel];
    const refInvert = detectIsBrightBg(refCh);
    const refLevels: LevelsSettings = strip.referenceLevels ?? {
      ...computeAutoLevels(refCh),
      invert: refInvert,
      colormap: 'grayscale',
    };
    const refImg = renderChannelRotatedRgba(
      refCh,
      { ...refLevels, invert: refInvert, colormap: 'grayscale' },
      strip.rotationDeg,
      strip.flipH,
      strip.flipV
    );
    const [tr, tg, tb] = refTintRgb(strip.referenceColor);
    const opacity = Math.max(0, Math.min(1, strip.referenceOpacity));
    const len = Math.min(base.width * base.height, refImg.width * refImg.height);
    for (let i = 0; i < len; i++) {
      const o = i * 4;
      const intensity = refImg.data[o] / 255;
      if (intensity > 0.08) {
        const a = Math.min(1, intensity * 1.15) * opacity;
        base.data[o] = Math.round(tr * a + base.data[o] * (1 - a));
        base.data[o + 1] = Math.round(tg * a + base.data[o + 1] * (1 - a));
        base.data[o + 2] = Math.round(tb * a + base.data[o + 2] * (1 - a));
      }
    }
  }

  return base;
}

export function renderStripResampledRgba(
  strip: BlotStrip,
  blot: BlotAsset,
  placedWidthPt: number,
  placedHeightPt: number,
  targetDpi: number
): { image: RgbaImage; effectiveDpiX: number; downsampled: boolean } {
  const full = renderStripFullBlotRgba(strip, blot);
  const { width, height, effectiveDpiX, downsampled } = computeResampledStripDimensions(
    full.width,
    full.height,
    placedWidthPt,
    placedHeightPt,
    targetDpi
  );
  if (!downsampled) {
    return { image: full, effectiveDpiX, downsampled: false };
  }
  return {
    image: downsampleRgba(full, width, height),
    effectiveDpiX,
    downsampled: true,
  };
}

export interface QuantOverlayBox {
  rect: CropRect;
  color: RgbaColor;
  dashed?: boolean;
  label?: string;
}

export interface InspectionRenderOptions {
  channel?: string;
  levels?: LevelsSettings;
  rotationDeg?: number;
  flipH?: boolean;
  flipV?: boolean;
  showLadderOverlay?: boolean;
  showSaturation?: boolean;
  viewRegion?: CropRect;
  overlayStrips?: BlotStrip[];
  overlayMwMarkers?: MwMarker[];
  overlayLanes?: StripLaneMark[];
  overlayBoxes?: QuantOverlayBox[];
  ladderPeaks?: { yPx: number; intensity: number }[];
  ladderXRange?: [number, number];
  gridStepPx?: number;
  maxDimensionPx?: number;
}

function chooseGridStep(spanPx: number): number {
  const target = spanPx / 8;
  const steps = [10, 20, 25, 50, 100, 150, 200, 250, 500, 1000];
  for (const s of steps) {
    if (s >= target) return s;
  }
  return 1000;
}

/**
 * Render an annotated blot inspection PNG with pixel-coordinate rulers, optional gridlines,
 * crop boxes, MW marker ticks, lane guides, and detected ladder peak markers.
 */
export function renderInspectionImagePng(
  blot: BlotAsset,
  options: InspectionRenderOptions = {}
): {
  pngBytes: Uint8Array;
  width: number;
  height: number;
  blotWidth: number;
  blotHeight: number;
  rulerMarginPx: number;
  gridStepPx: number;
  viewRegion: CropRect;
} {
  const rotDeg = options.rotationDeg ?? 0;
  const flipH = options.flipH ?? false;
  const flipV = options.flipV ?? false;
  const showSat = Boolean(options.showSaturation);

  const chKeys = Object.keys(blot.channels);
  let fullImg: RgbaImage;

  if (options.channel === 'dual' && blot.channels['700'] && blot.channels['800']) {
    const ch700 = blot.channels['700'];
    const ch800 = blot.channels['800'];
    const p700 = sampleRotatedRawBuffer(ch700, rotDeg, flipH, flipV);
    const p800 = sampleRotatedRawBuffer(ch800, rotDeg, flipH, flipV);
    const l700 = { ...computeAutoLevels(ch700, false), invert: false, colormap: 'red' as const };
    const l800 = { ...computeAutoLevels(ch800, false), invert: false, colormap: 'green' as const };
    const rgba = mixDualChannelRgba(
      p700.data,
      l700,
      true,
      p800.data,
      l800,
      true,
      'red-green',
      false,
      showSat
    );
    fullImg = { width: p700.width, height: p700.height, data: rgba };
  } else {
    const chosenKey =
      options.channel && blot.channels[options.channel]
        ? options.channel
        : chKeys.includes('800')
          ? '800'
          : chKeys[0];
    const ch = blot.channels[chosenKey];
    const levels = options.levels ?? computeAutoLevels(ch);
    fullImg = renderChannelRotatedRgba(ch, levels, rotDeg, flipH, flipV, {
      showSaturation: showSat,
    });

    if (options.showLadderOverlay && chosenKey !== '700' && blot.channels['700']) {
      const refCh = blot.channels['700'];
      const refImg = renderChannelRotatedRgba(
        refCh,
        { ...computeAutoLevels(refCh, false), invert: false, colormap: 'grayscale' },
        rotDeg,
        flipH,
        flipV
      );
      const len = Math.min(fullImg.width * fullImg.height, refImg.width * refImg.height);
      for (let i = 0; i < len; i++) {
        const o = i * 4;
        const intensity = refImg.data[o] / 255;
        if (intensity > 0.08) {
          const a = Math.min(0.65, intensity * 0.85);
          fullImg.data[o] = Math.round(239 * a + fullImg.data[o] * (1 - a));
          fullImg.data[o + 1] = Math.round(68 * a + fullImg.data[o + 1] * (1 - a));
          fullImg.data[o + 2] = Math.round(68 * a + fullImg.data[o + 2] * (1 - a));
        }
      }
    }
  }

  const vr: CropRect = options.viewRegion
    ? {
        x: Math.max(0, Math.floor(options.viewRegion.x)),
        y: Math.max(0, Math.floor(options.viewRegion.y)),
        width: Math.max(1, Math.min(fullImg.width, Math.ceil(options.viewRegion.width))),
        height: Math.max(1, Math.min(fullImg.height, Math.ceil(options.viewRegion.height))),
      }
    : { x: 0, y: 0, width: fullImg.width, height: fullImg.height };

  if (vr.x + vr.width > fullImg.width) vr.width = Math.max(1, fullImg.width - vr.x);
  if (vr.y + vr.height > fullImg.height) vr.height = Math.max(1, fullImg.height - vr.y);

  // Extract view region
  const cropped = createRgbaImage(vr.width, vr.height, [255, 255, 255, 255]);
  blitImage(cropped, fullImg, 0, 0, vr);

  // Cap large scans to keep multimodal tokens reasonable while preserving exact coordinate mapping
  const maxDim = options.maxDimensionPx ?? 1400;
  const scale = Math.min(1, maxDim / Math.max(vr.width, vr.height));
  const dispW = Math.max(1, Math.round(vr.width * scale));
  const dispH = Math.max(1, Math.round(vr.height * scale));
  const body = scale < 1 ? downsampleRgba(cropped, dispW, dispH) : cropped;

  const rulerMarginPx = 44;
  const canvas = createRgbaImage(dispW + rulerMarginPx, dispH + rulerMarginPx, [24, 28, 36, 255]);
  blitImage(canvas, body, rulerMarginPx, rulerMarginPx);

  const gridStep = options.gridStepPx ?? chooseGridStep(Math.max(vr.width, vr.height));
  const toCanvasX = (bx: number) => rulerMarginPx + (bx - vr.x) * scale;
  const toCanvasY = (by: number) => rulerMarginPx + (by - vr.y) * scale;

  const gridColor: RgbaColor = [56, 189, 248, 70];
  const tickColor: RgbaColor = [148, 163, 184, 255];
  const labelColor: RgbaColor = [226, 232, 240, 255];

  const firstX = Math.ceil(vr.x / gridStep) * gridStep;
  for (let bx = firstX; bx <= vr.x + vr.width; bx += gridStep) {
    const cx = Math.round(toCanvasX(bx));
    drawLine(canvas, cx, rulerMarginPx, cx, canvas.height - 1, gridColor, 1);
    drawLine(canvas, cx, rulerMarginPx - 8, cx, rulerMarginPx - 1, tickColor, 1);
    const lbl = String(Math.round(bx));
    const tw = measureBitmapText(lbl, 1).width;
    const lx = Math.max(rulerMarginPx + 1, Math.min(canvas.width - tw - 2, cx - Math.floor(tw / 2)));
    drawBitmapText(canvas, lbl, lx, 16, labelColor, 1);
  }

  const firstY = Math.ceil(vr.y / gridStep) * gridStep;
  for (let by = firstY; by <= vr.y + vr.height; by += gridStep) {
    const cy = Math.round(toCanvasY(by));
    drawLine(canvas, rulerMarginPx, cy, canvas.width - 1, cy, gridColor, 1);
    drawLine(canvas, rulerMarginPx - 8, cy, rulerMarginPx - 1, cy, tickColor, 1);
    const lbl = String(Math.round(by));
    const tw = measureBitmapText(lbl, 1).width;
    const ly = Math.max(rulerMarginPx + 1, Math.min(canvas.height - 9, cy - 3));
    drawBitmapText(canvas, lbl, Math.max(2, rulerMarginPx - tw - 10), ly, labelColor, 1);
  }

  // Origin header label
  drawBitmapText(canvas, 'X/Y', 8, 16, [148, 163, 184, 255], 1);

  // Border around blot area
  drawRectOutline(canvas, rulerMarginPx, rulerMarginPx, dispW, dispH, [100, 116, 139, 255], 1);

  // Optional ladder X range highlight
  if (options.ladderXRange) {
    const lx1 = toCanvasX(options.ladderXRange[0]);
    const lx2 = toCanvasX(options.ladderXRange[1]);
    drawDashedRect(canvas, lx1, rulerMarginPx, Math.max(2, lx2 - lx1), dispH, [249, 115, 22, 220], 5, 4, 1);
  }

  // Optional detected ladder peaks
  if (options.ladderPeaks && options.ladderPeaks.length > 0) {
    const pxStart = options.ladderXRange
      ? Math.round(toCanvasX(options.ladderXRange[0]))
      : rulerMarginPx + 2;
    const pxEnd = options.ladderXRange
      ? Math.round(toCanvasX(options.ladderXRange[1]))
      : Math.min(canvas.width - 1, rulerMarginPx + 36);
    for (const pk of options.ladderPeaks) {
      if (pk.yPx < vr.y || pk.yPx > vr.y + vr.height) continue;
      const cy = Math.round(toCanvasY(pk.yPx));
      drawLine(canvas, pxStart, cy, pxEnd, cy, [249, 115, 22, 230], 2);
      const lbl = `y=${Math.round(pk.yPx)}`;
      drawBitmapText(
        canvas,
        lbl,
        Math.min(canvas.width - 42, pxEnd + 4),
        Math.max(rulerMarginPx + 2, cy - 4),
        [255, 255, 255, 255],
        1,
        [234, 88, 12, 220]
      );
    }
  }

  // Optional strip crop box overlays (projected accurately from each strip's rotation/flip into the view frame)
  if (options.overlayStrips) {
    for (const st of options.overlayStrips) {
      const corners = projectCropCornersToView(
        st.crop,
        blot.width,
        blot.height,
        { rotationDeg: st.rotationDeg, flipH: st.flipH, flipV: st.flipV },
        { rotationDeg: rotDeg, flipH, flipV }
      );
      const poly = corners.map((c) => ({ x: toCanvasX(c.x), y: toCanvasY(c.y) }));
      drawDashedPolygon(canvas, poly, [239, 68, 68, 255], 6, 4, 2);
      const minX = Math.min(...poly.map((p) => p.x));
      const minY = Math.min(...poly.map((p) => p.y));
      drawBitmapText(
        canvas,
        st.name,
        Math.max(rulerMarginPx + 2, minX + 4),
        Math.max(rulerMarginPx + 2, minY + 4),
        [255, 255, 255, 255],
        1,
        [220, 38, 38, 220]
      );
    }
  }

  // Optional lane centerlines
  if (options.overlayLanes && options.overlayLanes.length > 0) {
    for (let i = 0; i < options.overlayLanes.length; i++) {
      const m = options.overlayLanes[i];
      if (m.centerXPx < vr.x || m.centerXPx > vr.x + vr.width) continue;
      const cx = Math.round(toCanvasX(m.centerXPx));
      drawLine(canvas, cx, rulerMarginPx, cx, canvas.height - 1, [34, 197, 94, 175], 1);
      drawBitmapText(
        canvas,
        String(i + 1),
        cx - 2,
        canvas.height - 12,
        [255, 255, 255, 255],
        1,
        [22, 163, 74, 210]
      );
    }
  }

  // Optional custom ROI overlay boxes (e.g., quantification band & background boxes)
  if (options.overlayBoxes && options.overlayBoxes.length > 0) {
    for (const box of options.overlayBoxes) {
      const x1 = toCanvasX(box.rect.x);
      const y1 = toCanvasY(box.rect.y);
      const bw = Math.max(2, box.rect.width * scale);
      const bh = Math.max(2, box.rect.height * scale);
      if (box.dashed) {
        drawDashedRect(canvas, x1, y1, bw, bh, box.color, 4, 3, 1);
      } else {
        drawRectOutline(canvas, x1, y1, bw, bh, box.color, 2);
      }
      if (box.label) {
        drawBitmapText(
          canvas,
          box.label,
          Math.max(rulerMarginPx + 1, x1 + 2),
          Math.max(rulerMarginPx + 1, y1 - 10),
          [255, 255, 255, 255],
          1,
          [box.color[0], box.color[1], box.color[2], 225]
        );
      }
    }
  }

  // Optional MW markers
  if (options.overlayMwMarkers && options.overlayMwMarkers.length > 0) {
    for (const m of options.overlayMwMarkers) {
      if (!m.visible || m.yPx < vr.y || m.yPx > vr.y + vr.height) continue;
      const cy = Math.round(toCanvasY(m.yPx));
      drawLine(canvas, rulerMarginPx, cy, rulerMarginPx + 28, cy, [6, 182, 212, 255], 2);
      drawBitmapText(
        canvas,
        `${m.kDa}`,
        rulerMarginPx + 32,
        Math.max(rulerMarginPx + 2, cy - 4),
        [255, 255, 255, 255],
        1,
        [8, 145, 178, 230]
      );
    }
  }

  return {
    pngBytes: encodeRgbaToPng(canvas.data, canvas.width, canvas.height),
    width: canvas.width,
    height: canvas.height,
    blotWidth: fullImg.width,
    blotHeight: fullImg.height,
    rulerMarginPx,
    gridStepPx: gridStep,
    viewRegion: vr,
  };
}

/**
 * Render a zoomed verification PNG around a specific strip with its exact levels/rotation,
 * dashed crop box, MW markers, and lane centerlines.
 */
export function renderStripVerificationPng(
  strip: BlotStrip,
  blot: BlotAsset,
  lanes: LaneItem[],
  options?: {
    showSaturation?: boolean;
    showLadderPeek?: boolean;
    showLanes?: boolean;
    showMwMarkers?: boolean;
    paddingPx?: number;
    maxDimensionPx?: number;
  }
): Uint8Array {
  const pad = options?.paddingPx ?? Math.round(Math.max(24, strip.crop.height * 0.45));
  const viewRegion: CropRect = {
    x: Math.max(0, strip.crop.x - pad),
    y: Math.max(0, strip.crop.y - pad),
    width: strip.crop.width + pad * 2,
    height: strip.crop.height + pad * 2,
  };
  const laneMarks =
    options?.showLanes !== false && lanes.length > 0
      ? resolveStripLaneMarks(strip, lanes)
      : undefined;

  const isDual = strip.displayMode === 'dual' && Boolean(strip.dualChannels);
  const res = renderInspectionImagePng(blot, {
    channel: isDual ? 'dual' : strip.channel,
    levels: isDual ? undefined : strip.levels,
    rotationDeg: strip.rotationDeg,
    flipH: strip.flipH,
    flipV: strip.flipV,
    showSaturation: options?.showSaturation,
    showLadderOverlay: Boolean(options?.showLadderPeek && !isDual),
    viewRegion,
    overlayStrips: [strip],
    overlayMwMarkers: options?.showMwMarkers !== false ? strip.mwMarkers : undefined,
    overlayLanes: laneMarks,
    maxDimensionPx: options?.maxDimensionPx ?? 1200,
  });
  return res.pngBytes;
}

/**
 * Render a zoomed quantification ROI verification PNG showing the exact band rectangles
 * (cyan/green, or magenta when saturated) and background border boxes (dashed amber)
 * integrated numerically by `computeProjectQuantification`.
 */
export function renderQuantificationVerificationPng(
  project: ProjectData,
  targetKey: string,
  options?: {
    paddingPx?: number;
    maxDimensionPx?: number;
  }
): Uint8Array {
  const qr = computeProjectQuantification(project);
  const tRes = qr.targets.find((t) => t.target.key === targetKey);
  if (!tRes) {
    throw new Error(`Quantification target not found: ${targetKey}`);
  }
  const strip = project.strips.find((s) => s.id === tRes.target.stripId);
  if (!strip) {
    throw new Error(`Strip not found for target: ${targetKey}`);
  }
  const blot = project.blots.find((b) => b.id === strip.blotId);
  if (!blot) {
    throw new Error(`Blot not found for strip: ${strip.id}`);
  }
  const chKey = tRes.target.channelKey;
  const ch = blot.channels[chKey];
  if (!ch) {
    throw new Error(`Channel ${chKey} not found on blot: ${blot.id}`);
  }
  const plane = sampleRotatedRawBuffer(ch, strip.rotationDeg, strip.flipH, strip.flipV);
  const laneMarks = resolveStripLaneMarks(strip, project.lanes);
  const boxes: QuantOverlayBox[] = [];

  if (qr.config.backgroundMethod === 'user_roi' && tRes.settings.userBgRoi) {
    boxes.push({
      rect: tRes.settings.userBgRoi,
      color: [245, 158, 11, 240],
      dashed: true,
      label: 'BG',
    });
  }

  for (let i = 0; i < project.lanes.length; i++) {
    const lane = project.lanes[i];
    if (lane.isSpacer) continue;
    const mark = laneMarks[i];
    if (!mark) continue;
    const bandRect = getLaneBandRect(strip, mark, tRes.settings, qr.config.lockBandRowY);
    const qRow = tRes.rows[i];
    const isSat = (qRow?.measurement?.saturatedPixelCount ?? 0) > 0;

    if (
      qr.config.backgroundMethod === 'local_median' ||
      qr.config.backgroundMethod === 'local_average'
    ) {
      const bgRects = getBackgroundBorderRects(
        bandRect,
        qr.config.borderSides,
        qr.config.borderWidthPx,
        plane.width,
        plane.height
      );
      for (const bgr of bgRects) {
        boxes.push({ rect: bgr, color: [245, 158, 11, 230], dashed: true });
      }
    }

    const metricLabel =
      qRow?.foldChange !== null && qRow?.foldChange !== undefined
        ? `L${i + 1} ${qRow.foldChange.toFixed(1)}x`
        : qRow?.measurement
          ? `L${i + 1}`
          : `L${i + 1}`;
    boxes.push({
      rect: bandRect,
      color: isSat ? [217, 70, 239, 255] : [6, 182, 212, 255],
      label: isSat ? `${metricLabel}!` : metricLabel,
    });
  }

  const pad = options?.paddingPx ?? Math.round(Math.max(24, strip.crop.height * 0.45));
  const viewRegion: CropRect = {
    x: Math.max(0, strip.crop.x - pad),
    y: Math.max(0, strip.crop.y - pad),
    width: strip.crop.width + pad * 2,
    height: strip.crop.height + pad * 2,
  };

  const lv =
    strip.displayMode === 'dual' && strip.dualChannels
      ? chKey === strip.dualChannels.ch700Key
        ? { ...strip.dualChannels.levels700, invert: true, colormap: 'grayscale' as const }
        : { ...strip.dualChannels.levels800, invert: true, colormap: 'grayscale' as const }
      : strip.levels;

  const res = renderInspectionImagePng(blot, {
    channel: chKey,
    levels: lv,
    rotationDeg: strip.rotationDeg,
    flipH: strip.flipH,
    flipV: strip.flipV,
    viewRegion,
    overlayStrips: [strip],
    overlayBoxes: boxes,
    maxDimensionPx: options?.maxDimensionPx ?? 1200,
  });
  return res.pngBytes;
}

function parseHexColor(hex: string): RgbaColor {
  const clean = (hex || '#000000').replace('#', '').trim();
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0] + clean[0], 16) || 0,
      Number.parseInt(clean[1] + clean[1], 16) || 0,
      Number.parseInt(clean[2] + clean[2], 16) || 0,
      255,
    ];
  }
  if (clean.length >= 6) {
    return [
      Number.parseInt(clean.slice(0, 2), 16) || 0,
      Number.parseInt(clean.slice(2, 4), 16) || 0,
      Number.parseInt(clean.slice(4, 6), 16) || 0,
      255,
    ];
  }
  return [0, 0, 0, 255];
}

function renderFigureFallbackRgba(project: ProjectData, dpi = 150): RgbaImage {
  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );
  const scale = dpi / 72;
  const img = createRgbaImage(
    Math.ceil(layout.widthPt * scale),
    Math.ceil(layout.heightPt * scale),
    parseHexColor(layout.backgroundColor || '#FFFFFF')
  );
  const s = project.figureSettings;
  const borderCol = parseHexColor(s.borderColor || '#000000');

  for (const ps of layout.placedStrips) {
    const full = renderStripFullBlotRgba(ps.strip, ps.blot);
    const placedImgW = Math.max(1, Math.round(ps.imgWidth * scale));
    const placedImgH = Math.max(1, Math.round(ps.imgHeight * scale));
    const scaledFull = downsampleRgba(full, placedImgW, placedImgH);
    const sx = Math.round(ps.x * scale);
    const sy = Math.round(ps.y * scale);
    const sw = Math.max(1, Math.round(ps.width * scale));
    const sh = Math.max(1, Math.round(ps.height * scale));
    const clipX = Math.max(0, Math.round((ps.x - ps.imgX) * scale));
    const clipY = Math.max(0, Math.round((ps.y - ps.imgY) * scale));
    blitImage(img, scaledFull, sx, sy, {
      x: clipX,
      y: clipY,
      width: sw,
      height: sh,
    });
    if (s.showStripBorders && s.borderWidthPt > 0) {
      drawRectOutline(img, sx, sy, sw, sh, borderCol, Math.max(1, Math.round(s.borderWidthPt * scale)));
    }
    const textScale = Math.max(1, Math.round((s.proteinLabelSizePt * scale) / 9));
    const tw = measureBitmapText(ps.strip.name, textScale).width;
    const tx = ps.proteinLabelAnchor === 'end' ? ps.proteinLabelX * scale - tw : ps.proteinLabelX * scale;
    drawBitmapText(
      img,
      ps.strip.name,
      tx,
      ps.proteinLabelY * scale - 3.5 * textScale,
      [0, 0, 0, 255],
      textScale
    );
    for (const m of ps.mwMarkers) {
      const my = Math.round(m.y * scale);
      drawLine(img, m.tickStartX * scale, my, m.tickEndX * scale, my, borderCol, 1);
      const mtw = measureBitmapText(m.label, 1).width;
      const mtx = m.anchor === 'end' ? m.textX * scale - mtw : m.textX * scale;
      drawBitmapText(img, m.label, mtx, my - 3, [0, 0, 0, 255], 1);
    }
  }

  for (const lane of layout.placedLanes) {
    const lw = measureBitmapText(lane.text, 1).width;
    const lx = lane.anchor === 'middle' ? lane.x * scale - lw / 2 : lane.anchor === 'end' ? lane.x * scale - lw : lane.x * scale;
    drawBitmapText(img, lane.text, lx, lane.y * scale - 7, parseHexColor(lane.color), 1);
  }

  for (const g of layout.placedGroups) {
    if (g.showLine) {
      drawLine(img, g.lineX1 * scale, g.lineY * scale, g.lineX2 * scale, g.lineY * scale, parseHexColor(g.color), 1);
    }
    const gw = measureBitmapText(g.label, 1).width;
    drawBitmapText(img, g.label, g.textX * scale - gw / 2, g.textY * scale - 7, parseHexColor(g.color), 1);
  }

  for (const prim of layout.placedAnnotations) {
    if (prim.kind === 'line') {
      drawLine(
        img,
        prim.x1 * scale,
        prim.y1 * scale,
        prim.x2 * scale,
        prim.y2 * scale,
        parseHexColor(prim.color),
        Math.max(1, Math.round(prim.strokeWidthPt * scale))
      );
    } else if (prim.kind === 'text') {
      const pw = measureBitmapText(prim.text, 1).width;
      const px =
        prim.anchor === 'middle'
          ? prim.x * scale - pw / 2
          : prim.anchor === 'end'
            ? prim.x * scale - pw
            : prim.x * scale;
      drawBitmapText(img, prim.text, px, prim.y * scale - 7, parseHexColor(prim.color), 1);
    }
  }

  for (const line of layout.placedFooter) {
    if (!line.text) continue;
    const fw = measureBitmapText(line.text, 1).width;
    const fx = line.align === 'center' ? line.x * scale - fw / 2 : line.x * scale;
    drawBitmapText(img, line.text, fx, line.y * scale - 7, [0, 0, 0, 255], 1);
  }

  return img;
}

/**
 * Render a publication-accurate preview PNG of the full composed figure.
 * Uses the exact `exportLayeredVectorPdf` output rasterized via `pdftoppm` when available,
 * falling back to a pure-TS RGBA compositor so previews always succeed.
 */
export async function renderFigurePreviewPng(
  project: ProjectData,
  options: { dpi?: number; fontsDir?: string } = {}
): Promise<{
  pngBytes: Uint8Array;
  method: 'pdftoppm' | 'fallback';
  widthPt: number;
  heightPt: number;
}> {
  const dpi = Math.max(72, Math.min(300, options.dpi ?? 150));
  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );

  // Try exact PDF rasterization via pdftoppm first
  let tmpDir: string | null = null;
  try {
    const fonts = loadBundledFontBytesNode(options.fontsDir);
    const pdfBytes = await exportLayeredVectorPdf(project, {
      fontBytes: fonts,
      targetDpi: Math.max(dpi, project.figureSettings.targetDpi ?? 300),
      renderStripPng: async (strip) => {
        const blot = project.blots.find((b) => b.id === strip.blotId)!;
        const ps = layout.placedStrips.find((p) => p.strip.id === strip.id);
        const target = Math.max(dpi, project.figureSettings.targetDpi ?? 300);
        const res = ps
          ? renderStripResampledRgba(strip, blot, ps.imgWidth, ps.imgHeight, target)
          : { image: renderStripFullBlotRgba(strip, blot), effectiveDpiX: target, downsampled: false };
        return {
          pngBytes: encodeRgbaToPng(res.image.data, res.image.width, res.image.height),
          width: res.image.width,
          height: res.image.height,
        };
      },
    });

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwz-preview-'));
    const pdfPath = path.join(tmpDir, 'figure.pdf');
    const outPrefix = path.join(tmpDir, 'preview');
    fs.writeFileSync(pdfPath, pdfBytes);
    execFileSync('pdftoppm', ['-png', '-r', String(dpi), '-singlefile', pdfPath, outPrefix], {
      stdio: 'pipe',
    });
    const outPng = path.join(tmpDir, 'preview.png');
    if (fs.existsSync(outPng)) {
      return {
        pngBytes: toUint8Copy(fs.readFileSync(outPng)),
        method: 'pdftoppm',
        widthPt: layout.widthPt,
        heightPt: layout.heightPt,
      };
    }
  } catch {
    // Fall back to pure-TS RGBA compositor when pdftoppm is unavailable
  } finally {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  const fallback = renderFigureFallbackRgba(project, dpi);
  fillRect(fallback, 0, 0, 0, 0, [0, 0, 0, 0]);
  return {
    pngBytes: encodeRgbaToPng(fallback.data, fallback.width, fallback.height, dpi),
    method: 'fallback',
    widthPt: layout.widthPt,
    heightPt: layout.heightPt,
  };
}
