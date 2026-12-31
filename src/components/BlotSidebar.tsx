import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FileArchive,
  Plus,
  Trash2,
} from 'lucide-react';
import { formatStripChannelLabel, isStripLinear } from '../types/project';
import { useProjectStore } from '../store/useProjectStore';

export const BlotSidebar: React.FC = () => {
  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const selectedBlotId = useProjectStore((s) => s.selectedBlotId);
  const selectedStripId = useProjectStore((s) => s.selectedStripId);
  const showPreviews = useProjectStore((s) => s.showPreviews);
  const setShowPreviews = useProjectStore((s) => s.setShowPreviews);
  const setSelectedBlotId = useProjectStore((s) => s.setSelectedBlotId);
  const setSelectedStripId = useProjectStore((s) => s.setSelectedStripId);
  const createStripFromBlot = useProjectStore((s) => s.createStripFromBlot);
  const duplicateStrip = useProjectStore((s) => s.duplicateStrip);
  const updateStrip = useProjectStore((s) => s.updateStrip);
  const removeStrip = useProjectStore((s) => s.removeStrip);
  const removeBlot = useProjectStore((s) => s.removeBlot);
  const moveStrip = useProjectStore((s) => s.moveStrip);
  const importFiles = useProjectStore((s) => s.importFiles);

  const previewCount = blots.filter((b) => b.isPreview).length;
  const visibleBlots = showPreviews ? blots : blots.filter((b) => !b.isPreview);
  const targetBlot =
    blots.find((b) => b.id === selectedBlotId) ??
    blots.find((b) => !b.isPreview) ??
    blots[0] ??
    null;
  const targetChannels = targetBlot ? Object.keys(targetBlot.channels).sort() : [];
  const targetIsDual = targetChannels.length >= 2;
  const defaultChannel = targetChannels.includes('800') ? '800' : targetChannels[0] ?? 'gray';

  const handleAddStrip = (channel: string, displayMode: 'single' | 'dual' = 'single') => {
    if (!targetBlot) return;
    const existingOnBlot = strips.filter((s) => s.blotId === targetBlot.id);
    const ch = targetBlot.channels[channel] ?? Object.values(targetBlot.channels)[0];
    let cropOverride;
    if (existingOnBlot.length > 0 && ch) {
      const h = Math.max(24, Math.round(ch.height * 0.25));
      const yStep = Math.round(h * 0.85);
      const y = (Math.round(ch.height * 0.15) + existingOnBlot.length * yStep) % Math.max(1, ch.height - h);
      cropOverride = {
        x: Math.round(ch.width * 0.05),
        y,
        width: Math.round(ch.width * 0.9),
        height: h,
      };
    }
    createStripFromBlot(targetBlot.id, channel, { displayMode, cropOverride });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files?.length) {
      void importFiles(e.dataTransfer.files);
    }
  };

  return (
    <aside
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      className="w-72 shrink-0 bg-[var(--bg-panel)] border-r border-[var(--border)] flex flex-col overflow-hidden"
    >
      {/* Source Blots */}
      <div className="p-3 border-b border-[var(--border)] flex flex-col min-h-0 max-h-[46%]">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
            Images ({visibleBlots.length}) — Add Strip
          </h2>
          {previewCount > 0 && (
            <button
              onClick={() => setShowPreviews(!showPreviews)}
              className={`text-[10px] px-1.5 py-0.5 rounded border ${
                showPreviews
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'border-[var(--border)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              {showPreviews ? 'Hide' : 'Show'} {previewCount} prev
            </button>
          )}
        </div>

        <div className="overflow-y-auto space-y-1.5 pr-1">
          {visibleBlots.length === 0 ? (
            <div className="border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] rounded-lg p-4 text-center">
              <FileArchive className="w-5 h-5 text-[var(--fg-muted)] mx-auto mb-1.5" />
              <p className="text-xs text-[var(--fg-muted)]">
                Drop LI-COR <span className="text-[var(--code-fg)] font-semibold">.zip</span> or TIFFs here
              </p>
            </div>
          ) : (
            visibleBlots.map((blot) => {
              const selected = blot.id === selectedBlotId;
              const channels = Object.keys(blot.channels).sort();
              const isDual = channels.length >= 2;
              return (
                <div
                  key={blot.id}
                  onClick={() => setSelectedBlotId(blot.id)}
                  className={`rounded-md p-2 border cursor-pointer transition-colors ${
                    selected
                      ? 'bg-[var(--bg-card)] border-[var(--accent)] shadow-xs'
                      : 'bg-[var(--bg-card)] border-[var(--border)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--fg)] truncate" title={blot.name}>
                        {blot.name}
                      </div>
                      <div className="text-[10px] text-[var(--fg-muted)] mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span>{blot.width}×{blot.height}</span>
                        {blot.acquisition.resolution && (
                          <span className="px-1 rounded bg-[var(--bg-surface)] text-[var(--fg-secondary)]">
                            {blot.acquisition.resolution}
                          </span>
                        )}
                        {blot.isPreview && (
                          <span className="px-1 rounded bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
                            preview
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removeBlot(blot.id);
                      }}
                      title="Remove blot"
                      className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  {/* LI-COR Channel Quick-Add Pills */}
                  <div className="flex items-center gap-1 mt-2 flex-wrap">
                    {channels.map((ch) => (
                      <button
                        key={ch}
                        onClick={(e) => {
                          e.stopPropagation();
                          createStripFromBlot(blot.id, ch, { displayMode: 'single' });
                        }}
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded flex items-center gap-1 border transition-opacity hover:opacity-85 ${
                          ch === '700'
                            ? 'bg-[var(--ch700-bg)] text-[var(--ch700-fg)] border-[var(--ch700-border)]'
                            : ch === '800'
                              ? 'bg-[var(--ch800-bg)] text-[var(--ch800-fg)] border-[var(--ch800-border)]'
                              : 'bg-[var(--bg-surface)] text-[var(--fg-secondary)] border-[var(--border)]'
                        }`}
                      >
                        <Plus className="w-2.5 h-2.5" />
                        <span>{ch === 'gray' ? 'Strip' : ch}</span>
                      </button>
                    ))}
                    {isDual && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          createStripFromBlot(blot.id, '800', { displayMode: 'dual' });
                        }}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded flex items-center gap-1 border bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)] hover:opacity-85"
                        title="Create dual-channel Red/Green strip"
                      >
                        <Plus className="w-2.5 h-2.5" />
                        <span>Dual R/G</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Dedicated + New Strip Action Bar */}
      <div className="p-2.5 bg-[var(--bg-panel-bar)] border-b border-[var(--border)] space-y-1.5 shrink-0">
        <button
          onClick={() => handleAddStrip(defaultChannel, 'single')}
          disabled={!targetBlot}
          className="w-full py-2 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 disabled:pointer-events-none text-[var(--accent-fg)] text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>New Strip</span>
        </button>

        {targetBlot ? (
          <div className="space-y-1">
            <div className="text-[10px] text-[var(--fg-muted)] truncate text-center" title={targetBlot.name}>
              From: <span className="font-medium text-[var(--fg-secondary)]">{targetBlot.name}</span>
            </div>
            <div className="flex items-center justify-center gap-1 flex-wrap">
              {targetChannels.map((ch) => (
                <button
                  key={ch}
                  onClick={() => handleAddStrip(ch, 'single')}
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded flex items-center gap-0.5 border transition-opacity hover:opacity-85 ${
                    ch === '700'
                      ? 'bg-[var(--ch700-bg)] text-[var(--ch700-fg)] border-[var(--ch700-border)]'
                      : ch === '800'
                        ? 'bg-[var(--ch800-bg)] text-[var(--ch800-fg)] border-[var(--ch800-border)]'
                        : 'bg-[var(--bg-card)] text-[var(--fg-secondary)] border-[var(--border)]'
                  }`}
                >
                  <Plus className="w-2.5 h-2.5" />
                  <span>{ch === 'gray' ? 'Strip' : `${ch} nm`}</span>
                </button>
              ))}
              {targetIsDual && (
                <button
                  onClick={() => handleAddStrip('800', 'dual')}
                  className="text-[10px] font-semibold px-2 py-0.5 rounded flex items-center gap-0.5 border bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)] hover:opacity-85"
                >
                  <Plus className="w-2.5 h-2.5" />
                  <span>Dual R/G</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="text-[10px] text-[var(--fg-muted)] text-center">
            Import a blot image first
          </div>
        )}
      </div>

      {/* Created Strips Checklist */}
      <div className="p-3 flex-1 flex flex-col min-h-0">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
            Strips ({strips.length}) — Repeat Per Target
          </h2>
        </div>

        <div className="overflow-y-auto space-y-1.5 pr-1 flex-1">
          {strips.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)] py-4 text-center">
              Click <strong className="text-[var(--accent-text)]">+ New Strip</strong> above to add your first protein strip.
            </p>
          ) : (
            strips.map((strip, idx) => {
              const selected = strip.id === selectedStripId;
              const linear = isStripLinear(strip);
              const hasTarget = Boolean(strip.antibody.target.trim() || (strip.name && !/^Strip \d+$/.test(strip.name)));
              const hasAb = Boolean(strip.antibody.primaryVendor.trim() || strip.antibody.primaryCatalog.trim());
              const hasMw = strip.mwMarkers.length > 0;
              return (
                <div
                  key={strip.id}
                  onClick={() => setSelectedStripId(strip.id)}
                  className={`rounded-md p-2 border cursor-pointer transition-colors ${
                    selected
                      ? 'bg-[var(--bg-card)] border-[var(--accent)] ring-1 ring-[var(--accent-border)] shadow-xs'
                      : 'bg-[var(--bg-card)] border-[var(--border)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {strip.displayMode === 'dual' ? (
                        <span className="flex -space-x-1 shrink-0">
                          <span className="w-2 h-2 rounded-full bg-rose-500 ring-1 ring-[var(--bg-card)]" />
                          <span className="w-2 h-2 rounded-full bg-emerald-500 ring-1 ring-[var(--bg-card)]" />
                        </span>
                      ) : (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            strip.channel === '700'
                              ? 'bg-rose-500'
                              : strip.channel === '800'
                                ? 'bg-emerald-500'
                                : 'bg-slate-400'
                          }`}
                        />
                      )}
                      <span className="text-xs font-medium text-[var(--fg)] truncate">{strip.name}</span>
                    </div>
                    <span className="text-[9.5px] text-[var(--fg-muted)] shrink-0 truncate max-w-[78px]">
                      {strip.displayMode === 'dual' ? 'Dual' : formatStripChannelLabel(strip)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between mt-1.5">
                    <div className="flex items-center gap-1 text-[9.5px]">
                      <span className={`px-1 rounded ${hasTarget ? 'bg-[var(--success-bg)] text-[var(--success-fg)]' : 'bg-[var(--bg-surface)] text-[var(--fg-muted)]'}`}>
                        Name
                      </span>
                      <span className={`px-1 rounded ${hasMw ? 'bg-[var(--warn-bg)] text-[var(--warn-fg)]' : 'bg-[var(--bg-surface)] text-[var(--fg-muted)]'}`}>
                        MW {strip.mwMarkers.length}
                      </span>
                      <span className={`px-1 rounded ${hasAb ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'bg-[var(--bg-surface)] text-[var(--fg-muted)]'}`}>
                        Ab
                      </span>
                      {linear && <CheckCircle2 className="w-2.5 h-2.5 text-[var(--success-fg)]" />}
                    </div>

                    <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => moveStrip(strip.id, -1)} disabled={idx === 0} title="Move up" className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-25">
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button onClick={() => moveStrip(strip.id, 1)} disabled={idx === strips.length - 1} title="Move down" className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-25">
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button onClick={() => duplicateStrip(strip.id)} title="Duplicate strip" className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--accent-text)]">
                        <Copy className="w-3 h-3" />
                      </button>
                      <button onClick={() => updateStrip(strip.id, { visibleInFigure: !strip.visibleInFigure })} title={strip.visibleInFigure ? 'Hide from figure' : 'Show in figure'} className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)]">
                        {strip.visibleInFigure ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-45" />}
                      </button>
                      <button onClick={() => removeStrip(strip.id)} title="Delete strip" className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--danger-fg)]">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
};
