import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  Copy,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  RotateCw,
  Ruler,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  type ChannelColormap,
  type DualColorScheme,
  type ReferenceColor,
  formatChannelDisplayName,
} from '../types/project';
import { computeAutoLevels } from '../lib/imageRenderer';
import { resolveStripLaneMarks } from '../lib/laneDetection';
import {
  getDropdownOptions,
  getPreferredSecondaryForChannel,
  listAllLadderPresets,
  resolveLadderPreset,
} from '../lib/userPreferences';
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
  const updateStripAntibody = useProjectStore((s) => s.updateStripAntibody);
  const toggleStripDualChannel = useProjectStore((s) => s.toggleStripDualChannel);
  const updateStripDualLevels = useProjectStore((s) => s.updateStripDualLevels);
  const setStripDualScheme = useProjectStore((s) => s.setStripDualScheme);
  const updateStripCrop = useProjectStore((s) => s.updateStripCrop);
  const duplicateStrip = useProjectStore((s) => s.duplicateStrip);
  const updateMwMarker = useProjectStore((s) => s.updateMwMarker);
  const removeMwMarker = useProjectStore((s) => s.removeMwMarker);
  const lanes = useProjectStore((s) => s.lanes);
  const setLaneCount = useProjectStore((s) => s.setLaneCount);
  const setStripLaneMarks = useProjectStore((s) => s.setStripLaneMarks);
  const autoDetectStripLanes = useProjectStore((s) => s.autoDetectStripLanes);
  const distributeStripLanesEvenly = useProjectStore((s) => s.distributeStripLanesEvenly);
  const copyStripLanesToSameBlot = useProjectStore((s) => s.copyStripLanesToSameBlot);
  const userPreferences = useProjectStore((s) => s.userPreferences);
  const rememberDropdownOption = useProjectStore((s) => s.rememberDropdownOption);

  const [customKda, setCustomKda] = useState('50');
  const [abChannelTab, setAbChannelTab] = useState<'primary' | 'secondary'>('primary');
  const [showFineCrop, setShowFineCrop] = useState(false);
  const [laneMarksExpanded, setLaneMarksExpanded] = useState(false);
  const [mwPickerOpen, setMwPickerOpen] = useState(false);
  const [showAntibodyDetails, setShowAntibodyDetails] = useState(false);

  const strip = strips.find((s) => s.id === selectedStripId) ?? null;
  const blot = strip ? blots.find((b) => b.id === strip.blotId) ?? null : null;

  if (!strip || !blot) {
    return (
      <aside className="w-[340px] shrink-0 bg-[var(--bg-panel)] border-l border-[var(--border)] p-4 flex items-center justify-center">
        <p className="text-xs text-[var(--fg-muted)] text-center">
          Select or add a protein strip on the left to adjust channels, LUT levels, crop, MW markers, and antibody info.
        </p>
      </aside>
    );
  }

  const allChannels = Object.keys(blot.channels).sort();
  const hasDual = allChannels.length >= 2 && Boolean(strip.dualChannels);
  const sameBlotStripCount = strips.filter((s) => s.blotId === strip.blotId).length;
  const resolvedLanes = resolveStripLaneMarks(strip, lanes);
  const isLaneMarked = Boolean(strip.laneMarks && strip.laneMarks.length > 0);
  const avgLaneWidthPx =
    resolvedLanes.length > 0
      ? resolvedLanes.reduce((acc, m) => acc + m.widthPx, 0) / resolvedLanes.length
      : Math.round(strip.crop.width / Math.max(1, lanes.length) * 0.72);
  const ch = blot.channels[strip.channel] ?? Object.values(blot.channels)[0];
  const otherChannels = allChannels.filter((k) => k !== strip.channel);
  const refCh = strip.referenceChannel ? blot.channels[strip.referenceChannel] : undefined;
  const allLadderPresets = listAllLadderPresets(userPreferences.workflow.customLadders);
  const preset = resolveLadderPreset(activeMwPreset, userPreferences.workflow.customLadders);

  const isDualMode = strip.displayMode === 'dual' && Boolean(strip.dualChannels);
  const dc = strip.dualChannels;
  const is700On = isDualMode ? Boolean(dc?.show700) : strip.channel === (dc?.ch700Key ?? '700');
  const is800On = isDualMode ? Boolean(dc?.show800) : strip.channel === (dc?.ch800Key ?? '800');

  const activeAb = abChannelTab === 'secondary' && isDualMode
    ? strip.antibodySecondaryChannel ?? strip.antibody
    : strip.antibody;

  const activeChannelKey = isDualMode && dc
    ? abChannelTab === 'secondary'
      ? dc.ch800Key
      : dc.ch700Key
    : strip.channel;
  const secondaryPlaceholder = `e.g. ${getPreferredSecondaryForChannel(
    userPreferences.workflow,
    activeChannelKey
  )}`;
  const secondaryDilutionPlaceholder = `e.g. ${
    userPreferences.workflow.defaultSecondaryDilution || '1:20000'
  }`;
  const primaryIncubationPlaceholder = `e.g. ${
    userPreferences.workflow.defaultPrimaryIncubation || 'Overnight at 4°C'
  }`;

  const primaryHostOptions = getDropdownOptions(userPreferences, 'primaryHost');
  const primaryIncubationOptions = getDropdownOptions(userPreferences, 'primaryIncubation');
  const secondaryAbOptions = getDropdownOptions(userPreferences, 'secondaryAb', activeChannelKey);
  const secondaryDilutionOptions = getDropdownOptions(userPreferences, 'secondaryDilution');

  const updateActiveAb = (field: keyof typeof activeAb, value: string) => {
    updateStripAntibody(strip.id, { [field]: value }, abChannelTab === 'secondary' && isDualMode);
  };

  const abFieldsFilled = [
    activeAb.primaryVendor,
    activeAb.primaryCatalog,
    activeAb.primaryHost,
    activeAb.primaryDilution,
    activeAb.primaryIncubation,
    activeAb.secondaryAb,
    activeAb.secondaryDilution,
    isDualMode ? activeAb.target : '',
  ].filter((v) => v && v.trim().length > 0).length;
  const abFieldTotal = isDualMode ? 8 : 7;

  const isLaneSectionOpen = editorTool === 'lanes' || laneMarksExpanded;
  const isMwPickerOpen = editorTool === 'mw' || mwPickerOpen;
  const hasFlipOrRightAngle = strip.flipH || strip.flipV || Math.abs(strip.rotationDeg) >= 15;

  return (
    <aside className="w-[340px] shrink-0 bg-[var(--bg-panel)] border-l border-[var(--border)] overflow-y-auto p-3 space-y-3.5 text-xs">
      {/* ① LI-COR Channel Bar */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-secondary)] flex items-center gap-1.5">
            <span className="w-4 h-4 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] text-[9px] font-bold flex items-center justify-center">
              1
            </span>
            <span>Channels (Display LUT)</span>
          </h3>
        </div>

        {hasDual && dc ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => toggleStripDualChannel(strip.id, dc.ch700Key)}
                className={`py-1.5 rounded-md font-semibold text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                  is700On
                    ? 'bg-[var(--ch700-bg)] border-[var(--ch700-border)] text-[var(--ch700-fg)] shadow-xs'
                    : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full ${is700On ? 'bg-rose-500' : 'bg-slate-400/50'}`} />
                <span>{formatChannelDisplayName(dc.ch700Key)}</span>
              </button>
              <button
                onClick={() => toggleStripDualChannel(strip.id, dc.ch800Key)}
                className={`py-1.5 rounded-md font-semibold text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                  is800On
                    ? 'bg-[var(--ch800-bg)] border-[var(--ch800-border)] text-[var(--ch800-fg)] shadow-xs'
                    : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full ${is800On ? 'bg-emerald-500' : 'bg-slate-400/50'}`} />
                <span>{formatChannelDisplayName(dc.ch800Key)}</span>
              </button>
            </div>
            <div className="text-[10px] text-[var(--fg-muted)] text-center">
              {isDualMode
                ? 'Dual-channel merge active — toggle one off for single-channel view'
                : 'Click both channels to view dual-channel merge'}
            </div>

            {isDualMode && (
              <div className="flex items-center justify-between gap-2 bg-[var(--bg-card)] border border-[var(--border)] rounded px-2 py-1.5">
                <select
                  value={strip.dualColorScheme}
                  onChange={(e) => setStripDualScheme(strip.id, e.target.value as DualColorScheme)}
                  className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[11px] text-[var(--fg)]"
                >
                  <option value="magenta-green">Magenta / Green (Colorblind-safe)</option>
                  <option value="cyan-magenta">Magenta / Cyan (Colorblind-safe)</option>
                  <option value="red-green">Red / Green (not colorblind-safe)</option>
                </select>
                <label className="flex items-center gap-1 text-[10.5px] text-[var(--fg-secondary)] cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={strip.dualInvertBg}
                    onChange={(e) => updateStrip(strip.id, { dualInvertBg: e.target.checked })}
                    className="accent-[var(--accent)]"
                  />
                  <span>White Bg</span>
                </label>
              </div>
            )}
          </div>
        ) : (
          <div className="text-[11px] text-[var(--fg-secondary)] bg-[var(--bg-card)] border border-[var(--border)] rounded px-2.5 py-1.5">
            Single Channel: <strong>{strip.channel}</strong>
          </div>
        )}

        {!isDualMode && (
          <div className="flex items-center justify-between gap-2">
            <select
              value={strip.levels.colormap}
              onChange={(e) => updateStripLevels(strip.id, { colormap: e.target.value as ChannelColormap }, true)}
              className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-[11px] text-[var(--fg)] flex-1"
            >
              <option value="grayscale">Grayscale</option>
              <option value="red">Red (700 nm)</option>
              <option value="green">Green (800 nm)</option>
              <option value="cyan">Cyan</option>
              <option value="magenta">Magenta</option>
            </select>
            <label className="flex items-center gap-1 text-[10.5px] text-[var(--fg-secondary)] cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={strip.levels.invert}
                onChange={(e) => updateStripLevels(strip.id, { invert: e.target.checked }, true)}
                className="accent-[var(--accent)]"
              />
              <span>White Bg</span>
            </label>
          </div>
        )}

        {otherChannels.length > 0 && !isDualMode && (
          <button
            onClick={() => duplicateStrip(strip.id, otherChannels[0])}
            className="w-full py-1 px-2 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[10.5px] text-[var(--fg)] flex items-center justify-center gap-1.5"
          >
            <Copy className="w-3 h-3 text-[var(--accent-text)]" />
            <span>Duplicate crop & markers to {formatChannelDisplayName(otherChannels[0])}</span>
          </button>
        )}
      </section>

      {/* ② Display LUT */}
      <section className="space-y-2.5 pt-3 border-t border-[var(--border)]">
        <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-secondary)] flex items-center gap-1.5">
          <span className="w-4 h-4 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] text-[9px] font-bold flex items-center justify-center">
            2
          </span>
          <span>Display Levels (Min / Max / K)</span>
        </h3>

        {isDualMode && dc && blot.channels[dc.ch700Key] && blot.channels[dc.ch800Key] ? (
          <div className="space-y-2.5">
            <div className="bg-[var(--bg-card)] border border-[var(--ch700-border)] rounded-lg p-2">
              <HistogramControl
                key={`${strip.id}:${dc.ch700Key}`}
                title={`${dc.ch700Key} nm (${strip.dualColorScheme === 'red-green' ? 'Red' : 'Magenta'})`}
                accent="red"
                height={44}
                channel={blot.channels[dc.ch700Key]}
                levels={dc.levels700}
                crop={strip.crop}
                transform={{ rotationDeg: strip.rotationDeg, flipH: strip.flipH, flipV: strip.flipV }}
                onChange={(patch, recordUndo) => updateStripDualLevels(strip.id, '700', patch, recordUndo)}
              />
            </div>
            <div className="bg-[var(--bg-card)] border border-[var(--ch800-border)] rounded-lg p-2">
              <HistogramControl
                key={`${strip.id}:${dc.ch800Key}`}
                title={`${dc.ch800Key} nm (${strip.dualColorScheme === 'cyan-magenta' ? 'Cyan' : 'Green'})`}
                accent="green"
                height={44}
                channel={blot.channels[dc.ch800Key]}
                levels={dc.levels800}
                crop={strip.crop}
                transform={{ rotationDeg: strip.rotationDeg, flipH: strip.flipH, flipV: strip.flipV }}
                onChange={(patch, recordUndo) => updateStripDualLevels(strip.id, '800', patch, recordUndo)}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <HistogramControl
              key={`${strip.id}:${strip.channel}`}
              channel={ch}
              levels={strip.levels}
              crop={strip.crop}
              transform={{ rotationDeg: strip.rotationDeg, flipH: strip.flipH, flipV: strip.flipV }}
              accent={strip.channel === '700' ? 'red' : strip.channel === '800' ? 'green' : 'neutral'}
              onChange={(patch, recordUndo) => updateStripLevels(strip.id, patch, recordUndo)}
            />
            <div className="flex gap-1.5">
              <button onClick={() => updateStripLevels(strip.id, computeAutoLevels(ch), true)} className="flex-1 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[10.5px] text-[var(--fg)]">
                Auto Levels
              </button>
              {(() => {
                const imagerDefaults = ch.defaultLevels?.source === 'imager' ? ch.defaultLevels : undefined;
                if (!imagerDefaults) return null;
                const { min, max, gamma, invert } = imagerDefaults;
                const model = blot.acquisition?.instrumentModel;
                const title = imagerDefaults.linearGammaEnforced
                  ? model
                    ? `Reset to ${model} embedded min/max with linear γ = 1.0`
                    : 'Reset to imager-embedded min/max with linear γ = 1.0'
                  : model
                    ? `Reset to ${model} embedded display levels`
                    : 'Reset to imager-embedded display levels';
                return (
                  <button
                    onClick={() =>
                      updateStripLevels(strip.id, { min, max, gamma, invert, colormap: strip.levels.colormap }, true)
                    }
                    title={title}
                    className="flex-1 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[10.5px] text-[var(--fg)]"
                  >
                    Imager Default
                  </button>
                );
              })()}
            </div>
          </div>
        )}
      </section>

      {/* ③ Rotate, Crop & MW */}
      <section className="space-y-2 pt-3 border-t border-[var(--border)]">
        <div className="flex items-center justify-between">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-secondary)] flex items-center gap-1.5">
            <span className="w-4 h-4 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] text-[9px] font-bold flex items-center justify-center">
              3
            </span>
            <span>Rotate, Crop & MW Markers</span>
          </h3>
          <button
            onClick={() => setEditorTool(editorTool === 'horizon' ? 'crop' : 'horizon')}
            className={`text-[10px] px-2 py-0.5 rounded border flex items-center gap-1 ${
              editorTool === 'horizon'
                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--fg-secondary)] hover:text-[var(--fg)]'
            }`}
          >
            <Ruler className="w-2.5 h-2.5" /> Level
          </button>
        </div>

        <div className="flex items-center gap-2 text-[10.5px]">
          <span className="w-10 text-[var(--fg-muted)]">Angle</span>
          <input
            type="range"
            className="bwz-slider flex-1"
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
            className="w-14 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-right tabular-nums text-[var(--fg)]"
          />
        </div>

        <button
          type="button"
          onClick={() => setShowFineCrop((v) => !v)}
          className="w-full py-1 px-2 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10.5px] text-[var(--fg-secondary)] flex items-center justify-between"
        >
          <span className="flex items-center gap-1">
            {showFineCrop ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            90° Rotate, Flip &amp; Crop px
          </span>
          {hasFlipOrRightAngle && (
            <span className="text-[9.5px] px-1.5 rounded bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium">
              Modified
            </span>
          )}
        </button>

        {showFineCrop && (
          <div className="space-y-2 pt-0.5">
            <div className="grid grid-cols-4 gap-1">
              <button onClick={() => updateStrip(strip.id, { rotationDeg: strip.rotationDeg - 90 }, true)} className="py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10px] text-[var(--fg-secondary)] flex items-center justify-center gap-1">
                <RotateCcw className="w-3 h-3" /> 90°
              </button>
              <button onClick={() => updateStrip(strip.id, { rotationDeg: strip.rotationDeg + 90 }, true)} className="py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10px] text-[var(--fg-secondary)] flex items-center justify-center gap-1">
                <RotateCw className="w-3 h-3" /> 90°
              </button>
              <button onClick={() => updateStrip(strip.id, { flipH: !strip.flipH }, true)} className={`py-1 rounded border text-[10px] flex items-center justify-center gap-1 ${strip.flipH ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]' : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-secondary)]'}`}>
                <FlipHorizontal2 className="w-3 h-3" /> H
              </button>
              <button onClick={() => updateStrip(strip.id, { flipV: !strip.flipV }, true)} className={`py-1 rounded border text-[10px] flex items-center justify-center gap-1 ${strip.flipV ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]' : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-secondary)]'}`}>
                <FlipVertical2 className="w-3 h-3" /> V
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1 text-[10px]">
              {(['x', 'y', 'width', 'height'] as const).map((k) => (
                <label key={k} className="space-y-0.5">
                  <span className="text-[var(--fg-muted)] uppercase">{k === 'width' ? 'W' : k === 'height' ? 'H' : k}</span>
                  <input
                    type="number"
                    value={Math.round(strip.crop[k])}
                    onChange={(e) => {
                      const v = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(v)) {
                        updateStripCrop(strip.id, { ...strip.crop, [k]: Math.max(k === 'width' || k === 'height' ? 10 : 0, v) });
                      }
                    }}
                    className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[var(--fg)] tabular-nums"
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {!isDualMode && otherChannels.length > 0 && refCh && (
          <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded p-2 space-y-1.5">
            <label className="flex items-center justify-between text-[10.5px] cursor-pointer">
              <span className="text-[var(--fg-secondary)]">Peek {strip.referenceChannel ? formatChannelDisplayName(strip.referenceChannel) : ''} ladder overlay</span>
              <input
                type="checkbox"
                checked={strip.showReferenceOverlay}
                onChange={(e) => updateStrip(strip.id, { showReferenceOverlay: e.target.checked })}
                className="accent-[var(--accent)]"
              />
            </label>
            {strip.showReferenceOverlay && (
              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  {(['red', 'cyan', 'magenta', 'green'] as ReferenceColor[]).map((col) => (
                    <button
                      key={col}
                      onClick={() => updateStrip(strip.id, { referenceColor: col })}
                      className={`w-4 h-4 rounded-full border-2 ${strip.referenceColor === col ? 'border-[var(--fg)] scale-110' : 'border-transparent'}`}
                      style={{ backgroundColor: col === 'red' ? '#ef4444' : col === 'cyan' ? '#06b6d4' : col === 'magenta' ? '#d946ef' : '#22c55e' }}
                    />
                  ))}
                </div>
                <input
                  type="range"
                  className="bwz-slider flex-1"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={strip.referenceOpacity}
                  onChange={(e) => updateStrip(strip.id, { referenceOpacity: Number.parseFloat(e.target.value) })}
                />
              </div>
            )}
          </div>
        )}

        {/* Lane Marking & Alignment (auto-collapsed unless editing lanes or expanded) */}
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-2 space-y-2">
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => setLaneMarksExpanded((v) => !v)}
              className="flex items-center gap-1 text-[10.5px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg)] min-w-0"
            >
              {isLaneSectionOpen ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
              <Columns3 className="w-3 h-3 text-[var(--accent-text)] shrink-0" />
              <span className="truncate">Lane Marks</span>
            </button>
            <div className="flex items-center gap-1 shrink-0">
              <span
                className={`text-[9.5px] px-1.5 py-0.5 rounded font-medium ${
                  isLaneMarked
                    ? 'bg-[var(--success-bg)] text-[var(--success-fg)] border border-[var(--success-border)]'
                    : 'bg-[var(--bg-surface)] text-[var(--fg-muted)]'
                }`}
              >
                {isLaneMarked ? `${strip.laneMarks!.length} marked` : 'Auto'}
              </span>
              <button
                onClick={() => {
                  const next = editorTool === 'lanes' ? 'crop' : 'lanes';
                  setEditorTool(next);
                  if (next === 'lanes') setLaneMarksExpanded(true);
                }}
                className={`px-1.5 py-0.5 rounded border text-[9.5px] font-medium ${
                  editorTool === 'lanes'
                    ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {editorTool === 'lanes' ? 'Done' : 'Edit'}
              </button>
            </div>
          </div>

          {isLaneSectionOpen && (
            <>
              {/* Lane Count Stepper */}
              <div className="flex items-center justify-between gap-2 text-[10.5px] pt-1 border-t border-[var(--border)]">
                <span className="text-[var(--fg-muted)]">Lane Count</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setLaneCount(lanes.length - 1)}
                    disabled={lanes.length <= 1}
                    className="w-6 h-5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)] font-semibold disabled:opacity-35"
                    title="Remove last lane"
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
                    className="w-11 h-5 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 text-center text-[10.5px] font-semibold text-[var(--fg)] tabular-nums"
                  />
                  <button
                    onClick={() => setLaneCount(lanes.length + 1)}
                    disabled={lanes.length >= 40}
                    className="w-6 h-5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg)] font-semibold disabled:opacity-35"
                    title="Add lane"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1">
                <button
                  onClick={() => autoDetectStripLanes(strip.id, { detectCount: true })}
                  className="py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[9.5px] text-[var(--fg)] flex items-center justify-center gap-0.5"
                  title="Infer number of lanes and positions from raw band signal"
                >
                  <Sparkles className="w-2.5 h-2.5 text-[var(--accent-text)]" />
                  Auto
                </button>
                <button
                  onClick={() => autoDetectStripLanes(strip.id)}
                  className="py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[9.5px] text-[var(--fg)] flex items-center justify-center gap-0.5"
                  title={`Fit ${lanes.length} lanes onto raw signal (best when some lanes are blank/KO)`}
                >
                  Fit ({lanes.length})
                </button>
                <button
                  onClick={() => distributeStripLanesEvenly(strip.id)}
                  className="py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[9.5px] text-[var(--fg-secondary)]"
                >
                  Even
                </button>
              </div>

              <div className="flex items-center gap-2 text-[10px]">
                <span className="w-12 text-[var(--fg-muted)]">Width</span>
                <input
                  type="range"
                  className="bwz-slider flex-1"
                  min={4}
                  max={Math.max(20, Math.round((strip.crop.width / Math.max(1, lanes.length)) * 1.1))}
                  step={0.5}
                  value={Math.min(
                    Math.max(4, avgLaneWidthPx),
                    Math.max(20, Math.round((strip.crop.width / Math.max(1, lanes.length)) * 1.1))
                  )}
                  onChange={(e) => {
                    const w = Number.parseFloat(e.target.value);
                    setStripLaneMarks(
                      strip.id,
                      resolvedLanes.map((m) => ({ ...m, widthPx: w })),
                      { syncSameBlot: true, recordUndo: false }
                    );
                  }}
                />
                <span className="w-10 text-right tabular-nums text-[var(--fg)]">
                  {avgLaneWidthPx.toFixed(0)}px
                </span>
              </div>

              {sameBlotStripCount >= 2 && (
                <div className="space-y-1.5 pt-1 border-t border-[var(--border)]">
                  <label className="flex items-center justify-between text-[10px] text-[var(--fg-secondary)] cursor-pointer">
                    <span>Sync lanes across same scan</span>
                    <input
                      type="checkbox"
                      checked={strip.syncLanesAcrossBlot !== false}
                      onChange={(e) => updateStrip(strip.id, { syncLanesAcrossBlot: e.target.checked })}
                      className="accent-[var(--accent)]"
                    />
                  </label>
                  <button
                    onClick={() => copyStripLanesToSameBlot(strip.id)}
                    className="w-full py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10px] text-[var(--fg-secondary)] flex items-center justify-center gap-1"
                  >
                    <Copy className="w-2.5 h-2.5" />
                    Copy lanes to same scan ({sameBlotStripCount - 1} other)
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => setMwPickerOpen((v) => !v)}
              className="flex items-center gap-1 text-[10.5px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg)]"
            >
              {isMwPickerOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              MW Markers ({strip.mwMarkers.length})
            </button>
            <button
              onClick={() => {
                const next = editorTool === 'mw' ? 'crop' : 'mw';
                setEditorTool(next);
                if (next === 'mw') setMwPickerOpen(true);
              }}
              className={`text-[10px] px-2 py-0.5 rounded border ${
                editorTool === 'mw'
                  ? 'border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-fg)] font-semibold'
                  : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--fg-secondary)]'
              }`}
            >
              {editorTool === 'mw' ? 'Done picking' : 'Pick MW'}
            </button>
          </div>
          {isMwPickerOpen && (
            <div className="space-y-1.5">
              <select
                value={preset.id}
                onChange={(e) => setActiveMwPreset(e.target.value)}
                className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-[10.5px] text-[var(--fg)]"
              >
                {allLadderPresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.isCustom ? ' (Custom)' : ''}
                  </option>
                ))}
              </select>
              <div className="flex flex-wrap gap-1">
                {preset.kDas.map((kDa) => (
                  <button
                    key={kDa}
                    onClick={() => {
                      setActiveMwKda(kDa);
                      setEditorTool('mw');
                    }}
                    className={`text-[10px] px-1.5 py-0.5 rounded border tabular-nums ${
                      activeMwKda === kDa && editorTool === 'mw'
                        ? 'bg-amber-400 text-[#0B0E12] border-amber-500 font-semibold'
                        : 'bg-[var(--bg-card)] text-[var(--fg-secondary)] border-[var(--border)] hover:border-amber-500/60'
                    }`}
                  >
                    {kDa}
                  </button>
                ))}
                <input
                  type="number"
                  value={customKda}
                  onChange={(e) => setCustomKda(e.target.value)}
                  className="w-10 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-[10px] text-[var(--fg)] tabular-nums"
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
                  className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border)] text-[var(--warn-fg)]"
                >
                  Set
                </button>
              </div>
            </div>
          )}
          {strip.mwMarkers.length > 0 && (
            <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
              {strip.mwMarkers.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-1 bg-[var(--bg-card)] border border-[var(--border)] rounded px-2 py-0.5 text-[10.5px]">
                  <span className="font-semibold text-[var(--warn-fg)] tabular-nums w-12">{m.kDa} kDa</span>
                  <input
                    type="number"
                    step={0.5}
                    value={m.yPx}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      if (Number.isFinite(v)) updateMwMarker(strip.id, m.id, { yPx: v });
                    }}
                    className="w-14 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1 py-0.5 text-right text-[10px] text-[var(--fg)] tabular-nums"
                  />
                  <div className="flex items-center gap-0.5">
                    <button onClick={() => updateMwMarker(strip.id, m.id, { visible: !m.visible })} className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)]">
                      {m.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-45" />}
                    </button>
                    <button onClick={() => removeMwMarker(strip.id, m.id)} className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--danger-fg)]">
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ④ Inline Protein & Antibody */}
      <section className="space-y-2 pt-3 border-t border-[var(--border)]">
        <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-secondary)] flex items-center gap-1.5">
          <span className="w-4 h-4 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] text-[9px] font-bold flex items-center justify-center">
            4
          </span>
          <span>Protein & Antibody Info</span>
        </h3>

        <label className="space-y-0.5 block">
          <span className="text-[10px] text-[var(--fg-muted)]">Strip Display Label (on figure)</span>
          <input
            type="text"
            value={strip.name}
            onChange={(e) => {
              const val = e.target.value;
              updateStrip(strip.id, { name: val });
              if (!isDualMode) updateStripAntibody(strip.id, { target: val }, false);
            }}
            placeholder="e.g. β-Tubulin, pAMPK, OMA1"
            className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 focus:outline-none focus:border-[var(--accent)]"
          />
        </label>

        <button
          type="button"
          onClick={() => setShowAntibodyDetails((v) => !v)}
          className="w-full py-1 px-2 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[10.5px] text-[var(--fg-secondary)] flex items-center justify-between"
        >
          <span className="flex items-center gap-1">
            {showAntibodyDetails ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            Antibody Details
          </span>
          <span className="text-[9.5px] text-[var(--fg-muted)] tabular-nums">
            {abFieldsFilled}/{abFieldTotal} filled
          </span>
        </button>

        {showAntibodyDetails && (
          <div className="space-y-2 pt-0.5">
            {isDualMode && dc && (
              <div className="grid grid-cols-2 gap-1 bg-[var(--bg-panel-bar)] border border-[var(--border)] rounded p-0.5 text-[10.5px]">
                <button onClick={() => setAbChannelTab('primary')} className={`py-1 rounded font-medium ${abChannelTab === 'primary' ? 'bg-[var(--ch700-bg)] text-[var(--ch700-fg)]' : 'text-[var(--fg-muted)]'}`}>
                  {formatChannelDisplayName(dc.ch700Key)} Ab
                </button>
                <button onClick={() => setAbChannelTab('secondary')} className={`py-1 rounded font-medium ${abChannelTab === 'secondary' ? 'bg-[var(--ch800-bg)] text-[var(--ch800-fg)]' : 'text-[var(--fg-muted)]'}`}>
                  {formatChannelDisplayName(dc.ch800Key)} Ab
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
              {isDualMode && (
                <label className="col-span-2 space-y-0.5">
                  <span className="text-[10px] text-[var(--fg-muted)]">Target ({abChannelTab === 'secondary' ? (dc ? formatChannelDisplayName(dc.ch800Key) : '') : (dc ? formatChannelDisplayName(dc.ch700Key) : '')})</span>
                  <input type="text" value={activeAb.target} onChange={(e) => updateActiveAb('target', e.target.value)} placeholder="Protein target" className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60" />
                </label>
              )}
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--fg-muted)]">Vendor</span>
                <input type="text" value={activeAb.primaryVendor} onChange={(e) => updateActiveAb('primaryVendor', e.target.value)} placeholder="e.g. CST" className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60" />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--fg-muted)]">Catalog #</span>
                <input type="text" value={activeAb.primaryCatalog} onChange={(e) => updateActiveAb('primaryCatalog', e.target.value)} placeholder="e.g. #2535" className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60" />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--fg-muted)]">Host</span>
                <input
                  type="text"
                  list="bwz-primary-host"
                  value={activeAb.primaryHost}
                  onChange={(e) => updateActiveAb('primaryHost', e.target.value)}
                  onBlur={(e) => rememberDropdownOption('primaryHost', e.target.value)}
                  placeholder="e.g. Rabbit"
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--fg-muted)]">Dilution</span>
                <input type="text" value={activeAb.primaryDilution} onChange={(e) => updateActiveAb('primaryDilution', e.target.value)} placeholder="e.g. 1:1000" className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60" />
              </label>
              <label className="col-span-2 space-y-0.5">
                <span className="text-[10px] text-[var(--fg-muted)]">Incubation</span>
                <input
                  type="text"
                  list="bwz-primary-incubation"
                  value={activeAb.primaryIncubation}
                  onChange={(e) => updateActiveAb('primaryIncubation', e.target.value)}
                  onBlur={(e) => rememberDropdownOption('primaryIncubation', e.target.value)}
                  placeholder={primaryIncubationPlaceholder}
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--fg-muted)]">Secondary Ab</span>
                <input
                  type="text"
                  list="bwz-secondary-ab"
                  value={activeAb.secondaryAb}
                  onChange={(e) => updateActiveAb('secondaryAb', e.target.value)}
                  onBlur={(e) => rememberDropdownOption('secondaryAb', e.target.value)}
                  placeholder={secondaryPlaceholder}
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--fg-muted)]">Sec. Dilution</span>
                <input
                  type="text"
                  list="bwz-secondary-dilution"
                  value={activeAb.secondaryDilution}
                  onChange={(e) => updateActiveAb('secondaryDilution', e.target.value)}
                  onBlur={(e) => rememberDropdownOption('secondaryDilution', e.target.value)}
                  placeholder={secondaryDilutionPlaceholder}
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-1 text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                />
              </label>
            </div>
          </div>
        )}

        <datalist id="bwz-primary-host">
          {primaryHostOptions.map((v) => <option key={v} value={v} />)}
        </datalist>
        <datalist id="bwz-primary-incubation">
          {primaryIncubationOptions.map((v) => <option key={v} value={v} />)}
        </datalist>
        <datalist id="bwz-secondary-ab">
          {secondaryAbOptions.map((v) => <option key={v} value={v} />)}
        </datalist>
        <datalist id="bwz-secondary-dilution">
          {secondaryDilutionOptions.map((v) => <option key={v} value={v} />)}
        </datalist>
      </section>
    </aside>
  );
};
