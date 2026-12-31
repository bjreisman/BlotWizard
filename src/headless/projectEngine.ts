import fs from 'node:fs';
import path from 'node:path';
import {
  type AntibodyRecord,
  type BlotAsset,
  type BlotStrip,
  type CropRect,
  type DualColorScheme,
  type ExperimentMetadata,
  type FigureSettings,
  type GroupBracket,
  type LaneAnnotationRow,
  type LevelsSettings,
  type MetadataSuggestions,
  type MwMarker,
  type ProjectData,
  type QuantificationSettings,
  type StripDisplayMode,
  type StripLaneMark,
  type StripQuantSettings,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  createDefaultQuantificationSettings,
  formatStripChannelLabel,
  isStripLinear,
  makeId,
  parseFilenameSuggestions,
} from '../types/project';
import { exportAuditExcelBytes, importExcelMetadataBytes } from '../lib/excelMetadata';
import { computeFigureLayout, ptToUnit } from '../lib/figureLayout';
import { computeAutoLevels, getRotatedDimensions } from '../lib/imageRenderer';
import { syncAnnotationRowsToLaneCount } from '../lib/laneAnnotations';
import { autoDetectLanesForStrip } from '../lib/laneDetection';
import { exportLayeredVectorPdf } from '../lib/pdfExporter';
import { exportProjectBundle, importProjectBundle } from '../lib/projectBundle';
import {
  type QuantificationResult,
  autoFitBandRois,
  buildQuantificationExportRows,
  computeProjectQuantification,
  listQuantTargets,
} from '../lib/quantification';
import { exportSupplementPdf } from '../lib/supplementPdfExporter';
import { exportLinkedSvg, stripSafeFileName } from '../lib/svgLinkedExporter';
import { encodeTiffFromRgba } from '../lib/tiffEncoder';
import {
  type StripLevelsQuality,
  computeRoiAutoLevels,
  evaluateStripLevelsQuality,
  unrotatedCropToRotatedCrop,
} from './analysisHelpers';
import {
  loadBundledFontBytesNode,
  parseBlotFileNode,
  renderFigurePreviewPng,
  renderStripFullBlotRgba,
  renderStripResampledRgba,
} from './headlessRenderer';
import { decodePngToRgba, encodeRgbaToPng } from './pngCodec';

