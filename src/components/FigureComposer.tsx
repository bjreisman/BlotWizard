import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Maximize2,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react';
import { computeFigureLayout } from '../lib/figureLayout';
import { renderRotatedBlotCanvas } from '../lib/imageRenderer';
import { useProjectStore } from '../store/useProjectStore';

const LANE_COLORS = ['#000000', '#dc2626', '#2563eb', '#059669', '#7c3aed'];

export const FigureComposer: React.FC = () => {
  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const lanes = useProjectStore((s) => s.lanes);
  const groups = useProjectStore((s) => s.groups);
  const settings = useProjectStore((s) => s.figureSettings);
  const showClipOverflow = useProjectStore((s) => s.showClipOverflow);
  const setShowClipOverflow = useProjectStore((s) => s.setShowClipOverflow);

  const updateStrip = useProjectStore((s) => s.updateStrip);
  const moveStrip = useProjectStore((s) => s.moveStrip);
  const setLanesFromText = useProjectStore((s) => s.setLanesFromText);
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

  // Build data URLs for each placed strip's full rotated blot (cached via renderRotatedBlotCanvas)
  const stripImages = useMemo(() => {
    const map = new Map<string, string>();
    for (const ps of layout.placedStrips) {
      const ch = ps.blot.channels[ps.strip.channel];
      const canvas = renderRotatedBlotCanvas(
        ch,
        ps.strip.levels,
        ps.strip.rotationDeg,
        ps.strip.flipH,
        ps.strip.flipV
      );
      map.set(ps.strip.id, canvas.toDataURL('image/png'));
    }
    return map;
  }, [layout.placedStrips]);

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Left Panel: Strips / Lanes / Groups */}
      <aside className="w-80 shrink-0 bg-[#141720] border-r border-[#252B38] flex flex-col overflow-hidden">
        <div className="grid grid-cols-3 p-2 gap-1 border-b border-[#252B38]">
          {(['strips', 'lanes', 'groups'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setLeftTab(t)}
              className={`py-1.5 rounded text-xs font-medium capitalize transition-colors ${
                leftTab === t
                  ? 'bg-[#202736] text-cyan-300 border border-[#2F3B52]'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {leftTab === 'strips' && (
            <div className="space-y-2">
              {strips.map((s, idx) => (
                <div
                  key={s.id}
                  className="bg-[#181C26] border border-[#252B38] rounded-lg p-2 space-y-1.5"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={s.name}
                      onChange={(e) => updateStrip(s.id, { name: e.target.value })}
                      className="flex-1 bg-[#0E1118] border border-[#2A3140] rounded px-2 py-1 text-xs text-slate-100"
                    />
                    <button
                      onClick={() => moveStrip(s.id, -1)}
                      disabled={idx === 0}
                      className="p-1 text-slate-400 hover:text-white disabled:opacity-25"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => moveStrip(s.id, 1)}
                      disabled={idx === strips.length - 1}
                      className="p-1 text-slate-400 hover:text-white disabled:opacity-25"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => updateStrip(s.id, { visibleInFigure: !s.visibleInFigure })}
                      className="p-1 text-slate-400 hover:text-white"
                    >
                      {s.visibleInFigure ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-slate-600" />}
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-slate-400">
                    <span className="w-14">X offset</span>
                    <input
                      type="range"
                      className="studio-slider flex-1"
                      min={-20}
                      max={20}
                      step={0.5}
                      value={s.xOffsetPt}
                      onChange={(e) => updateStrip(s.id, { xOffsetPt: Number.parseFloat(e.target.value) })}
                    />
                    <span className="w-8 text-right tabular-nums">{s.xOffsetPt}pt</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {leftTab === 'lanes' && (
            <div className="space-y-3">
              {/* Paste from Excel / Notebook */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-slate-300">
                  Paste labels (tab, comma, or newline)
                </label>
                <textarea
                  rows={2}
                  value={pasteBox}
                  onChange={(e) => setPasteBox(e.target.value)}
                  placeholder="Vehicle, EB2023 - 1 μM, BAY-3827 - 2.5 μM"
                  className="w-full bg-[#0E1118] border border-[#2A3140] rounded-md p-2 text-xs text-slate-200 resize-none focus:outline-none focus:border-cyan-500"
                />
                <div className="flex gap-1.5">
                  <button
                    onClick={() => {
                      if (pasteBox.trim()) {
                        setLanesFromText(pasteBox);
                        setPasteBox('');
                      }
                    }}
                    className="flex-1 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-[11px] text-cyan-200 font-medium"
                  >
                    Apply Pasted Labels
                  </button>
                  <button
                    onClick={() => addLane(false)}
                    className="px-2 py-1 rounded bg-[#1C2230] border border-[#2D364A] text-[11px] text-slate-200"
                  >
                    + Lane
                  </button>
                  <button
                    onClick={() => addLane(true)}
                    className="px-2 py-1 rounded bg-[#1C2230] border border-[#2D364A] text-[11px] text-slate-400"
                    title="Add blank spacer / ladder gap"
                  >
                    + Gap
                  </button>
                </div>
              </div>

              {/* Lane list */}
              <div className="space-y-1.5">
                {lanes.map((l, i) => (
                  <div
                    key={l.id}
                    className="bg-[#181C26] border border-[#252B38] rounded-md p-1.5 space-y-1"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-slate-500 w-4 text-right tabular-nums">
                        {i + 1}
                      </span>
                      <input
                        type="text"
                        disabled={l.isSpacer}
                        value={l.isSpacer ? '(spacer / ladder)' : l.label}
                        onChange={(e) => updateLane(l.id, { label: e.target.value })}
                        className="flex-1 min-w-0 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-0.5 text-xs text-slate-100 disabled:text-slate-500 disabled:italic"
                      />
                      <button
                        onClick={() => updateLane(l.id, { bold: !l.bold })}
                        className={`w-5 h-5 rounded text-[10px] font-bold border ${
                          l.bold
                            ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                            : 'border-[#2D364A] text-slate-400'
                        }`}
                        title="Bold"
                      >
                        B
                      </button>
                      <button
                        onClick={() => updateLane(l.id, { italic: !l.italic })}
                        className={`w-5 h-5 rounded text-[10px] italic border ${
                          l.italic
                            ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                            : 'border-[#2D364A] text-slate-400'
                        }`}
                        title="Italic"
                      >
                        I
                      </button>
                      <button
                        onClick={() => removeLane(l.id)}
                        className="p-0.5 text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between pl-5 pr-1">
                      <label className="flex items-center gap-1 text-[10px] text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={l.isSpacer}
                          onChange={(e) => updateLane(l.id, { isSpacer: e.target.checked })}
                          className="accent-cyan-400"
                        />
                        <span>Spacer</span>
                      </label>
                      {!l.isSpacer && (
                        <div className="flex items-center gap-1">
                          {LANE_COLORS.map((hex) => (
                            <button
                              key={hex}
                              onClick={() => updateLane(l.id, { color: hex })}
                              className={`w-3 h-3 rounded-full border ${
                                l.color === hex ? 'border-white scale-125' : 'border-slate-600'
                              }`}
                              style={{ backgroundColor: hex }}
                            />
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
                <button
                  onClick={() => addGroupBracket('top')}
                  className="flex-1 py-1.5 rounded bg-[#1C2230] hover:bg-[#252D40] border border-[#2D364A] text-xs text-slate-200"
                >
                  + Top Bracket
                </button>
                <button
                  onClick={() => addGroupBracket('bottom')}
                  className="flex-1 py-1.5 rounded bg-[#1C2230] hover:bg-[#252D40] border border-[#2D364A] text-xs text-slate-200"
                >
                  + Bottom Bracket
                </button>
              </div>

              {groups.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-4">
                  Group brackets span multiple lanes (e.g. AAVS1, OMA1_gAC, MOLM14, MV-411).
                </p>
              ) : (
                groups.map((g) => (
                  <div
                    key={g.id}
                    className="bg-[#181C26] border border-[#252B38] rounded-lg p-2.5 space-y-2 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={g.label}
                        onChange={(e) => updateGroupBracket(g.id, { label: e.target.value })}
                        className="flex-1 bg-[#0E1118] border border-[#2A3140] rounded px-2 py-1 text-xs text-slate-100"
                      />
                      <select
                        value={g.position}
                        onChange={(e) =>
                          updateGroupBracket(g.id, { position: e.target.value as 'top' | 'bottom' })
                        }
                        className="bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-1 text-[10px] text-slate-300"
                      >
                        <option value="top">Top</option>
                        <option value="bottom">Bottom</option>
                      </select>
                      <button
                        onClick={() => removeGroupBracket(g.id)}
                        className="p-1 text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-500">From lane</span>
                        <input
                          type="number"
                          min={1}
                          max={lanes.length}
                          value={g.startLaneIdx + 1}
                          onChange={(e) =>
                            updateGroupBracket(g.id, {
                              startLaneIdx: Math.max(0, Number.parseInt(e.target.value, 10) - 1 || 0),
                            })
                          }
                          className="w-full bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-0.5 text-slate-200 tabular-nums"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-500">To lane</span>
                        <input
                          type="number"
                          min={1}
                          max={lanes.length}
                          value={g.endLaneIdx + 1}
                          onChange={(e) =>
                            updateGroupBracket(g.id, {
                              endLaneIdx: Math.min(lanes.length - 1, Math.max(0, Number.parseInt(e.target.value, 10) - 1 || 0)),
                            })
                          }
                          className="w-full bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-0.5 text-slate-200 tabular-nums"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-slate-500">Row tier</span>
                        <input
                          type="number"
                          min={0}
                          max={3}
                          value={g.tier}
                          onChange={(e) =>
                            updateGroupBracket(g.id, { tier: Math.max(0, Number.parseInt(e.target.value, 10) || 0) })
                          }
                          className="w-full bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-0.5 text-slate-200 tabular-nums"
                        />
                      </label>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Center Artboard */}
      <main className="flex-1 bg-[#1B1F29] flex flex-col min-w-0 overflow-hidden">
        <div className="h-10 shrink-0 bg-[#11141D] border-b border-[#252B38] px-3 flex items-center justify-between text-xs">
          <div className="flex items-center gap-3">
            <span className="text-slate-400">
              Artboard: <strong className="text-slate-200 tabular-nums">{layout.widthPt} × {layout.heightPt} pt</strong>
              <span className="text-slate-500 ml-1.5">
                ({(layout.widthPt / 72).toFixed(2)} × {(layout.heightPt / 72).toFixed(2)} in)
              </span>
            </span>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={showClipOverflow}
                onChange={(e) => setShowClipOverflow(e.target.checked)}
                className="accent-cyan-400"
              />
              <span>Show Clipping Overflow</span>
            </label>
          </div>
          <div className="flex items-center gap-1.5">
            <button onClick={() => setZoom((z) => Math.max(0.5, z * 0.85))} className="p-1 text-slate-400 hover:text-white">
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-11 text-center text-[11px] tabular-nums text-slate-300">
              {Math.round(zoom * 100)}%
            </span>
            <button onClick={() => setZoom((z) => Math.min(4, z * 1.18))} className="p-1 text-slate-400 hover:text-white">
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button onClick={() => setZoom(1.25)} title="Reset zoom" className="p-1 text-slate-400 hover:text-white">
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto flex items-center justify-center p-10">
          <div
            className="shadow-2xl shadow-black/50 transition-all"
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

              {/* Strips with clipping masks */}
              {layout.placedStrips.map((ps) => {
                const href = stripImages.get(ps.strip.id);
                if (!href) return null;
                return (
                  <g key={ps.strip.id}>
                    {showClipOverflow && (
                      <image
                        href={href}
                        x={ps.imgX}
                        y={ps.imgY}
                        width={ps.imgWidth}
                        height={ps.imgHeight}
                        opacity={0.18}
                        preserveAspectRatio="none"
                      />
                    )}
                    <g clipPath={`url(#clip-${ps.strip.id})`}>
                      <image
                        href={href}
                        x={ps.imgX}
                        y={ps.imgY}
                        width={ps.imgWidth}
                        height={ps.imgHeight}
                        preserveAspectRatio="none"
                      />
                    </g>
                    {settings.showStripBorders && settings.borderWidthPt > 0 && (
                      <rect
                        x={ps.x}
                        y={ps.y}
                        width={ps.width}
                        height={ps.height}
                        fill="none"
                        stroke={showClipOverflow ? '#06b6d4' : settings.borderColor}
                        strokeWidth={settings.borderWidthPt}
                      />
                    )}
                    <text
                      x={ps.proteinLabelX}
                      y={ps.proteinLabelY}
                      fontSize={settings.proteinLabelSizePt}
                      fill="#000000"
                      dominantBaseline="middle"
                      textAnchor={ps.proteinLabelAnchor}
                    >
                      {ps.strip.name}
                    </text>
                    {ps.mwMarkers.map((m) => (
                      <g key={m.id}>
                        <line
                          x1={m.tickStartX}
                          y1={m.y}
                          x2={m.tickEndX}
                          y2={m.y}
                          stroke={settings.borderColor}
                          strokeWidth={Math.max(0.75, settings.borderWidthPt * 0.85)}
                        />
                        <text
                          x={m.textX}
                          y={m.textY}
                          fontSize={settings.mwLabelSizePt}
                          fill="#000000"
                          dominantBaseline="middle"
                          textAnchor={m.anchor}
                        >
                          {m.label}
                        </text>
                      </g>
                    ))}
                  </g>
                );
              })}

              {/* kDa header */}
              {layout.mwHeader && (
                <text
                  x={layout.mwHeader.x}
                  y={layout.mwHeader.y}
                  fontSize={settings.mwLabelSizePt}
                  fill="#000000"
                  textAnchor={layout.mwHeader.anchor}
                >
                  {layout.mwHeader.text}
                </text>
              )}

              {/* Lane labels */}
              {layout.placedLanes.map((lane) => (
                <text
                  key={lane.id}
                  transform={`translate(${lane.x}, ${lane.y}) rotate(${lane.angleDeg})`}
                  fontSize={settings.laneLabelSizePt}
                  fontWeight={lane.bold ? 700 : 400}
                  fontStyle={lane.italic ? 'italic' : 'normal'}
                  fill={lane.color}
                  textAnchor={lane.anchor}
                >
                  {lane.text}
                </text>
              ))}

              {/* Group brackets */}
              {layout.placedGroups.map((g) => (
                <g key={g.id}>
                  {g.showLine && (
                    <line
                      x1={g.lineX1}
                      y1={g.lineY}
                      x2={g.lineX2}
                      y2={g.lineY}
                      stroke={g.color}
                      strokeWidth={Math.max(0.85, settings.borderWidthPt * 0.9)}
                    />
                  )}
                  <text
                    x={g.textX}
                    y={g.textY}
                    fontSize={settings.groupLabelSizePt}
                    fontWeight={g.bold ? 700 : 400}
                    fill={g.color}
                    textAnchor="middle"
                  >
                    {g.label}
                  </text>
                </g>
              ))}

              {/* Footer */}
              {layout.placedFooter.map((line, i) => (
                <text
                  key={i}
                  x={line.x}
                  y={line.y}
                  fontSize={settings.fontSizePt}
                  fill="#000000"
                  textAnchor={line.align === 'center' ? 'middle' : 'start'}
                >
                  {line.text}
                </text>
              ))}
            </svg>
          </div>
        </div>
      </main>

      {/* Right Panel: Typography & Layout */}
      <aside className="w-72 shrink-0 bg-[#141720] border-l border-[#252B38] overflow-y-auto p-3 space-y-4 text-xs">
        <section className="space-y-2.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Strip Geometry
          </h3>
          {[
            { label: 'Strip Width', key: 'stripWidthPt' as const, min: 80, max: 600, step: 5, unit: 'pt' },
            { label: 'Strip Gap', key: 'stripGapPt' as const, min: 0, max: 30, step: 1, unit: 'pt' },
            { label: 'Border Width', key: 'borderWidthPt' as const, min: 0, max: 3, step: 0.25, unit: 'pt' },
            { label: 'Padding', key: 'paddingPt' as const, min: 6, max: 48, step: 2, unit: 'pt' },
          ].map((ctrl) => (
            <div key={ctrl.key} className="flex items-center gap-2 text-[11px]">
              <span className="w-20 text-slate-400">{ctrl.label}</span>
              <input
                type="range"
                className="studio-slider flex-1"
                min={ctrl.min}
                max={ctrl.max}
                step={ctrl.step}
                value={settings[ctrl.key]}
                onChange={(e) => updateFigureSettings({ [ctrl.key]: Number.parseFloat(e.target.value) })}
              />
              <span className="w-10 text-right tabular-nums text-slate-200">
                {settings[ctrl.key]}{ctrl.unit}
              </span>
            </div>
          ))}
        </section>

        <section className="space-y-2.5 pt-3 border-t border-[#252B38]">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Typography
          </h3>
          <div className="space-y-1">
            <span className="text-[11px] text-slate-400">Lane Label Angle</span>
            <div className="grid grid-cols-4 gap-1">
              {[0, -45, -60, -90].map((deg) => (
                <button
                  key={deg}
                  onClick={() => updateFigureSettings({ laneLabelAngleDeg: deg })}
                  className={`py-1 rounded text-[11px] border ${
                    settings.laneLabelAngleDeg === deg
                      ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                      : 'bg-[#1C2230] border-[#2D364A] text-slate-300'
                  }`}
                >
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
              <span className="w-20 text-slate-400">{ctrl.label}</span>
              <input
                type="range"
                className="studio-slider flex-1"
                min={6}
                max={18}
                step={0.5}
                value={settings[ctrl.key]}
                onChange={(e) => updateFigureSettings({ [ctrl.key]: Number.parseFloat(e.target.value) })}
              />
              <span className="w-10 text-right tabular-nums text-slate-200">
                {settings[ctrl.key]}pt
              </span>
            </div>
          ))}

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <label className="space-y-1">
              <span className="text-slate-400">Protein Side</span>
              <select
                value={settings.proteinLabelSide}
                onChange={(e) =>
                  updateFigureSettings({ proteinLabelSide: e.target.value as 'left' | 'right' })
                }
                className="w-full bg-[#0E1118] border border-[#2A3140] rounded px-2 py-1 text-slate-200"
              >
                <option value="right">Right</option>
                <option value="left">Left</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">MW Side</span>
              <select
                value={settings.mwSide}
                onChange={(e) =>
                  updateFigureSettings({ mwSide: e.target.value as 'left' | 'right' })
                }
                className="w-full bg-[#0E1118] border border-[#2A3140] rounded px-2 py-1 text-slate-200"
              >
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </label>
          </div>

          <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer">
            <span>Show "kDa" header</span>
            <input
              type="checkbox"
              checked={settings.showMwHeaderKda}
              onChange={(e) => updateFigureSettings({ showMwHeaderKda: e.target.checked })}
              className="accent-cyan-400"
            />
          </label>
        </section>

        <section className="space-y-2 pt-3 border-t border-[#252B38]">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Footer / Caption
          </h3>
          <textarea
            rows={3}
            value={settings.footerText}
            onChange={(e) => updateFigureSettings({ footerText: e.target.value })}
            placeholder={'MOLM-14\n30 min'}
            className="w-full bg-[#0E1118] border border-[#2A3140] rounded-md p-2 text-xs text-slate-100 resize-none focus:outline-none focus:border-cyan-500"
          />
          <div className="flex gap-1">
            {(['left', 'center'] as const).map((al) => (
              <button
                key={al}
                onClick={() => updateFigureSettings({ footerAlign: al })}
                className={`flex-1 py-1 rounded text-[11px] capitalize border ${
                  settings.footerAlign === al
                    ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                    : 'bg-[#1C2230] border-[#2D364A] text-slate-300'
                }`}
              >
                Align {al}
              </button>
            ))}
          </div>
        </section>
      </aside>
    </div>
  );
};
