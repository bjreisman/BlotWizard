import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Columns3,
  Copy,
  Download,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  type BackgroundMethod,
  type BorderSides,
  type CropRect,
  type NormalizationMode,
  type ReferenceBaselineMode,
} from '../types/project';
import { renderRotatedBlotCanvas } from '../lib/imageRenderer';
import { resolveStripLaneMarks } from '../lib/laneDetection';
import {
  type TargetQuantResult,
  computeProjectQuantification,
  getBackgroundBorderRects,
  getDefaultStripQuantSettings,
  getLaneBandRect,
  quantificationToCsv,
  quantificationToTsv,
} from '../lib/quantification';
import { triggerDownload } from '../lib/rasterExporter';
import { hasOpenModalDialog, useProjectStore } from '../store/useProjectStore';

type RoiDrag =
  | {
      kind: 'band_move';
      laneId: string;
      startY: number;
      origY: number;
      origH: number;
      lockRow: boolean;
    }
  | {
      kind: 'band_resize';
      laneId: string;
      edge: 'n' | 's';
      startY: number;
      origY: number;
      origH: number;
      lockRow: boolean;
    }
  | {
      kind: 'bg_move';
      startX: number;
      startY: number;
      origBg: CropRect;
    }
  | {
      kind: 'bg_resize';
      startX: number;
      startY: number;
      origBg: CropRect;
    };

const BG_METHOD_META: Record<BackgroundMethod, { label: string; help: string }> = {
  local_median: {
    label: 'Local Median (Recommended)',
    help: 'Samples median pixel intensity in the border around each band. Robust against dust speckles and blemishes.',
  },
  local_average: {
    label: 'Local Average',
    help: 'Samples mean pixel intensity in the border around each band. Sensitive to nearby outlier pixels.',
  },
  lane_profile: {
    label: 'Lane Profile (Valley)',
    help: 'Interpolates a linear baseline between lower/upper 15th-percentile flanks of the lane. Best for vertical gradients.',
  },
  user_roi: {
    label: 'User-Defined Box',
    help: 'Subtracts the median intensity of a single draggable background rectangle drawn anywhere on the strip.',
  },
  none: {
    label: 'None (Raw Integrated)',
    help: 'No background subtraction. Use only when membrane background is already zero.',
  },
};

function fmtNum(v: number | null, digits = 0): string {
  if (v === null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 10000) return v.toLocaleString(undefined, { maximumFractionDigits: digits });
  return v.toFixed(digits);
}