function toUint8Copy(buf: Buffer): Uint8Array {
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

export function createEmptyProject(): ProjectData {
  return {
    schemaVersion: 1,
    blots: [],
    strips: [],
    lanes: [],
    groups: [],
    annotationRows: [],
    figureSettings: createDefaultFigureSettings(),
    metadata: createDefaultMetadata(),
    quantification: createDefaultQuantificationSettings(),
  };
}

export async function loadProjectFromBundleFile(bundlePath: string): Promise<ProjectData> {
  const bytes = toUint8Copy(fs.readFileSync(path.resolve(bundlePath)));
  return importProjectBundle(bytes, {
    decodeRasterFallback: async (imgBytes) => {
      const decoded = decodePngToRgba(imgBytes);
      const data = new Float32Array(decoded.width * decoded.height);
      for (let i = 0; i < data.length; i++) {
        const o = i * 4;
        data[i] =
          0.2126 * decoded.rgba[o] +
          0.7152 * decoded.rgba[o + 1] +
          0.0722 * decoded.rgba[o + 2];
      }
      return { width: decoded.width, height: decoded.height, data };
    },
  });
}

export async function saveProjectBundleFile(project: ProjectData, outPath: string): Promise<string> {
  const resolved = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const bytes = await exportProjectBundle(project);
  fs.writeFileSync(resolved, bytes);
  return resolved;
}

export async function importBlotsIntoProject(
  project: ProjectData,
  filePaths: string[],
  options?: { includePreviews?: boolean }
): Promise<{
  addedBlots: BlotAsset[];
  skippedPreviews: number;
  suggestions: MetadataSuggestions | null;
}> {
  const includePreviews = Boolean(options?.includePreviews);
  const addedBlots: BlotAsset[] = [];
  let skippedPreviews = 0;
  let suggestions: MetadataSuggestions | null = null;

  for (const fp of filePaths) {
    const assets = await parseBlotFileNode(fp);
    for (const a of assets) {
      if (a.isPreview && !includePreviews) {
        skippedPreviews++;
        continue;
      }
      project.blots.push(a);
      addedBlots.push(a);
      if (!suggestions) {
        suggestions = parseFilenameSuggestions(
          path.basename(fp),
          a.acquisition.remarks,
          a.acquisition.timestamp
        );
      }
    }
  }

  return { addedBlots, skippedPreviews, suggestions };
}

export function importExcelIntoProject(
  project: ProjectData,
  xlsxPath: string
): {
  experimentFields: string[];
  laneCount: number | null;
  annotationRowCount: number;
  groupCount: number;
  matchedStripCount: number;
} {
  const bytes = toUint8Copy(fs.readFileSync(path.resolve(xlsxPath)));
  const imported = importExcelMetadataBytes(bytes);

  const expFields = Object.keys(imported.experiment);
  project.metadata = { ...project.metadata, ...imported.experiment };

  if (imported.lanes && imported.lanes.length > 0) {
    project.lanes = imported.lanes;
  }
  if (imported.groups && imported.groups.length > 0) {
    project.groups = imported.groups;
  }
  if (imported.annotationRows && imported.annotationRows.length > 0) {
    project.annotationRows = syncAnnotationRowsToLaneCount(
      imported.annotationRows,
      project.lanes.length
    );
  }

  let matchedStripCount = 0;
  for (const row of imported.strips) {
    const targetLower = row.proteinTarget.toLowerCase();
    const hit = project.strips.find(
      (st) =>
        st.name.toLowerCase() === targetLower ||
        st.antibody.target.toLowerCase() === targetLower
    );
    if (hit) {
      hit.antibody = { ...hit.antibody, ...row.antibody };
      matchedStripCount++;
    }
  }

  return {
    experimentFields: expFields,
    laneCount: imported.lanes ? imported.lanes.length : null,
    annotationRowCount: imported.annotationRows?.length ?? 0,
    groupCount: imported.groups?.length ?? 0,
    matchedStripCount,
  };
}

export function resolveBlot(project: ProjectData, blotRef: string | number): BlotAsset {
  if (project.blots.length === 0) {
    throw new Error('Project has no imported blots.');
  }
  if (typeof blotRef === 'number') {
    const b = project.blots[blotRef];
    if (!b) throw new Error(`Blot index out of range: ${blotRef} (count=${project.blots.length})`);
    return b;
  }
  const ref = blotRef.trim();
  const byId = project.blots.find((b) => b.id === ref);
  if (byId) return byId;
  // Resolve pure numeric index BEFORE name/substring matching so "1" never hits "OMA1" / "0002657_01"
  if (/^\d+$/.test(ref)) {
    const idx = Number.parseInt(ref, 10);
    if (project.blots[idx]) return project.blots[idx];
  }
  const refLower = ref.toLowerCase();
  const byExactName = project.blots.find((b) => b.name.toLowerCase() === refLower);
  if (byExactName) return byExactName;
  const bySub = project.blots.find((b) => b.name.toLowerCase().includes(refLower));
  if (bySub) return bySub;
  throw new Error(
    `Could not find blot matching "${blotRef}". Available: ${project.blots.map((b, i) => `[${i}] ${b.id} (${b.name})`).join(', ')}`
  );
}

export function suggestStripWidthPt(laneCount: number): number {
  const n = Math.max(1, Math.round(laneCount));
  return Math.max(85, Math.min(340, Math.round(n * 36)));
}

export interface UpsertStripInput {
  id?: string;
  blotRef?: string | number;
  channel?: string;
  name?: string;
  subLabel?: string;
  displayMode?: StripDisplayMode;
  dualColorScheme?: DualColorScheme;
  dualInvertBg?: boolean;
  show700?: boolean;
  show800?: boolean;
  crop?: CropRect;
  cropSpace?: 'rotated' | 'unrotated';
  rotationDeg?: number;
  flipH?: boolean;
  flipV?: boolean;
  laneMarks?: StripLaneMark[];
  levels?: Partial<LevelsSettings>;
  levels700?: Partial<LevelsSettings>;
  levels800?: Partial<LevelsSettings>;
  autoLevelsRoi?: boolean;
  allowNonLinear?: boolean;
  referenceChannel?: string;
  visibleInFigure?: boolean;
  customHeightPt?: number;
  xOffsetPt?: number;
  order?: number;
  antibody?: Partial<AntibodyRecord>;
  antibodySecondaryChannel?: Partial<AntibodyRecord>;
}

function assertLinearIfDisallowed(
  levels: Partial<LevelsSettings> | undefined,
  allowNonLinear: boolean,
  label: string
): void {
  if (!levels || levels.gamma === undefined) return;
  if (!allowNonLinear && Math.abs(levels.gamma - 1) >= 0.01) {
    throw new Error(
      `Non-linear gamma (${levels.gamma}) rejected for ${label}. BlotWizard enforces linear K=1.0 by default for scientific integrity. Pass allowNonLinear=true only if explicitly justified.`
    );
  }
}

export function upsertStripInProject(
  project: ProjectData,
  input: UpsertStripInput
): {
  strip: BlotStrip;
  created: boolean;
  levelsQuality: StripLevelsQuality;
} {
  const allowNonLinear = Boolean(input.allowNonLinear);
  assertLinearIfDisallowed(input.levels, allowNonLinear, 'levels');
  assertLinearIfDisallowed(input.levels700, allowNonLinear, 'levels700');
  assertLinearIfDisallowed(input.levels800, allowNonLinear, 'levels800');

  const existingIdx = input.id
    ? project.strips.findIndex((s) => s.id === input.id)
    : -1;
  const existing = existingIdx >= 0 ? project.strips[existingIdx] : null;

  const blot =
    input.blotRef !== undefined
      ? resolveBlot(project, input.blotRef)
      : existing
        ? resolveBlot(project, existing.blotId)
        : project.blots[0];

  if (!blot) {
    throw new Error('No blot available to create strip.');
  }

  const chKeys = Object.keys(blot.channels).sort();
  const chKey =
    input.channel && blot.channels[input.channel]
      ? input.channel
      : existing && blot.channels[existing.channel]
        ? existing.channel
        : chKeys.includes('800')
          ? '800'
          : chKeys[0];
  const ch = blot.channels[chKey];

  const rotationDeg = input.rotationDeg ?? existing?.rotationDeg ?? 0;
  const flipH = input.flipH ?? existing?.flipH ?? false;
  const flipV = input.flipV ?? existing?.flipV ?? false;
  const rotDims = getRotatedDimensions(ch.width, ch.height, rotationDeg);

  const mappedInputCrop =
    input.crop && input.cropSpace === 'unrotated'
      ? unrotatedCropToRotatedCrop(ch.width, ch.height, input.crop, rotationDeg, flipH, flipV)
      : input.crop;

  const crop: CropRect = mappedInputCrop
    ? {
        x: Math.max(0, Math.round(mappedInputCrop.x)),
        y: Math.max(0, Math.round(mappedInputCrop.y)),
        width: Math.max(4, Math.min(rotDims.width, Math.round(mappedInputCrop.width))),
        height: Math.max(4, Math.min(rotDims.height, Math.round(mappedInputCrop.height))),
      }
    : existing?.crop ?? {
        x: Math.round(rotDims.width * 0.05),
        y: Math.round(rotDims.height * 0.25),
        width: Math.round(rotDims.width * 0.9),
        height: Math.round(rotDims.height * 0.3),
      };

  const displayMode: StripDisplayMode =
    input.displayMode ?? existing?.displayMode ?? 'single';

  const shouldAutoLevels =
    input.autoLevelsRoi === true || (!existing && !input.levels && !input.levels700 && !input.levels800);

  let levels: LevelsSettings = existing
    ? { ...existing.levels }
    : computeAutoLevels(ch);

  if (shouldAutoLevels && displayMode === 'single') {
    levels = computeRoiAutoLevels(ch, crop, rotationDeg, flipH, flipV).levels;
  }
  if (input.levels) {
    levels = {
      ...levels,
      ...input.levels,
      gamma: input.levels.gamma ?? (allowNonLinear ? levels.gamma : 1.0),
    };
  }

  let dualChannels = existing?.dualChannels;
  if (displayMode === 'dual' && chKeys.length >= 2) {
    const k700 = chKeys.includes('700') ? '700' : chKeys[0];
    const k800 = chKeys.includes('800') ? '800' : chKeys.find((k) => k !== k700) ?? chKeys[1];
    const baseL700 = shouldAutoLevels
      ? computeRoiAutoLevels(blot.channels[k700], crop, rotationDeg, flipH, flipV, {
          invert: false,
          colormap: 'red',
        }).levels
      : dualChannels?.levels700 ?? { ...computeAutoLevels(blot.channels[k700], false), colormap: 'red' };
    const baseL800 = shouldAutoLevels
      ? computeRoiAutoLevels(blot.channels[k800], crop, rotationDeg, flipH, flipV, {
          invert: false,
          colormap: 'green',
        }).levels
      : dualChannels?.levels800 ?? { ...computeAutoLevels(blot.channels[k800], false), colormap: 'green' };

    dualChannels = {
      ch700Key: k700,
      ch800Key: k800,
      show700: input.show700 ?? dualChannels?.show700 ?? true,
      show800: input.show800 ?? dualChannels?.show800 ?? true,
      levels700: {
        ...baseL700,
        ...(input.levels700 ?? {}),
        gamma: input.levels700?.gamma ?? (allowNonLinear ? baseL700.gamma : 1.0),
      },
      levels800: {
        ...baseL800,
        ...(input.levels800 ?? {}),
        gamma: input.levels800?.gamma ?? (allowNonLinear ? baseL800.gamma : 1.0),
      },
    };
  }

  const refChannel =
    input.referenceChannel ??
    existing?.referenceChannel ??
    chKeys.find((k) => k !== chKey);

  const name = input.name ?? existing?.name ?? `Target (${chKey})`;
  const antibody: AntibodyRecord = {
    ...(existing?.antibody ?? createDefaultAntibody(name)),
    ...(input.antibody ?? {}),
  };
  if (!antibody.target && name) antibody.target = name;

  const strip: BlotStrip = {
    id: existing?.id ?? input.id ?? makeId('strip'),
    name,
    subLabel: input.subLabel ?? existing?.subLabel,
    blotId: blot.id,
    channel: chKey,
    displayMode,
    dualColorScheme: input.dualColorScheme ?? existing?.dualColorScheme ?? 'red-green',
    dualInvertBg: input.dualInvertBg ?? existing?.dualInvertBg ?? false,
    dualChannels,
    referenceChannel: refChannel,
    showReferenceOverlay: existing?.showReferenceOverlay ?? false,
    referenceOpacity: existing?.referenceOpacity ?? 0.45,
    referenceColor: existing?.referenceColor ?? (refChannel === '700' ? 'red' : 'green'),
    levels,
    rotationDeg,
    flipH,
    flipV,
    crop,
    mwMarkers: existing?.mwMarkers ?? [],
    laneMarks: input.laneMarks ?? existing?.laneMarks,
    syncLanesAcrossBlot: existing?.syncLanesAcrossBlot,
    visibleInFigure: input.visibleInFigure ?? existing?.visibleInFigure ?? true,
    customHeightPt: input.customHeightPt ?? existing?.customHeightPt,
    xOffsetPt: input.xOffsetPt ?? existing?.xOffsetPt ?? 0,
    antibody,
    antibodySecondaryChannel: input.antibodySecondaryChannel
      ? {
          ...(existing?.antibodySecondaryChannel ?? createDefaultAntibody('')),
          ...input.antibodySecondaryChannel,
        }
      : existing?.antibodySecondaryChannel,
  };

  let created = false;
  if (existingIdx >= 0) {
    project.strips[existingIdx] = strip;
  } else {
    project.strips.push(strip);
    created = true;
  }

  if (input.order !== undefined) {
    const curIdx = project.strips.findIndex((s) => s.id === strip.id);
    if (curIdx >= 0) {
      const [moved] = project.strips.splice(curIdx, 1);
      const dstIdx = Math.max(0, Math.min(project.strips.length, Math.round(input.order)));
      project.strips.splice(dstIdx, 0, moved);
    }
  }

  const levelsQuality = evaluateStripLevelsQuality(strip, blot);
  return { strip, created, levelsQuality };
}

export function removeStripInProject(project: ProjectData, stripId: string): boolean {
  const before = project.strips.length;
  project.strips = project.strips.filter((s) => s.id !== stripId);
  return project.strips.length < before;
}

export function setStripMwMarkers(
  project: ProjectData,
  stripId: string,
  markers: MwMarker[]
): BlotStrip {
  const strip = project.strips.find((s) => s.id === stripId);
  if (!strip) throw new Error(`Strip not found: ${stripId}`);
  strip.mwMarkers = markers.map((m) => ({
    ...m,
    id: m.id || makeId('mw'),
    visible: m.visible !== false,
  }));
  return strip;
}

export function configureLanesAndAnnotations(
  project: ProjectData,
  input: {
    lanes?: { label: string; isSpacer?: boolean; color?: string; bold?: boolean; italic?: boolean }[];
    autoDetectFromStripId?: string;
    detectCount?: boolean;
    autoSizeWidth?: boolean;
    groups?: GroupBracket[];
    annotationRows?: LaneAnnotationRow[];
  }
): {
  laneCount: number;
  detectedConfidence?: number;
  annotationRowCount: number;
  warnings: string[];
} {
  let detectedConfidence: number | undefined;
  const warnings: string[] = [];

  if (input.lanes) {
    project.lanes = input.lanes.map((l, i) => ({
      id: project.lanes[i]?.id ?? makeId('lane'),
      label: l.label,
      isSpacer: Boolean(l.isSpacer),
      color: l.color ?? '#000000',
      bold: Boolean(l.bold),
      italic: Boolean(l.italic),
    }));
    if (
      input.autoSizeWidth !== false &&
      project.lanes.length > 0 &&
      Math.abs(project.figureSettings.stripWidthPt - 340) < 0.01
    ) {
      project.figureSettings.stripWidthPt = suggestStripWidthPt(project.lanes.length);
    }
  }

  if (input.autoDetectFromStripId) {
    const strip = project.strips.find((s) => s.id === input.autoDetectFromStripId);
    if (!strip) throw new Error(`Strip not found: ${input.autoDetectFromStripId}`);
    const blot = resolveBlot(project, strip.blotId);
    const det = autoDetectLanesForStrip(strip, blot, project.lanes, {
      detectCount: Boolean(input.detectCount),
    });
    if (input.detectCount && det.detectedCount !== project.lanes.length) {
      project.lanes = Array.from({ length: det.detectedCount }, (_, i) => ({
        id: det.marks[i]?.laneId ?? makeId('lane'),
        label: project.lanes[i]?.label ?? `L${i + 1}`,
        isSpacer: project.lanes[i]?.isSpacer ?? false,
        color: project.lanes[i]?.color ?? '#000000',
        bold: project.lanes[i]?.bold ?? false,
        italic: project.lanes[i]?.italic ?? false,
      }));
    }
    strip.laneMarks = det.marks;
    detectedConfidence = Math.round(det.confidence * 1000) / 1000;
    if (detectedConfidence < 0.75) {
      warnings.push(
        `Low lane detection confidence (${detectedConfidence}) on "${strip.name}"; verify lane centers visually or set alignStripsToLanes=false if any lane clips.`
      );
    }
  }

  if (input.groups) {
    project.groups = input.groups.map((g) => ({ ...g, id: g.id || makeId('grp') }));
  }

  if (input.annotationRows) {
    const synced = syncAnnotationRowsToLaneCount(
      input.annotationRows.map((r) => ({ ...r, id: r.id || makeId('arow') })),
      project.lanes.length
    );
    project.annotationRows = synced;
    const hasTop = synced.some((r) => r.visible && r.dock === 'top');
    const hasBottomOrMid = synced.some((r) => r.visible && r.dock !== 'top');
    if (!hasTop && hasBottomOrMid && project.lanes.some((l) => !l.isSpacer && l.label.trim())) {
      // Informative note: top legacy lane labels remain visible automatically when no top rows exist
    }
  } else if (project.annotationRows && project.annotationRows.length > 0) {
    project.annotationRows = syncAnnotationRowsToLaneCount(
      project.annotationRows,
      project.lanes.length
    );
  }

  return {
    laneCount: project.lanes.length,
    detectedConfidence,
    annotationRowCount: project.annotationRows?.length ?? 0,
    warnings,
  };
}

export function configureFigureAndMetadata(
  project: ProjectData,
  input: {
    figureSettings?: Partial<FigureSettings>;
    metadata?: Partial<ExperimentMetadata>;
  }
): { figureSettings: FigureSettings; metadata: ExperimentMetadata } {
  if (input.figureSettings) {
    project.figureSettings = { ...project.figureSettings, ...input.figureSettings };
  }
  if (input.metadata) {
    project.metadata = { ...project.metadata, ...input.metadata };
  }
  return {
    figureSettings: project.figureSettings,
    metadata: project.metadata,
  };
}

export function runQuantificationInProject(
  project: ProjectData,
  input?: {
    settings?: Partial<QuantificationSettings>;
    autoFitBands?: boolean;
    loadingControlTargetKey?: string | null;
    referenceLaneIndices?: number[];
    perTarget?: Record<string, StripQuantSettings>;
  }
): {
  result: QuantificationResult;
  rows: ReturnType<typeof buildQuantificationExportRows>;
} {
  const q = project.quantification ?? createDefaultQuantificationSettings();
  if (input?.settings) {
    Object.assign(q, input.settings);
  }
  if (input?.loadingControlTargetKey !== undefined) {
    q.loadingControlTargetKey = input.loadingControlTargetKey;
  }
  if (input?.referenceLaneIndices && project.lanes.length > 0) {
    q.referenceLaneIds = input.referenceLaneIndices
      .map((i) => project.lanes[i]?.id)
      .filter((id): id is string => Boolean(id));
  }
  project.quantification = q;

  if (input?.autoFitBands) {
    const targets = listQuantTargets(project.strips, project.blots, q);
    const blotMap = new Map(project.blots.map((b) => [b.id, b]));
    for (const t of targets) {
      const strip = project.strips.find((s) => s.id === t.stripId);
      const blot = strip ? blotMap.get(strip.blotId) : undefined;
      const ch = blot?.channels[t.channelKey];
      if (!strip || !blot || !ch) continue;
      const existingTarget = q.perTarget[t.key];
      const fitted = autoFitBandRois(
        strip,
        blot,
        t.channelKey,
        project.lanes,
        existingTarget?.invertSignal
      );
      q.perTarget[t.key] = {
        enabled: existingTarget?.enabled ?? true,
        bandYPx: fitted.bandYPx,
        bandHeightPx: fitted.bandHeightPx,
        laneOverrides: fitted.laneOverrides,
        userBgRoi: existingTarget?.userBgRoi,
        invertSignal: existingTarget?.invertSignal,
        customLabel: existingTarget?.customLabel,
      };
    }
  }

  if (input?.perTarget) {
    q.perTarget = { ...q.perTarget, ...input.perTarget };
  }

  const result = computeProjectQuantification(project);
  return { result, rows: buildQuantificationExportRows(result) };
}

export function summarizeProject(project: ProjectData) {
  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );
  const blotMap = new Map(project.blots.map((b) => [b.id, b]));
  const warnings: string[] = [];

  const strips = project.strips.map((st, idx) => {
    const blot = blotMap.get(st.blotId);
    const ps = layout.placedStrips.find((p) => p.strip.id === st.id);
    const quality = blot ? evaluateStripLevelsQuality(st, blot) : null;
    if (quality && !quality.linearCompliant) {
      warnings.push(`Strip "${st.name}" uses non-linear gamma (K != 1.0).`);
    }
    if (ps?.isBlotLimited) {
      warnings.push(
        `Strip "${st.name}" native resolution (${Math.round(ps.effectivePpi)} PPI) is below target ${layout.targetDpi} DPI.`
      );
    }
    if (ps?.laneAlignment?.clippingRisk) {
      warnings.push(
        `Strip "${st.name}" lane alignment shifted ${ps.laneAlignment.shiftPt.toFixed(1)} pt and may clip a lane edge; verify visually or set alignStripsToLanes=false.`
      );
    }
    if (quality) {
      for (const [chKey, q] of Object.entries(quality.channels)) {
        if (q.saturatedHighPct > 5) {
          warnings.push(`Strip "${st.name}" (${chKey}) has ${q.saturatedHighPct}% display-saturated pixels.`);
        }
      }
    }
    return {
      order: idx + 1,
      id: st.id,
      name: st.name,
      blotId: st.blotId,
      channel: formatStripChannelLabel(st),
      displayMode: st.displayMode,
      crop: st.crop,
      rotationDeg: st.rotationDeg,
      flipH: st.flipH,
      flipV: st.flipV,
      visibleInFigure: st.visibleInFigure,
      mwMarkerCount: st.mwMarkers.length,
      mwMarkers: st.mwMarkers,
      laneMarkCount: st.laneMarks?.length ?? 0,
      linearCompliant: isStripLinear(st),
      nativePpi: ps ? Math.round(ps.effectivePpi * 10) / 10 : null,
      outputDpi: ps ? Math.round(ps.outputDpi * 10) / 10 : null,
      levelsQuality: quality,
      antibody: st.antibody,
    };
  });

  return {
    metadata: project.metadata,
    blots: project.blots.map((b, i) => ({
      index: i,
      id: b.id,
      name: b.name,
      sourceFileName: b.sourceFileName,
      sourceFullPath: b.sourceFullPath,
      isPreview: b.isPreview,
      width: b.width,
      height: b.height,
      channels: Object.fromEntries(
        Object.entries(b.channels).map(([k, ch]) => [
          k,
          {
            width: ch.width,
            height: ch.height,
            bitDepth: ch.bitDepth,
            sampleFormat: ch.sampleFormat,
            min: Number(ch.min.toPrecision(4)),
            p15: Number(ch.p15.toPrecision(4)),
            p50: Number(ch.p50.toPrecision(4)),
            p996: Number(ch.p996.toPrecision(4)),
            max: Number(ch.max.toPrecision(4)),
            sha256: ch.sha256.slice(0, 16),
          },
        ])
      ),
      acquisition: { ...b.acquisition, rawAcqText: undefined },
    })),
    strips,
    lanes: project.lanes,
    groups: project.groups,
    annotationRows: project.annotationRows ?? [],
    figure: {
      widthPt: Math.round(layout.widthPt * 10) / 10,
      heightPt: Math.round(layout.heightPt * 10) / 10,
      widthMm: Math.round(ptToUnit(layout.widthPt, 'mm') * 10) / 10,
      heightMm: Math.round(ptToUnit(layout.heightPt, 'mm') * 10) / 10,
      targetDpi: layout.targetDpi,
      minNativePpi: Number.isFinite(layout.minNativePpi) ? Math.round(layout.minNativePpi * 10) / 10 : null,
      minOutputDpi: Number.isFinite(layout.minOutputDpi) ? Math.round(layout.minOutputDpi * 10) / 10 : null,
      anyBlotLimited: layout.anyBlotLimited,
      hasLaneAlignment: layout.hasLaneAlignment,
    },
    allLinearCompliant: project.strips.every((s) => isStripLinear(s)),
    warnings,
  };
}

