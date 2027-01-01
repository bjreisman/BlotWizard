import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  FileSpreadsheet,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { generateExcelTemplateBytes } from '../lib/excelMetadata';
import {
  ANNOTATION_TABLE_PRESETS,
  computeRowSpans,
  normalizeBinaryCell,
} from '../lib/laneAnnotations';
import { triggerDownload } from '../lib/rasterExporter';
import { hasOpenModalDialog, useProjectStore } from '../store/useProjectStore';
import type {
  AnnotationDock,
  AnnotationRowType,
  BinarySymbolStyle,
  GroupLineStyle,
  LaneAnnotationRow,
} from '../types/project';

const ROW_COLORS = ['#000000', '#dc2626', '#2563eb', '#059669', '#7c3aed', '#475569'];
const SPAN_BG_PALETTE = [
  'rgba(37, 99, 235, 0.11)',
  'rgba(5, 150, 105, 0.11)',
  'rgba(124, 58, 237, 0.11)',
  'rgba(217, 119, 6, 0.12)',
];

interface LaneAnnotationTableEditorProps {
  onClose: () => void;
}

export const LaneAnnotationTableEditor: React.FC<LaneAnnotationTableEditorProps> = ({
  onClose,
}) => {
  const lanes = useProjectStore((s) => s.lanes);
  const groups = useProjectStore((s) => s.groups);
  const annotationRows = useProjectStore((s) => s.annotationRows);
  const settings = useProjectStore((s) => s.figureSettings);

  const addAnnotationRow = useProjectStore((s) => s.addAnnotationRow);
  const updateAnnotationRow = useProjectStore((s) => s.updateAnnotationRow);
  const updateAnnotationCell = useProjectStore((s) => s.updateAnnotationCell);
  const fillAnnotationRowRange = useProjectStore((s) => s.fillAnnotationRowRange);
  const moveAnnotationRow = useProjectStore((s) => s.moveAnnotationRow);
  const toggleAnnotationRowDock = useProjectStore((s) => s.toggleAnnotationRowDock);
  const duplicateAnnotationRow = useProjectStore((s) => s.duplicateAnnotationRow);
  const removeAnnotationRow = useProjectStore((s) => s.removeAnnotationRow);
  const convertLegacyLabelsToTable = useProjectStore((s) => s.convertLegacyLabelsToTable);
  const clearAnnotationTable = useProjectStore((s) => s.clearAnnotationTable);
  const applyAnnotationPreset = useProjectStore((s) => s.applyAnnotationPreset);
  const importAnnotationTableFromPaste = useProjectStore(
    (s) => s.importAnnotationTableFromPaste
  );
  const importExcelFile = useProjectStore((s) => s.importExcelFile);
  const getProjectData = useProjectStore((s) => s.getProjectData);
  const showToast = useProjectStore((s) => s.showToast);

  const excelInputRef = useRef<HTMLInputElement>(null);
  const [drawerHeight, setDrawerHeight] = useState(280);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteTranspose, setPasteTranspose] = useState(false);
  const [pasteHasHeaders, setPasteHasHeaders] = useState(true);
  const [pasteDock, setPasteDock] = useState<AnnotationDock>('top');
  const [pasteResizeLanes, setPasteResizeLanes] = useState(false);
  const [stylePopover, setStylePopover] = useState<{
    rowId: string;
    left: number;
    top: number;
  } | null>(null);

  const popoverRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  // Drag-painting state for binary (+ / −) cells
  const paintRef = useRef<{ rowId: string; value: string } | null>(null);
  const resizingRef = useRef<{ startY: number; startH: number } | null>(null);

  useEffect(() => {
    const onPointerUp = () => {
      paintRef.current = null;
      resizingRef.current = null;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!resizingRef.current) return;
      const delta = resizingRef.current.startY - e.clientY;
      setDrawerHeight(Math.max(170, Math.min(520, resizingRef.current.startH + delta)));
    };
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointermove', onPointerMove);
    return () => {
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  useEffect(() => {
    if (!stylePopover) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || hasOpenModalDialog(useProjectStore.getState())) return;
      if (e.key === 'Escape') setStylePopover(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (popoverRef.current?.contains(target)) return;
      if (target?.closest('[data-style-trigger="true"]')) return;
      setStylePopover(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [stylePopover]);

  const openStylePopover = (rowId: string, btnEl: HTMLButtonElement) => {
    if (stylePopover?.rowId === rowId) {
      setStylePopover(null);
      return;
    }
    const rect = btnEl.getBoundingClientRect();
    const popW = 248;
    const popH = 260;
    const left = Math.max(8, Math.min(window.innerWidth - popW - 8, rect.left));
    const top =
      rect.bottom + popH + 8 <= window.innerHeight
        ? rect.bottom + 4
        : Math.max(8, rect.top - popH - 4);
    setStylePopover({ rowId, left, top });
  };

  const hasCustomRowStyle = (row: LaneAnnotationRow): boolean => {
    if (row.type === 'group' && (row.lineStyle === 'bracket' || row.lineStyle === 'none' || row.respectParentSpans === false || !row.bold)) {
      return true;
    }
    if (row.type === 'binary' && row.binaryStyle === 'dots') return true;
    if (row.type === 'wedge' && (row.wedgeDirection === 'desc' || row.wedgeFill === 'outline' || row.respectParentSpans === false)) {
      return true;
    }
    if (row.type === 'text' && row.angleDeg !== undefined && Math.abs(row.angleDeg) > 0.01) return true;
    if (row.type !== 'group' && row.bold) return true;
    if (row.italic || row.fontSizePt !== undefined) return true;
    if (row.color && row.color.toLowerCase() !== '#000000') return true;
    if (row.rowLabelSide && row.rowLabelSide !== (settings.annotationRowLabelSide ?? 'left')) return true;
    return false;
  };

  const topRows = useMemo(
    () => annotationRows.filter((r) => r.dock === 'top'),
    [annotationRows]
  );
  const bottomRows = useMemo(
    () => annotationRows.filter((r) => r.dock === 'bottom' || r.dock === 'after_strip'),
    [annotationRows]
  );

  // Precompute visual span tint per cell for group & wedge rows (respecting parent spans)
  const cellSpanMeta = useMemo(() => {
    const map = new Map<
      string,
      { spanIdx: number; isStart: boolean; isEnd: boolean; isSpan: boolean }[]
    >();

    const buildForDock = (rows: LaneAnnotationRow[], reverseOrder: boolean) => {
      const parentBoundaries = new Set<number>();
      const order = reverseOrder
        ? [...rows].map((r, i) => ({ r, i })).reverse()
        : rows.map((r, i) => ({ r, i }));

      for (const { r } of order) {
        if (!r.visible || (r.type !== 'group' && r.type !== 'wedge')) continue;
        const activeParent = r.respectParentSpans !== false ? parentBoundaries : undefined;
        const { spans, boundaries } = computeRowSpans(r.cells, lanes, activeParent);
        const perLane: {
          spanIdx: number;
          isStart: boolean;
          isEnd: boolean;
          isSpan: boolean;
        }[] = Array.from({ length: lanes.length }, () => ({
          spanIdx: -1,
          isStart: false,
          isEnd: false,
          isSpan: false,
        }));
        spans.forEach((sp, si) => {
          for (let li = sp.startIdx; li <= sp.endIdx; li++) {
            perLane[li] = {
              spanIdx: si,
              isStart: li === sp.startIdx,
              isEnd: li === sp.endIdx,
              isSpan: sp.endIdx > sp.startIdx,
            };
          }
        });
        map.set(r.id, perLane);
        if (r.type === 'group') {
          for (const b of boundaries) parentBoundaries.add(b);
        }
      }
    };

    buildForDock(topRows, false);
    buildForDock(bottomRows, true);
    return map;
  }, [topRows, bottomRows, lanes]);

  const defaultRowLabelSide = settings.annotationRowLabelSide ?? 'left';

  const cycleBinary = (raw: string): string => {
    const norm = normalizeBinaryCell(raw, 'plus-minus');
    if (norm === '\u2212' || norm === '') return '+';
    if (norm === '+') return '';
    return '-';
  };

  const handleCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    row: LaneAnnotationRow,
    startLaneIdx: number
  ) => {
    const txt = e.clipboardData.getData('text/plain');
    if (!txt || (!txt.includes('\t') && !txt.includes('\n'))) return;
    e.preventDefault();

    const lines = txt
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .filter((l) => l.length > 0);
    if (lines.length === 0) return;

    const dockRows = row.dock === 'top' ? topRows : bottomRows;
    const startRowPos = dockRows.findIndex((r) => r.id === row.id);
    lines.forEach((line, ro) => {
      const targetRow = dockRows[startRowPos + ro];
      if (!targetRow || targetRow.type === 'divider') return;
      const vals = line.split('\t');
      vals.forEach((val, co) => {
        const targetLane = startLaneIdx + co;
        if (targetLane < lanes.length && !lanes[targetLane]?.isSpacer) {
          updateAnnotationCell(targetRow.id, targetLane, val.trim(), ro === 0 && co === 0);
        }
      });
    });
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    row: LaneAnnotationRow,
    laneIdx: number
  ) => {
    // Alt+Right fills current value rightward to end of row
    if (e.altKey && e.key === 'ArrowRight') {
      e.preventDefault();
      fillAnnotationRowRange(row.id, laneIdx, lanes.length - 1, row.cells[laneIdx] ?? '');
      return;
    }
    if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const dir = e.key === 'ArrowUp' ? -1 : 1;
      const editableRows = [...topRows, ...bottomRows].filter((r) => r.type !== 'divider');
      const rIdx = editableRows.findIndex((r) => r.id === row.id);
      const targetRow = editableRows[rIdx + dir];
      if (targetRow) {
        e.preventDefault();
        const selector = `input[data-arow="${targetRow.id}"][data-alane="${laneIdx}"]`;
        const el = document.querySelector<HTMLInputElement>(selector);
        el?.focus();
        el?.select();
      }
    }
  };

  const renderRow = (row: LaneAnnotationRow, posInDock: number, dockLen: number) => {
    const spanArr = cellSpanMeta.get(row.id);
    const isBinary = row.type === 'binary';
    const isWedge = row.type === 'wedge';
    const isDivider = row.type === 'divider';
    const styled = hasCustomRowStyle(row);
    const popoverOpen = stylePopover?.rowId === row.id;

    return (
      <tr
        key={row.id}
        className={`border-b border-[var(--border)] text-[11px] ${
          !row.visible ? 'opacity-45' : ''
        }`}
      >
        {/* Sticky Control Column */}
        <td className="sticky left-0 z-10 bg-[var(--bg-panel)] border-r border-[var(--border)] px-1 py-1 whitespace-nowrap align-middle w-[70px]">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => updateAnnotationRow(row.id, { visible: !row.visible })}
              title={row.visible ? 'Hide row' : 'Show row'}
              className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              {row.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={() => toggleAnnotationRowDock(row.id)}
              title={
                row.dock === 'after_strip'
                  ? `Between strips (after ${row.afterStripId || 'strip'}) — click to dock at Top`
                  : `Move row to ${row.dock === 'top' ? 'Bottom' : 'Top'} of blot`
              }
              className="px-1 py-0.5 rounded text-[9.5px] font-semibold bg-[var(--bg-surface)] hover:bg-[var(--accent-soft)] text-[var(--fg-secondary)] hover:text-[var(--accent-text)] border border-[var(--border)]"
            >
              {row.dock === 'top' ? '▲' : row.dock === 'after_strip' ? '↕' : '▼'}
            </button>
            <button
              type="button"
              onClick={() => moveAnnotationRow(row.id, -1)}
              disabled={posInDock === 0}
              title="Move row up"
              className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-25"
            >
              <ArrowUp className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              onClick={() => moveAnnotationRow(row.id, 1)}
              disabled={posInDock === dockLen - 1}
              title="Move row down"
              className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-25"
            >
              <ArrowDown className="w-2.5 h-2.5" />
            </button>
          </div>
        </td>

        {/* Row Header Column */}
        <td className="sticky left-[70px] z-10 bg-[var(--bg-panel)] border-r border-[var(--border)] px-1 py-1 align-middle w-[106px]">
          {isDivider ? (
            <span className="text-[10px] italic text-[var(--fg-muted)] px-1">
              Rule
            </span>
          ) : (
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={row.rowLabel}
                placeholder="Row header"
                onChange={(e) => updateAnnotationRow(row.id, { rowLabel: e.target.value })}
                className="w-full min-w-0 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[11px] text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
              />
              {row.rowLabelSide === 'right' && (
                <span
                  className="text-[9px] font-bold text-[var(--accent-text)] shrink-0"
                  title="Row header positioned on right side"
                >
                  R
                </span>
              )}
            </div>
          )}
        </td>

        {/* Compact Row Type + Style Popover + Delete Column */}
        <td className="sticky left-[176px] z-10 bg-[var(--bg-panel)] border-r border-[var(--border)] px-1 py-1 whitespace-nowrap align-middle w-[108px]">
          <div className="flex items-center gap-1">
            <select
              value={row.type}
              onChange={(e) => {
                const nextType = e.target.value as AnnotationRowType;
                updateAnnotationRow(row.id, {
                  type: nextType,
                  lineStyle: nextType === 'group' ? row.lineStyle ?? 'line' : undefined,
                  binaryStyle:
                    nextType === 'binary' ? row.binaryStyle ?? 'plus-minus' : undefined,
                  wedgeDirection:
                    nextType === 'wedge' ? row.wedgeDirection ?? 'asc' : undefined,
                  wedgeFill: nextType === 'wedge' ? row.wedgeFill ?? 'filled' : undefined,
                  wedgeHeightPt: nextType === 'wedge' ? row.wedgeHeightPt ?? 8 : undefined,
                  angleDeg: nextType === 'text' ? row.angleDeg ?? 0 : undefined,
                  respectParentSpans:
                    nextType === 'group' || nextType === 'wedge' ? true : undefined,
                });
              }}
              className="w-[58px] bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-[10px] text-[var(--fg)]"
            >
              <option value="group">Group</option>
              <option value="binary">+/−</option>
              <option value="text">Text</option>
              <option value="wedge">Wedge</option>
              <option value="divider">Rule</option>
            </select>

            <button
              type="button"
              data-style-trigger="true"
              onClick={(e) => openStylePopover(row.id, e.currentTarget)}
              title="Row style options (brackets, dots, angle, bold, color, duplicate)"
              className={`p-1 rounded border transition-colors ${
                popoverOpen || styled
                  ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]'
                  : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (stylePopover?.rowId === row.id) setStylePopover(null);
                removeAnnotationRow(row.id);
              }}
              title="Delete row"
              className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </td>

        {/* Lane Data Cells */}
        {isDivider ? (
          <td colSpan={lanes.length} className="px-2 py-1 align-middle">
            <div className="h-[1.5px] w-full rounded" style={{ backgroundColor: row.color || '#000000', opacity: 0.6 }} />
          </td>
        ) : (
          lanes.map((lane, li) => {
            const val = row.cells[li] ?? '';
            if (lane.isSpacer) {
              return (
                <td
                  key={lane.id}
                  className="px-1 py-1 text-center bg-[var(--bg-surface)] text-[var(--fg-muted)] text-[9.5px] italic border-r border-[var(--border)]"
                >
                  gap
                </td>
              );
            }

            if (isBinary) {
              const style: BinarySymbolStyle = row.binaryStyle ?? 'plus-minus';
              const displaySym = normalizeBinaryCell(val, style);
              const isPos = displaySym === '+' || displaySym === '\u25CF';
              return (
                <td
                  key={lane.id}
                  className="p-0.5 border-r border-[var(--border)] text-center align-middle select-none"
                >
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      const next = cycleBinary(val);
                      paintRef.current = { rowId: row.id, value: next };
                      updateAnnotationCell(row.id, li, next, true);
                    }}
                    onPointerEnter={() => {
                      if (paintRef.current && paintRef.current.rowId === row.id) {
                        updateAnnotationCell(row.id, li, paintRef.current.value, false);
                      }
                    }}
                    className={`w-full min-w-[44px] h-6 rounded text-xs font-semibold transition-colors ${
                      isPos
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent-border)]'
                        : displaySym
                          ? 'bg-[var(--bg-input)] text-[var(--fg-muted)] border border-[var(--border)]'
                          : 'bg-transparent text-[var(--fg-muted)] border border-dashed border-[var(--border)]'
                    }`}
                    title="Click to cycle − / + / blank (or drag across cells)"
                  >
                    {displaySym || '·'}
                  </button>
                </td>
              );
            }

            const sp = spanArr?.[li];
            const tint =
              sp && sp.spanIdx >= 0
                ? SPAN_BG_PALETTE[sp.spanIdx % SPAN_BG_PALETTE.length]
                : undefined;

            return (
              <td
                key={lane.id}
                className="p-0.5 border-r border-[var(--border)] align-middle"
                style={tint ? { backgroundColor: tint } : undefined}
              >
                <div className="relative flex items-center">
                  <input
                    type="text"
                    data-arow={row.id}
                    data-alane={li}
                    value={val}
                    placeholder={isWedge ? 'group' : ''}
                    onChange={(e) => updateAnnotationCell(row.id, li, e.target.value, false)}
                    onPaste={(e) => handleCellPaste(e, row, li)}
                    onKeyDown={(e) => handleCellKeyDown(e, row, li)}
                    title="Paste TSV from Excel or press Alt+→ to fill right"
                    className={`w-full min-w-[54px] h-6 bg-[var(--bg-input)]/80 border rounded px-1 text-[11px] text-center text-[var(--fg)] focus:outline-none focus:border-[var(--accent)] ${
                      sp?.isSpan
                        ? 'border-[var(--accent-border)] font-medium'
                        : 'border-[var(--border)]'
                    }`}
                  />
                </div>
              </td>
            );
          })
        )}
      </tr>
    );
  };

  return (
    <div
      className="shrink-0 bg-[var(--bg-panel)] border-t border-[var(--border-strong)] flex flex-col min-h-0 select-none"
      style={{ height: drawerHeight }}
    >
      {/* Drag Resize Handle */}
      <div
        onPointerDown={(e) => {
          resizingRef.current = { startY: e.clientY, startH: drawerHeight };
        }}
        className="h-1.5 shrink-0 cursor-ns-resize bg-[var(--bg-panel-bar)] hover:bg-[var(--accent-soft)] flex items-center justify-center border-b border-[var(--border)]"
        title="Drag to resize lane table panel"
      >
        <div className="w-10 h-0.5 rounded-full bg-[var(--border-strong)]" />
      </div>

      {/* Action Toolbar */}
      <div className="shrink-0 px-2.5 py-1.5 bg-[var(--bg-panel-bar)] border-b border-[var(--border)] flex items-center justify-between gap-2 flex-wrap text-[11px]">
        <div className="flex items-center gap-1 flex-wrap">
          <span className="font-semibold text-[var(--fg)] flex items-center gap-1 mr-1.5">
            <Table2 className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            Nested Label Table
          </span>
          <span
            className="text-[9.5px] text-[var(--fg-muted)] mr-1.5 hidden xl:inline"
            title="Supports inline formatting in cells, group spans, and row headers"
          >
            (<code className="text-[var(--code-fg)]">^-/-^</code>, <code className="text-[var(--code-fg)]">~sub~</code>, <code className="text-[var(--code-fg)]">*i*</code>, <code className="text-[var(--code-fg)]">**b**</code>)
          </span>
          <button
            type="button"
            onClick={() => addAnnotationRow('group', 'top')}
            className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
          >
            + Group
          </button>
          <button
            type="button"
            onClick={() => addAnnotationRow('binary', 'top')}
            className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
          >
            + Binary (+/−)
          </button>
          <button
            type="button"
            onClick={() => addAnnotationRow('text', 'top')}
            className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
          >
            + Text
          </button>
          <button
            type="button"
            onClick={() => addAnnotationRow('wedge', 'top')}
            className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
          >
            + Wedge
          </button>
          <button
            type="button"
            onClick={() => addAnnotationRow('divider', 'top')}
            className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)]"
          >
            + Divider
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setPresetsOpen((v) => !v)}
              className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[var(--accent-text)] font-medium flex items-center gap-1"
            >
              <Sparkles className="w-3 h-3" />
              Presets
              <ChevronDown className="w-3 h-3" />
            </button>
            {presetsOpen && (
              <div className="absolute left-0 top-full mt-1 z-30 w-64 bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-lg shadow-lg p-1 space-y-0.5">
                {ANNOTATION_TABLE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      applyAnnotationPreset(p.id);
                      setPresetsOpen(false);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)]"
                  >
                    <div className="text-[11px] font-semibold text-[var(--fg)]">{p.label}</div>
                    <div className="text-[9.5px] text-[var(--fg-muted)] leading-tight">
                      {p.description}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className={`px-1.5 py-0.5 rounded border flex items-center gap-1 ${
              pasteOpen
                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                : 'bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border)] text-[var(--fg)]'
            }`}
          >
            <ClipboardPaste className="w-3 h-3" />
            Paste from Excel
          </button>

          <button
            type="button"
            onClick={() => {
              const bytes = generateExcelTemplateBytes(getProjectData());
              triggerDownload(
                bytes,
                'BlotWizard_Metadata_Template.xlsx',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
              );
              showToast('Downloaded Excel template with Lane_Table');
            }}
            title="Download Excel workbook pre-filled with current Lane_Table"
            className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)] flex items-center gap-1"
          >
            <FileSpreadsheet className="w-3 h-3 text-[var(--sheet-fg)]" />
            Excel Template
          </button>
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importExcelFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => excelInputRef.current?.click()}
            title="Import Lane_Table and metadata from Excel (.xlsx)"
            className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)] flex items-center gap-1"
          >
            <Upload className="w-3 h-3 text-[var(--sheet-fg)]" />
            Import .xlsx
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {annotationRows.length === 0 && (lanes.length > 0 || groups.length > 0) && (
            <button
              type="button"
              onClick={convertLegacyLabelsToTable}
              className="px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--fg-secondary)]"
            >
              Convert Existing
            </button>
          )}
          {annotationRows.length > 0 && (
            <button
              type="button"
              onClick={clearAnnotationTable}
              className="px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--danger-bg)] border border-[var(--border)] hover:border-[var(--danger-fg)] text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
              title="Clear table and return to simple lane labels"
            >
              Clear Table
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)]"
            title="Collapse table editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Optional Excel / Clipboard Multi-Row Paste Panel */}
      {pasteOpen && (
        <div className="shrink-0 p-2.5 bg-[var(--bg-surface)] border-b border-[var(--border)] space-y-2 text-[11px]">
          <textarea
            rows={3}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={'Cell Line\tHeLa\tHeLa\tHEK293\tHEK293\nDrug A\t-\t+\t-\t+\nTime (h)\t0\t24\t0\t24'}
            className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded p-1.5 font-mono text-[10.5px] text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 resize-none focus:outline-none focus:border-[var(--accent)]"
          />
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-3 text-[10.5px] text-[var(--fg-secondary)]">
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pasteTranspose}
                  onChange={(e) => setPasteTranspose(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <ArrowUpDown className="w-3 h-3" /> Transpose
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pasteHasHeaders}
                  onChange={(e) => setPasteHasHeaders(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                First col = Row labels
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pasteResizeLanes}
                  onChange={(e) => setPasteResizeLanes(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Resize lanes to match
              </label>
              <select
                value={pasteDock}
                onChange={(e) => setPasteDock(e.target.value as AnnotationDock)}
                className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[10.5px] text-[var(--fg)]"
              >
                <option value="top">Dock: Top</option>
                <option value="bottom">Dock: Bottom</option>
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const n = importAnnotationTableFromPaste(pasteText, {
                    transpose: pasteTranspose,
                    hasRowHeaders: pasteHasHeaders,
                    dock: pasteDock,
                    mode: 'append',
                    resizeLanesToMatch: pasteResizeLanes,
                  });
                  if (n > 0) {
                    setPasteText('');
                    setPasteOpen(false);
                  }
                }}
                className="px-2 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--fg)] font-medium"
              >
                Append Rows
              </button>
              <button
                type="button"
                onClick={() => {
                  const n = importAnnotationTableFromPaste(pasteText, {
                    transpose: pasteTranspose,
                    hasRowHeaders: pasteHasHeaders,
                    dock: pasteDock,
                    mode: 'replace',
                    resizeLanesToMatch: pasteResizeLanes,
                  });
                  if (n > 0) {
                    setPasteText('');
                    setPasteOpen(false);
                  }
                }}
                className="px-2 py-1 rounded bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[var(--accent-text)] font-medium"
              >
                Replace Table
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spreadsheet Grid */}
      <div
        ref={tableScrollRef}
        onScroll={() => {
          if (stylePopover) setStylePopover(null);
        }}
        className="flex-1 overflow-auto min-h-0"
      >
        {annotationRows.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[var(--fg-muted)]">
            <p className="max-w-md">
              Build nested multi-tier lane headers, <strong>+ / −</strong> condition matrices,
              concentration wedges, and top or bottom subcellular fractionation labels.
            </p>
            <div className="flex items-center gap-2 flex-wrap justify-center">
              <button
                type="button"
                onClick={() => applyAnnotationPreset('cell_clone_drug')}
                className="px-2.5 py-1 rounded bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent-text)] font-medium"
              >
                Try Cell Line × Clone × Drug
              </button>
              <button
                type="button"
                onClick={() => applyAnnotationPreset('subcellular_fractionation')}
                className="px-2.5 py-1 rounded bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--fg)]"
              >
                Try Subcellular Fractionation
              </button>
              <button
                type="button"
                onClick={convertLegacyLabelsToTable}
                className="px-2.5 py-1 rounded bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--fg-secondary)]"
              >
                Convert Existing Labels
              </button>
            </div>
          </div>
        ) : (
          <table className="w-max min-w-full border-collapse">
            <thead className="sticky top-0 z-20 bg-[var(--bg-panel-bar)] border-b border-[var(--border)] text-[10px] text-[var(--fg-muted)]">
              <tr>
                <th className="sticky left-0 z-30 bg-[var(--bg-panel-bar)] border-r border-[var(--border)] px-1 py-1 text-left w-[70px]">
                  Order
                </th>
                <th className="sticky left-[70px] z-30 bg-[var(--bg-panel-bar)] border-r border-[var(--border)] px-1 py-1 text-left w-[106px]">
                  Row Header
                </th>
                <th className="sticky left-[176px] z-30 bg-[var(--bg-panel-bar)] border-r border-[var(--border)] px-1 py-1 text-left w-[108px]">
                  Type
                </th>
                {lanes.map((lane, i) => (
                  <th
                    key={lane.id}
                    className={`border-r border-[var(--border)] px-1 py-1 text-center font-medium min-w-[58px] ${
                      lane.isSpacer ? 'bg-[var(--bg-surface)] italic opacity-70' : ''
                    }`}
                  >
                    L{i + 1}
                    {lane.isSpacer ? ' · gap' : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {/* TOP OF BLOT */}
              <tr className="bg-[var(--bg-surface)]/70 border-b border-[var(--border)]">
                <td
                  colSpan={3 + lanes.length}
                  className="px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]"
                >
                  ▲ Top of Blot (outer → inner)
                </td>
              </tr>
              {topRows.length === 0 ? (
                <tr className="border-b border-[var(--border)]">
                  <td
                    colSpan={3 + lanes.length}
                    className="px-3 py-1 text-[10px] italic text-[var(--fg-muted)]"
                  >
                    No top rows — click + Group, + Binary, or ▲ on a bottom row.
                  </td>
                </tr>
              ) : (
                topRows.map((r, i) => renderRow(r, i, topRows.length))
              )}

              {/* BLOT STRIPS DIVIDER */}
              <tr className="bg-[var(--accent-soft)]/50 border-y border-[var(--accent-border)]">
                <td
                  colSpan={3}
                  className="sticky left-0 z-10 bg-[var(--accent-soft)] border-r border-[var(--accent-border)] px-2 py-1 text-[10px] font-bold text-[var(--accent-text)] tracking-wide"
                >
                  ▓▓ Blot Strips ({lanes.length} lanes)
                </td>
                {lanes.map((lane, i) => (
                  <td
                    key={lane.id}
                    className="px-1 py-1 text-center text-[9.5px] font-semibold text-[var(--accent-text)] border-r border-[var(--accent-border)]/40"
                  >
                    {lane.isSpacer ? '·' : `L${i + 1}`}
                  </td>
                ))}
              </tr>

              {/* BOTTOM OF BLOT */}
              <tr className="bg-[var(--bg-surface)]/70 border-b border-[var(--border)]">
                <td
                  colSpan={3 + lanes.length}
                  className="px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]"
                >
                  ▼ Bottom of Blot (inner → outer)
                </td>
              </tr>
              {bottomRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={3 + lanes.length}
                    className="px-3 py-1 text-[10px] italic text-[var(--fg-muted)]"
                  >
                    No bottom rows — add a row and click ▲ to dock it below (e.g. WCE / Cyt / Nuc fractions).
                  </td>
                </tr>
              ) : (
                bottomRows.map((r, i) => renderRow(r, i, bottomRows.length))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Fixed Row Style Popover (never clipped by table scroll) */}
      {stylePopover && (() => {
        const activeRow = annotationRows.find((r) => r.id === stylePopover.rowId);
        if (!activeRow) return null;
        const isDivider = activeRow.type === 'divider';
        const isGroup = activeRow.type === 'group';
        const isBinary = activeRow.type === 'binary';
        const isText = activeRow.type === 'text';
        const isWedge = activeRow.type === 'wedge';
        const curSide = activeRow.rowLabelSide ?? defaultRowLabelSide;

        return (
          <div
            ref={popoverRef}
            style={{ left: stylePopover.left, top: stylePopover.top }}
            className="fixed z-50 w-[248px] bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-lg shadow-xl p-2.5 space-y-2.5 text-[11px]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-1.5">
              <span className="font-semibold text-[var(--fg)] truncate">
                {activeRow.rowLabel.trim() || `${activeRow.type} row`} style
              </span>
              <button
                type="button"
                onClick={() => setStylePopover(null)}
                className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {isGroup && (
              <div className="space-y-2">
                <label className="flex items-center justify-between gap-2">
                  <span className="text-[var(--fg-muted)]">Span Style</span>
                  <select
                    value={activeRow.lineStyle ?? 'line'}
                    onChange={(e) =>
                      updateAnnotationRow(activeRow.id, {
                        lineStyle: e.target.value as GroupLineStyle,
                      })
                    }
                    className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[var(--fg)]"
                  >
                    <option value="line">Line</option>
                    <option value="bracket">Bracket</option>
                    <option value="none">None</option>
                  </select>
                </label>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-[var(--fg-secondary)]">Split at parent breaks</span>
                  <input
                    type="checkbox"
                    checked={activeRow.respectParentSpans !== false}
                    onChange={(e) =>
                      updateAnnotationRow(activeRow.id, {
                        respectParentSpans: e.target.checked,
                      })
                    }
                    className="accent-[var(--accent)]"
                  />
                </label>
              </div>
            )}

            {isBinary && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--fg-muted)]">Symbol Set</span>
                <div className="flex gap-1">
                  {([
                    { id: 'plus-minus', label: '+ / −' },
                    { id: 'dots', label: '● / ○' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateAnnotationRow(activeRow.id, { binaryStyle: opt.id })}
                      className={`px-2 py-0.5 rounded border text-[10.5px] ${
                        (activeRow.binaryStyle ?? 'plus-minus') === opt.id
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                          : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isText && (
              <div className="space-y-1">
                <span className="text-[var(--fg-muted)]">Text Angle</span>
                <div className="grid grid-cols-4 gap-1">
                  {[0, -45, -60, -90].map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => updateAnnotationRow(activeRow.id, { angleDeg: deg })}
                      className={`py-0.5 rounded border text-[10.5px] ${
                        (activeRow.angleDeg ?? 0) === deg
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                          : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-secondary)]'
                      }`}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isWedge && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--fg-muted)]">Direction</span>
                  <div className="flex gap-1">
                    {([
                      { id: 'asc', label: '◢ Asc' },
                      { id: 'desc', label: '◣ Desc' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateAnnotationRow(activeRow.id, { wedgeDirection: opt.id })}
                        className={`px-1.5 py-0.5 rounded border text-[10.5px] ${
                          (activeRow.wedgeDirection ?? 'asc') === opt.id
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                            : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-secondary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--fg-muted)]">Style</span>
                  <div className="flex gap-1">
                    {([
                      { id: 'filled', label: 'Filled' },
                      { id: 'outline', label: 'Outline' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateAnnotationRow(activeRow.id, { wedgeFill: opt.id })}
                        className={`px-1.5 py-0.5 rounded border text-[10.5px] ${
                          (activeRow.wedgeFill ?? 'filled') === opt.id
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                            : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-secondary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-[var(--fg-secondary)]">Split at parent breaks</span>
                  <input
                    type="checkbox"
                    checked={activeRow.respectParentSpans !== false}
                    onChange={(e) =>
                      updateAnnotationRow(activeRow.id, {
                        respectParentSpans: e.target.checked,
                      })
                    }
                    className="accent-[var(--accent)]"
                  />
                </label>
              </div>
            )}

            {!isDivider && (
              <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--fg-muted)]">Header Side</span>
                  <div className="flex gap-1">
                    {(['left', 'right'] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        onClick={() => updateAnnotationRow(activeRow.id, { rowLabelSide: side })}
                        className={`px-2 py-0.5 rounded border capitalize text-[10.5px] ${
                          curSide === side
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                            : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-secondary)]'
                        }`}
                      >
                        {side}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--fg-muted)]">Emphasis &amp; Size</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateAnnotationRow(activeRow.id, { bold: !activeRow.bold })}
                      className={`w-6 h-6 rounded font-bold border text-[10.5px] ${
                        activeRow.bold
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-muted)]'
                      }`}
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onClick={() => updateAnnotationRow(activeRow.id, { italic: !activeRow.italic })}
                      className={`w-6 h-6 rounded italic border text-[10.5px] ${
                        activeRow.italic
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-muted)]'
                      }`}
                    >
                      I
                    </button>
                    <input
                      type="number"
                      min={4}
                      max={24}
                      step={0.5}
                      value={activeRow.fontSizePt ?? ''}
                      placeholder={String(
                        isGroup || isWedge ? settings.groupLabelSizePt : settings.laneLabelSizePt
                      )}
                      onChange={(e) => {
                        const v = Number.parseFloat(e.target.value);
                        updateAnnotationRow(activeRow.id, {
                          fontSizePt: Number.isFinite(v) && v >= 3 && v <= 30 ? v : undefined,
                        });
                      }}
                      title="Override font size (pt)"
                      className="w-12 h-6 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 text-right tabular-nums text-[10.5px] text-[var(--fg)]"
                    />
                    <span className="text-[10px] text-[var(--fg-muted)]">pt</span>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
              <div className="flex items-center gap-1">
                {ROW_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => updateAnnotationRow(activeRow.id, { color: hex })}
                    className={`w-4 h-4 rounded-full border ${
                      (activeRow.color || '#000000') === hex
                        ? 'border-[var(--accent)] ring-1 ring-[var(--accent)] scale-110'
                        : 'border-slate-400'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  duplicateAnnotationRow(activeRow.id);
                  setStylePopover(null);
                }}
                className="px-2 py-0.5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg-secondary)] flex items-center gap-1 text-[10.5px]"
              >
                <Copy className="w-3 h-3" />
                Duplicate
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
