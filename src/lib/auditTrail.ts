import {
  type ProjectData,
  formatStripChannelHashes,
  formatStripChannelLabel,
  getStripChannelHashes,
  isStripLinear,
} from '../types/project';
import { type FigureLayout, computeFigureLayout } from './figureLayout';
import { buildQuantificationExportRows, computeProjectQuantification } from './quantification';
import { computeStripClippingStats, serializeStripClippingStats } from './rawSampler';

export interface BuildAuditTrailOptions {
  outputFolder: string;
  linkedTiffPaths?: Record<string, string>;
  layout?: FigureLayout;
  createdBy?: string;
  generatedAt?: string;
}

/**
 * Shared structured audit trail builder used by both the interactive GUI workspace saver
 * and the headless CLI/MCP export engine so `audit_trail.json` remains schema-identical.
 */
export function buildAuditTrail(project: ProjectData, options: BuildAuditTrailOptions) {
  const layout =
    options.layout ??
    computeFigureLayout(
      project.blots,
      project.strips,
      project.lanes,
      project.groups,
      project.figureSettings,
      project.annotationRows,
      project.quantification
    );

  const blotMap = new Map(project.blots.map((b) => [b.id, b]));
  const placedMap = new Map(layout.placedStrips.map((ps) => [ps.strip.id, ps]));
  const linkedTiffPaths = options.linkedTiffPaths ?? {};
  const targetDpi = project.figureSettings.targetDpi ?? 300;
  const figureStrips = project.strips.filter((s) => s.visibleInFigure !== false);
  const sourceBlotIds = Array.from(new Set(figureStrips.map((s) => s.blotId)));

  const stripsAudit = project.strips.map((st, idx) => {
    const blot = blotMap.get(st.blotId);
    const ps = placedMap.get(st.id);
    const chHashes = getStripChannelHashes(st, blot);
    const visCrop = ps?.visibleCropPx ?? st.crop;
    const clippingStats = blot
      ? serializeStripClippingStats(computeStripClippingStats(st, blot, visCrop))
      : undefined;
    return {
      order: idx + 1,
      id: st.id,
      name: st.name,
      blotId: st.blotId,
      blotName: blot?.name ?? '',
      sourceFile: blot?.sourceFullPath || blot?.sourceFileName || '',
      acquisition: blot ? { ...blot.acquisition, rawAcqText: undefined } : {},
      displayMode: st.displayMode,
      channel: formatStripChannelLabel(st),
      dualColorScheme: st.displayMode === 'dual' ? st.dualColorScheme : undefined,
      rotationDeg: st.rotationDeg,
      flipH: st.flipH,
      flipV: st.flipV,
      cropPx: visCrop,
      visibleCropPx: visCrop,
      requestedCropPx: st.crop,
      revealsOutsideRequestedCrop: ps?.revealsOutsideRequestedCrop ?? false,
      excludesRequestedCrop: ps?.excludesRequestedCrop ?? false,
      hasIncompleteImageCoverage: ps?.hasIncompleteImageCoverage ?? false,
      cropWindowChanged: ps?.cropWindowChanged ?? false,
      levels: st.displayMode === 'dual' && st.dualChannels ? st.dualChannels : st.levels,
      linearCompliant: isStripLinear(st),
      clippingStats,
      nativePpi: ps ? Math.round(ps.effectivePpi * 10) / 10 : undefined,
      outputDpi: ps ? Math.round(ps.outputDpi * 10) / 10 : undefined,
      mwMarkers: st.mwMarkers,
      laneMarks: st.laneMarks,
      channelSha256: chHashes,
      rawSha256: formatStripChannelHashes(chHashes),
      linkedTiff: linkedTiffPaths[st.id] || '',
      antibody: st.antibody,
      antibodySecondaryChannel: st.antibodySecondaryChannel,
      channelAntibodies: st.channelAntibodies,
    };
  });

  return {
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    blotwizardSchemaVersion: 1 as const,
    createdBy: options.createdBy ?? 'blotwizard-gui',
    allLinearCompliant: project.strips.every((s) => isStripLinear(s)),
    sourceBlotCount: sourceBlotIds.length,
    multiBlotFigure: sourceBlotIds.length > 1,
    hasRawSaturation: stripsAudit.some((s) => s.clippingStats?.hasRawSaturation),
    hasExcessiveBackgroundClipping: stripsAudit.some(
      (s) => s.clippingStats?.hasExcessiveBackgroundClipping
    ),
    outputFolder: options.outputFolder,
    targetDpi,
    labelCollisions: {
      count: layout.labelCollisions.length,
      pairs: layout.labelCollisions.map((c) => ({
        source: c.source,
        rowId: c.rowId,
        rowLabel: c.rowLabel,
        leftLabel: c.leftLabel,
        rightLabel: c.rightLabel,
        overlapPt: Math.round(c.overlapPt * 10) / 10,
        angleDeg: c.angleDeg,
        fontSizePt: c.fontSizePt,
      })),
    },
    experiment: project.metadata,
    strips: stripsAudit,
    quantification: project.quantification
      ? (() => {
          const qr = computeProjectQuantification(project);
          const warnings = [
            qr.loadingControlWarning,
            qr.referenceWarning,
            qr.crossBlotWarning,
            ...qr.targets.flatMap((t) => [t.roiWarning, t.foldChangeWarning]),
          ].filter((w): w is string => Boolean(w));
          return {
            backgroundMethod: qr.config.backgroundMethod,
            borderSides: qr.config.borderSides,
            borderWidthPx: qr.config.borderWidthPx,
            normalizationMode: qr.config.normalizationMode,
            loadingControl: qr.loadingControlTarget?.label ?? null,
            loadingControlMissing: Boolean(qr.loadingControlMissing),
            crossBlotNormalization: Boolean(qr.crossBlotWarning),
            crossBlotTargetKeys: qr.crossBlotTargetKeys ?? [],
            referenceBaseline: qr.referenceBaselineLabel,
            warnings,
            rowCount: buildQuantificationExportRows(qr).length,
          };
        })()
      : undefined,
  };
}