export interface HeadlessExportResult {
  baseDir: string;
  baseName: string;
  written: string[];
  bundlePath: string;
  guiOpenUrl: string;
  previewPath: string;
  pdfPath: string;
  supplementPdfPath: string;
  svgPath: string;
  excelPath: string;
  auditTrailPath: string;
  previewMethod: 'pdftoppm' | 'fallback';
}

/**
 * Write the complete reproducible BlotWizard workspace folder headlessly:
 * strips/*.tif, exports/<base>.pdf, exports/<base>_linked.svg, exports/<base>_SourceData_Audit.pdf,
 * exports/<base>_preview.png, metadata_and_audit.xlsx, audit_trail.json, project.bwz.json, and project.bwz.zip.
 */
export async function exportWorkspaceHeadless(
  project: ProjectData,
  outDir: string,
  options?: {
    fontsDir?: string;
    targetDpi?: number;
    previewDpi?: number;
    createdBy?: string;
  }
): Promise<HeadlessExportResult> {
  const baseDir = path.resolve(outDir);
  fs.mkdirSync(path.join(baseDir, 'strips'), { recursive: true });
  fs.mkdirSync(path.join(baseDir, 'exports'), { recursive: true });

  const baseName =
    (project.metadata.notebookId || project.metadata.title || 'blotwizard_figure')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'blotwizard_figure';

  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );
  const targetDpi = options?.targetDpi ?? project.figureSettings.targetDpi ?? 300;
  const fonts = loadBundledFontBytesNode(options?.fontsDir);
  const blotMap = new Map(project.blots.map((b) => [b.id, b]));
  const placedMap = new Map(layout.placedStrips.map((ps) => [ps.strip.id, ps]));

  const written: string[] = [];
  const relativeFromExports: Record<string, string> = {};
  const linkedTiffPaths: Record<string, string> = {};

  // 1. Uncompressed 8-bit RGB TIFF for every strip's full rotated blot
  for (let i = 0; i < project.strips.length; i++) {
    const st = project.strips[i];
    const blot = blotMap.get(st.blotId);
    if (!blot) continue;
    const ps = placedMap.get(st.id);
    const resampled = ps
      ? renderStripResampledRgba(st, blot, ps.imgWidth, ps.imgHeight, targetDpi)
      : { image: renderStripFullBlotRgba(st, blot), effectiveDpiX: targetDpi, downsampled: false };
    const tiffDpi = Math.max(1, Math.round(resampled.effectiveDpiX));
    const tiffBytes = encodeTiffFromRgba(
      resampled.image.data,
      resampled.image.width,
      resampled.image.height,
      tiffDpi
    );

    const fileName = stripSafeFileName(i, st.name);
    const fullPath = path.join(baseDir, 'strips', fileName);
    fs.writeFileSync(fullPath, tiffBytes);
    written.push(fullPath);
    relativeFromExports[st.id] = `../strips/${fileName}`;
    linkedTiffPaths[st.id] = fullPath;
  }

  // 2. Linked SVG
  const svgString = exportLinkedSvg(project, relativeFromExports);
  const svgPath = path.join(baseDir, 'exports', `${baseName}_linked.svg`);
  fs.writeFileSync(svgPath, svgString, 'utf8');
  written.push(svgPath);

  // 3. Layered Vector PDF
  const pdfBytes = await exportLayeredVectorPdf(project, {
    clipMode: 'full',
    targetDpi,
    fontBytes: fonts,
    renderStripPng: async (st) => {
      const blot = blotMap.get(st.blotId)!;
      const ps = placedMap.get(st.id);
      const resampled = ps
        ? renderStripResampledRgba(st, blot, ps.imgWidth, ps.imgHeight, targetDpi)
        : { image: renderStripFullBlotRgba(st, blot), effectiveDpiX: targetDpi, downsampled: false };
      return {
        pngBytes: encodeRgbaToPng(resampled.image.data, resampled.image.width, resampled.image.height),
        width: resampled.image.width,
        height: resampled.image.height,
      };
    },
  });
  const pdfPath = path.join(baseDir, 'exports', `${baseName}.pdf`);
  fs.writeFileSync(pdfPath, pdfBytes);
  written.push(pdfPath);

  // 4. Source-Data & Audit Supplement PDF
  const suppBytes = await exportSupplementPdf(project, {
    fontBytes: fonts,
    renderBlotPng: async (blot, chName, rotationDeg, flipH, flipV) => {
      const ch = blot.channels[chName];
      const lv = computeAutoLevels(ch);
      const fullImg = renderStripFullBlotRgba(
        {
          id: 'supp',
          name: 'supp',
          blotId: blot.id,
          channel: chName,
          displayMode: 'single',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: lv,
          rotationDeg,
          flipH,
          flipV,
          crop: { x: 0, y: 0, width: ch.width, height: ch.height },
          mwMarkers: [],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: createDefaultAntibody(),
        },
        blot
      );
      return {
        pngBytes: encodeRgbaToPng(fullImg.data, fullImg.width, fullImg.height),
        width: fullImg.width,
        height: fullImg.height,
      };
    },
  });
  const supplementPdfPath = path.join(baseDir, 'exports', `${baseName}_SourceData_Audit.pdf`);
  fs.writeFileSync(supplementPdfPath, suppBytes);
  written.push(supplementPdfPath);

  // 5. Figure preview PNG
  const preview = await renderFigurePreviewPng(project, {
    dpi: options?.previewDpi ?? 150,
    fontsDir: options?.fontsDir,
  });
  const previewPath = path.join(baseDir, 'exports', `${baseName}_preview.png`);
  fs.writeFileSync(previewPath, preview.pngBytes);
  written.push(previewPath);

  // 6. Excel Audit Workbook
  const xlsxBytes = exportAuditExcelBytes(project, linkedTiffPaths);
  const excelPath = path.join(baseDir, 'metadata_and_audit.xlsx');
  fs.writeFileSync(excelPath, xlsxBytes);
  written.push(excelPath);

  // 7. JSON Audit Trail
  const auditTrail = {
    generatedAt: new Date().toISOString(),
    blotwizardSchemaVersion: 1,
    createdBy: options?.createdBy ?? 'blotwizard-headless',
    allLinearCompliant: project.strips.every((s) => isStripLinear(s)),
    outputFolder: baseDir,
    targetDpi,
    experiment: project.metadata,
    strips: project.strips.map((st, idx) => {
      const blot = blotMap.get(st.blotId);
      const ch = blot?.channels[st.channel];
      const ps = placedMap.get(st.id);
      return {
        order: idx + 1,
        id: st.id,
        name: st.name,
        sourceFile: blot?.sourceFullPath || blot?.sourceFileName || '',
        acquisition: blot ? { ...blot.acquisition, rawAcqText: undefined } : {},
        displayMode: st.displayMode,
        channel: formatStripChannelLabel(st),
        dualColorScheme: st.displayMode === 'dual' ? st.dualColorScheme : undefined,
        rotationDeg: st.rotationDeg,
        flipH: st.flipH,
        flipV: st.flipV,
        cropPx: st.crop,
        levels: st.displayMode === 'dual' && st.dualChannels ? st.dualChannels : st.levels,
        linearCompliant: isStripLinear(st),
        nativePpi: ps ? Math.round(ps.effectivePpi * 10) / 10 : undefined,
        outputDpi: ps ? Math.round(ps.outputDpi * 10) / 10 : undefined,
        mwMarkers: st.mwMarkers,
        laneMarks: st.laneMarks,
        rawSha256: ch?.sha256 || '',
        linkedTiff: linkedTiffPaths[st.id] || '',
        antibody: st.antibody,
        antibodySecondaryChannel: st.antibodySecondaryChannel,
      };
    }),
    quantification: project.quantification
      ? (() => {
          const qr = computeProjectQuantification(project);
          return {
            backgroundMethod: qr.config.backgroundMethod,
            borderSides: qr.config.borderSides,
            borderWidthPx: qr.config.borderWidthPx,
            normalizationMode: qr.config.normalizationMode,
            loadingControl: qr.loadingControlTarget?.label ?? null,
            referenceBaseline: qr.referenceBaselineLabel,
            rowCount: buildQuantificationExportRows(qr).length,
          };
        })()
      : undefined,
  };
  const auditTrailPath = path.join(baseDir, 'audit_trail.json');
  fs.writeFileSync(auditTrailPath, JSON.stringify(auditTrail, null, 2), 'utf8');
  written.push(auditTrailPath);

  // 8. Lightweight project.bwz.json
  const lightweightProject = {
    schemaVersion: 1,
    savedAt: new Date().toISOString(),
    blots: project.blots.map((b) => ({
      id: b.id,
      name: b.name,
      sourceFileName: b.sourceFileName,
      sourceFullPath: b.sourceFullPath,
      width: b.width,
      height: b.height,
      isPreview: b.isPreview,
      acquisition: { ...b.acquisition, rawAcqText: undefined },
      channels: Object.fromEntries(
        Object.entries(b.channels).map(([k, ch]) => [
          k,
          { sha256: ch.sha256, width: ch.width, height: ch.height, bitDepth: ch.bitDepth },
        ])
      ),
    })),
    strips: project.strips,
    lanes: project.lanes,
    groups: project.groups,
    annotationRows: project.annotationRows,
    figureSettings: project.figureSettings,
    metadata: project.metadata,
    quantification: project.quantification,
  };
  const jsonPath = path.join(baseDir, 'project.bwz.json');
  fs.writeFileSync(jsonPath, JSON.stringify(lightweightProject, null, 2), 'utf8');
  written.push(jsonPath);

  // 9. Self-contained reopenable project.bwz.zip
  const bundlePath = path.join(baseDir, 'project.bwz.zip');
  const bundleBytes = await exportProjectBundle(project);
  fs.writeFileSync(bundlePath, bundleBytes);
  written.push(bundlePath);

  return {
    baseDir,
    baseName,
    written,
    bundlePath,
    guiOpenUrl: `http://localhost:5173/?open=${encodeURIComponent(bundlePath)}`,
    previewPath,
    pdfPath,
    supplementPdfPath,
    svgPath,
    excelPath,
    auditTrailPath,
    previewMethod: preview.method,
  };
}