export const QuantificationView: React.FC = () => {
  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const lanes = useProjectStore((s) => s.lanes);
  const groups = useProjectStore((s) => s.groups);
  const annotationRows = useProjectStore((s) => s.annotationRows);
  const figureSettings = useProjectStore((s) => s.figureSettings);
  const metadata = useProjectStore((s) => s.metadata);
  const quantification = useProjectStore((s) => s.quantification);

  const updateQuantificationSettings = useProjectStore((s) => s.updateQuantificationSettings);
  const updateStripQuantSettings = useProjectStore((s) => s.updateStripQuantSettings);
  const updateBandRoiOverride = useProjectStore((s) => s.updateBandRoiOverride);
  const autoFitQuantBandRois = useProjectStore((s) => s.autoFitQuantBandRois);
  const autoFitAllQuantBandRois = useProjectStore((s) => s.autoFitAllQuantBandRois);
  const resetQuantTargetRois = useProjectStore((s) => s.resetQuantTargetRois);
  const pickQuantBandAtY = useProjectStore((s) => s.pickQuantBandAtY);
  const setQuantBandHeight = useProjectStore((s) => s.setQuantBandHeight);
  const addExtraQuantBand = useProjectStore((s) => s.addExtraQuantBand);
  const renameQuantBand = useProjectStore((s) => s.renameQuantBand);
  const removeExtraQuantBand = useProjectStore((s) => s.removeExtraQuantBand);
  const pushUndoSnapshot = useProjectStore((s) => s.pushUndoSnapshot);
  const setSelectedStripId = useProjectStore((s) => s.setSelectedStripId);
  const setEditorTool = useProjectStore((s) => s.setEditorTool);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const showToast = useProjectStore((s) => s.showToast);

  const [selectedTargetKey, setSelectedTargetKey] = useState<string | null>(null);
  const [bottomTab, setBottomTab] = useState<'table' | 'chart'>('table');
  const [tableScope, setTableScope] = useState<'selected' | 'all'>('selected');
  const [chartMode, setChartMode] = useState<'lanes' | 'groups'>('lanes');
  const [chartMetric, setChartMetric] = useState<'fold' | 'norm' | 'net'>('fold');
  const [zoom, setZoom] = useState(1.6);
  const [drag, setDrag] = useState<RoiDrag | null>(null);
  const [addBandBaseKey, setAddBandBaseKey] = useState<string | null>(null);
  const [hoverY, setHoverY] = useState<number | null>(null);
  const [hoveringBox, setHoveringBox] = useState(false);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const svgRef = useRef<SVGSVGElement>(null);
  const isAddingBand = addBandBaseKey !== null;

  useEffect(() => {
    if (!isAddingBand) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || hasOpenModalDialog(useProjectStore.getState())) return;
      if (e.key === 'Escape') {
        setAddBandBaseKey(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAddingBand]);

  const quantResult = useMemo(
    () =>
      computeProjectQuantification({
        schemaVersion: 1,
        blots,
        strips,
        lanes,
        groups,
        annotationRows,
        figureSettings,
        metadata,
        quantification,
      }),
    [blots, strips, lanes, groups, annotationRows, figureSettings, metadata, quantification]
  );

  // Keep selectedTargetKey valid
  useEffect(() => {
    if (quantResult.targets.length === 0) {
      setSelectedTargetKey(null);
      return;
    }
    if (!selectedTargetKey || !quantResult.targets.some((t) => t.target.key === selectedTargetKey)) {
      const firstNonCtrl = quantResult.targets.find((t) => !t.isLoadingControl);
      setSelectedTargetKey((firstNonCtrl ?? quantResult.targets[0]).target.key);
    }
  }, [quantResult.targets, selectedTargetKey]);

  const activeTargetResult: TargetQuantResult | null =
    quantResult.targets.find((t) => t.target.key === selectedTargetKey) ??
    quantResult.targets[0] ??
    null;

  const activeStrip = activeTargetResult
    ? strips.find((s) => s.id === activeTargetResult.target.stripId) ?? null
    : null;
  const activeBlot = activeStrip
    ? blots.find((b) => b.id === activeStrip.blotId) ?? null
    : null;

  const activeRendered = useMemo(() => {
    if (!activeStrip || !activeBlot || !activeTargetResult) return null;
    const chKey = activeTargetResult.target.channelKey;
    const ch = activeBlot.channels[chKey];
    if (!ch) return null;

    let levels = activeStrip.levels;
    if (activeStrip.displayMode === 'dual' && activeStrip.dualChannels) {
      if (chKey === activeStrip.dualChannels.ch700Key) {
        levels = { ...activeStrip.dualChannels.levels700, colormap: 'grayscale', invert: true };
      } else if (chKey === activeStrip.dualChannels.ch800Key) {
        levels = { ...activeStrip.dualChannels.levels800, colormap: 'grayscale', invert: true };
      }
    }

    const canvas = renderRotatedBlotCanvas(
      ch,
      levels,
      activeStrip.rotationDeg,
      activeStrip.flipH,
      activeStrip.flipV
    );
    return {
      dataUrl: canvas.toDataURL('image/png'),
      width: canvas.width,
      height: canvas.height,
    };
  }, [
    activeStrip?.id,
    activeStrip?.rotationDeg,
    activeStrip?.flipH,
    activeStrip?.flipV,
    activeStrip?.levels.min,
    activeStrip?.levels.max,
    activeStrip?.levels.gamma,
    activeStrip?.levels.invert,
    activeStrip?.dualChannels?.levels700.min,
    activeStrip?.dualChannels?.levels700.max,
    activeStrip?.dualChannels?.levels800.min,
    activeStrip?.dualChannels?.levels800.max,
    activeBlot,
    activeTargetResult?.target.channelKey,
  ]);

  const resolvedMarks = useMemo(() => {
    if (!activeStrip) return [];
    return resolveStripLaneMarks(activeStrip, lanes);
  }, [activeStrip, lanes]);

  // Compute cropped SVG viewBox with comfortable margin around the strip crop
  const viewBox = useMemo(() => {
    if (!activeStrip || !activeRendered) return { x: 0, y: 0, w: 200, h: 80 };
    const padX = Math.max(12, Math.round(activeStrip.crop.width * 0.04));
    const padY = Math.max(12, Math.round(activeStrip.crop.height * 0.25));
    const x = Math.max(0, activeStrip.crop.x - padX);
    const y = Math.max(0, activeStrip.crop.y - padY);
    const x2 = Math.min(activeRendered.width, activeStrip.crop.x + activeStrip.crop.width + padX);
    const y2 = Math.min(activeRendered.height, activeStrip.crop.y + activeStrip.crop.height + padY);
    return { x, y, w: Math.max(10, x2 - x), h: Math.max(10, y2 - y) };
  }, [activeStrip, activeRendered]);

  const svgPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const x = viewBox.x + ((clientX - rect.left) / Math.max(1, rect.width)) * viewBox.w;
    const y = viewBox.y + ((clientY - rect.top) / Math.max(1, rect.height)) * viewBox.h;
    return { x, y };
  };

  const handleSvgPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !activeTargetResult || !activeStrip) return;
    const pt = svgPoint(e.clientX, e.clientY);
    const insideCrop =
      pt.x >= activeStrip.crop.x &&
      pt.x <= activeStrip.crop.x + activeStrip.crop.width &&
      pt.y >= activeStrip.crop.y &&
      pt.y <= activeStrip.crop.y + activeStrip.crop.height;
    if (!insideCrop) return;
    const clampedY = Math.max(
      activeStrip.crop.y,
      Math.min(activeStrip.crop.y + activeStrip.crop.height - 1, pt.y)
    );
    if (isAddingBand) {
      const baseKey = addBandBaseKey ?? activeTargetResult.target.baseKey;
      const existingExtraCount = quantResult.targets.filter(
        (t) => t.target.baseKey === baseKey && Boolean(t.target.bandId)
      ).length;
      const defaultName = `Band ${existingExtraCount + 2}`;
      const newKey = addExtraQuantBand(baseKey, { name: defaultName, clickYPx: clampedY });
      if (newKey) {
        setSelectedTargetKey(newKey);
        setRenamingKey(newKey);
        setRenameDraft(defaultName);
      }
      setAddBandBaseKey(null);
    } else {
      pickQuantBandAtY(activeTargetResult.target.key, clampedY);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent) => {
    const pt = svgPoint(e.clientX, e.clientY);
    if (!drag && activeStrip) {
      const insideCrop =
        pt.x >= activeStrip.crop.x &&
        pt.x <= activeStrip.crop.x + activeStrip.crop.width &&
        pt.y >= activeStrip.crop.y &&
        pt.y <= activeStrip.crop.y + activeStrip.crop.height;
      if (insideCrop && (isAddingBand || !hoveringBox)) {
        setHoverY(
          Math.max(
            activeStrip.crop.y,
            Math.min(activeStrip.crop.y + activeStrip.crop.height - 1, pt.y)
          )
        );
      } else if (hoverY !== null) {
        setHoverY(null);
      }
    } else if (hoverY !== null) {
      setHoverY(null);
    }

    if (!drag || !activeTargetResult || !activeStrip || !activeRendered) return;
    const tKey = activeTargetResult.target.key;

    if (drag.kind === 'band_move') {
      const dy = pt.y - drag.startY;
      const newY = Math.max(0, Math.min(activeRendered.height - drag.origH, Math.round(drag.origY + dy)));
      if (drag.lockRow) {
        updateStripQuantSettings(tKey, { bandYPx: newY });
      } else {
        updateBandRoiOverride(tKey, drag.laneId, { yPx: newY, heightPx: drag.origH });
      }
      return;
    }

    if (drag.kind === 'band_resize') {
      const dy = pt.y - drag.startY;
      let newY = drag.origY;
      let newH = drag.origH;
      if (drag.edge === 'n') {
        newY = Math.max(0, Math.min(drag.origY + drag.origH - 4, Math.round(drag.origY + dy)));
        newH = drag.origY + drag.origH - newY;
      } else {
        newH = Math.max(4, Math.min(activeRendered.height - drag.origY, Math.round(drag.origH + dy)));
      }
      if (drag.lockRow) {
        updateStripQuantSettings(tKey, { bandYPx: newY, bandHeightPx: newH });
      } else {
        updateBandRoiOverride(tKey, drag.laneId, { yPx: newY, heightPx: newH });
      }
      return;
    }

    if (drag.kind === 'bg_move') {
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      updateStripQuantSettings(tKey, {
        userBgRoi: {
          ...drag.origBg,
          x: Math.max(0, Math.min(activeRendered.width - drag.origBg.width, Math.round(drag.origBg.x + dx))),
          y: Math.max(0, Math.min(activeRendered.height - drag.origBg.height, Math.round(drag.origBg.y + dy))),
        },
      });
      return;
    }

    if (drag.kind === 'bg_resize') {
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      updateStripQuantSettings(tKey, {
        userBgRoi: {
          ...drag.origBg,
          width: Math.max(6, Math.min(activeRendered.width - drag.origBg.x, Math.round(drag.origBg.width + dx))),
          height: Math.max(4, Math.min(activeRendered.height - drag.origBg.y, Math.round(drag.origBg.height + dy))),
        },
      });
    }
  };

  const handleCopyTsv = async () => {
    const tsv = quantificationToTsv(quantResult);
    try {
      await navigator.clipboard.writeText(tsv);
      showToast('Copied TSV table to clipboard (ready for Prism / Excel)');
    } catch {
      showToast('Clipboard blocked — use Export CSV instead');
    }
  };

  const handleExportCsv = () => {
    const csv = quantificationToCsv(quantResult);
    const base =
      (metadata.notebookId || metadata.title || 'blotwizard')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 40) || 'blotwizard';
    triggerDownload(new TextEncoder().encode(csv), `${base}_quantification.csv`, 'text/csv');
    showToast('Downloaded quantification CSV');
  };

  if (strips.length === 0 || blots.length === 0) {
    return (
      <main className="flex-1 bg-[var(--bg-app)] flex items-center justify-center p-8">
        <div className="max-w-md text-center border border-dashed border-[var(--border-strong)] rounded-2xl p-10 bg-[var(--bg-card)]">
          <BarChart3 className="w-7 h-7 text-[var(--accent-text)] mx-auto mb-3" />
          <h2 className="text-sm font-semibold text-[var(--fg)]">No strips to quantify yet</h2>
          <p className="text-xs text-[var(--fg-muted)] mt-2 leading-relaxed">
            Import a scan and create at least one protein strip in <strong>Step 2 (Process Strips)</strong>, then come back here for optional densitometry and loading-control normalization.
          </p>
          <button
            onClick={() => setActiveTab('blots')}
            className="mt-4 px-3 py-1.5 rounded bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold"
          >
            Go to Process Strips
          </button>
        </div>
      </main>
    );
  }

  const baseName =
    activeTargetResult?.settings.userBgRoi ??
    (activeStrip ? getDefaultStripQuantSettings(activeStrip).userBgRoi! : { x: 4, y: 4, width: 16, height: 10 });

  const tableRows =
    tableScope === 'all'
      ? quantResult.targets.flatMap((t) =>
          t.rows
            .filter((r) => !r.isSpacer)
            .map((r) => ({ target: t.target, isCtrl: t.isLoadingControl, row: r }))
        )
      : (activeTargetResult?.rows
          .filter((r) => !r.isSpacer)
          .map((r) => ({
            target: activeTargetResult.target,
            isCtrl: activeTargetResult.isLoadingControl,
            row: r,
          })) ?? []);

  const siblingBands = activeTargetResult
    ? quantResult.targets.filter(
        (t) =>
          t.target.baseKey === activeTargetResult.target.baseKey &&
          t.target.key !== activeTargetResult.target.key
      )
    : [];

  const nonSpacerLanes = lanes.filter((l) => !l.isSpacer);
  const nonSpacerIds = new Set(nonSpacerLanes.map((l) => l.id));
  const toggleRefLane = (laneId: string) => {
    // Prune stale/removed IDs whenever the user reconfirms reference lane selection
    const cur = quantResult.config.referenceLaneIds.filter((id) => nonSpacerIds.has(id));
    const exists = cur.includes(laneId);
    const next = exists ? cur.filter((id) => id !== laneId) : [...cur, laneId];
    if (next.length === 0) return; // keep at least 1 reference lane
    updateQuantificationSettings({ referenceLaneIds: next }, true);
  };

  const activeCrossBlotWarning =
    tableScope === 'all' ? quantResult.crossBlotWarning : activeTargetResult?.crossBlotWarning;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--bg-app)]">
      {/* Top Info & Actions Bar */}
      <div className="h-10 shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)] px-3 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-[var(--fg)] shrink-0">Densitometry</span>
          <span className="text-[11px] text-[var(--fg-muted)] truncate hidden md:inline">
            Measured on raw pixel values (LUT-independent) · exports to Excel workbook
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={autoFitAllQuantBandRois}
            className="px-2.5 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] text-[var(--fg)] flex items-center gap-1"
          >
            <Sparkles className="w-3 h-3 text-[var(--accent-text)]" />
            Auto-Fit All Bands
          </button>
          <button
            onClick={() => void handleCopyTsv()}
            className="px-2.5 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] text-[var(--fg)] flex items-center gap-1"
          >
            <Copy className="w-3 h-3" />
            Copy TSV
          </button>
          <button
            onClick={handleExportCsv}
            className="px-2.5 py-1 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11px] font-semibold flex items-center gap-1"
          >
            <Download className="w-3 h-3" />
            Export CSV
          </button>
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Control Sidebar */}
        <aside className="w-80 shrink-0 bg-[var(--bg-panel)] border-r border-[var(--border)] overflow-y-auto p-3 space-y-4 text-xs">
          {/* Targets */}
          <section className="space-y-2">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
              1. Targets to Quantify ({quantResult.targets.length})
            </h3>
            <div className="space-y-1">
              {quantResult.targets.map((t) => {
                const selected = t.target.key === activeTargetResult?.target.key;
                const isExtra = Boolean(t.target.bandId);
                const isRenaming = renamingKey === t.target.key;
                return (
                  <div
                    key={t.target.key}
                    onClick={() => {
                      setSelectedTargetKey(t.target.key);
                      if (isAddingBand && t.target.baseKey !== addBandBaseKey) {
                        setAddBandBaseKey(null);
                      }
                    }}
                    className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md border cursor-pointer transition-colors ${
                      isExtra ? 'ml-3' : ''
                    } ${
                      selected
                        ? 'bg-[var(--bg-card)] border-[var(--accent)] ring-1 ring-[var(--accent-border)]'
                        : 'bg-[var(--bg-card)] border-[var(--border)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={t.settings.enabled}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateStripQuantSettings(t.target.key, { enabled: e.target.checked })
                        }
                        className="accent-[var(--accent)] shrink-0"
                      />
                      {isRenaming ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameDraft}
                          onFocus={(e) => e.currentTarget.select()}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => {
                            if (renameDraft.trim()) renameQuantBand(t.target.key, renameDraft.trim());
                            setRenamingKey(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (renameDraft.trim()) renameQuantBand(t.target.key, renameDraft.trim());
                              setRenamingKey(null);
                            } else if (e.key === 'Escape') {
                              setRenamingKey(null);
                            }
                          }}
                          className="w-full min-w-0 bg-[var(--bg-input)] border border-[var(--accent)] rounded px-1 py-0.5 text-[11px] text-[var(--fg)] focus:outline-none"
                        />
                      ) : (
                        <span
                          className="truncate font-medium text-[var(--fg)]"
                          title={t.target.label}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRenamingKey(t.target.key);
                            setRenameDraft(isExtra ? (t.target.bandName ?? '') : t.target.label);
                          }}
                        >
                          {isExtra ? `↳ ${t.target.bandName ?? t.target.label}` : t.target.label}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {t.totalSaturatedPx > 0 && (
                        <span
                          title={`${t.totalSaturatedPx} saturated pixel(s)`}
                          className="text-[var(--warn-fg)] mr-0.5"
                        >
                          <AlertTriangle className="w-3 h-3" />
                        </span>
                      )}
                      {t.settings.enabled && t.crossBlotControl && (
                        <span
                          title={t.crossBlotWarning ?? undefined}
                          className="text-[9px] font-semibold px-1 py-0.5 rounded bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] mr-0.5"
                        >
                          Diff. blot
                        </span>
                      )}
                      {t.isLoadingControl && (
                        <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent-border)] mr-0.5">
                          HKP
                        </span>
                      )}
                      <button
                        title="Rename band / target"
                        onClick={() => {
                          setRenamingKey(t.target.key);
                          setRenameDraft(isExtra ? (t.target.bandName ?? '') : t.target.label);
                        }}
                        className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)]"
                      >
                        <Pencil className="w-2.5 h-2.5" />
                      </button>
                      {!isExtra ? (
                        <button
                          title="Add another band on this strip"
                          onClick={() => {
                            setSelectedTargetKey(t.target.key);
                            setAddBandBaseKey(t.target.baseKey);
                          }}
                          className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--accent-text)]"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      ) : (
                        <button
                          title="Delete extra band"
                          onClick={() => removeExtraQuantBand(t.target.key)}
                          className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Background Correction */}
          <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
              2. Background Correction
            </h3>
            <select
              value={quantification.backgroundMethod}
              onChange={(e) =>
                updateQuantificationSettings(
                  { backgroundMethod: e.target.value as BackgroundMethod },
                  true
                )
              }
              className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1.5 text-xs text-[var(--fg)]"
            >
              {(Object.keys(BG_METHOD_META) as BackgroundMethod[]).map((m) => (
                <option key={m} value={m}>
                  {BG_METHOD_META[m].label}
                </option>
              ))}
            </select>
            <p className="text-[10.5px] text-[var(--fg-muted)] leading-relaxed">
              {BG_METHOD_META[quantification.backgroundMethod].help}
            </p>

            {(quantification.backgroundMethod === 'local_median' ||
              quantification.backgroundMethod === 'local_average') && (
              <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-2.5 space-y-2">
                <label className="space-y-1 block">
                  <span className="text-[10px] text-[var(--fg-muted)]">Border Sides</span>
                  <select
                    value={quantification.borderSides}
                    onChange={(e) =>
                      updateQuantificationSettings(
                        { borderSides: e.target.value as BorderSides },
                        true
                      )
                    }
                    className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-[11px] text-[var(--fg)]"
                  >
                    <option value="top_bottom">Top & Bottom (Recommended)</option>
                    <option value="all">All Sides</option>
                    <option value="left_right">Left & Right</option>
                  </select>
                </label>

                <div className="flex items-center gap-2 text-[10.5px]">
                  <span className="w-16 text-[var(--fg-muted)]">Width</span>
                  <input
                    type="range"
                    className="bwz-slider flex-1"
                    min={1}
                    max={8}
                    step={1}
                    value={quantification.borderWidthPx}
                    onChange={(e) =>
                      updateQuantificationSettings({
                        borderWidthPx: Number.parseInt(e.target.value, 10),
                      })
                    }
                  />
                  <span className="w-8 text-right tabular-nums text-[var(--fg)]">
                    {quantification.borderWidthPx}px
                  </span>
                </div>
              </div>
            )}

            <label className="flex items-center justify-between text-[11px] text-[var(--fg-secondary)] cursor-pointer">
              <span>Show background borders on image</span>
              <input
                type="checkbox"
                checked={quantification.showBackgroundOverlay}
                onChange={(e) =>
                  updateQuantificationSettings({ showBackgroundOverlay: e.target.checked })
                }
                className="accent-[var(--accent)]"
              />
            </label>

            {activeTargetResult && (
              <label className="flex items-center justify-between text-[11px] text-[var(--fg-secondary)] cursor-pointer">
                <span>Invert signal (brightfield / film)</span>
                <input
                  type="checkbox"
                  checked={Boolean(activeTargetResult.settings.invertSignal)}
                  onChange={(e) =>
                    updateStripQuantSettings(
                      activeTargetResult.target.key,
                      { invertSignal: e.target.checked },
                      true
                    )
                  }
                  className="accent-[var(--accent)]"
                />
              </label>
            )}
          </section>

          {/* Normalization */}
          <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
              3. Normalization
            </h3>
            <select
              value={quantification.normalizationMode}
              onChange={(e) =>
                updateQuantificationSettings(
                  { normalizationMode: e.target.value as NormalizationMode },
                  true
                )
              }
              className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1.5 text-xs text-[var(--fg)]"
            >
              <option value="loading_control">Loading Control (Housekeeping)</option>
              <option value="none">None (Raw Net Signal)</option>
            </select>
            <p className="text-[10px] text-[var(--fg-muted)] italic">
              Total protein stain normalization coming soon.
            </p>

            {quantification.normalizationMode === 'loading_control' && (
              <label className="space-y-1 block">
                <span className="text-[10px] text-[var(--fg-muted)]">Loading Control Target</span>
                <select
                  value={
                    quantResult.loadingControlMissing
                      ? ''
                      : quantResult.config.loadingControlTargetKey ?? ''
                  }
                  onChange={(e) =>
                    updateQuantificationSettings(
                      { loadingControlTargetKey: e.target.value || null },
                      true
                    )
                  }
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-[11px] text-[var(--fg)]"
                >
                  {quantResult.loadingControlMissing && (
                    <option value="">Select loading control…</option>
                  )}
                  {quantResult.targets.map((t) => (
                    <option key={t.target.key} value={t.target.key}>
                      {t.target.label}
                    </option>
                  ))}
                </select>
                {quantResult.loadingControlMissing && quantResult.loadingControlWarning && (
                  <div className="space-y-1.5 rounded border border-[var(--warn-fg)]/40 bg-[var(--warn-bg)] px-2 py-1.5 text-[10px] leading-snug text-[var(--warn-fg)]">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{quantResult.loadingControlWarning}</span>
                    </div>
                    {quantResult.suggestedLoadingControlTargetKey && (() => {
                      const sug = quantResult.targets.find(
                        (t) => t.target.key === quantResult.suggestedLoadingControlTargetKey
                      );
                      if (!sug) return null;
                      return (
                        <button
                          type="button"
                          onClick={() =>
                            updateQuantificationSettings(
                              { loadingControlTargetKey: sug.target.key },
                              true
                            )
                          }
                          className="px-2 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--warn-fg)]/40 text-[var(--warn-fg)] font-semibold hover:opacity-85"
                        >
                          Use {sug.target.label}
                        </button>
                      );
                    })()}
                  </div>
                )}
                {!quantResult.loadingControlMissing && quantResult.crossBlotWarning && (
                  <div
                    title={quantResult.crossBlotWarning}
                    className="flex items-start gap-1.5 rounded border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2 py-1.5 text-[10px] leading-snug text-[var(--warn-fg)]"
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                    <span>
                      {(quantResult.crossBlotTargetKeys?.length ?? 0) === 1
                        ? '1 target uses a loading control from another blot. Use a same-membrane control or disclose parallel gels.'
                        : `${quantResult.crossBlotTargetKeys?.length ?? 0} targets use a loading control from another blot. Use a same-membrane control or disclose parallel gels.`}
                    </span>
                  </div>
                )}
              </label>
            )}

            <label className="space-y-1 block">
              <span className="text-[10px] text-[var(--fg-muted)]">Fold-Change Baseline</span>
              <select
                value={quantification.referenceMode}
                onChange={(e) =>
                  updateQuantificationSettings(
                    { referenceMode: e.target.value as ReferenceBaselineMode },
                    true
                  )
                }
                className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-[11px] text-[var(--fg)]"
              >
                <option value="control_lane">Reference Lane(s) = 1.0</option>
                <option value="max_lane">Max Lane = 1.0</option>
                <option value="mean_all">Mean of All Lanes = 1.0</option>
              </select>
            </label>

            {quantification.referenceMode === 'control_lane' && (
              <div className="space-y-1">
                <span className="text-[10px] text-[var(--fg-muted)]">
                  Select reference lane(s) (click to toggle)
                </span>
                <div className="flex flex-wrap gap-1">
                  {nonSpacerLanes.map((l) => {
                    const isRef = quantResult.config.referenceLaneIds.includes(l.id);
                    return (
                      <button
                        key={l.id}
                        onClick={() => toggleRefLane(l.id)}
                        className={`text-[10px] px-2 py-0.5 rounded border transition-colors ${
                          isRef
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-semibold'
                            : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {l.label || `L${lanes.indexOf(l) + 1}`}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </aside>

        {/* Center Main Area */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {/* ROI Inspector Canvas */}
          <div className="flex flex-col shrink-0 border-b border-[var(--border)] bg-[var(--bg-viewport)]" style={{ height: '46%' }}>
            <div className="h-9 shrink-0 bg-[var(--bg-panel-bar)] border-b border-[var(--border)] px-3 flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span className="font-semibold text-[var(--fg)] truncate max-w-[140px]">
                  {activeTargetResult?.target.label ?? '—'}
                </span>
                {activeTargetResult && (
                  <>
                    <button
                      onClick={() => {
                        if (isAddingBand) {
                          setAddBandBaseKey(null);
                        } else {
                          setAddBandBaseKey(activeTargetResult.target.baseKey);
                        }
                      }}
                      className={`px-2 py-0.5 rounded border text-[10.5px] font-medium flex items-center gap-1 ${
                        isAddingBand
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-semibold'
                          : 'bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border)] text-[var(--fg)]'
                      }`}
                      title="Track a second band on this strip as a separate quantified target (e.g. cleaved/isoform)"
                    >
                      <Plus className="w-2.5 h-2.5" />
                      {isAddingBand ? 'Cancel' : 'Extra Band'}
                    </button>
                    <button
                      onClick={() => autoFitQuantBandRois(activeTargetResult.target.key)}
                      className="px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10.5px] text-[var(--fg)] flex items-center gap-1"
                    >
                      <Sparkles className="w-2.5 h-2.5 text-[var(--accent-text)]" />
                      Auto-Fit
                    </button>
                  </>
                )}
                {activeStrip && activeTargetResult && (
                  <div className="hidden xl:flex items-center gap-1 text-[10px] text-[var(--fg-muted)] pl-1 border-l border-[var(--border-strong)]">
                    <span>H</span>
                    <input
                      type="range"
                      className="bwz-slider w-16"
                      min={6}
                      max={Math.max(40, Math.round(activeStrip.crop.height * 0.85))}
                      step={1}
                      value={Math.min(
                        Math.max(6, activeTargetResult.settings.bandHeightPx),
                        Math.max(40, Math.round(activeStrip.crop.height * 0.85))
                      )}
                      onChange={(e) =>
                        setQuantBandHeight(
                          activeTargetResult.target.key,
                          Number.parseInt(e.target.value, 10)
                        )
                      }
                    />
                    <span className="w-7 text-right tabular-nums text-[var(--fg)]">
                      {activeTargetResult.settings.bandHeightPx}px
                    </span>
                  </div>
                )}
                <label className="flex items-center gap-1 text-[10.5px] text-[var(--fg-secondary)] cursor-pointer ml-0.5">
                  <input
                    type="checkbox"
                    checked={quantification.lockBandRowY}
                    onChange={(e) =>
                      updateQuantificationSettings({ lockBandRowY: e.target.checked })
                    }
                    className="accent-[var(--accent)]"
                  />
                  <span>Lock Y</span>
                </label>
                {activeTargetResult && (
                  <button
                    onClick={() => resetQuantTargetRois(activeTargetResult.target.key)}
                    className="px-1.5 py-0.5 rounded text-[10.5px] text-[var(--fg-muted)] hover:text-[var(--fg)] flex items-center gap-1"
                    title="Reset band boxes to center"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                  </button>
                )}
                {activeStrip && (
                  <button
                    onClick={() => {
                      setSelectedStripId(activeStrip.id);
                      setEditorTool('lanes');
                      setActiveTab('blots');
                    }}
                    className="px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10.5px] text-[var(--accent-text)] flex items-center gap-1"
                  >
                    <Columns3 className="w-2.5 h-2.5" />
                    Lanes
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => setZoom((z) => Math.max(0.6, z * 0.85))}
                  className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-9 text-center tabular-nums text-[var(--fg-secondary)]">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  onClick={() => setZoom((z) => Math.min(4, z * 1.18))}
                  className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 relative overflow-auto flex items-center justify-center p-4">
              {isAddingBand && activeTargetResult && (
                <div className="absolute top-2 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--bg-card)]/95 border border-[var(--accent-border)] shadow-sm text-[10.5px] text-[var(--accent-text)] font-medium whitespace-nowrap">
                  <span>
                    Click a band on &ldquo;{activeTargetResult.target.label}&rdquo; to add as a separate target
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddBandBaseKey(null)}
                    className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] hover:opacity-80 text-[10px] font-semibold"
                  >
                    Cancel (Esc)
                  </button>
                </div>
              )}
              {activeRendered && activeStrip && activeTargetResult ? (
                <svg
                  ref={svgRef}
                  width={viewBox.w * zoom}
                  height={viewBox.h * zoom}
                  viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
                  className={`shadow-lg bg-white border border-[var(--border-strong)] select-none ${
                    isAddingBand ? 'cursor-crosshair' : ''
                  }`}
                  onPointerDown={handleSvgPointerDown}
                  onPointerMove={handleSvgPointerMove}
                  onPointerUp={() => setDrag(null)}
                  onPointerLeave={() => {
                    setDrag(null);
                    setHoverY(null);
                    setHoveringBox(false);
                  }}
                >
                  <image
                    href={activeRendered.dataUrl}
                    x={0}
                    y={0}
                    width={activeRendered.width}
                    height={activeRendered.height}
                    preserveAspectRatio="none"
                  />

                  {/* Subtle crop box outline */}
                  <rect
                    x={activeStrip.crop.x}
                    y={activeStrip.crop.y}
                    width={activeStrip.crop.width}
                    height={activeStrip.crop.height}
                    fill="none"
                    stroke="#64748b"
                    strokeOpacity={0.45}
                    strokeWidth={0.8 / zoom}
                    strokeDasharray={`${3 / zoom},${3 / zoom}`}
                    className="pointer-events-none"
                  />

                  {/* Sibling bands on the same strip/channel (click to switch) */}
                  {siblingBands.map((sib) =>
                    resolvedMarks.map((mark, i) => {
                      const lane = lanes[i];
                      if (!lane || lane.isSpacer) return null;
                      const sRect = getLaneBandRect(
                        activeStrip,
                        mark,
                        sib.settings,
                        quantification.lockBandRowY
                      );
                      return (
                        <g
                          key={`sib-${sib.target.key}-${lane.id}`}
                          className={!isAddingBand ? 'cursor-pointer' : 'pointer-events-none'}
                          onPointerEnter={() => setHoveringBox(true)}
                          onPointerLeave={() => setHoveringBox(false)}
                          onPointerDown={(e) => {
                            if (isAddingBand) return;
                            e.stopPropagation();
                            setSelectedTargetKey(sib.target.key);
                          }}
                        >
                          <rect
                            x={sRect.x}
                            y={sRect.y}
                            width={sRect.width}
                            height={sRect.height}
                            fill="#3b82f6"
                            fillOpacity={0.05}
                            stroke="#64748b"
                            strokeOpacity={0.65}
                            strokeWidth={0.85 / zoom}
                            strokeDasharray={`${3 / zoom},${2 / zoom}`}
                          />
                          {i === 0 && (
                            <text
                              x={sRect.x - 3 / zoom}
                              y={sRect.y + sRect.height / 2 + 2.5 / zoom}
                              fontSize={7.5 / zoom}
                              fontWeight={600}
                              fill="#475569"
                              textAnchor="end"
                            >
                              {sib.target.bandName ?? 'B1'}
                            </text>
                          )}
                        </g>
                      );
                    })
                  )}

                  {/* Band ROIs & Background Borders */}
                  {resolvedMarks.map((mark, i) => {
                    const lane = lanes[i];
                    if (!lane || lane.isSpacer) return null;
                    const row = activeTargetResult.rows[i];
                    const bandRect = getLaneBandRect(
                      activeStrip,
                      mark,
                      activeTargetResult.settings,
                      quantification.lockBandRowY
                    );
                    const borderRects =
                      quantification.showBackgroundOverlay &&
                      (quantification.backgroundMethod === 'local_median' ||
                        quantification.backgroundMethod === 'local_average')
                        ? getBackgroundBorderRects(
                            bandRect,
                            quantification.borderSides,
                            quantification.borderWidthPx,
                            activeRendered.width,
                            activeRendered.height
                          )
                        : [];

                    return (
                      <g key={lane.id}>
                        {/* Background border rects */}
                        {borderRects.map((br, bi) => (
                          <rect
                            key={bi}
                            x={br.x}
                            y={br.y}
                            width={br.width}
                            height={br.height}
                            fill="#f59e0b"
                            fillOpacity={0.22}
                            stroke="#d97706"
                            strokeWidth={0.75 / zoom}
                            strokeDasharray={`${2.5 / zoom},${2 / zoom}`}
                            className="pointer-events-none"
                          />
                        ))}

                        {/* Lane profile flank indicators */}
                        {quantification.showBackgroundOverlay &&
                          quantification.backgroundMethod === 'lane_profile' && (
                            <g className="pointer-events-none">
                              <rect
                                x={bandRect.x + bandRect.width * 0.125}
                                y={activeStrip.crop.y}
                                width={bandRect.width * 0.75}
                                height={Math.max(0, bandRect.y - activeStrip.crop.y)}
                                fill="#0ea5e9"
                                fillOpacity={0.14}
                                stroke="#0284c7"
                                strokeWidth={0.6 / zoom}
                                strokeDasharray={`${2 / zoom},${2 / zoom}`}
                              />
                              <rect
                                x={bandRect.x + bandRect.width * 0.125}
                                y={bandRect.y + bandRect.height}
                                width={bandRect.width * 0.75}
                                height={Math.max(
                                  0,
                                  activeStrip.crop.y + activeStrip.crop.height - (bandRect.y + bandRect.height)
                                )}
                                fill="#0ea5e9"
                                fillOpacity={0.14}
                                stroke="#0284c7"
                                strokeWidth={0.6 / zoom}
                                strokeDasharray={`${2 / zoom},${2 / zoom}`}
                              />
                            </g>
                          )}

                        {/* Draggable band ROI rectangle */}
                        <rect
                          x={bandRect.x}
                          y={bandRect.y}
                          width={bandRect.width}
                          height={bandRect.height}
                          fill="#10b981"
                          fillOpacity={0.12}
                          stroke={
                            row?.measurement && row.measurement.saturatedPixelCount > 0
                              ? '#f59e0b'
                              : '#059669'
                          }
                          strokeWidth={1.3 / zoom}
                          className={isAddingBand ? 'pointer-events-none' : undefined}
                          style={{ cursor: isAddingBand ? undefined : 'ns-resize' }}
                          onPointerEnter={() => setHoveringBox(true)}
                          onPointerLeave={() => setHoveringBox(false)}
                          onPointerDown={(e) => {
                            if (isAddingBand) return;
                            e.stopPropagation();
                            pushUndoSnapshot();
                            const pt = svgPoint(e.clientX, e.clientY);
                            setDrag({
                              kind: 'band_move',
                              laneId: lane.id,
                              startY: pt.y,
                              origY: bandRect.y,
                              origH: bandRect.height,
                              lockRow: quantification.lockBandRowY,
                            });
                          }}
                        />

                        {/* Top / Bottom resize handles */}
                        {(['n', 's'] as const).map((edge) => {
                          const hy = edge === 'n' ? bandRect.y : bandRect.y + bandRect.height;
                          return (
                            <line
                              key={edge}
                              x1={bandRect.x}
                              y1={hy}
                              x2={bandRect.x + bandRect.width}
                              y2={hy}
                              stroke="transparent"
                              strokeWidth={6 / zoom}
                              className={isAddingBand ? 'pointer-events-none' : undefined}
                              style={{ cursor: isAddingBand ? undefined : 'ns-resize' }}
                              onPointerEnter={() => setHoveringBox(true)}
                              onPointerLeave={() => setHoveringBox(false)}
                              onPointerDown={(e) => {
                                if (isAddingBand) return;
                                e.stopPropagation();
                                pushUndoSnapshot();
                                const pt = svgPoint(e.clientX, e.clientY);
                                setDrag({
                                  kind: 'band_resize',
                                  laneId: lane.id,
                                  edge,
                                  startY: pt.y,
                                  origY: bandRect.y,
                                  origH: bandRect.height,
                                  lockRow: quantification.lockBandRowY,
                                });
                              }}
                            />
                          );
                        })}

                        {/* Lane number & net signal readout */}
                        <text
                          x={bandRect.x + bandRect.width / 2}
                          y={activeStrip.crop.y - 4 / zoom}
                          fontSize={9 / zoom}
                          fontWeight={700}
                          fill="#0f172a"
                          textAnchor="middle"
                          className="pointer-events-none"
                        >
                          {i + 1}
                        </text>
                        {row?.measurement && (
                          <text
                            x={bandRect.x + bandRect.width / 2}
                            y={bandRect.y + bandRect.height + 10 / zoom}
                            fontSize={7.5 / zoom}
                            fontWeight={600}
                            fill="#047857"
                            textAnchor="middle"
                            className="pointer-events-none"
                          >
                            {fmtNum(row.measurement.signal, 0)}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Horizontal band guide: add extra band (blue) or click empty blot to snap active band (amber dashed) */}
                  {!drag && hoverY !== null && (isAddingBand || !hoveringBox) && (() => {
                    const shortName = (activeTargetResult.target.bandName ?? activeTargetResult.target.label).slice(0, 18);
                    const guideText = isAddingBand
                      ? `+ New band on "${shortName}"`
                      : `Move "${shortName}" here`;
                    const pillW = Math.max(66, guideText.length * 4.2 + 10) / zoom;
                    return (
                      <g className="pointer-events-none">
                        <line
                          x1={activeStrip.crop.x}
                          y1={hoverY}
                          x2={activeStrip.crop.x + activeStrip.crop.width}
                          y2={hoverY}
                          stroke={isAddingBand ? '#2563eb' : '#d97706'}
                          strokeOpacity={isAddingBand ? 1 : 0.75}
                          strokeWidth={1.3 / zoom}
                          strokeDasharray={isAddingBand ? undefined : `${3 / zoom},${2 / zoom}`}
                        />
                        <rect
                          x={activeStrip.crop.x + 2 / zoom}
                          y={hoverY - 12 / zoom}
                          width={pillW}
                          height={10.5 / zoom}
                          rx={2 / zoom}
                          fill={isAddingBand ? '#2563eb' : '#f59e0b'}
                          fillOpacity={isAddingBand ? 1 : 0.9}
                        />
                        <text
                          x={activeStrip.crop.x + 5 / zoom}
                          y={hoverY - 4 / zoom}
                          fontSize={7.5 / zoom}
                          fontWeight={700}
                          fill={isAddingBand ? '#ffffff' : '#0b0e12'}
                        >
                          {guideText}
                        </text>
                      </g>
                    );
                  })()}

                  {/* User-defined background box */}
                  {quantification.backgroundMethod === 'user_roi' && (
                    <g
                      className={isAddingBand ? 'pointer-events-none' : undefined}
                      onPointerEnter={() => setHoveringBox(true)}
                      onPointerLeave={() => setHoveringBox(false)}
                    >
                      <rect
                        x={baseName.x}
                        y={baseName.y}
                        width={baseName.width}
                        height={baseName.height}
                        fill="#f59e0b"
                        fillOpacity={0.25}
                        stroke="#d97706"
                        strokeWidth={1.4 / zoom}
                        strokeDasharray={`${3 / zoom},${2 / zoom}`}
                        style={{ cursor: 'move' }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          pushUndoSnapshot();
                          const pt = svgPoint(e.clientX, e.clientY);
                          setDrag({
                            kind: 'bg_move',
                            startX: pt.x,
                            startY: pt.y,
                            origBg: { ...baseName },
                          });
                        }}
                      />
                      <text
                        x={baseName.x + baseName.width / 2}
                        y={baseName.y - 3 / zoom}
                        fontSize={8 / zoom}
                        fontWeight={700}
                        fill="#b45309"
                        textAnchor="middle"
                        className="pointer-events-none"
                      >
                        BG
                      </text>
                      <rect
                        x={baseName.x + baseName.width - 4 / zoom}
                        y={baseName.y + baseName.height - 4 / zoom}
                        width={8 / zoom}
                        height={8 / zoom}
                        rx={1 / zoom}
                        fill="#f59e0b"
                        stroke="#78350f"
                        strokeWidth={0.8 / zoom}
                        style={{ cursor: 'nwse-resize' }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          pushUndoSnapshot();
                          const pt = svgPoint(e.clientX, e.clientY);
                          setDrag({
                            kind: 'bg_resize',
                            startX: pt.x,
                            startY: pt.y,
                            origBg: { ...baseName },
                          });
                        }}
                      />
                    </g>
                  )}
                </svg>
              ) : (
                <div className="text-xs text-[var(--fg-muted)]">Select a target to inspect ROIs.</div>
              )}
            </div>
          </div>

          {/* Bottom Data Table & Chart */}
          <div className="flex-1 flex flex-col min-h-0 bg-[var(--bg-card)] overflow-hidden">
            <div className="h-9 shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)] px-3 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setBottomTab('table')}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1 border ${
                    bottomTab === 'table'
                      ? 'bg-[var(--bg-card)] text-[var(--accent-text)] border-[var(--border-strong)] shadow-xs'
                      : 'text-[var(--fg-muted)] border-transparent hover:text-[var(--fg)]'
                  }`}
                >
                  <Table2 className="w-3 h-3" /> Results Table
                </button>
                <button
                  onClick={() => setBottomTab('chart')}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1 border ${
                    bottomTab === 'chart'
                      ? 'bg-[var(--bg-card)] text-[var(--accent-text)] border-[var(--border-strong)] shadow-xs'
                      : 'text-[var(--fg-muted)] border-transparent hover:text-[var(--fg)]'
                  }`}
                >
                  <BarChart3 className="w-3 h-3" /> Chart & Groups
                </button>
              </div>

              {bottomTab === 'table' ? (
                <div className="flex items-center gap-1 text-[10.5px]">
                  <button
                    onClick={() => setTableScope('selected')}
                    className={`px-2 py-0.5 rounded border ${
                      tableScope === 'selected'
                        ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                        : 'border-transparent text-[var(--fg-muted)]'
                    }`}
                  >
                    Selected Target
                  </button>
                  <button
                    onClick={() => setTableScope('all')}
                    className={`px-2 py-0.5 rounded border ${
                      tableScope === 'all'
                        ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                        : 'border-transparent text-[var(--fg-muted)]'
                    }`}
                  >
                    All Targets
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[10.5px]">
                  <select
                    value={chartMetric}
                    onChange={(e) => setChartMetric(e.target.value as 'fold' | 'norm' | 'net')}
                    className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[var(--fg)]"
                  >
                    <option value="fold">Relative Fold Change</option>
                    <option value="norm">Normalized Signal</option>
                    <option value="net">Net Signal</option>
                  </select>
                  <div className="flex items-center border border-[var(--border)] rounded overflow-hidden">
                    <button
                      onClick={() => setChartMode('lanes')}
                      className={`px-2 py-0.5 ${chartMode === 'lanes' ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium' : 'text-[var(--fg-muted)]'}`}
                    >
                      Per Lane
                    </button>
                    <button
                      onClick={() => setChartMode('groups')}
                      disabled={!activeTargetResult || activeTargetResult.groupSummaries.length === 0}
                      className={`px-2 py-0.5 disabled:opacity-40 ${chartMode === 'groups' ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium' : 'text-[var(--fg-muted)]'}`}
                    >
                      By Group
                    </button>
                  </div>
                </div>
              )}
            </div>

            {(quantResult.referenceWarning ||
              activeCrossBlotWarning ||
              activeTargetResult?.roiWarning ||
              activeTargetResult?.foldChangeWarning) && (
              <div className="shrink-0 mx-3 mt-2 flex items-start gap-1.5 rounded border border-[var(--warn-fg)]/40 bg-[var(--warn-bg)] px-2.5 py-1.5 text-[11px] text-[var(--warn-fg)]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  {[
                    activeCrossBlotWarning,
                    activeTargetResult?.roiWarning,
                    quantResult.referenceWarning || activeTargetResult?.foldChangeWarning,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </span>
              </div>
            )}

            {bottomTab === 'table' ? (
              <div className="flex-1 overflow-auto p-3">
                <table className="w-full text-left text-[11px] border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">
                      {tableScope === 'all' && <th className="py-1.5 pr-2">Target</th>}
                      <th className="py-1.5 pr-2">Lane</th>
                      <th className="py-1.5 px-2">Label</th>
                      <th className="py-1.5 px-2">Group</th>
                      <th className="py-1.5 px-2 text-right">Area</th>
                      <th className="py-1.5 px-2 text-right">Raw Total</th>
                      <th className="py-1.5 px-2 text-right">Background</th>
                      <th className="py-1.5 px-2 text-right">Net Signal</th>
                      {quantResult.config.normalizationMode === 'loading_control' && (
                        <>
                          <th className="py-1.5 px-2 text-right">Ctrl Signal</th>
                          <th className="py-1.5 px-2 text-right">Ratio</th>
                        </>
                      )}
                      <th className="py-1.5 px-2 text-right">Normalized</th>
                      <th className="py-1.5 pl-2 text-right">Fold Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {tableRows.map(({ target, isCtrl, row }) => {
                      const sat = row.measurement?.saturatedPixelCount ?? 0;
                      const isRef = quantResult.config.referenceLaneIds.includes(row.laneId);
                      return (
                        <tr
                          key={`${target.key}-${row.laneId}`}
                          className={`hover:bg-[var(--bg-surface)] ${isRef && quantification.referenceMode === 'control_lane' ? 'bg-[var(--accent-soft)]/30' : ''}`}
                        >
                          {tableScope === 'all' && (
                            <td className="py-1.5 pr-2 font-medium text-[var(--fg)] whitespace-nowrap">
                              {target.label}
                              {isCtrl && (
                                <span className="ml-1 text-[9px] px-1 rounded bg-[var(--accent-soft)] text-[var(--accent-text)]">
                                  HKP
                                </span>
                              )}
                            </td>
                          )}
                          <td className="py-1.5 pr-2 text-[var(--fg-muted)]">{row.laneIndex + 1}</td>
                          <td className="py-1.5 px-2 text-[var(--fg)] font-medium">
                            {row.laneLabel}
                            {sat > 0 && (
                              <span
                                title={`${sat} saturated pixel(s) detected`}
                                className="ml-1.5 inline-flex items-center gap-0.5 px-1 rounded bg-[var(--warn-bg)] text-[var(--warn-fg)] text-[9.5px]"
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                                Sat
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-[var(--fg-muted)]">{row.groupLabel || '—'}</td>
                          <td className="py-1.5 px-2 text-right text-[var(--fg-secondary)]">
                            {row.measurement ? row.measurement.areaPx : '—'}
                          </td>
                          <td className="py-1.5 px-2 text-right text-[var(--fg-secondary)]">
                            {row.measurement ? fmtNum(row.measurement.rawTotal, 0) : '—'}
                          </td>
                          <td className="py-1.5 px-2 text-right text-[var(--fg-secondary)]">
                            {row.measurement ? fmtNum(row.measurement.bgTotal, 0) : '—'}
                          </td>
                          <td className="py-1.5 px-2 text-right font-semibold text-[var(--fg)]">
                            {row.measurement ? fmtNum(row.measurement.signal, 1) : '—'}
                          </td>
                          {quantResult.config.normalizationMode === 'loading_control' && (
                            <>
                              <td className="py-1.5 px-2 text-right text-[var(--fg-secondary)]">
                                {fmtNum(row.controlSignal, 1)}
                              </td>
                              <td className="py-1.5 px-2 text-right text-[var(--fg-secondary)]">
                                {fmtNum(row.ratioToControl, 3)}
                              </td>
                            </>
                          )}
                          <td className="py-1.5 px-2 text-right text-[var(--fg)]">
                            {fmtNum(row.normalizedSignal, 1)}
                          </td>
                          <td className="py-1.5 pl-2 text-right font-semibold text-[var(--accent-text)]">
                            {fmtNum(row.foldChange, 2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="flex-1 overflow-auto p-4 flex items-center justify-center">
                {activeTargetResult && (
                  <QuantBarChart
                    result={activeTargetResult}
                    mode={chartMode}
                    metric={chartMetric}
                    baselineLabel={quantResult.referenceBaselineLabel}
                  />
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};

const QuantBarChart: React.FC<{
  result: TargetQuantResult;
  mode: 'lanes' | 'groups';
  metric: 'fold' | 'norm' | 'net';
  baselineLabel: string;
}> = ({ result, mode, metric, baselineLabel }) => {
  const metricLabel =
    metric === 'fold'
      ? `Relative Fold Change (${baselineLabel})`
      : metric === 'norm'
        ? 'Normalized Signal'
        : 'Net Signal (bg-subtracted)';

  const items: { label: string; value: number; sd?: number; dots?: number[] }[] = [];

  if (mode === 'groups' && result.groupSummaries.length > 0) {
    for (const g of result.groupSummaries) {
      const value =
        metric === 'fold'
          ? g.meanFoldChange ?? 0
          : metric === 'norm'
            ? g.meanNormalized ?? 0
            : g.meanNetSignal ?? 0;
      const sd =
        metric === 'fold'
          ? g.sdFoldChange ?? 0
          : metric === 'norm'
            ? g.sdNormalized ?? 0
            : g.sdNetSignal ?? 0;
      const dots = result.rows
        .filter((r) => !r.isSpacer && r.groupLabel === g.groupLabel)
        .map((r) =>
          metric === 'fold'
            ? r.foldChange ?? NaN
            : metric === 'norm'
              ? r.normalizedSignal ?? NaN
              : r.measurement?.signal ?? NaN
        )
        .filter(Number.isFinite);
      items.push({ label: g.groupLabel, value, sd, dots });
    }
  } else {
    for (const r of result.rows) {
      if (r.isSpacer) continue;
      const value =
        metric === 'fold'
          ? r.foldChange ?? 0
          : metric === 'norm'
            ? r.normalizedSignal ?? 0
            : r.measurement?.signal ?? 0;
      items.push({ label: r.laneLabel || `L${r.laneIndex + 1}`, value });
    }
  }

  if (metric === 'fold' && result.foldChangeWarning) {
    return (
      <div className="w-full max-w-2xl rounded-lg border border-[var(--warn-fg)]/40 bg-[var(--warn-bg)] px-4 py-6 text-center text-xs text-[var(--warn-fg)] space-y-1">
        <div className="font-semibold flex items-center justify-center gap-1.5">
          <AlertTriangle className="w-4 h-4" />
          Fold Change Unavailable
        </div>
        <div>{result.foldChangeWarning}</div>
      </div>
    );
  }

  const maxVal = Math.max(
    metric === 'fold' ? 1.15 : 1e-6,
    ...items.map((it) => Math.max(it.value + (it.sd ?? 0), ...(it.dots ?? [])))
  );
  const yMax = maxVal * 1.12;

  const W = Math.max(460, items.length * 64 + 90);
  const H = 220;
  const padL = 62;
  const padR = 20;
  const padT = 26;
  const padB = 54;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const slotW = plotW / Math.max(1, items.length);
  const barW = Math.min(38, slotW * 0.58);

  const toY = (v: number) => padT + plotH - (Math.max(0, v) / Math.max(1e-9, yMax)) * plotH;

  return (
    <div className="w-full max-w-4xl">
      <div className="text-[11px] font-semibold text-[var(--fg)] mb-1 text-center">
        {result.target.label} — {metricLabel}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto max-h-[240px]">
        {/* Y-axis ticks */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const val = yMax * t;
          const y = padT + plotH - t * plotH;
          return (
            <g key={t}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                stroke="var(--border)"
                strokeWidth={0.7}
                strokeDasharray={t === 0 ? undefined : '2,2'}
              />
              <text
                x={padL - 6}
                y={y + 3}
                fontSize={9}
                fill="var(--fg-muted)"
                textAnchor="end"
              >
                {metric === 'fold' ? val.toFixed(2) : Math.round(val).toLocaleString()}
              </text>
            </g>
          );
        })}

        {/* Baseline 1.0 dashed reference line for Fold Change */}
        {metric === 'fold' && yMax >= 1 && (
          <line
            x1={padL}
            y1={toY(1)}
            x2={W - padR}
            y2={toY(1)}
            stroke="var(--fg-muted)"
            strokeOpacity={0.55}
            strokeWidth={0.9}
            strokeDasharray="4,3"
          />
        )}

        {/* Bars */}
        {items.map((it, i) => {
          const cx = padL + (i + 0.5) * slotW;
          const yTop = toY(it.value);
          const yBot = toY(0);
          return (
            <g key={`${it.label}-${i}`}>
              <rect
                x={cx - barW / 2}
                y={yTop}
                width={barW}
                height={Math.max(0, yBot - yTop)}
                rx={3}
                fill="var(--accent)"
                fillOpacity={0.78}
              />
              {/* Error bar (SD) */}
              {it.sd !== undefined && it.sd > 0 && (
                <g stroke="var(--fg)" strokeWidth={1.1}>
                  <line x1={cx} y1={toY(it.value + it.sd)} x2={cx} y2={toY(Math.max(0, it.value - it.sd))} />
                  <line x1={cx - 5} y1={toY(it.value + it.sd)} x2={cx + 5} y2={toY(it.value + it.sd)} />
                  <line x1={cx - 5} y1={toY(Math.max(0, it.value - it.sd))} x2={cx + 5} y2={toY(Math.max(0, it.value - it.sd))} />
                </g>
              )}
              {/* Individual replicate dots */}
              {it.dots?.map((d, di) => {
                const jitter = it.dots!.length > 1 ? (di - (it.dots!.length - 1) / 2) * 5 : 0;
                return (
                  <circle
                    key={di}
                    cx={cx + jitter}
                    cy={toY(d)}
                    r={2.5}
                    fill="var(--bg-card)"
                    stroke="var(--fg)"
                    strokeWidth={1}
                  />
                );
              })}
              {/* Value label */}
              <text
                x={cx}
                y={Math.min(yTop - 5, (it.sd ? toY(it.value + it.sd) : yTop) - 4)}
                fontSize={8.5}
                fontWeight={600}
                fill="var(--fg-secondary)"
                textAnchor="middle"
              >
                {metric === 'fold' ? it.value.toFixed(2) : Math.round(it.value).toLocaleString()}
              </text>
              {/* X label */}
              <text
                x={cx}
                y={padT + plotH + 13}
                fontSize={9}
                fill="var(--fg)"
                textAnchor="end"
                transform={`rotate(-28 ${cx} ${padT + plotH + 13})`}
              >
                {it.label.slice(0, 14)}
              </text>
            </g>
          );
        })}

        {/* Axes */}
        <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--border-strong)" strokeWidth={1} />
        <line x1={padL} y1={padT + plotH} x2={W - padR} y2={padT + plotH} stroke="var(--border-strong)" strokeWidth={1} />
      </svg>
    </div>
  );
};
