import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Maximize2,
  Minus,
  Plus,
  Save,
  Table2,
  Trash2,
} from 'lucide-react';
import { LaneAnnotationTableEditor } from './LaneAnnotationTableEditor';
import {
  PT_PER_IN,
  computeFigureLayout,
  formatDimInUnit,
  getFigureSizeRange,
  ptToUnit,
  scaleFigureSettingsToTargetDimension,
  solveMinReadableStripWidth,
  solveStripWidthForTargetDimension,
  suggestReadableLaneTypography,
  unitToPt,
} from '../lib/figureLayout';
import { renderStripFullBlotCanvas } from '../lib/imageRenderer';
import { composeLaneDisplayLabel } from '../lib/laneAnnotations';
import { useProjectStore } from '../store/useProjectStore';
import {
  type DisplayUnit,
  FIGURE_FONT_OPTIONS,
  type FigureFontFamily,
  type FigureSettings,
  type MwUnitMode,
  type TargetOutputDpi,
  getFigureFontCssStack,
  resolveMwUnitMode,
} from '../types/project';
import type { RichTextRun } from '../lib/richText';

function renderRichJsxContent(
  text: string,
  runs: RichTextRun[] | undefined,
  baseSize: number,
  baseBold: boolean,
  baseItalic: boolean
): React.ReactNode {
  if (
    !runs ||
    runs.length === 0 ||
    (runs.length === 1 &&
      !runs[0].script &&
      runs[0].bold === baseBold &&
      runs[0].italic === baseItalic)
  ) {
    return text;
  }
  let currentOffset = 0;
  return runs.map((run, ri) => {
    const targetOffset =
      run.script === 'sup' ? -baseSize * 0.34 : run.script === 'sub' ? baseSize * 0.2 : 0;
    const dy = targetOffset - currentOffset;
    currentOffset = targetOffset;
    return (
      <tspan
        key={ri}
        fontWeight={run.bold !== baseBold ? (run.bold ? 700 : 400) : undefined}
        fontStyle={run.italic !== baseItalic ? (run.italic ? 'italic' : 'normal') : undefined}
        fontSize={run.script ? baseSize * 0.72 : undefined}
        dy={Math.abs(dy) > 0.01 ? dy : undefined}
      >
        {run.text}
      </tspan>
    );
  });
}

const LANE_COLORS = ['#000000', '#dc2626', '#2563eb', '#059669', '#7c3aed'];

