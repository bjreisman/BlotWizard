import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FlaskConical,
  LayoutPanelTop,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { triggerDownload } from '../lib/rasterExporter';
import {
  type DropdownOptionField,
  applyFigureStyleDefaults,
  listAllLadderPresets,
  parseLadderKdaList,
  serializeUserPreferences,
} from '../lib/userPreferences';
import { useProjectStore } from '../store/useProjectStore';
import {
  type DisplayUnit,
  FIGURE_FONT_OPTIONS,
  type FigureFontFamily,
  type MwUnitMode,
  type TargetOutputDpi,
  createDefaultFigureSettings,
  getFigureFontCssStack,
  resolveMwUnitMode,
} from '../types/project';

type PrefTab = 'figure' | 'workflow';

const SIZE_PRESETS = [
  { label: '6pt', p: 6.5, mw: 5.5, lane: 5.5, grp: 6, foot: 6 },
  { label: '8pt', p: 8.5, mw: 7.5, lane: 7.5, grp: 8, foot: 7.5 },
  { label: '10pt', p: 11, mw: 9.5, lane: 9.5, grp: 10, foot: 10 },
  { label: '12pt', p: 13.5, mw: 11.5, lane: 11.5, grp: 12, foot: 11.5 },
];

const CUSTOM_OPTION_LABELS: { field: DropdownOptionField; label: string }[] = [
  { field: 'secondaryAb', label: 'Secondary Ab' },
  { field: 'secondaryDilution', label: 'Sec. Dilution' },
  { field: 'transferConditions', label: 'Transfer Set-up' },
  { field: 'gelType', label: 'Gel Type' },
  { field: 'membrane', label: 'Membrane' },
  { field: 'blockingBuffer', label: 'Blocking Buffer' },
  { field: 'lysisBuffer', label: 'Lysis Buffer' },
  { field: 'primaryIncubation', label: 'Primary Incubation' },
  { field: 'primaryHost', label: 'Primary Host' },
];

