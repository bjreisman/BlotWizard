import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  RotateCw,
  Ruler,
  Trash2,
} from 'lucide-react';
import { LADDER_PRESETS, type ReferenceColor } from '../types/project';
import { computeAutoLevels } from '../lib/imageRenderer';
import { useProjectStore } from '../store/useProjectStore';
import { HistogramControl } from './HistogramControl';

export const StripInspector: React.FC = () => {
  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const selectedStripId = useProjectStore((s) => s.selectedStripId);
  const activeMwPreset = useProjectStore((s) => s.activeMwPreset);
  const setActiveMwPreset = useProjectStore((s) => s.setActiveMwPreset);
  const activeMwKda = useProjectStore((s) => s.activeMwKda);
  const setActiveMwKda = useProjectStore((s) => s.setActiveMwKda);
  const editorTool = useProjectStore((s) => s.editorTool);
  const setEditorTool = useProjectStore((s) => s.setEditorTool);
  const updateStrip = useProjectStore((s) => s.updateStrip);
  const updateStripLevels = useProjectStore((s) => s.updateStripLevels);
  const updateStripCrop = useProjectStore((s) => s.updateStripCrop);
  const duplicateStrip = useProjectStore((s) => s.duplicateStrip);
  const updateMwMarker = useProjectStore((s) => s.updateMwMarker);
  const removeMwMarker = useProjectStore((s) => s.removeMwMarker);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);

  const [customKda, setCustomKda] = useState('50');

  const strip = strips.find((s) => s.id === selectedStripId) ?? null;
  const blot = strip ? blots.find((b) => b.id === strip.blotId) ?? null : null;

  if (!strip || !blot) {
    return (
      <aside className="w-80 shrink-0 bg-[#141720] border-l border-[#252B38] p-4 flex items-center justify-center">
        <p className="text-xs text-slate-500 text-center">
          Select or create a protein strip to adjust levels, rotation, crop, and MW markers.
        </p>
      </aside>
    );
  }

  const ch = blot.channels[strip.channel];
  const allChannels = Object.keys(blot.channels).sort();
  const otherChannels = allChannels.filter((k) => k !== strip.channel);
  const isLinear = Math.abs(strip.levels.gamma - 1) < 0.01;
  const preset = LADDER_PRESETS[activeMwPreset] ?? LADDER_PRESETS.biorad_dual;

  const refCh = strip.referenceChannel ? blot.channels[strip.referenceChannel] : undefined;

  return (
    <aside className="w-80 shrink-0 bg-[#141720] border-l border-[#252B38] overflow-y-auto p-3 space-y-4">
      {/* Strip Identity */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Strip Properties
          </h3>
          <button
            onClick={() => setActiveTab('notebook')}
            className="text-[10px] text-cyan-400 hover:text-cyan-300"
          >
            Edit antibody →
          </button>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={strip.name}
            onChange={(e) => updateStrip(strip.id, { name: e.target.value })}
            placeholder="Protein name (e.g. β-Tubulin)"
            className="flex-1 bg-[#0E1118] border border-[#2A3140] rounded-md px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
          />
          <select
            value={strip.channel}
            onChange={(e) => {
              const nextCh = e.target.value;
              const auto = computeAutoLevels(blot.channels[nextCh]);
              updateStrip(strip.id, { channel: nextCh, levels: auto }, true);
            }}
            className="bg-[#0E1118] border border-[#2A3140] rounded-md px-2 py-1.5 text-xs text-slate-200"
          >
            {allChannels.map((k) => (
              <option key={k} value={k}>
                {k === 'gray' ? 'Gray' : `${k} nm`}
              </option>
            ))}
          </select>
        </div>

        {otherChannels.length > 0 && (
          <button
            onClick={() => duplicateStrip(strip.id, otherChannels[0])}
            className="w-full py-1.5 px-2.5 rounded-md bg-[#1B2230] hover:bg-[#232C3F] border border-[#2D364A] text-[11px] text-slate-200 flex items-center justify-center gap-1.5 transition-colors"
          >
            <Copy className="w-3 h-3 text-emerald-400" />
            <span>Duplicate crop & markers to {otherChannels[0]} nm</span>
          </button>
        )}
      </section>

      {/* Cross-Channel MW Ladder Reference */}
      {otherChannels.length > 0 && refCh && (
        <section className="space-y-2 pt-3 border-t border-[#252B38]">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Ladder Reference Overlay
            </h3>
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
              <input
                type="checkbox"
                checked={strip.showReferenceOverlay}
                onChange={(e) => updateStrip(strip.id, { showReferenceOverlay: e.target.checked })}
                className="accent-cyan-400"
              />
              <span className={strip.showReferenceOverlay ? 'text-cyan-300 font-medium' : 'text-slate-400'}>
                {strip.referenceChannel} nm
              </span>
            </label>
          </div>

          {strip.showReferenceOverlay && (
            <div className="bg-[#0F131C] border border-[#252B38] rounded-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-400">Tint</span>
                <div className="flex gap-1">
                  {(['red', 'cyan', 'magenta', 'green'] as ReferenceColor[]).map((col) => (
                    <button
                      key={col}
                      onClick={() => updateStrip(strip.id, { referenceColor: col })}
                      className={`w-5 h-5 rounded-full border-2 ${
                        strip.referenceColor === col ? 'border-white scale-110' : 'border-transparent'
                      }`}
                      style={{
                        backgroundColor:
                          col === 'red' ? '#ef4444' : col === 'cyan' ? '#06b6d4' : col === 'magenta' ? '#d946ef' : '#22c55e',
                      }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-slate-400 w-12">Opacity</span>
                <input
                  type="range"
                  className="studio-slider flex-1"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={strip.referenceOpacity}
                  onChange={(e) => updateStrip(strip.id, { referenceOpacity: Number.parseFloat(e.target.value) })}
                />
                <span className="w-8 text-right tabular-nums text-slate-300">
                  {Math.round(strip.referenceOpacity * 100)}%
                </span>
              </div>
              {strip.referenceLevels && (
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="text-slate-400 w-12">Ref Max</span>
                  <input
                    type="range"
                    className="studio-slider flex-1"
                    min={refCh.min}
                    max={Math.max(refCh.min + 1, refCh.max)}
                    step={(refCh.max - refCh.min) / 300}
                    value={strip.referenceLevels.max}
                    onChange={(e) =>
                      updateStrip(strip.id, {
                        referenceLevels: {
                          ...strip.referenceLevels!,
                          max: Number.parseFloat(e.target.value),
                        },
                      })
                    }
                  />
                  <button
                    onClick={() =>
                      updateStrip(strip.id, {
                        referenceLevels: { ...computeAutoLevels(refCh), invert: false },
                      })
                    }
                    className="text-[10px] text-cyan-400 hover:text-cyan-300"
                  >
                    Auto
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Levels & Tone */}
      <section className="space-y-2.5 pt-3 border-t border-[#252B38]">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Levels & Tone
          </h3>
          {isLinear ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
              <CheckCircle2 className="w-2.5 h-2.5" />
              Linear
            </span>
          ) : (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center gap-1">
              <AlertTriangle className="w-2.5 h-2.5" />
              Non-linear γ
            </span>
          )}
        </div>

        <HistogramControl
          channel={ch}
          levels={strip.levels}
          onChange={(patch) => updateStripLevels(strip.id, patch)}
        />

        <div className="flex items-center justify-between gap-1.5">
          <button
            onClick={() => updateStripLevels(strip.id, computeAutoLevels(ch), true)}
            className="flex-1 py-1 rounded bg-[#1C2230] hover:bg-[#252D40] border border-[#2D364A] text-[11px] text-slate-200"
          >
            Auto Levels
          </button>
          {ch.defaultLevels && (
            <button
              onClick={() =>
                updateStripLevels(
                  strip.id,
                  { ...ch.defaultLevels!, colormap: strip.levels.colormap },
                  true
                )
              }
              className="flex-1 py-1 rounded bg-[#1C2230] hover:bg-[#252D40] border border-[#2D364A] text-[11px] text-slate-200"
              title="Reset to intensity range saved by LI-COR Image Studio"
            >
              LI-COR Default
            </button>
          )}
        </div>

        <label className="flex items-center justify-between text-[11px] text-slate-300 cursor-pointer">
          <span>Invert (black bands on white)</span>
          <input
            type="checkbox"
            checked={strip.levels.invert}
            onChange={(e) => updateStripLevels(strip.id, { invert: e.target.checked }, true)}
            className="accent-cyan-400"
          />
        </label>
      </section>

      {/* Geometry */}
      <section className="space-y-2 pt-3 border-t border-[#252B38]">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Geometry
          </h3>
          <button
            onClick={() => setEditorTool(editorTool === 'horizon' ? 'crop' : 'horizon')}
            className={`text-[10px] px-2 py-0.5 rounded border flex items-center gap-1 ${
              editorTool === 'horizon'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-[#2D364A] text-slate-300 hover:text-white'
            }`}
          >
            <Ruler className="w-2.5 h-2.5" />
            <span>Level</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <span className="w-10 text-slate-400">Angle</span>
          <input
            type="range"
            className="studio-slider flex-1"
            min={-15}
            max={15}
            step={0.1}
            value={Math.max(-15, Math.min(15, strip.rotationDeg))}
            onChange={(e) => updateStrip(strip.id, { rotationDeg: Number.parseFloat(e.target.value) })}
          />
          <input
            type="number"
            step={0.1}
            value={strip.rotationDeg}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              if (Number.isFinite(v)) updateStrip(strip.id, { rotationDeg: v });
            }}
            className="w-14 bg-[#0E1118] border border-[#2A3140] rounded px-1 py-0.5 text-right tabular-nums text-slate-200"
          />
        </div>

        <div className="grid grid-cols-4 gap-1">
          <button
            onClick={() => updateStrip(strip.id, { rotationDeg: strip.rotationDeg - 90 }, true)}
            className="py-1 rounded bg-[#1C2230] hover:bg-[#252D40] border border-[#2D364A] text-[10px] text-slate-300 flex items-center justify-center gap-1"
            title="Rotate -90°"
          >
            <RotateCcw className="w-3 h-3" /> 90°
          </button>
          <button
            onClick={() => updateStrip(strip.id, { rotationDeg: strip.rotationDeg + 90 }, true)}
            className="py-1 rounded bg-[#1C2230] hover:bg-[#252D40] border border-[#2D364A] text-[10px] text-slate-300 flex items-center justify-center gap-1"
            title="Rotate +90°"
          >
            <RotateCw className="w-3 h-3" /> 90°
          </button>
          <button
            onClick={() => updateStrip(strip.id, { flipH: !strip.flipH }, true)}
            className={`py-1 rounded border text-[10px] flex items-center justify-center gap-1 ${
              strip.flipH
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                : 'bg-[#1C2230] border-[#2D364A] text-slate-300 hover:bg-[#252D40]'
            }`}
            title="Flip horizontally"
          >
            <FlipHorizontal2 className="w-3 h-3" /> H
          </button>
          <button
            onClick={() => updateStrip(strip.id, { flipV: !strip.flipV }, true)}
            className={`py-1 rounded border text-[10px] flex items-center justify-center gap-1 ${
              strip.flipV
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                : 'bg-[#1C2230] border-[#2D364A] text-slate-300 hover:bg-[#252D40]'
            }`}
            title="Flip vertically"
          >
            <FlipVertical2 className="w-3 h-3" /> V
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 text-[10px]">
          {(['x', 'y', 'width', 'height'] as const).map((k) => (
            <label key={k} className="space-y-0.5">
              <span className="text-slate-500 uppercase">{k === 'width' ? 'W' : k === 'height' ? 'H' : k}</span>
              <input
                type="number"
                value={Math.round(strip.crop[k])}
                onChange={(e) => {
                  const v = Number.parseInt(e.target.value, 10);
                  if (Number.isFinite(v)) {
                    updateStripCrop(strip.id, { ...strip.crop, [k]: Math.max(k === 'width' || k === 'height' ? 10 : 0, v) });
                  }
                }}
                className="w-full bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-0.5 text-slate-200 tabular-nums"
              />
            </label>
          ))}
        </div>
      </section>

      {/* MW Markers */}
      <section className="space-y-2 pt-3 border-t border-[#252B38]">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            MW Markers ({strip.mwMarkers.length})
          </h3>
          <button
            onClick={() => setEditorTool(editorTool === 'mw' ? 'crop' : 'mw')}
            className={`text-[10px] px-2 py-0.5 rounded border ${
              editorTool === 'mw'
                ? 'border-amber-500/50 bg-amber-500/20 text-amber-300'
                : 'border-[#2D364A] text-slate-300 hover:text-white'
            }`}
          >
            {editorTool === 'mw' ? 'Done picking' : 'Click to place'}
          </button>
        </div>

        <select
          value={activeMwPreset}
          onChange={(e) => setActiveMwPreset(e.target.value)}
          className="w-full bg-[#0E1118] border border-[#2A3140] rounded px-2 py-1 text-[11px] text-slate-200"
        >
          {Object.entries(LADDER_PRESETS).map(([key, p]) => (
            <option key={key} value={key}>
              {p.name}
            </option>
          ))}
        </select>

        {/* Quick kDa selector chips */}
        <div className="flex flex-wrap gap-1">
          {preset.kDas.map((kDa) => (
            <button
              key={kDa}
              onClick={() => {
                setActiveMwKda(kDa);
                setEditorTool('mw');
              }}
              className={`text-[10px] px-1.5 py-0.5 rounded border tabular-nums transition-colors ${
                activeMwKda === kDa && editorTool === 'mw'
                  ? 'bg-amber-400 text-[#0B0E14] border-amber-300 font-semibold'
                  : 'bg-[#1A202D] text-slate-300 border-[#2B3447] hover:border-amber-500/50'
              }`}
            >
              {kDa}
            </button>
          ))}
          <div className="flex items-center gap-0.5">
            <input
              type="number"
              value={customKda}
              onChange={(e) => setCustomKda(e.target.value)}
              className="w-10 bg-[#0E1118] border border-[#2A3140] rounded px-1 py-0.5 text-[10px] text-slate-200 tabular-nums"
              placeholder="kDa"
            />
            <button
              onClick={() => {
                const v = Number.parseFloat(customKda);
                if (Number.isFinite(v) && v > 0) {
                  setActiveMwKda(v);
                  setEditorTool('mw');
                }
              }}
              className="text-[10px] px-1.5 py-0.5 rounded bg-[#1A202D] border border-[#2B3447] text-amber-300"
            >
              Set
            </button>
          </div>
        </div>

        {/* Placed marker list */}
        <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
          {strip.mwMarkers.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              Select a kDa value above and click its band on the blot.
            </p>
          ) : (
            strip.mwMarkers.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-1.5 bg-[#0F131C] border border-[#252B38] rounded px-2 py-1 text-[11px]"
              >
                <span className="font-semibold text-amber-300 tabular-nums w-12">{m.kDa} kDa</span>
                <input
                  type="number"
                  step={0.5}
                  value={m.yPx}
                  onChange={(e) => {
                    const v = Number.parseFloat(e.target.value);
                    if (Number.isFinite(v)) updateMwMarker(strip.id, m.id, { yPx: v });
                  }}
                  title="Y position in rotated blot pixels"
                  className="w-14 bg-[#161B26] border border-[#283041] rounded px-1 py-0.5 text-right text-[10px] text-slate-300 tabular-nums"
                />
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => updateMwMarker(strip.id, m.id, { visible: !m.visible })}
                    className="p-0.5 text-slate-400 hover:text-slate-100"
                    title={m.visible ? 'Hide in figure' : 'Show in figure'}
                  >
                    {m.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-slate-600" />}
                  </button>
                  <button
                    onClick={() => removeMwMarker(strip.id, m.id)}
                    className="p-0.5 text-slate-400 hover:text-rose-400"
                    title="Delete marker"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </aside>
  );
};