export interface BlotWizardRecipe {
  inputs: string[];
  includePreviews?: boolean;
  excelMetadata?: string;
  metadata?: Partial<ExperimentMetadata>;
  figureSettings?: Partial<FigureSettings>;
  lanes?: { label: string; isSpacer?: boolean; color?: string; bold?: boolean; italic?: boolean }[];
  groups?: GroupBracket[];
  annotationRows?: LaneAnnotationRow[];
  strips: (UpsertStripInput & { mwMarkers?: MwMarker[] })[];
  quantification?: {
    settings?: Partial<QuantificationSettings>;
    autoFitBands?: boolean;
    loadingControlTargetKey?: string | null;
    referenceLaneIndices?: number[];
    perTarget?: Record<string, StripQuantSettings>;
  };
}

/**
 * Reproducibly construct and export an entire BlotWizard workspace from a declarative JSON recipe.
 */
export async function applyRecipeToWorkspace(
  recipe: BlotWizardRecipe,
  outDir: string,
  options?: { fontsDir?: string; targetDpi?: number; previewDpi?: number }
): Promise<HeadlessExportResult> {
  const project = createEmptyProject();
  await importBlotsIntoProject(project, recipe.inputs, {
    includePreviews: recipe.includePreviews,
  });

  if (recipe.metadata) {
    configureFigureAndMetadata(project, { metadata: recipe.metadata });
  }
  if (recipe.figureSettings) {
    configureFigureAndMetadata(project, { figureSettings: recipe.figureSettings });
  }

  for (const sInput of recipe.strips) {
    const { strip } = upsertStripInProject(project, sInput);
    if (sInput.mwMarkers && sInput.mwMarkers.length > 0) {
      setStripMwMarkers(project, strip.id, sInput.mwMarkers);
    }
  }

  if (recipe.excelMetadata) {
    importExcelIntoProject(project, recipe.excelMetadata);
  }
  if (recipe.lanes || recipe.groups || recipe.annotationRows) {
    configureLanesAndAnnotations(project, {
      lanes: recipe.lanes,
      groups: recipe.groups,
      annotationRows: recipe.annotationRows,
      autoSizeWidth: recipe.figureSettings?.stripWidthPt === undefined,
    });
  }
  if (recipe.quantification) {
    runQuantificationInProject(project, recipe.quantification);
  }

  return exportWorkspaceHeadless(project, outDir, {
    fontsDir: options?.fontsDir,
    targetDpi: options?.targetDpi,
    previewDpi: options?.previewDpi,
    createdBy: 'blotwizard-recipe',
  });
}
