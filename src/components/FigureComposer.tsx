import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Maximize2,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import { computeFigureLayout } from '../lib/figureLayout';
import { renderStripFullBlotCanvas } from '../lib/imageRenderer';
import { useProjectStore } from '../store/useProjectStore';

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

  const updateStrip = useProjectStore((s) => s.updateStrip);
  const moveStrip = useProjectStore((s) => s.moveStrip);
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
                {strips.map((s, idx) => (
                  <div key={s.id} className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-2 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <input type="text" value={s.name} onChange={(e) => updateStrip(s.id, { name: e.target.value })} className="flex-1 bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)]" />
                      <button onClick={() => moveStrip(s.id, -1)} disabled={idx === 0} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-25"><ArrowUp className="w-3 h-3" /></button>
                      <button onClick={() => moveStrip(s.id, 1)} disabled={idx === strips.length - 1} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-25"><ArrowDown className="w-3 h-3" /></button>
                      <button onClick={() => updateStrip(s.id, { visibleInFigure: !s.visibleInFigure })} className="p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]">
                        {s.visibleInFigure ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-45" />}
                      </button>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-[var(--fg-muted)]">
                      <span className="w-14">X offset</span>
                      <input type="range" className="studio-slider flex-1" min={-20} max={20} step={0.5} value={s.xOffsetPt} onChange={(e) => updateStrip(s.id, { xOffsetPt: Number.parseFloat(e.target.value) })} />
                      <span className="w-8 text-right tabular-nums">{s.xOffsetPt}pt</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {leftTab === 'lanes' && (
              <div className="space-y-3">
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
                Artboard: <strong className="text-[var(--fg)] tabular-nums">{layout.widthPt} × {layout.heightPt} pt</strong>
                <span className="opacity-70 ml-1.5">({(layout.widthPt / 72).toFixed(2)} × {(layout.heightPt / 72).toFixed(2)} in)</span>
              </span>
              <label className="flex items-center gap-1.5 text-[11px] text-[var(--fg-secondary)] cursor-pointer">
                <input type="checkbox" checked={showClipOverflow} onChange={(e) => setShowClipOverflow(e.target.checked)} className="accent-[var(--accent)]" />
                <span>Show Clipping Overflow</span>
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
                  fontFamily: '"Liberation Sans", "Helvetica Neue", Arial, sans-serif',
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
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">④ Strip Geometry</h3>
            {[
              { label: 'Strip Width', key: 'stripWidthPt' as const, min: 80, max: 600, step: 5, unit: 'pt' },
              { label: 'Strip Gap', key: 'stripGapPt' as const, min: 0, max: 30, step: 1, unit: 'pt' },
              { label: 'Border Width', key: 'borderWidthPt' as const, min: 0, max: 3, step: 0.25, unit: 'pt' },
              { label: 'Padding', key: 'paddingPt' as const, min: 6, max: 48, step: 2, unit: 'pt' },
            ].map((ctrl) => (
              <div key={ctrl.key} className="flex items-center gap-2 text-[11px]">
                <span className="w-20 text-[var(--fg-muted)]">{ctrl.label}</span>
                <input type="range" className="studio-slider flex-1" min={ctrl.min} max={ctrl.max} step={ctrl.step} value={settings[ctrl.key]} onChange={(e) => updateFigureSettings({ [ctrl.key]: Number.parseFloat(e.target.value) })} />
                <span className="w-10 text-right tabular-nums text-[var(--fg)]">{settings[ctrl.key]}{ctrl.unit}</span>
              </div>
            ))}
          </section>

          <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
            <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">Typography</h3>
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
              { label: 'Protein Size', key: 'proteinLabelSizePt' as const },
              { label: 'MW Size', key: 'mwLabelSizePt' as const },
              { label: 'Lane Size', key: 'laneLabelSizePt' as const },
              { label: 'Group Size', key: 'groupLabelSizePt' as const },
            ].map((ctrl) => (
              <div key={ctrl.key} className="flex items-center gap-2 text-[11px]">
                <span className="w-20 text-[var(--fg-muted)]">{ctrl.label}</span>
                <input type="range" className="studio-slider flex-1" min={6} max={18} step={0.5} value={settings[ctrl.key]} onChange={(e) => updateFigureSettings({ [ctrl.key]: Number.parseFloat(e.target.value) })} />
                <span className="w-10 text-right tabular-nums text-[var(--fg)]">{settings[ctrl.key]}pt</span>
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
