import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Maximize2,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  computeFigureLayout,
  formatDimInUnit,
  ptToUnit,
  unitToPt,
} from '../lib/figureLayout';
import { renderStripFullBlotCanvas } from '../lib/imageRenderer';
import { useProjectStore } from '../store/useProjectStore';
import {
  type DisplayUnit,
  FIGURE_FONT_OPTIONS,
  type FigureFontFamily,
  getFigureFontCssStack,
} from '../types/project';

const LANE_COLORS = ['#000000', '#dc2626', '#2563eb', '#059669', '#7c3aed'];

export const FigureComposer: React.FC = () => {
  const excelInputRef = useRef<HTMLInputElement>(null);

  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const lanes = useProjectStore((s) => s.lanes);
  const groups = useProjectStore((s) => s.groups);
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
  const updateFigureSettings = useProjectStore((s) => s.updateFigureSettings);

  const [zoom, setZoom] = useState(1.25);
  const [leftTab, setLeftTab] = useState<'strips' | 'lanes' | 'groups'>('lanes');
  const [pasteBox, setPasteBox] = useState('');
  const [showAlignGuides, setShowAlignGuides] = useState(false);

  const layout = useMemo(
    () => computeFigureLayout(blots, strips, lanes, groups, settings),
    [blots, strips, lanes, groups, settings]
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

  const minEffectivePpi = layout.placedStrips.reduce(
    (m, ps) => Math.min(m, ps.effectivePpi),
    Infinity
  );
  const hasStrips = layout.placedStrips.length > 0 && Number.isFinite(minEffectivePpi);
  const allAt300Ppi = hasStrips && minEffectivePpi >= 299.5;
  const snapTo300PpiWidthPt = hasStrips
    ? Math.max(20, Math.min(600, Math.round(settings.stripWidthPt * (minEffectivePpi / 300) * 10) / 10))
    : settings.stripWidthPt;

  const alignedCount = layout.placedStrips.filter((ps) => ps.laneAlignment?.aligned).length;
  const maxResidualPt = layout.placedStrips.reduce(
    (m, ps) => Math.max(m, ps.laneAlignment?.maxResidualPt ?? 0),
    0
  );
  const distinctAlignedBlots = new Set(
    layout.placedStrips.filter((ps) => ps.laneAlignment?.aligned).map((ps) => ps.strip.blotId)
  ).size;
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
          <div className="grid grid-cols-3 p-2 gap-1 border-b border-[var(--border)] bg-[var(--bg-panel-bar)]">
            {([
              { id: 'strips', label: '① Strips' },
              { id: 'lanes', label: '② Lanes' },
              { id: 'groups', label: '③ Groups' },
            ] as const).map((t) => (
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
                          <span className="px-1.5 py-0.5 rounded bg-[var(--success-bg)] text-[var(--success-fg)] border border-[var(--success-border)] font-medium">
                            {al.isReference ? 'Lane Ref' : `Aligned (${al.maxResidualPt.toFixed(1)} pt)`}
                          </span>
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
                {/* Cross-Gel Lane Alignment Box */}
                <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-2.5 space-y-2 text-[11px]">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="font-medium text-[var(--fg)]">Align strips by marked lanes</span>
                    <input
                      type="checkbox"
                      checked={settings.alignStripsToLanes !== false}
                      onChange={(e) => updateFigureSettings({ alignStripsToLanes: e.target.checked })}
                      className="accent-[var(--accent)]"
                    />
                  </label>
                  {settings.alignStripsToLanes !== false && layout.placedStrips.length > 0 && (
                    <>
                      <div
                        className={`text-[10px] px-2 py-1 rounded border ${
                          alignedCount > 0
                            ? 'bg-[var(--success-bg)] text-[var(--success-fg)] border-[var(--success-border)]'
                            : 'bg-[var(--bg-surface)] text-[var(--fg-muted)] border-[var(--border)]'
                        }`}
                      >
                        {alignedCount > 0
                          ? `Aligned ${alignedCount}/${layout.placedStrips.length} strip${layout.placedStrips.length === 1 ? '' : 's'} across ${distinctAlignedBlots} gel${distinctAlignedBlots === 1 ? '' : 's'} · max Δ ${maxResidualPt.toFixed(1)} pt`
                          : 'No strips have marked lanes yet — using even spacing'}
                      </div>
                      <div className="space-y-1">
                        {layout.placedStrips.map((ps) => {
                          const al = ps.laneAlignment;
                          return (
                            <div key={ps.strip.id} className="flex items-center justify-between gap-1 text-[10px]">
                              <span className="truncate text-[var(--fg-secondary)]">{ps.strip.name}</span>
                              {al?.aligned ? (
                                <span className="px-1.5 py-0.5 rounded bg-[var(--success-bg)] text-[var(--success-fg)] shrink-0 font-medium">
                                  {al.isReference ? 'Ref' : 'Aligned'}
                                </span>
                              ) : (
                                <button
                                  onClick={() => jumpToMarkLanes(ps.strip.id)}
                                  className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-text)] hover:opacity-85 shrink-0 font-medium"
                                >
                                  Mark Lanes
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>

                {/* Lane Count Stepper */}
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

                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-[var(--fg-secondary)]">Or paste labels (tab, comma, or newline)</label>
                  <textarea rows={2} value={pasteBox} onChange={(e) => setPasteBox(e.target.value)} placeholder="Vehicle, Drug A - 1 μM, Drug B - 2.5 μM" className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-md p-2 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 resize-none focus:outline-none focus:border-[var(--accent)]" />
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
              </div>
            )}

            {leftTab === 'groups' && (
              <div className="space-y-3">
                <div className="flex gap-1.5">
                  <button onClick={() => addGroupBracket('top')} className="flex-1 py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]">+ Top Bracket</button>
                  <button onClick={() => addGroupBracket('bottom')} className="flex-1 py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]">+ Bottom Bracket</button>
                </div>

                {groups.length === 0 ? (
                  <p className="text-xs text-[var(--fg-muted)] text-center py-4">
                    Group brackets span multiple lanes — add manually or import via the plater-style Excel template.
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
              <label className="flex items-center gap-1.5 text-[11px] text-[var(--fg-secondary)] cursor-pointer">
                <input type="checkbox" checked={showClipOverflow} onChange={(e) => setShowClipOverflow(e.target.checked)} className="accent-[var(--accent)]" />
                <span>Show Clipping Overflow</span>
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-[var(--fg-secondary)] cursor-pointer">
                <input type="checkbox" checked={showAlignGuides} onChange={(e) => setShowAlignGuides(e.target.checked)} className="accent-[var(--accent)]" />
                <span>Lane Guides</span>
              </label>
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
                    {lane.text}
                  </text>
                ))}

                {layout.placedGroups.map((g) => (
                  <g key={g.id}>
                    {g.showLine && <line x1={g.lineX1} y1={g.lineY} x2={g.lineX2} y2={g.lineY} stroke={g.color} strokeWidth={Math.max(0.85, settings.borderWidthPt * 0.9)} />}
                    <text x={g.textX} y={g.textY} fontSize={settings.groupLabelSizePt} fontWeight={g.bold ? 700 : 400} fill={g.color} textAnchor="middle">
                      {g.label}
                    </text>
                  </g>
                ))}

                {layout.placedFooter.map((line, i) => (
                  <text key={i} x={line.x} y={line.y} fontSize={settings.fontSizePt} fill="#000000" textAnchor={line.align === 'center' ? 'middle' : 'start'}>
                    {line.text}
                  </text>
                ))}
              </svg>
            </div>
          </div>
        </main>

        {/* Right Panel */}
        <aside className="w-72 shrink-0 bg-[var(--bg-panel)] border-l border-[var(--border)] overflow-y-auto p-3 space-y-4 text-xs">
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                ④ Strip Geometry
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

            {[
              { label: 'Strip Width', key: 'stripWidthPt' as const, min: 20, max: 600, step: 1 },
              { label: 'Strip Gap', key: 'stripGapPt' as const, min: 0, max: 30, step: 0.5 },
              { label: 'Padding', key: 'paddingPt' as const, min: 6, max: 48, step: 1 },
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

            {/* Border width stays in points (journal standard for strokes) */}
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="w-[68px] text-[var(--fg-muted)] shrink-0">Border</span>
              <input
                type="range"
                className="bwz-slider flex-1 min-w-0"
                min={0}
                max={3}
                step={0.25}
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
                value={settings.borderWidthPt}
                onChange={(e) => {
                  const v = Number.parseFloat(e.target.value);
                  if (Number.isFinite(v) && v >= 0) {
                    updateFigureSettings({ borderWidthPt: Math.min(6, v) });
                  }
                }}
                className="w-14 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-right tabular-nums text-[var(--fg)] text-[10.5px]"
              />
              <span className="w-5 text-[10px] text-[var(--fg-muted)] shrink-0">pt</span>
            </div>

            {/* Live Effective Print Resolution (300 PPI) Indicator */}
            {hasStrips && (
              <div
                className={`rounded-lg border p-2 space-y-1.5 text-[10.5px] ${
                  allAt300Ppi
                    ? 'bg-[var(--success-bg)] border-[var(--success-border)] text-[var(--success-fg)]'
                    : 'bg-[var(--warn-bg)] border-[var(--warn-border)] text-[var(--warn-fg)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1 font-medium">
                  <span className="flex items-center gap-1">
                    {allAt300Ppi ? (
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                    )}
                    Effective Print PPI
                  </span>
                  <span className="tabular-nums font-bold">
                    {Math.round(minEffectivePpi)} PPI{!allAt300Ppi ? ' (<300)' : ''}
                  </span>
                </div>
                {layout.placedStrips.length > 1 && (
                  <div className="space-y-0.5 text-[9.5px] opacity-90 max-h-20 overflow-y-auto">
                    {layout.placedStrips.map((ps) => (
                      <div key={ps.strip.id} className="flex items-center justify-between gap-1">
                        <span className="truncate">{ps.strip.name}</span>
                        <span className="tabular-nums shrink-0">{Math.round(ps.effectivePpi)} PPI</span>
                      </div>
                    ))}
                  </div>
                )}
                {!allAt300Ppi && (
                  <button
                    onClick={() => updateFigureSettings({ stripWidthPt: snapTo300PpiWidthPt })}
                    className="w-full py-1 px-2 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--warn-border)] text-[var(--fg)] text-[10px] font-medium tabular-nums"
                  >
                    Snap to 300 PPI ({formatDimInUnit(snapTo300PpiWidthPt, unit)} {unit})
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">Typography</h3>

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

            <label className="flex items-center justify-between text-[11px] text-[var(--fg-secondary)] cursor-pointer">
              <span>Show "kDa" header</span>
              <input type="checkbox" checked={settings.showMwHeaderKda} onChange={(e) => updateFigureSettings({ showMwHeaderKda: e.target.checked })} className="accent-[var(--accent)]" />
            </label>
          </section>

          <section className="space-y-2 pt-3 border-t border-[var(--border)]">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">Footer / Caption</h3>
            <textarea rows={3} value={settings.footerText} onChange={(e) => updateFigureSettings({ footerText: e.target.value })} placeholder="Optional caption lines" className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-md p-2 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 resize-none focus:outline-none focus:border-[var(--accent)]" />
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