export const PreferencesModal: React.FC = () => {
  const importInputRef = useRef<HTMLInputElement>(null);

  const open = useProjectStore((s) => s.preferencesModalOpen);
  const setOpen = useProjectStore((s) => s.setPreferencesModalOpen);
  const prefs = useProjectStore((s) => s.userPreferences);
  const saveCurrentFigureAsDefault = useProjectStore((s) => s.saveCurrentFigureAsDefault);
  const updateFigureStyleDefaults = useProjectStore((s) => s.updateFigureStyleDefaults);
  const applySavedFigureStyleDefaults = useProjectStore((s) => s.applySavedFigureStyleDefaults);
  const updateWorkflowDefaults = useProjectStore((s) => s.updateWorkflowDefaults);
  const addCustomLadder = useProjectStore((s) => s.addCustomLadder);
  const removeCustomLadder = useProjectStore((s) => s.removeCustomLadder);
  const removeCustomDropdownOption = useProjectStore((s) => s.removeCustomDropdownOption);
  const importUserPreferencesJson = useProjectStore((s) => s.importUserPreferencesJson);
  const resetUserPreferences = useProjectStore((s) => s.resetUserPreferences);
  const showToast = useProjectStore((s) => s.showToast);

  const [tab, setTab] = useState<PrefTab>('figure');
  const [newLadderName, setNewLadderName] = useState('');
  const [newLadderKdas, setNewLadderKdas] = useState('');
  const [ladderError, setLadderError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setImportError(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, setOpen]);

  if (!open) return null;

  const effectiveFigure = applyFigureStyleDefaults(createDefaultFigureSettings(), prefs.figureStyle);
  const wf = prefs.workflow;
  const allLadders = listAllLadderPresets(wf.customLadders);
  const totalRememberedOptions = CUSTOM_OPTION_LABELS.reduce(
    (sum, item) => sum + wf.customOptions[item.field].length,
    0
  );

  const handleExportPreferences = () => {
    const json = serializeUserPreferences(prefs);
    const blob = new Blob([json], { type: 'application/json' });
    triggerDownload(blob, 'blotwizard-preferences.json', 'application/json');
    showToast('Exported blotwizard-preferences.json');
  };

  const handleImportPreferencesFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = importUserPreferencesJson(text);
      if (!res.ok) {
        setImportError(res.error ?? 'Could not import preferences file.');
      } else {
        setImportError(null);
      }
    } catch (err) {
      setImportError(
        `Could not read file: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleAddLadder = () => {
    const name = newLadderName.trim();
    const kDas = parseLadderKdaList(newLadderKdas);
    if (!name) {
      setLadderError('Enter a ladder name.');
      return;
    }
    if (kDas.length === 0) {
      setLadderError('Enter at least one positive kDa value (e.g. 250, 150, 100, 75, 50, 37, 25).');
      return;
    }
    addCustomLadder(name, kDas, true);
    setNewLadderName('');
    setNewLadderKdas('');
    setLadderError(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="preferences-modal-title"
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="preferences-modal-title"
                className="text-sm font-semibold tracking-tight text-[var(--fg)]"
              >
                Saved Defaults &amp; Preferences
              </h2>
              <p className="text-[11px] text-[var(--fg-muted)]">
                Persisted locally for new sessions and dropdowns · Saved projects keep their own settings
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close Preferences dialog"
            className="p-1 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 pb-2 bg-[var(--bg-panel)] border-b border-[var(--border)] flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab('figure')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition-colors ${
              tab === 'figure'
                ? 'bg-[var(--bg-card)] text-[var(--fg)] border-[var(--border-strong)] shadow-xs'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)] border-transparent'
            }`}
          >
            <LayoutPanelTop className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            <span>Figure Style</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('workflow')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition-colors ${
              tab === 'workflow'
                ? 'bg-[var(--bg-card)] text-[var(--fg)] border-[var(--border-strong)] shadow-xs'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)] border-transparent'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            <span>Lab Workflow &amp; Dropdowns</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {tab === 'figure' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2">
                <span className="text-[11px] text-[var(--fg-secondary)]">
                  These defaults initialize new figures. Use the buttons to sync with your current figure.
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={saveCurrentFigureAsDefault}
                    className="px-2.5 py-1 rounded text-[11px] font-medium bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--fg)] flex items-center gap-1"
                  >
                    <Save className="w-3 h-3 text-[var(--accent-text)]" />
                    <span>Capture Current Figure</span>
                  </button>
                  <button
                    type="button"
                    onClick={applySavedFigureStyleDefaults}
                    className="px-2.5 py-1 rounded text-[11px] font-medium bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[var(--accent-text)] flex items-center gap-1"
                  >
                    <Check className="w-3 h-3" />
                    <span>Apply to Current</span>
                  </button>
                </div>
              </div>

              {/* Typography */}
              <div className="space-y-2.5">
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                  Typography
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Default Font Family</span>
                    <select
                      value={effectiveFigure.fontFamily ?? 'liberation-sans'}
                      onChange={(e) =>
                        updateFigureStyleDefaults({ fontFamily: e.target.value as FigureFontFamily })
                      }
                      style={{ fontFamily: getFigureFontCssStack(effectiveFigure.fontFamily) }}
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1.5 text-xs text-[var(--fg)]"
                    >
                      {FIGURE_FONT_OPTIONS.map((f) => (
                        <option key={f.id} value={f.id} style={{ fontFamily: f.cssStack }}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="space-y-1">
                    <span className="text-[11px] text-[var(--fg-muted)] block">Quick Font Size Preset</span>
                    <div className="grid grid-cols-4 gap-1">
                      {SIZE_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            updateFigureStyleDefaults({
                              proteinLabelSizePt: preset.p,
                              mwLabelSizePt: preset.mw,
                              laneLabelSizePt: preset.lane,
                              groupLabelSizePt: preset.grp,
                              fontSizePt: preset.foot,
                            })
                          }
                          className="py-1.5 rounded text-[11px] border bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border)] text-[var(--fg-secondary)]"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {[
                    { label: 'Protein (pt)', key: 'proteinLabelSizePt' as const },
                    { label: 'MW (pt)', key: 'mwLabelSizePt' as const },
                    { label: 'Lane (pt)', key: 'laneLabelSizePt' as const },
                    { label: 'Group (pt)', key: 'groupLabelSizePt' as const },
                    { label: 'Footer (pt)', key: 'fontSizePt' as const },
                  ].map((ctrl) => (
                    <label key={ctrl.key} className="space-y-0.5 block">
                      <span className="text-[10.5px] text-[var(--fg-muted)]">{ctrl.label}</span>
                      <input
                        type="number"
                        min={3}
                        max={36}
                        step={0.5}
                        value={effectiveFigure[ctrl.key]}
                        onChange={(e) => {
                          const v = Number.parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 3 && v <= 36) {
                            updateFigureStyleDefaults({ [ctrl.key]: v });
                          }
                        }}
                        className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-right tabular-nums text-xs text-[var(--fg)]"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Strip Borders & Layout */}
              <div className="space-y-2.5 pt-3 border-t border-[var(--border)]">
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                  Strip Borders &amp; Layout
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-2 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg p-2.5">
                    <label className="flex items-center justify-between text-[11px] text-[var(--fg)] cursor-pointer">
                      <span>Show strip borders</span>
                      <input
                        type="checkbox"
                        checked={effectiveFigure.showStripBorders}
                        onChange={(e) =>
                          updateFigureStyleDefaults({ showStripBorders: e.target.checked })
                        }
                        className="accent-[var(--accent)]"
                      />
                    </label>
                    <label
                      className={`flex items-center justify-between gap-2 text-[11px] ${
                        !effectiveFigure.showStripBorders ? 'opacity-50' : ''
                      }`}
                    >
                      <span className="text-[var(--fg-muted)]">Border width (pt)</span>
                      <input
                        type="number"
                        min={0}
                        max={6}
                        step={0.25}
                        disabled={!effectiveFigure.showStripBorders}
                        value={effectiveFigure.borderWidthPt}
                        onChange={(e) => {
                          const v = Number.parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0 && v <= 6) {
                            updateFigureStyleDefaults({ borderWidthPt: v });
                          }
                        }}
                        className="w-20 bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-right tabular-nums text-xs text-[var(--fg)] disabled:cursor-not-allowed"
                      />
                    </label>
                  </div>

                  <div className="space-y-2 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg p-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-[var(--fg)]">MW units (kDa)</span>
                      <div className="flex items-center gap-1">
                        {(
                          [
                            { id: 'header', label: 'Header', title: 'Show a single "kDa" header above the MW marker column' },
                            { id: 'inline', label: 'Inline', title: 'Append "kDa" next to each MW marker (e.g. 50 kDa)' },
                            { id: 'none', label: 'None', title: 'Show bare numeric MW values without "kDa"' },
                          ] as { id: MwUnitMode; label: string; title: string }[]
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.title}
                            onClick={() =>
                              updateFigureStyleDefaults({
                                mwUnitMode: opt.id,
                                showMwHeaderKda: opt.id === 'inline',
                              })
                            }
                            className={`px-1.5 py-0.5 rounded text-[10.5px] border ${
                              resolveMwUnitMode(effectiveFigure) === opt.id
                                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                                : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-secondary)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-[var(--fg-muted)]">Lane label angle</span>
                      <div className="flex items-center gap-1">
                        {[0, -45, -60, -90].map((deg) => (
                          <button
                            key={deg}
                            type="button"
                            onClick={() => updateFigureStyleDefaults({ laneLabelAngleDeg: deg })}
                            className={`px-1.5 py-0.5 rounded text-[10.5px] border ${
                              effectiveFigure.laneLabelAngleDeg === deg
                                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium'
                                : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--fg-secondary)]'
                            }`}
                          >
                            {deg}°
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Display Unit</span>
                    <select
                      value={effectiveFigure.displayUnit ?? 'mm'}
                      onChange={(e) =>
                        updateFigureStyleDefaults({ displayUnit: e.target.value as DisplayUnit })
                      }
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)]"
                    >
                      <option value="mm">mm</option>
                      <option value="in">in</option>
                      <option value="pt">pt</option>
                    </select>
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Target DPI</span>
                    <select
                      value={effectiveFigure.targetDpi ?? 300}
                      onChange={(e) =>
                        updateFigureStyleDefaults({
                          targetDpi: (Number(e.target.value) === 600 ? 600 : 300) as TargetOutputDpi,
                        })
                      }
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)]"
                    >
                      <option value={300}>300 DPI</option>
                      <option value={600}>600 DPI</option>
                    </select>
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Protein Side</span>
                    <select
                      value={effectiveFigure.proteinLabelSide}
                      onChange={(e) =>
                        updateFigureStyleDefaults({
                          proteinLabelSide: e.target.value as 'left' | 'right',
                        })
                      }
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)]"
                    >
                      <option value="right">Right</option>
                      <option value="left">Left</option>
                    </select>
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">MW Side</span>
                    <select
                      value={effectiveFigure.mwSide}
                      onChange={(e) =>
                        updateFigureStyleDefaults({ mwSide: e.target.value as 'left' | 'right' })
                      }
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)]"
                    >
                      <option value="left">Left</option>
                      <option value="right">Right</option>
                    </select>
                  </label>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Default Ladder + Custom Ladders */}
              <div className="space-y-2.5">
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                  Molecular Weight Ladder
                </h3>
                <label className="space-y-1 block">
                  <span className="text-[11px] text-[var(--fg-muted)]">Default Ladder Preset</span>
                  <select
                    value={wf.defaultMwPreset}
                    onChange={(e) => updateWorkflowDefaults({ defaultMwPreset: e.target.value })}
                    className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)]"
                  >
                    {allLadders.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.isCustom ? ' (Custom)' : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg p-3 space-y-2">
                  <div className="text-[11px] font-medium text-[var(--fg-secondary)]">
                    Custom Saved Ladders
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_1.4fr_auto] gap-1.5">
                    <input
                      type="text"
                      value={newLadderName}
                      onChange={(e) => {
                        setNewLadderName(e.target.value);
                        setLadderError(null);
                      }}
                      placeholder="Ladder name (e.g. SeeBlue Plus2)"
                      className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                    <input
                      type="text"
                      value={newLadderKdas}
                      onChange={(e) => {
                        setNewLadderKdas(e.target.value);
                        setLadderError(null);
                      }}
                      placeholder="kDa bands (e.g. 198, 98, 62, 49, 38, 28, 17, 14)"
                      className="bg-[var(--bg-input)] border border-[var(--border)] rounded px-2 py-1 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={handleAddLadder}
                      className="px-2.5 py-1 rounded text-xs font-medium bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[var(--accent-text)] flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add</span>
                    </button>
                  </div>
                  {ladderError && (
                    <p className="text-[11px] text-[var(--danger-fg)]">{ladderError}</p>
                  )}
                  {wf.customLadders.length > 0 && (
                    <div className="space-y-1 pt-1">
                      {wf.customLadders.map((l) => (
                        <div
                          key={l.id}
                          className="flex items-center justify-between gap-2 bg-[var(--bg-card)] border border-[var(--border)] rounded px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[var(--fg)]">{l.name}</span>
                            <span className="text-[10.5px] text-[var(--fg-muted)] ml-2 tabular-nums">
                              {l.kDas.join(', ')} kDa
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeCustomLadder(l.id)}
                            title={`Delete ${l.name}`}
                            className="p-1 rounded text-[var(--fg-muted)] hover:text-[var(--danger-fg)] hover:bg-[var(--bg-hover)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Default Secondaries */}
              <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                <div>
                  <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    Default Secondaries (First Option in Dropdowns)
                  </h3>
                  <p className="text-[11px] text-[var(--fg-muted)] mt-0.5">
                    Leave blank to use built-in suggestions. New strips remain blank until chosen from the dropdown.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">800 nm Secondary Ab</span>
                    <input
                      type="text"
                      value={wf.defaultSecondary800}
                      onChange={(e) =>
                        updateWorkflowDefaults({ defaultSecondary800: e.target.value })
                      }
                      placeholder="e.g. LiCor 800 CW"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">700 nm Secondary Ab</span>
                    <input
                      type="text"
                      value={wf.defaultSecondary700}
                      onChange={(e) =>
                        updateWorkflowDefaults({ defaultSecondary700: e.target.value })
                      }
                      placeholder="e.g. Invitrogen AlexaFluor 680+"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Chemi / Other Secondary Ab</span>
                    <input
                      type="text"
                      value={wf.defaultSecondaryOther}
                      onChange={(e) =>
                        updateWorkflowDefaults({ defaultSecondaryOther: e.target.value })
                      }
                      placeholder="e.g. Goat anti-Rabbit HRP"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Secondary Dilution</span>
                    <input
                      type="text"
                      value={wf.defaultSecondaryDilution}
                      onChange={(e) =>
                        updateWorkflowDefaults({ defaultSecondaryDilution: e.target.value })
                      }
                      placeholder="e.g. 1:20000"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                </div>
              </div>

              {/* Transfer Set-up & Protocol Defaults */}
              <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                <div>
                  <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    Transfer Set-up &amp; Protocol Defaults (First Option in Dropdowns)
                  </h3>
                  <p className="text-[11px] text-[var(--fg-muted)] mt-0.5">
                    Pinned to the top of metadata dropdowns and used by Standard Workflow suggestions.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Transfer Set-up</span>
                    <input
                      type="text"
                      value={wf.defaultTransferConditions}
                      onChange={(e) =>
                        updateWorkflowDefaults({ defaultTransferConditions: e.target.value })
                      }
                      placeholder="e.g. iBlot3 (BroadRange)"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Gel Type</span>
                    <input
                      type="text"
                      value={wf.defaultGelType}
                      onChange={(e) => updateWorkflowDefaults({ defaultGelType: e.target.value })}
                      placeholder="e.g. 4–20% Bio-Rad TGX"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Membrane</span>
                    <input
                      type="text"
                      value={wf.defaultMembrane}
                      onChange={(e) => updateWorkflowDefaults({ defaultMembrane: e.target.value })}
                      placeholder="e.g. iBlot3 Nitrocellulose"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Blocking Buffer</span>
                    <input
                      type="text"
                      value={wf.defaultBlockingBuffer}
                      onChange={(e) =>
                        updateWorkflowDefaults({ defaultBlockingBuffer: e.target.value })
                      }
                      placeholder="e.g. Intercept TBS"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Lysis Buffer</span>
                    <input
                      type="text"
                      value={wf.defaultLysisBuffer}
                      onChange={(e) =>
                        updateWorkflowDefaults({ defaultLysisBuffer: e.target.value })
                      }
                      placeholder="e.g. RIPA + protease/phosphatase inhibitors"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] text-[var(--fg-muted)]">Primary Incubation</span>
                    <input
                      type="text"
                      value={wf.defaultPrimaryIncubation}
                      onChange={(e) =>
                        updateWorkflowDefaults({ defaultPrimaryIncubation: e.target.value })
                      }
                      placeholder="e.g. Overnight at 4°C"
                      className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60"
                    />
                  </label>
                </div>
              </div>

              {/* Remembered Dropdown Options */}
              <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                <div className="flex items-center justify-between">
                  <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    Remembered Custom Dropdown Options ({totalRememberedOptions})
                  </h3>
                </div>
                {totalRememberedOptions === 0 ? (
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    Custom entries you type into secondary or protocol fields are automatically remembered here for future sessions.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {CUSTOM_OPTION_LABELS.map(({ field, label }) => {
                      const items = wf.customOptions[field];
                      if (items.length === 0) return null;
                      return (
                        <div key={field} className="space-y-1">
                          <div className="text-[10.5px] font-medium text-[var(--fg-muted)]">
                            {label}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {items.map((item) => (
                              <span
                                key={item}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--bg-surface)] border border-[var(--border)] text-[var(--fg-secondary)]"
                              >
                                <span>{item}</span>
                                <button
                                  type="button"
                                  onClick={() => removeCustomDropdownOption(field, item)}
                                  aria-label={`Remove ${item}`}
                                  className="text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--bg-panel)] space-y-2">
          {importError && (
            <div className="px-2.5 py-1.5 rounded bg-[var(--danger-bg)] border border-[var(--danger-border)] text-[11px] text-[var(--danger-fg)] flex items-center justify-between gap-2">
              <span>{importError}</span>
              <button
                type="button"
                onClick={() => setImportError(null)}
                aria-label="Dismiss import error"
                className="p-0.5 hover:opacity-75"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportPreferences}
                title="Download your saved defaults and custom ladders as blotwizard-preferences.json"
                className="px-2.5 py-1.5 rounded-md text-xs text-[var(--fg-secondary)] hover:text-[var(--fg)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span>Export Preferences</span>
              </button>
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                title="Load defaults from a previously exported blotwizard-preferences.json file"
                className="px-2.5 py-1.5 rounded-md text-xs text-[var(--fg-secondary)] hover:text-[var(--fg)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span>Import Preferences</span>
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportPreferencesFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={resetUserPreferences}
                className="px-2.5 py-1.5 rounded-md text-xs text-[var(--fg-muted)] hover:text-[var(--danger-fg)] hover:bg-[var(--bg-hover)] border border-[var(--border)] flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)]"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