export const FigureComposer: React.FC = () => {
  const excelInputRef = useRef<HTMLInputElement>(null);
  const footerTextareaRef = useRef<HTMLTextAreaElement>(null);

  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const lanes = useProjectStore((s) => s.lanes);
  const groups = useProjectStore((s) => s.groups);
  const annotationRows = useProjectStore((s) => s.annotationRows);
  const quantification = useProjectStore((s) => s.quantification);
  const settings = useProjectStore((s) => s.figureSettings);
  const showClipOverflow = useProjectStore((s) => s.showClipOverflow);
  const setShowClipOverflow = useProjectStore((s) => s.setShowClipOverflow);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const setSelectedStripId = useProjectStore((s) => s.setSelectedStripId);
  const setEditorTool = useProjectStore((s) => s.setEditorTool);

  const updateStrip = useProjectStore((s) => s.updateStrip);
  const moveStrip = useProjectStore((s) => s.moveStrip);
  const setLaneCount = useProjectStore((s) => s.setLaneCount);
  const setLanesFromText = useProjectStore((s) => s.setLanesFromText);
  const importExcelFile = useProjectStore((s) => s.importExcelFile);
  const updateLane = useProjectStore((s) => s.updateLane);
  const addLane = useProjectStore((s) => s.addLane);
  const removeLane = useProjectStore((s) => s.removeLane);
  const addGroupBracket = useProjectStore((s) => s.addGroupBracket);
  const updateGroupBracket = useProjectStore((s) => s.updateGroupBracket);
  const removeGroupBracket = useProjectStore((s) => s.removeGroupBracket);
  const clearAnnotationTable = useProjectStore((s) => s.clearAnnotationTable);
  const updateFigureSettings = useProjectStore((s) => s.updateFigureSettings);
  const saveCurrentFigureAsDefault = useProjectStore((s) => s.saveCurrentFigureAsDefault);
  const showToast = useProjectStore((s) => s.showToast);

  const [zoom, setZoom] = useState(1.25);
  const [leftTab, setLeftTab] = useState<'strips' | 'lanes' | 'groups'>('lanes');
  const [pasteBox, setPasteBox] = useState('');
  const [showAlignGuides, setShowAlignGuides] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [alignBoxExpanded, setAlignBoxExpanded] = useState(false);
  const [showAdvancedStyle, setShowAdvancedStyle] = useState(false);
  const [scaleTextWithSize, setScaleTextWithSize] = useState(false);
  const [widthDraft, setWidthDraft] = useState<string | null>(null);
  const [heightDraft, setHeightDraft] = useState<string | null>(null);
  const dragBaselineRef = useRef<FigureSettings | null>(null);
  const [showTableEditor, setShowTableEditor] = useState(
    () => annotationRows.length > 0
  );
  const prevAnnotationCountRef = useRef(annotationRows.length);
  useEffect(() => {
    if (prevAnnotationCountRef.current === 0 && annotationRows.length > 0) {
      setShowTableEditor(true);
    }
    prevAnnotationCountRef.current = annotationRows.length;
  }, [annotationRows.length]);

  const tableActive = annotationRows.some((r) => r.visible);
  useEffect(() => {
    if (tableActive && leftTab === 'groups') {
      setLeftTab('lanes');
    }
  }, [tableActive, leftTab]);

  const layout = useMemo(
    () => computeFigureLayout(blots, strips, lanes, groups, settings, annotationRows, quantification),
    [blots, strips, lanes, groups, settings, annotationRows, quantification]
  );

  const stripImages = useMemo(() => {
    const map = new Map<string, string>();
    for (const ps of layout.placedStrips) {
      const canvas = renderStripFullBlotCanvas(ps.strip, ps.blot);
      map.set(ps.strip.id, canvas.toDataURL('image/png'));
    }
    return map;
  }, [layout.placedStrips]);

  const unit: DisplayUnit = settings.displayUnit ?? 'mm';
  const unitDecimals = unit === 'in' ? 2 : unit === 'mm' ? 1 : 0;
  const unitInputStep = unit === 'in' ? 0.05 : unit === 'mm' ? 0.5 : 1;
  const targetDpi: TargetOutputDpi = settings.targetDpi ?? 300;

  const sizeRange = useMemo(
    () => getFigureSizeRange(blots, strips, lanes, groups, settings, annotationRows),
    [blots, strips, lanes, groups, settings, annotationRows]
  );

  const hasStrips = layout.placedStrips.length > 0;
  const heightEditable = hasStrips && Math.abs(sizeRange.maxHeightPt - sizeRange.minHeightPt) > 0.5;
  const exportPxW = Math.max(1, Math.round((layout.widthPt / PT_PER_IN) * targetDpi));
  const exportPxH = Math.max(1, Math.round((layout.heightPt / PT_PER_IN) * targetDpi));

  const maxTargetDpiFigureWidthPt = useMemo(() => {
    if (!hasStrips || !Number.isFinite(layout.minNativePpi)) return layout.widthPt;
    const targetStripWidthPt = Math.max(
      16,
      Math.min(1200, settings.stripWidthPt * (layout.minNativePpi / targetDpi))
    );
    return computeFigureLayout(
      blots,
      strips,
      lanes,
      groups,
      { ...settings, stripWidthPt: targetStripWidthPt },
      annotationRows
    ).widthPt;
  }, [hasStrips, layout.minNativePpi, layout.widthPt, targetDpi, blots, strips, lanes, groups, settings, annotationRows]);

  const wrapFooterSelection = (prefix: string, suffix: string, placeholder: string) => {
    const el = footerTextareaRef.current;
    const current = settings.footerText;
    if (!el) {
      updateFigureSettings({ footerText: `${current}${prefix}${placeholder}${suffix}` });
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const selected = current.slice(start, end);
    const inner = selected || placeholder;
    const next = current.slice(0, start) + prefix + inner + suffix + current.slice(end);
    updateFigureSettings({ footerText: next });
    const nextSelStart = start + prefix.length;
    const nextSelEnd = nextSelStart + inner.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextSelStart, nextSelEnd);
    });
  };

  const applyTargetDimension = (
    dimension: 'width' | 'height',
    targetPt: number,
    baseSettings?: FigureSettings
  ) => {
    if (!Number.isFinite(targetPt) || targetPt <= 0) return;
    const base = baseSettings ?? settings;
    if (scaleTextWithSize) {
      const patch = scaleFigureSettingsToTargetDimension(
        blots,
        strips,
        lanes,
        groups,
        base,
        dimension,
        targetPt,
        annotationRows
      );
      updateFigureSettings(patch);
    } else {
      const solvedStripW = solveStripWidthForTargetDimension(
        blots,
        strips,
        lanes,
        groups,
        base,
        dimension,
        targetPt,
        annotationRows
      );
      updateFigureSettings({ stripWidthPt: solvedStripW });
    }
  };

  const commitDimensionDraft = (dimension: 'width' | 'height', raw: string) => {
    const val = Number.parseFloat(raw);
    if (Number.isFinite(val) && val > 0) {
      applyTargetDimension(dimension, unitToPt(val, unit));
    }
    if (dimension === 'width') setWidthDraft(null);
    else setHeightDraft(null);
  };

  const widthPresets: { label: string; pt: number }[] =
    unit === 'in'
      ? [
          { label: '1"', pt: unitToPt(1, 'in') },
          { label: '2"', pt: unitToPt(2, 'in') },
          { label: '3.3"', pt: unitToPt(3.3, 'in') },
          { label: '5"', pt: unitToPt(5, 'in') },
        ]
      : unit === 'mm'
        ? [
            { label: '30mm', pt: unitToPt(30, 'mm') },
            { label: '50mm', pt: unitToPt(50, 'mm') },
            { label: '85mm', pt: unitToPt(85, 'mm') },
            { label: '130mm', pt: unitToPt(130, 'mm') },
          ]
        : [
            { label: '72pt', pt: 72 },
            { label: '144pt', pt: 144 },
            { label: '240pt', pt: 240 },
            { label: '360pt', pt: 360 },
          ];

  const sliderMinPt = scaleTextWithSize ? 36 : sizeRange.minWidthPt;
  const sliderMaxPt = scaleTextWithSize
    ? Math.max(576, layout.widthPt)
    : Math.max(sizeRange.maxWidthPt, layout.widthPt);

  const alignedCount = layout.placedStrips.filter((ps) => ps.laneAlignment?.aligned).length;
  const changedCropStrips = layout.placedStrips.filter((ps) => ps.cropWindowChanged);
  const maxResidualPt = layout.placedStrips.reduce(
    (m, ps) => Math.max(m, ps.laneAlignment?.maxResidualPt ?? 0),
    0
  );
  const distinctAlignedBlots = new Set(
    layout.placedStrips.filter((ps) => ps.laneAlignment?.aligned).map((ps) => ps.strip.blotId)
  ).size;
  const distinctStripBlots = new Set(layout.placedStrips.map((ps) => ps.strip.blotId)).size;
  const showAlignBoxExpanded =
    alignBoxExpanded || distinctStripBlots >= 2 || alignedCount > 0;
  const viewOverlaysCount = (showClipOverflow ? 1 : 0) + (showAlignGuides ? 1 : 0);
  const jumpToMarkLanes = (stripId: string) => {
    setSelectedStripId(stripId);
    setEditorTool('lanes');
    setActiveTab('blots');
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Guided Step Bar */}
      <div className="h-9 shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)] px-3 flex items-center justify-between gap-2 text-[11px] select-none">
        <button
          onClick={() => setActiveTab('blots')}
          className="px-2 py-1 rounded text-[var(--fg-secondary)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)] flex items-center gap-1"
        >
          <ArrowLeft className="w-3 h-3" /> Back to Strips
        </button>
        <div className="text-[var(--fg-muted)] hidden md:flex items-center gap-2">
          <span><strong className="text-[var(--accent-text)]">①</strong> Order Strips</span>
          <span>›</span>
          <span><strong className="text-[var(--accent-text)]">②</strong> Paste / Import Lanes</span>
          <span>›</span>
          <span><strong className="text-[var(--accent-text)]">③</strong> Add Group Brackets</span>
          <span>›</span>
          <span><strong className="text-[var(--accent-text)]">④</strong> Style Typography</span>
        </div>
        <button
          onClick={() => setActiveTab('export')}
          className="px-2.5 py-1 rounded bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[var(--accent-text)] font-medium flex items-center gap-1"
        >
          <span>Next: Audit & Export</span>
          <ArrowRight className="w-3 h-3" />
        </button>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Panel */}
        <aside className="w-80 shrink-0 bg-[var(--bg-panel)] border-r border-[var(--border)] flex flex-col overflow-hidden">
          <div className={`grid p-2 gap-1 border-b border-[var(--border)] bg-[var(--bg-panel-bar)] ${tableActive ? 'grid-cols-2' : 'grid-cols-3'}`}>
            {((tableActive
              ? [
                  { id: 'strips', label: '① Strips' },
                  { id: 'lanes', label: '② Lanes' },
                ]
              : [
                  { id: 'strips', label: '① Strips' },
                  { id: 'lanes', label: '② Lanes' },
                  { id: 'groups', label: '③ Groups' },
                ]) as { id: 'strips' | 'lanes' | 'groups'; label: string }[]).map((t) => (
              <button
                key={t.id}
                onClick={() => setLeftTab(t.id)}
                className={`py-1.5 rounded text-xs font-medium transition-colors ${
                  leftTab === t.id
                    ? 'bg-[var(--bg-card)] text-[var(--accent-text)] border border-[var(--border-strong)] shadow-xs'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg)] border border-transparent'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {leftTab === 'strips' && (
              <div className="space-y-2">
                {strips.map((s, idx) => {
                  const ps = layout.placedStrips.find((p) => p.strip.id === s.id);
                  const al = ps?.laneAlignment;
                  return (
                    <div key={s.id} className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-2 space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <input type="text" value={s.name} onChange={(e) => updateStrip(s.id, { name: e.target.value })} className="flex-1 bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)]" />
                        <button onClick={() => moveStrip(s.id, -1)} disabled={idx === 0} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-25"><ArrowUp className="w-3 h-3" /></button>
                        <button onClick={() => moveStrip(s.id, 1)} disabled={idx === strips.length - 1} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-25"><ArrowDown className="w-3 h-3" /></button>
                        <button onClick={() => updateStrip(s.id, { visibleInFigure: !s.visibleInFigure })} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]">
                          {s.visibleInFigure ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-45" />}
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        {al?.aligned ? (
                          ps?.cropWindowChanged ? (
                            <span
                              className="px-1.5 py-0.5 rounded bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/40 font-medium flex items-center gap-1"
                              title={`Requested x=${Math.round(s.crop.x)}, y=${Math.round(s.crop.y)}, ${Math.round(s.crop.width)}×${Math.round(s.crop.height)} → Visible x=${Math.round(ps.visibleCropPx.x)}, y=${Math.round(ps.visibleCropPx.y)}, ${Math.round(ps.visibleCropPx.width)}×${Math.round(ps.visibleCropPx.height)}`}
                            >
                              <AlertTriangle className="w-2.5 h-2.5" />
                              Crop changed
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--success-bg)] text-[var(--success-fg)] border border-[var(--success-border)] font-medium">
                              {al.isReference ? 'Lane Ref' : `Aligned (${al.maxResidualPt.toFixed(1)} pt)`}
                            </span>
                          )
                        ) : (
                          <button
                            onClick={() => jumpToMarkLanes(s.id)}
                            className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] hover:bg-[var(--accent-soft)] text-[var(--fg-muted)] hover:text-[var(--accent-text)] border border-[var(--border)]"
                          >
                            Unmarked → Mark Lanes
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-[var(--fg-muted)]">
                        <span className="w-14">X offset</span>
                        <input type="range" className="bwz-slider flex-1" min={-20} max={20} step={0.5} value={s.xOffsetPt} onChange={(e) => updateStrip(s.id, { xOffsetPt: Number.parseFloat(e.target.value) })} />
                        <span className="w-12 text-right tabular-nums">{formatDimInUnit(s.xOffsetPt, unit)} {unit}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {leftTab === 'lanes' && (
              <div className="space-y-3">
                {/* Cross-Gel Lane Alignment Box (auto-collapsed for single-gel unmarked projects) */}
                {showAlignBoxExpanded ? (
                  <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-2.5 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={settings.alignStripsToLanes !== false}
                          onChange={(e) => updateFigureSettings({ alignStripsToLanes: e.target.checked })}
                          className="accent-[var(--accent)]"
                        />
                        <span className="font-medium text-[var(--fg)]">Align strips by marked lanes</span>
                      </label>
                      {distinctStripBlots <= 1 && alignedCount === 0 && (
                        <button
                          type="button"
                          onClick={() => setAlignBoxExpanded(false)}
                          className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                          title="Collapse alignment panel"
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    {settings.alignStripsToLanes !== false && layout.placedStrips.length > 0 && (
                      <>
                        <div
                          className={`text-[10px] px-2 py-1 rounded border ${
                            changedCropStrips.length > 0
                              ? 'bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/40'
                              : alignedCount > 0
                                ? 'bg-[var(--success-bg)] text-[var(--success-fg)] border-[var(--success-border)]'
                                : 'bg-[var(--bg-surface)] text-[var(--fg-muted)] border-[var(--border)]'
                          }`}
                        >
                          {changedCropStrips.length > 0
                            ? `${changedCropStrips.length} strip${changedCropStrips.length === 1 ? '' : 's'} changed visible crop — review before export`
                            : alignedCount > 0
                              ? `Aligned ${alignedCount}/${layout.placedStrips.length} strip${layout.placedStrips.length === 1 ? '' : 's'} across ${distinctAlignedBlots} gel${distinctAlignedBlots === 1 ? '' : 's'} · max Δ ${maxResidualPt.toFixed(1)} pt`
                              : 'No strips have marked lanes yet — using even spacing'}
                        </div>
                        <div className="space-y-1">
                          {layout.placedStrips.map((ps) => {
                            const al = ps.laneAlignment;
                            return (
                              <div key={ps.strip.id} className="space-y-0.5 text-[10px]">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="truncate text-[var(--fg-secondary)]">{ps.strip.name}</span>
                                  {al?.aligned ? (
                                    ps.cropWindowChanged ? (
                                      <span className="px-1.5 py-0.5 rounded bg-[var(--warn-bg)] text-[var(--warn-fg)] shrink-0 font-medium">
                                        Crop changed
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 rounded bg-[var(--success-bg)] text-[var(--success-fg)] shrink-0 font-medium">
                                        {al.isReference ? 'Ref' : 'Aligned'}
                                      </span>
                                    )
                                  ) : (
                                    <button
                                      onClick={() => jumpToMarkLanes(ps.strip.id)}
                                      className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-text)] hover:opacity-85 shrink-0 font-medium"
                                    >
                                      Mark Lanes
                                    </button>
                                  )}
                                </div>
                                {ps.cropWindowChanged && (
                                  <div className="text-[9.5px] font-mono text-[var(--warn-fg)] pl-1">
                                    Req [{Math.round(ps.strip.crop.x)},{Math.round(ps.strip.crop.x + ps.strip.crop.width)}) → Vis [{Math.round(ps.visibleCropPx.x)},{Math.round(ps.visibleCropPx.x + ps.visibleCropPx.width)})
                                    {ps.hasIncompleteImageCoverage ? ' · past edge' : ''}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        {changedCropStrips.length > 0 && (
                          <div className="flex gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setShowClipOverflow(true)}
                              className="flex-1 py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10px] text-[var(--fg)]"
                            >
                              Preview Overflow
                            </button>
                            <button
                              type="button"
                              onClick={() => updateFigureSettings({ alignStripsToLanes: false })}
                              className="flex-1 py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10px] text-[var(--fg-secondary)]"
                            >
                              Disable Alignment
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAlignBoxExpanded(true)}
                    className="w-full py-1.5 px-2.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10.5px] text-[var(--fg-secondary)] flex items-center justify-between"
                  >
                    <span className="flex items-center gap-1">
                      <ChevronRight className="w-3 h-3" />
                      Cross-gel alignment
                    </span>
                    <span className="text-[9.5px] text-[var(--fg-muted)]">Single gel</span>
                  </button>
                )}

                {/* Lane Count Stepper */}
                {tableActive ? (
                  <div className="bg-[var(--accent-soft)] border border-[var(--accent-border)] rounded-lg p-2.5 space-y-1.5 text-[11px]">
                    <div className="font-semibold text-[var(--accent-text)] flex items-center gap-1.5">
                      <Table2 className="w-3.5 h-3.5" />
                      Nested Label Table Active ({annotationRows.filter((r) => r.visible).length} rows)
                    </div>
                    <p className="text-[10px] text-[var(--fg-secondary)] leading-snug">
                      Labels, styles, and spanning groups are edited in the bottom table (or Excel&apos;s <code className="text-[var(--code-fg)]">Lane_Table</code> sheet).
                    </p>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => setShowTableEditor((v) => !v)}
                        className="flex-1 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--accent-border)] text-[var(--accent-text)] font-medium text-[10.5px]"
                      >
                        {showTableEditor ? 'Hide Table Editor' : 'Open Table Editor'}
                      </button>
                      <button
                        onClick={() => clearAnnotationTable()}
                        className="px-2 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg-muted)] hover:text-[var(--fg)] text-[10px]"
                        title="Clear table and switch back to simple single-line lane labels"
                      >
                        Switch to Simple
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => setShowTableEditor(true)}
                    className="w-full py-2 px-2.5 rounded-lg bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[11px] text-[var(--accent-text)] font-medium flex items-center justify-center gap-1.5"
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Build Nested Table / +/− Matrix</span>
                  </button>
                )}

                <div className="flex items-center justify-between gap-2 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-[11px]">
                  <span className="font-medium text-[var(--fg-secondary)]">Number of Lanes</span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setLaneCount(lanes.length - 1)}
                      disabled={lanes.length <= 1}
                      className="w-6 h-5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)] font-semibold disabled:opacity-35"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={lanes.length}
                      onChange={(e) => {
                        const v = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(v) && v >= 1 && v <= 40) setLaneCount(v);
                      }}
                      className="w-11 h-5 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 text-center font-semibold text-[var(--fg)] tabular-nums"
                    />
                    <button
                      onClick={() => setLaneCount(lanes.length + 1)}
                      disabled={lanes.length >= 40}
                      className="w-6 h-5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)] font-semibold disabled:opacity-35"
                    >
                      +
                    </button>
                  </div>
                </div>

                <input ref={excelInputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importExcelFile(f); e.target.value = ''; }} />
                <button
                  onClick={() => excelInputRef.current?.click()}
                  className="w-full py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] text-[var(--fg)] flex items-center justify-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--sheet-fg)]" />
                  <span>Import Lanes & Groups from Excel (.xlsx)</span>
                </button>

                {tableActive ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                        Lane Slots &amp; Spacers
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => addLane(false)}
                          className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10.5px] text-[var(--fg)]"
                        >
                          + Lane
                        </button>
                        <button
                          onClick={() => addLane(true)}
                          className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10.5px] text-[var(--fg-muted)]"
                          title="Add blank spacer / ladder gap"
                        >
                          + Gap
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      {lanes.map((l, i) => {
                        const summary = l.isSpacer
                          ? 'spacer / ladder gap'
                          : composeLaneDisplayLabel(i, lanes, annotationRows);
                        return (
                          <div
                            key={l.id}
                            className={`border rounded-md px-2 py-1 flex items-center gap-1.5 text-[11px] ${
                              l.isSpacer
                                ? 'bg-[var(--bg-surface)] border-dashed border-[var(--border-strong)] opacity-80'
                                : 'bg-[var(--bg-card)] border-[var(--border)]'
                            }`}
                          >
                            <span className="text-[10px] font-semibold text-[var(--fg-muted)] w-5 shrink-0 tabular-nums">
                              L{i + 1}
                            </span>
                            <span
                              className={`flex-1 min-w-0 truncate text-[10.5px] ${
                                l.isSpacer ? 'italic text-[var(--fg-muted)]' : 'text-[var(--fg-secondary)]'
                              }`}
                              title={summary}
                            >
                              {summary}
                            </span>
                            <label
                              className="flex items-center gap-1 text-[10px] text-[var(--fg-muted)] shrink-0 cursor-pointer"
                              title="Mark as spacer / ladder gap (breaks spanning group lines)"
                            >
                              <input
                                type="checkbox"
                                checked={l.isSpacer}
                                onChange={(e) => updateLane(l.id, { isSpacer: e.target.checked })}
                                className="accent-[var(--accent)]"
                              />
                              <span>Gap</span>
                            </label>
                            <button
                              onClick={() => removeLane(l.id)}
                              disabled={lanes.length <= 1}
                              className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--danger-fg)] disabled:opacity-25 shrink-0"
                              title="Remove lane"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-[var(--fg-secondary)]">Or paste labels (tab, comma, or newline)</label>
                      <textarea rows={2} value={pasteBox} onChange={(e) => setPasteBox(e.target.value)} placeholder="WT, Oma1^-/-^, *Atg5*^-/-^" className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-md p-2 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 resize-none focus:outline-none focus:border-[var(--accent)]" />
                      <div className="text-[9.5px] text-[var(--fg-muted)] leading-snug">
                        Formatting: <code className="text-[var(--code-fg)]">^-/-^</code> sup, <code className="text-[var(--code-fg)]">~2~</code> sub, <code className="text-[var(--code-fg)]">*italic*</code>, <code className="text-[var(--code-fg)]">**bold**</code>
                      </div>
                      <div className="flex gap-1.5">
                        <button onClick={() => { if (pasteBox.trim()) { setLanesFromText(pasteBox); setPasteBox(''); } }} className="flex-1 py-1 rounded bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[11px] text-[var(--accent-text)] font-medium">
                          Apply Labels
                        </button>
                        <button onClick={() => addLane(false)} className="px-2 py-1 rounded bg-[var(--bg-card)] border border-[var(--border)] text-[11px] text-[var(--fg)]">+ Lane</button>
                        <button onClick={() => addLane(true)} className="px-2 py-1 rounded bg-[var(--bg-card)] border border-[var(--border)] text-[11px] text-[var(--fg-muted)]" title="Add blank spacer / ladder gap">+ Gap</button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {lanes.map((l, i) => (
                        <div key={l.id} className="bg-[var(--bg-card)] border border-[var(--border)] rounded-md p-1.5 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-[var(--fg-muted)] w-4 text-right tabular-nums">{i + 1}</span>
                            <input type="text" disabled={l.isSpacer} value={l.isSpacer ? '(spacer / ladder)' : l.label} onChange={(e) => updateLane(l.id, { label: e.target.value })} className="flex-1 min-w-0 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-xs text-[var(--fg)] disabled:text-[var(--fg-muted)] disabled:italic" />
                            <button onClick={() => updateLane(l.id, { bold: !l.bold })} className={`w-5 h-5 rounded text-[10px] font-bold border ${l.bold ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]' : 'border-[var(--border)] text-[var(--fg-muted)]'}`}>B</button>
                            <button onClick={() => updateLane(l.id, { italic: !l.italic })} className={`w-5 h-5 rounded text-[10px] italic border ${l.italic ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]' : 'border-[var(--border)] text-[var(--fg-muted)]'}`}>I</button>
                            <button onClick={() => removeLane(l.id)} className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"><Trash2 className="w-3 h-3" /></button>
                          </div>
                          <div className="flex items-center justify-between pl-5 pr-1">
                            <label className="flex items-center gap-1 text-[10px] text-[var(--fg-muted)] cursor-pointer">
                              <input type="checkbox" checked={l.isSpacer} onChange={(e) => updateLane(l.id, { isSpacer: e.target.checked })} className="accent-[var(--accent)]" />
                              <span>Spacer</span>
                            </label>
                            {!l.isSpacer && (
                              <div className="flex items-center gap-1">
                                {LANE_COLORS.map((hex) => (
                                  <button key={hex} onClick={() => updateLane(l.id, { color: hex })} className={`w-3 h-3 rounded-full border ${l.color === hex ? 'border-[var(--accent)] scale-125 ring-1 ring-[var(--accent)]' : 'border-slate-400'}`} style={{ backgroundColor: hex }} />
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {leftTab === 'groups' && (
              <div className="space-y-3">
                {tableActive ? (
                  <div className="bg-[var(--accent-soft)] border border-[var(--accent-border)] rounded-lg p-3 space-y-2 text-[11px]">
                    <div className="font-semibold text-[var(--accent-text)] flex items-center gap-1.5">
                      <Table2 className="w-3.5 h-3.5" />
                      Groups Managed in Nested Table
                    </div>
                    <p className="text-[10.5px] text-[var(--fg-secondary)] leading-snug">
                      Spanning brackets and multi-tier headers are edited as <strong>Group</strong> rows in the bottom table editor (and in Excel&apos;s <code className="text-[var(--code-fg)]">Lane_Table</code> sheet).
                    </p>
                    <div className="flex gap-1.5 pt-0.5">
                      <button
                        onClick={() => setShowTableEditor(true)}
                        className="flex-1 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--accent-border)] text-[var(--accent-text)] font-medium text-[10.5px]"
                      >
                        Open Table Editor
                      </button>
                      <button
                        onClick={() => clearAnnotationTable()}
                        className="px-2 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg-muted)] hover:text-[var(--fg)] text-[10px]"
                      >
                        Switch to Simple Brackets
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex gap-1.5">
                      <button onClick={() => addGroupBracket('top')} className="flex-1 py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]">+ Top Bracket</button>
                      <button onClick={() => addGroupBracket('bottom')} className="flex-1 py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]">+ Bottom Bracket</button>
                    </div>

                    {groups.length === 0 ? (
                      <p className="text-xs text-[var(--fg-muted)] text-center py-4">
                        Group brackets span multiple lanes — add manually or import via the Excel metadata template.
                      </p>
                    ) : (
                      groups.map((g) => (
                        <div key={g.id} className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-2.5 space-y-2 text-[11px]">
                          <div className="flex items-center gap-1.5">
                            <input type="text" value={g.label} onChange={(e) => updateGroupBracket(g.id, { label: e.target.value })} className="flex-1 bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)]" />
                            <select value={g.position} onChange={(e) => updateGroupBracket(g.id, { position: e.target.value as 'top' | 'bottom' })} className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[10px] text-[var(--fg)]">
                              <option value="top">Top</option>
                              <option value="bottom">Bottom</option>
                            </select>
                            <button onClick={() => removeGroupBracket(g.id)} className="p-1 text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"><Trash2 className="w-3 h-3" /></button>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            <label className="space-y-0.5"><span className="text-[10px] text-[var(--fg-muted)]">From</span><input type="number" min={1} max={lanes.length} value={g.startLaneIdx + 1} onChange={(e) => updateGroupBracket(g.id, { startLaneIdx: Math.max(0, Number.parseInt(e.target.value, 10) - 1 || 0) })} className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[var(--fg)] tabular-nums" /></label>
                            <label className="space-y-0.5"><span className="text-[10px] text-[var(--fg-muted)]">To</span><input type="number" min={1} max={lanes.length} value={g.endLaneIdx + 1} onChange={(e) => updateGroupBracket(g.id, { endLaneIdx: Math.min(lanes.length - 1, Math.max(0, Number.parseInt(e.target.value, 10) - 1 || 0)) })} className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[var(--fg)] tabular-nums" /></label>
                            <label className="space-y-0.5"><span className="text-[10px] text-[var(--fg-muted)]">Tier</span><input type="number" min={0} max={3} value={g.tier} onChange={(e) => updateGroupBracket(g.id, { tier: Math.max(0, Number.parseInt(e.target.value, 10) || 0) })} className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[var(--fg)] tabular-nums" /></label>
                          </div>
                        </div>
                      ))
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Center Artboard */}
        <main className="flex-1 bg-[var(--bg-artboard-wrap)] flex flex-col min-w-0 overflow-hidden">
          <div className="h-9 shrink-0 bg-[var(--bg-panel-bar)] border-b border-[var(--border)] px-3 flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              <span className="text-[var(--fg-muted)]">
                Artboard:{' '}
                <strong className="text-[var(--fg)] tabular-nums">
                  {formatDimInUnit(layout.widthPt, unit)} × {formatDimInUnit(layout.heightPt, unit)} {unit}
                </strong>
                <span className="opacity-70 ml-1.5 tabular-nums">
                  (
                  {unit === 'mm'
                    ? `${formatDimInUnit(layout.widthPt, 'in')} × ${formatDimInUnit(layout.heightPt, 'in')} in`
                    : `${formatDimInUnit(layout.widthPt, 'mm')} × ${formatDimInUnit(layout.heightPt, 'mm')} mm`}
                  )
                </span>
              </span>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setViewMenuOpen((v) => !v)}
                  className={`px-2 py-0.5 rounded border text-[11px] flex items-center gap-1 transition-colors ${
                    viewMenuOpen || viewOverlaysCount > 0
                      ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                      : 'bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border)] text-[var(--fg-secondary)]'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>View</span>
                  {viewOverlaysCount > 0 && (
                    <span className="px-1 rounded-full bg-[var(--accent)] text-white text-[9.5px] font-bold leading-tight">
                      {viewOverlaysCount}
                    </span>
                  )}
                  <ChevronDown className="w-3 h-3" />
                </button>
                {viewMenuOpen && (
                  <div className="absolute left-0 top-full mt-1 z-30 w-52 bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-lg shadow-lg p-1.5 space-y-1 text-[11px]">
                    <label className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[var(--bg-hover)] text-[var(--fg)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showClipOverflow}
                        onChange={(e) => setShowClipOverflow(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Show Clipping Overflow</span>
                    </label>
                    <label className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[var(--bg-hover)] text-[var(--fg)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showAlignGuides}
                        onChange={(e) => setShowAlignGuides(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Lane Guides</span>
                    </label>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowTableEditor((v) => !v)}
                className={`px-2 py-0.5 rounded border text-[11px] flex items-center gap-1 transition-colors ${
                  showTableEditor || tableActive
                    ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                    : 'bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border)] text-[var(--fg-secondary)]'
                }`}
              >
                <Table2 className="w-3 h-3" />
                <span>Nested Label Table</span>
                {annotationRows.length > 0 && (
                  <span className="px-1 rounded-full bg-[var(--accent)] text-white text-[9.5px] font-bold leading-tight">
                    {annotationRows.filter((r) => r.visible).length}
                  </span>
                )}
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => setZoom((z) => Math.max(0.5, z * 0.85))} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]"><Minus className="w-3.5 h-3.5" /></button>
              <span className="w-10 text-center text-[11px] tabular-nums text-[var(--fg-secondary)]">{Math.round(zoom * 100)}%</span>
              <button onClick={() => setZoom((z) => Math.min(4, z * 1.18))} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]"><Plus className="w-3.5 h-3.5" /></button>
              <button onClick={() => setZoom(1.25)} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]"><Maximize2 className="w-3.5 h-3.5" /></button>
            </div>
          </div>

          <div className="flex-1 overflow-auto flex items-center justify-center p-10">
            <div
              className="shadow-xl shadow-black/20 border border-black/10 transition-all"
              style={{
                width: layout.widthPt * zoom,
                height: layout.heightPt * zoom,
                backgroundColor: layout.backgroundColor,
                overflow: showClipOverflow ? 'visible' : 'hidden',
              }}
            >
              <svg
                width={layout.widthPt * zoom}
                height={layout.heightPt * zoom}
                viewBox={`0 0 ${layout.widthPt} ${layout.heightPt}`}
                style={{
                  fontFamily: getFigureFontCssStack(settings.fontFamily),
                  overflow: showClipOverflow ? 'visible' : 'hidden',
                }}
              >
                <defs>
                  {layout.placedStrips.map((ps) => (
                    <clipPath key={`clip-${ps.strip.id}`} id={`clip-${ps.strip.id}`}>
                      <rect x={ps.x} y={ps.y} width={ps.width} height={ps.height} />
                    </clipPath>
                  ))}
                </defs>
                <rect x={0} y={0} width={layout.widthPt} height={layout.heightPt} fill={layout.backgroundColor} />

                {layout.placedStrips.map((ps) => {
                  const href = stripImages.get(ps.strip.id);
                  if (!href) return null;
                  return (
                    <g key={ps.strip.id}>
                      {showClipOverflow && (
                        <image href={href} x={ps.imgX} y={ps.imgY} width={ps.imgWidth} height={ps.imgHeight} opacity={0.18} preserveAspectRatio="none" />
                      )}
                      <g clipPath={`url(#clip-${ps.strip.id})`}>
                        <image href={href} x={ps.imgX} y={ps.imgY} width={ps.imgWidth} height={ps.imgHeight} preserveAspectRatio="none" />
                      </g>
                      {settings.showStripBorders && settings.borderWidthPt > 0 && (
                        <rect x={ps.x} y={ps.y} width={ps.width} height={ps.height} fill="none" stroke={showClipOverflow ? '#1d6fd8' : settings.borderColor} strokeWidth={settings.borderWidthPt} />
                      )}
                      <text x={ps.proteinLabelX} y={ps.proteinLabelY} fontSize={settings.proteinLabelSizePt} fill="#000000" dominantBaseline="middle" textAnchor={ps.proteinLabelAnchor}>
                        {ps.strip.name}
                      </text>
                      {ps.mwMarkers.map((m) => (
                        <g key={m.id}>
                          <line x1={m.tickStartX} y1={m.y} x2={m.tickEndX} y2={m.y} stroke={settings.borderColor} strokeWidth={Math.max(0.75, settings.borderWidthPt * 0.85)} />
                          <text x={m.textX} y={m.textY} fontSize={settings.mwLabelSizePt} fill="#000000" dominantBaseline="middle" textAnchor={m.anchor}>
                            {m.label}
                          </text>
                        </g>
                      ))}
                    </g>
                  );
                })}

                {showAlignGuides &&
                  layout.placedStrips.length > 0 &&
                  layout.canonicalLaneCentersPt.map((cx, i) => (
                    <line
                      key={`guide-${i}`}
                      x1={cx}
                      y1={layout.stripsAreaY - 4}
                      x2={cx}
                      y2={layout.stripsAreaY + layout.stripsAreaHeight + 4}
                      stroke="#1d6fd8"
                      strokeOpacity={0.65}
                      strokeWidth={0.75}
                      strokeDasharray="3,2"
                      className="pointer-events-none"
                    />
                  ))}

                {layout.mwHeader && (
                  <text x={layout.mwHeader.x} y={layout.mwHeader.y} fontSize={settings.mwLabelSizePt} fill="#000000" textAnchor={layout.mwHeader.anchor}>
                    {layout.mwHeader.text}
                  </text>
                )}

                {layout.placedLanes.map((lane) => (
                  <text key={lane.id} transform={`translate(${lane.x}, ${lane.y}) rotate(${lane.angleDeg})`} fontSize={settings.laneLabelSizePt} fontWeight={lane.bold ? 700 : 400} fontStyle={lane.italic ? 'italic' : 'normal'} fill={lane.color} textAnchor={lane.anchor}>
                    {renderRichJsxContent(lane.text, lane.runs, settings.laneLabelSizePt, lane.bold, lane.italic)}
                  </text>
                ))}

                {layout.placedGroups.map((g) => (
                  <g key={g.id}>
                    {g.showLine && <line x1={g.lineX1} y1={g.lineY} x2={g.lineX2} y2={g.lineY} stroke={g.color} strokeWidth={Math.max(0.85, settings.borderWidthPt * 0.9)} />}
                    <text x={g.textX} y={g.textY} fontSize={settings.groupLabelSizePt} fontWeight={g.bold ? 700 : 400} fill={g.color} textAnchor="middle">
                      {renderRichJsxContent(g.label, g.runs, settings.groupLabelSizePt, g.bold, false)}
                    </text>
                  </g>
                ))}

                {layout.placedAnnotations.map((prim) => {
                  if (prim.kind === 'line') {
                    return (
                      <line
                        key={prim.id}
                        x1={prim.x1}
                        y1={prim.y1}
                        x2={prim.x2}
                        y2={prim.y2}
                        stroke={prim.color}
                        strokeWidth={prim.strokeWidthPt}
                      />
                    );
                  }
                  if (prim.kind === 'polygon') {
                    return (
                      <polygon
                        key={prim.id}
                        points={prim.points.map(([x, y]) => `${x},${y}`).join(' ')}
                        fill={prim.fill ?? 'none'}
                        stroke={prim.stroke ?? 'none'}
                        strokeWidth={prim.strokeWidthPt}
                      />
                    );
                  }
                  const hasAngle = Math.abs(prim.angleDeg) > 0.5;
                  return (
                    <text
                      key={prim.id}
                      x={hasAngle ? undefined : prim.x}
                      y={hasAngle ? undefined : prim.y}
                      transform={
                        hasAngle
                          ? `translate(${prim.x}, ${prim.y}) rotate(${prim.angleDeg})`
                          : undefined
                      }
                      fontSize={prim.fontSizePt}
                      fontWeight={prim.bold ? 700 : 400}
                      fontStyle={prim.italic ? 'italic' : 'normal'}
                      fill={prim.color}
                      textAnchor={prim.anchor}
                    >
                      {renderRichJsxContent(prim.text, prim.runs, prim.fontSizePt, prim.bold, prim.italic)}
                    </text>
                  );
                })}

                {layout.placedFooter.map((line, i) => (
                  <text
                    key={i}
                    x={line.x}
                    y={line.y}
                    fontSize={settings.fontSizePt}
                    fill="#000000"
                    textAnchor={line.align === 'center' ? 'middle' : 'start'}
                  >
                    {renderRichJsxContent(line.text, line.runs, settings.fontSizePt, false, false)}
                  </text>
                ))}
              </svg>
            </div>
          </div>

          {showTableEditor && (
            <LaneAnnotationTableEditor onClose={() => setShowTableEditor(false)} />
          )}
        </main>

        {/* Right Panel */}
        <aside className="w-72 shrink-0 bg-[var(--bg-panel)] border-l border-[var(--border)] overflow-y-auto p-3 space-y-4 text-xs">
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                ④ Figure Size &amp; Output
              </h3>
              <div className="flex items-center bg-[var(--bg-panel-bar)] border border-[var(--border)] rounded p-0.5 text-[10px]">
                {(['mm', 'in', 'pt'] as const).map((u) => (
                  <button
                    key={u}
                    onClick={() => updateFigureSettings({ displayUnit: u })}
                    className={`px-1.5 py-0.5 rounded font-medium transition-colors ${
                      unit === u
                        ? 'bg-[var(--bg-card)] text-[var(--accent-text)] shadow-xs'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>

            {/* Final Figure Size (W × H) */}
            <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium text-[var(--fg-secondary)]">
                  Final Figure Size ({unit})
                </span>
              </div>

              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 text-[11px]">
                <label className="flex items-center gap-1 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 focus-within:border-[var(--accent)]">
                  <span className="text-[10px] font-semibold text-[var(--fg-muted)]">W</span>
                  <input
                    type="number"
                    step={unitInputStep}
                    min={0.1}
                    value={widthDraft ?? Number(ptToUnit(layout.widthPt, unit).toFixed(unitDecimals))}
                    onFocus={(e) => setWidthDraft(e.target.value)}
                    onChange={(e) => {
                      const valStr = e.target.value;
                      setWidthDraft(valStr);
                      const v = Number.parseFloat(valStr);
                      if (Number.isFinite(v) && v >= ptToUnit(16, unit)) {
                        if (valStr.endsWith('.') || (unit === 'in' && /^\d+\.\d{1}$/.test(valStr))) {
                          return;
                        }
                        applyTargetDimension('width', unitToPt(v, unit));
                      }
                    }}
                    onBlur={(e) => commitDimensionDraft('width', e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitDimensionDraft('width', e.currentTarget.value);
                        e.currentTarget.blur();
                      } else if (e.key === 'Escape') {
                        setWidthDraft(null);
                        e.currentTarget.blur();
                      }
                    }}
                    className="w-full min-w-0 bg-transparent text-right tabular-nums text-[var(--fg)] text-[11px] focus:outline-none"
                  />
                </label>
                <span className="text-[var(--fg-muted)] text-[10px]">×</span>
                <label
                  className={`flex items-center gap-1 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 ${
                    heightEditable ? 'focus-within:border-[var(--accent)]' : 'opacity-60'
                  }`}
                >
                  <span className="text-[10px] font-semibold text-[var(--fg-muted)]">H</span>
                  <input
                    type="number"
                    step={unitInputStep}
                    min={0.1}
                    disabled={!heightEditable}
                    value={heightDraft ?? Number(ptToUnit(layout.heightPt, unit).toFixed(unitDecimals))}
                    onFocus={(e) => setHeightDraft(e.target.value)}
                    onChange={(e) => {
                      const valStr = e.target.value;
                      setHeightDraft(valStr);
                      const v = Number.parseFloat(valStr);
                      if (Number.isFinite(v) && v >= ptToUnit(16, unit)) {
                        if (valStr.endsWith('.') || (unit === 'in' && /^\d+\.\d{1}$/.test(valStr))) {
                          return;
                        }
                        applyTargetDimension('height', unitToPt(v, unit));
                      }
                    }}
                    onBlur={(e) => commitDimensionDraft('height', e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitDimensionDraft('height', e.currentTarget.value);
                        e.currentTarget.blur();
                      } else if (e.key === 'Escape') {
                        setHeightDraft(null);
                        e.currentTarget.blur();
                      }
                    }}
                    className="w-full min-w-0 bg-transparent text-right tabular-nums text-[var(--fg)] text-[11px] focus:outline-none disabled:cursor-not-allowed"
                  />
                </label>
              </div>

              <div className="text-[9.5px] text-[var(--fg-muted)] tabular-nums text-center">
                {unit === 'in'
                  ? `${formatDimInUnit(layout.widthPt, 'mm')} × ${formatDimInUnit(layout.heightPt, 'mm')} mm`
                  : `${formatDimInUnit(layout.widthPt, 'in')} × ${formatDimInUnit(layout.heightPt, 'in')} in`}{' '}
                · {exportPxW} × {exportPxH} px @ {targetDpi} DPI
              </div>

              {/* Figure Width Slider */}
              <div className="flex items-center gap-1.5 pt-0.5">
                <input
                  type="range"
                  className="bwz-slider flex-1 min-w-0"
                  min={sliderMinPt}
                  max={sliderMaxPt}
                  step={0.5}
                  value={Math.max(sliderMinPt, Math.min(sliderMaxPt, layout.widthPt))}
                  onPointerDown={() => {
                    dragBaselineRef.current = settings;
                  }}
                  onPointerUp={() => {
                    dragBaselineRef.current = null;
                  }}
                  onPointerCancel={() => {
                    dragBaselineRef.current = null;
                  }}
                  onChange={(e) => {
                    const targetPt = Number.parseFloat(e.target.value);
                    applyTargetDimension(
                      'width',
                      targetPt,
                      scaleTextWithSize ? (dragBaselineRef.current ?? settings) : settings
                    );
                  }}
                />
              </div>

              {!scaleTextWithSize && settings.stripWidthPt <= 18 && (
                <div className="text-[9.5px] text-[var(--fg-muted)] leading-snug">
                  At min strip width — enable &ldquo;Scale text&rdquo; or reduce padding/font for narrower figures.
                </div>
              )}

              {/* Quick Multipanel Width Presets */}
              <div className="grid grid-cols-4 gap-1">
                {widthPresets.map((preset) => {
                  const isActive = Math.abs(layout.widthPt - preset.pt) < 1.5;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyTargetDimension('width', preset.pt)}
                      className={`py-0.5 rounded text-[10px] border transition-colors tabular-nums ${
                        isActive
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border-[var(--border)] text-[var(--fg-secondary)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <label className="flex items-center gap-1.5 text-[10.5px] text-[var(--fg-secondary)] cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={scaleTextWithSize}
                  onChange={(e) => setScaleTextWithSize(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>Scale text &amp; spacing with size</span>
              </label>
            </div>

            {/* Output Resolution (300 / 600 DPI) Toggle */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--fg-muted)]">Output DPI</span>
                <div className="flex items-center bg-[var(--bg-panel-bar)] border border-[var(--border)] rounded p-0.5 text-[10px]">
                  {([300, 600] as const).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updateFigureSettings({ targetDpi: val })}
                      className={`px-2 py-0.5 rounded font-medium tabular-nums transition-colors ${
                        targetDpi === val
                          ? 'bg-[var(--bg-card)] text-[var(--accent-text)] shadow-xs'
                          : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {val} DPI
                    </button>
                  ))}
                </div>
              </div>
              {hasStrips && layout.anyBlotLimited && (
                <div
                  title={`Native blot pixels preserved (no upsampling); text & vectors stay ${targetDpi} DPI.`}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] text-[10px]"
                >
                  <span className="flex items-center gap-1 min-w-0 tabular-nums">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span className="truncate">Native limit: {Math.round(layout.minOutputDpi)} DPI</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextSettings: FigureSettings = scaleTextWithSize
                        ? {
                            ...settings,
                            ...scaleFigureSettingsToTargetDimension(
                              blots,
                              strips,
                              lanes,
                              groups,
                              settings,
                              'width',
                              maxTargetDpiFigureWidthPt,
                              annotationRows
                            ),
                          }
                        : {
                            ...settings,
                            stripWidthPt: solveStripWidthForTargetDimension(
                              blots,
                              strips,
                              lanes,
                              groups,
                              settings,
                              'width',
                              maxTargetDpiFigureWidthPt,
                              annotationRows
                            ),
                          };
                      applyTargetDimension('width', maxTargetDpiFigureWidthPt);
                      const after = computeFigureLayout(
                        blots,
                        strips,
                        lanes,
                        groups,
                        nextSettings,
                        annotationRows,
                        quantification
                      );
                      if (after.hasLabelCollisions) {
                        showToast(
                          `Fitted to ${targetDpi} DPI — ${after.labelCollisions.length} lane label pair${after.labelCollisions.length === 1 ? '' : 's'} overlap. Click "Auto-fit Labels" or widen the strip.`
                        );
                      }
                    }}
                    className="shrink-0 underline hover:opacity-80 font-medium tabular-nums"
                  >
                    Fit {targetDpi}
                  </button>
                </div>
              )}
              {layout.hasLabelCollisions && (
                <div className="px-2 py-1.5 rounded bg-[var(--warn-bg)] border border-[var(--warn-fg)]/40 text-[var(--warn-fg)] text-[10px] space-y-1.5">
                  <div className="flex items-start gap-1 leading-snug">
                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                    <span>
                      Lane labels overlap ({layout.labelCollisions.length} pair
                      {layout.labelCollisions.length === 1 ? '' : 's'}:{' '}
                      {layout.labelCollisions[0].leftLabel} ↔ {layout.labelCollisions[0].rightLabel}
                      {layout.labelCollisions.length > 1 ? ', …' : ''})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const fix = suggestReadableLaneTypography(
                          blots,
                          strips,
                          lanes,
                          groups,
                          settings,
                          annotationRows,
                          quantification
                        );
                        if (!fix) return;
                        updateFigureSettings(fix.patch);
                        showToast(
                          fix.widenedStrip
                            ? `Auto-fitted labels (${fix.patch.laneLabelAngleDeg}°, ${fix.patch.laneLabelSizePt}pt) and widened strip`
                            : `Auto-fitted labels to ${fix.patch.laneLabelAngleDeg}°, ${fix.patch.laneLabelSizePt}pt`
                        );
                      }}
                      className="flex-1 py-0.5 px-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--warn-border)] text-[var(--fg)] font-medium"
                    >
                      Auto-fit Labels
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const minW = solveMinReadableStripWidth(
                          blots,
                          strips,
                          lanes,
                          groups,
                          settings,
                          annotationRows,
                          quantification
                        );
                        if (minW === null) return;
                        updateFigureSettings({ stripWidthPt: minW });
                        showToast(
                          `Widened strip to ${formatDimInUnit(minW, unit)} ${unit} for readable labels`
                        );
                      }}
                      className="flex-1 py-0.5 px-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--warn-border)] text-[var(--fg-secondary)] font-medium"
                    >
                      Widen Strip
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Strip Width & Gap (always visible); Padding & Border under Advanced below */}
            <div className="space-y-2 pt-1">
              {[
                { label: 'Strip Width', key: 'stripWidthPt' as const, min: 16, max: 600, step: 1 },
                { label: 'Strip Gap', key: 'stripGapPt' as const, min: 0, max: 30, step: 0.5 },
              ].map((ctrl) => (
                <div key={ctrl.key} className="flex items-center gap-1.5 text-[11px]">
                  <span className="w-[68px] text-[var(--fg-muted)] shrink-0">{ctrl.label}</span>
                  <input
                    type="range"
                    className="bwz-slider flex-1 min-w-0"
                    min={ctrl.min}
                    max={ctrl.max}
                    step={ctrl.step}
                    value={Math.max(ctrl.min, Math.min(ctrl.max, settings[ctrl.key]))}
                    onChange={(e) =>
                      updateFigureSettings({ [ctrl.key]: Number.parseFloat(e.target.value) })
                    }
                  />
                  <input
                    type="number"
                    step={unitInputStep}
                    value={Number(ptToUnit(settings[ctrl.key], unit).toFixed(unitDecimals))}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      if (Number.isFinite(v)) {
                        const pt = Math.max(ctrl.min, Math.min(ctrl.max, unitToPt(v, unit)));
                        updateFigureSettings({ [ctrl.key]: Math.round(pt * 100) / 100 });
                      }
                    }}
                    className="w-14 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-right tabular-nums text-[var(--fg)] text-[10.5px]"
                  />
                  <span className="w-5 text-[10px] text-[var(--fg-muted)] shrink-0">{unit}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                Typography &amp; Style
              </h3>
              <button
                type="button"
                onClick={saveCurrentFigureAsDefault}
                title="Save current font, font sizes, strip border, units, DPI, and label layout as default for future sessions"
                className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg-secondary)] hover:text-[var(--fg)] flex items-center gap-1"
              >
                <Save className="w-2.5 h-2.5 text-[var(--accent-text)]" />
                <span>Save as Default</span>
              </button>
            </div>

            {/* Font Family Picker */}
            <label className="space-y-1 block">
              <span className="text-[11px] text-[var(--fg-muted)]">Font Family</span>
              <select
                value={settings.fontFamily ?? 'liberation-sans'}
                onChange={(e) =>
                  updateFigureSettings({ fontFamily: e.target.value as FigureFontFamily })
                }
                style={{ fontFamily: getFigureFontCssStack(settings.fontFamily) }}
                className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-[11px] text-[var(--fg)]"
              >
                {FIGURE_FONT_OPTIONS.map((f) => (
                  <option key={f.id} value={f.id} style={{ fontFamily: f.cssStack }}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Quick Journal Size Presets */}
            <div className="space-y-1">
              <span className="text-[11px] text-[var(--fg-muted)]">Size Preset</span>
              <div className="grid grid-cols-4 gap-1">
                {[
                  { label: '6pt', p: 6.5, mw: 5.5, lane: 5.5, grp: 6, foot: 6 },
                  { label: '8pt', p: 8.5, mw: 7.5, lane: 7.5, grp: 8, foot: 7.5 },
                  { label: '10pt', p: 11, mw: 9.5, lane: 9.5, grp: 10, foot: 10 },
                  { label: '12pt', p: 13.5, mw: 11.5, lane: 11.5, grp: 12, foot: 11.5 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    onClick={() =>
                      updateFigureSettings({
                        proteinLabelSizePt: preset.p,
                        mwLabelSizePt: preset.mw,
                        laneLabelSizePt: preset.lane,
                        groupLabelSizePt: preset.grp,
                        fontSizePt: preset.foot,
                      })
                    }
                    className="py-1 rounded text-[10.5px] border bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border)] text-[var(--fg-secondary)]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {!tableActive && (
              <div className="space-y-1">
                <span className="text-[11px] text-[var(--fg-muted)]">Lane Label Angle</span>
                <div className="grid grid-cols-4 gap-1">
                  {[0, -45, -60, -90].map((deg) => (
                    <button key={deg} onClick={() => updateFigureSettings({ laneLabelAngleDeg: deg })} className={`py-1 rounded text-[11px] border ${settings.laneLabelAngleDeg === deg ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium' : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-secondary)]'}`}>
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>
            )}

            <label className="flex items-center justify-between text-[11px] text-[var(--fg-secondary)] cursor-pointer">
              <span title="Draw a rectangular border outline around each cropped blot strip">Show strip borders</span>
              <input
                type="checkbox"
                checked={settings.showStripBorders}
                onChange={(e) => updateFigureSettings({ showStripBorders: e.target.checked })}
                className="accent-[var(--accent)]"
              />
            </label>

            <div className="space-y-1">
              <span className="text-[11px] text-[var(--fg-muted)]">MW Units (kDa)</span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'header', label: 'Header', title: 'Show a single "kDa" header above the MW marker column' },
                    { id: 'inline', label: 'Inline', title: 'Append "kDa" next to each MW marker (e.g. 50 kDa)' },
                    { id: 'none', label: 'None', title: 'Show bare numeric MW values without "kDa"' },
                  ] as { id: MwUnitMode; label: string; title: string }[]
                ).map((opt) => {
                  const active = resolveMwUnitMode(settings) === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.title}
                      onClick={() =>
                        updateFigureSettings({
                          mwUnitMode: opt.id,
                          showMwHeaderKda: opt.id === 'inline',
                        })
                      }
                      className={`py-1 rounded text-[11px] border ${
                        active
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                          : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Collapsible Advanced Layout & Typography */}
            <button
              type="button"
              onClick={() => setShowAdvancedStyle((v) => !v)}
              className="w-full py-1 px-2 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10.5px] text-[var(--fg-secondary)] flex items-center justify-between"
            >
              <span className="flex items-center gap-1">
                {showAdvancedStyle ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                Advanced Layout &amp; Typography
              </span>
            </button>

            {showAdvancedStyle && (
              <div className="space-y-2.5 pt-1 pl-1">
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="w-[54px] text-[var(--fg-muted)] shrink-0">Padding</span>
                  <input
                    type="range"
                    className="bwz-slider flex-1 min-w-0"
                    min={0}
                    max={48}
                    step={1}
                    value={Math.max(0, Math.min(48, settings.paddingPt))}
                    onChange={(e) =>
                      updateFigureSettings({ paddingPt: Number.parseFloat(e.target.value) })
                    }
                  />
                  <input
                    type="number"
                    step={unitInputStep}
                    value={Number(ptToUnit(settings.paddingPt, unit).toFixed(unitDecimals))}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      if (Number.isFinite(v)) {
                        const pt = Math.max(0, Math.min(48, unitToPt(v, unit)));
                        updateFigureSettings({ paddingPt: Math.round(pt * 100) / 100 });
                      }
                    }}
                    className="w-12 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-right tabular-nums text-[var(--fg)] text-[10.5px]"
                  />
                  <span className="w-4 text-[10px] text-[var(--fg-muted)] shrink-0">{unit}</span>
                </div>

                <div
                  className={`flex items-center gap-1.5 text-[11px] ${!settings.showStripBorders ? 'opacity-50' : ''}`}
                  title={!settings.showStripBorders ? 'Enable "Show strip borders" above to display strip outlines' : undefined}
                >
                  <span className="w-[54px] text-[var(--fg-muted)] shrink-0">Border</span>
                  <input
                    type="range"
                    className="bwz-slider flex-1 min-w-0"
                    min={0}
                    max={3}
                    step={0.25}
                    disabled={!settings.showStripBorders}
                    value={settings.borderWidthPt}
                    onChange={(e) =>
                      updateFigureSettings({ borderWidthPt: Number.parseFloat(e.target.value) })
                    }
                  />
                  <input
                    type="number"
                    step={0.25}
                    min={0}
                    max={6}
                    disabled={!settings.showStripBorders}
                    value={settings.borderWidthPt}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      if (Number.isFinite(v) && v >= 0) {
                        updateFigureSettings({ borderWidthPt: Math.min(6, v) });
                      }
                    }}
                    className="w-12 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-right tabular-nums text-[var(--fg)] text-[10.5px] disabled:cursor-not-allowed"
                  />
                  <span className="w-4 text-[10px] text-[var(--fg-muted)] shrink-0">pt</span>
                </div>

                {[
                  { label: 'Protein', key: 'proteinLabelSizePt' as const },
                  { label: 'MW', key: 'mwLabelSizePt' as const },
                  { label: 'Lane', key: 'laneLabelSizePt' as const },
                  { label: 'Group', key: 'groupLabelSizePt' as const },
                  { label: 'Footer', key: 'fontSizePt' as const },
                ].map((ctrl) => (
                  <div key={ctrl.key} className="flex items-center gap-1.5 text-[11px]">
                    <span className="w-[54px] text-[var(--fg-muted)] shrink-0">{ctrl.label}</span>
                    <input
                      type="range"
                      className="bwz-slider flex-1 min-w-0"
                      min={4}
                      max={24}
                      step={0.5}
                      value={Math.max(4, Math.min(24, settings[ctrl.key]))}
                      onChange={(e) =>
                        updateFigureSettings({ [ctrl.key]: Number.parseFloat(e.target.value) })
                      }
                    />
                    <input
                      type="number"
                      min={3}
                      max={36}
                      step={0.5}
                      value={settings[ctrl.key]}
                      onChange={(e) => {
                        const v = Number.parseFloat(e.target.value);
                        if (Number.isFinite(v) && v >= 3 && v <= 36) {
                          updateFigureSettings({ [ctrl.key]: v });
                        }
                      }}
                      className="w-12 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-right tabular-nums text-[var(--fg)] text-[10.5px]"
                    />
                    <span className="w-4 text-[10px] text-[var(--fg-muted)] shrink-0">pt</span>
                  </div>
                ))}

                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <label className="space-y-1">
                    <span className="text-[var(--fg-muted)]">Protein Side</span>
                    <select value={settings.proteinLabelSide} onChange={(e) => updateFigureSettings({ proteinLabelSide: e.target.value as 'left' | 'right' })} className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-[var(--fg)]">
                      <option value="right">Right</option>
                      <option value="left">Left</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[var(--fg-muted)]">MW Side</span>
                    <select value={settings.mwSide} onChange={(e) => updateFigureSettings({ mwSide: e.target.value as 'left' | 'right' })} className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-[var(--fg)]">
                      <option value="left">Left</option>
                      <option value="right">Right</option>
                    </select>
                  </label>
                </div>

                {annotationRows.length > 0 && (
                  <div className="pt-2 border-t border-[var(--border)] space-y-2 text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <span className="w-[54px] text-[var(--fg-muted)] shrink-0">Row Gap</span>
                      <input
                        type="range"
                        className="bwz-slider flex-1 min-w-0"
                        min={0}
                        max={14}
                        step={0.5}
                        value={settings.annotationRowGapPt ?? 3.5}
                        onChange={(e) =>
                          updateFigureSettings({
                            annotationRowGapPt: Number.parseFloat(e.target.value),
                          })
                        }
                      />
                      <span className="w-10 text-right tabular-nums text-[var(--fg-secondary)] text-[10.5px]">
                        {(settings.annotationRowGapPt ?? 3.5).toFixed(1)} pt
                      </span>
                    </div>
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[var(--fg-muted)]">Row Header Side</span>
                      <select
                        value={settings.annotationRowLabelSide ?? 'left'}
                        onChange={(e) =>
                          updateFigureSettings({
                            annotationRowLabelSide: e.target.value as 'left' | 'right',
                          })
                        }
                        className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-0.5 text-[var(--fg)]"
                      >
                        <option value="left">Left</option>
                        <option value="right">Right</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="space-y-2 pt-3 border-t border-[var(--border)]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">Footer / Caption</h3>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  title="Bold (**text**) — ⌘/Ctrl+B"
                  onClick={() => wrapFooterSelection('**', '**', 'bold')}
                  className="px-1.5 py-0.5 rounded text-[10.5px] font-bold bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
                >
                  B
                </button>
                <button
                  type="button"
                  title="Italic (*text* or _text_) — ⌘/Ctrl+I"
                  onClick={() => wrapFooterSelection('*', '*', 'italic')}
                  className="px-1.5 py-0.5 rounded text-[10.5px] italic font-serif bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
                >
                  I
                </button>
                <button
                  type="button"
                  title="Superscript (^text^)"
                  onClick={() => wrapFooterSelection('^', '^', '2')}
                  className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
                >
                  x<sup>2</sup>
                </button>
                <button
                  type="button"
                  title="Subscript (~text~)"
                  onClick={() => wrapFooterSelection('~', '~', '2')}
                  className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
                >
                  x<sub>2</sub>
                </button>
              </div>
            </div>
            <textarea
              ref={footerTextareaRef}
              rows={3}
              value={settings.footerText}
              onChange={(e) => updateFigureSettings({ footerText: e.target.value })}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
                  const key = e.key.toLowerCase();
                  if (key === 'b') {
                    e.preventDefault();
                    wrapFooterSelection('**', '**', 'bold');
                  } else if (key === 'i') {
                    e.preventDefault();
                    wrapFooterSelection('*', '*', 'italic');
                  }
                }
              }}
              placeholder="Optional caption lines"
              className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-md p-2 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 resize-none focus:outline-none focus:border-[var(--accent)]"
            />
            <div className="text-[10px] text-[var(--fg-muted)] leading-snug">
              Supports <code className="text-[var(--code-fg)]">**bold**</code>, <code className="text-[var(--code-fg)]">*italic*</code> / <code className="text-[var(--code-fg)]">_italic_</code>, <code className="text-[var(--code-fg)]">^sup^</code>, <code className="text-[var(--code-fg)]">~sub~</code>
            </div>
            <div className="flex gap-1">
              {(['left', 'center'] as const).map((al) => (
                <button key={al} onClick={() => updateFigureSettings({ footerAlign: al })} className={`flex-1 py-1 rounded text-[11px] capitalize border ${settings.footerAlign === al ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium' : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-secondary)]'}`}>
                  Align {al}
                </button>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
