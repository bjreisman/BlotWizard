import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  FileArchive,
  Plus,
  Trash2,
} from 'lucide-react';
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
      className="w-72 shrink-0 bg-[#141720] border-r border-[#252B38] flex flex-col overflow-hidden"
    >
      {/* Imported Raw Blots Section */}
      <div className="p-3 border-b border-[#252B38] flex flex-col min-h-0 max-h-[48%]">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Source Blots ({visibleBlots.length})
          </h2>
          {previewCount > 0 && (
            <button
              onClick={() => setShowPreviews(!showPreviews)}
              className={`text-[10px] px-1.5 py-0.5 rounded border transition-colors ${
                showPreviews
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                  : 'border-[#2D3548] text-slate-400 hover:text-slate-200'
              }`}
            >
              {showPreviews ? 'Hide' : 'Show'} {previewCount} preview{previewCount === 1 ? '' : 's'}
            </button>
          )}
        </div>

        <div className="overflow-y-auto space-y-1.5 pr-1">
          {visibleBlots.length === 0 ? (
            <div className="border border-dashed border-[#2F374A] rounded-lg p-4 text-center">
              <FileArchive className="w-5 h-5 text-slate-500 mx-auto mb-1.5" />
              <p className="text-xs text-slate-400">
                Drop a LI-COR <span className="text-cyan-400 font-medium">.zip</span> archive or TIFF/PNG files here
              </p>
            </div>
          ) : (
            visibleBlots.map((blot) => {
              const selected = blot.id === selectedBlotId;
              const channels = Object.keys(blot.channels).sort();
              return (
                <div
                  key={blot.id}
                  onClick={() => setSelectedBlotId(blot.id)}
                  className={`rounded-lg p-2 border cursor-pointer transition-colors ${
                    selected
                      ? 'bg-[#1B2230] border-cyan-500/50'
                      : 'bg-[#181C26] border-[#252B38] hover:border-[#343E52]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-100 truncate" title={blot.name}>
                        {blot.name}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span>{blot.width}×{blot.height} px</span>
                        {blot.acquisition.resolution && (
                          <span className="px-1 rounded bg-[#232A38] text-slate-300">
                            {blot.acquisition.resolution}
                          </span>
                        )}
                        {blot.isPreview && (
                          <span className="px-1 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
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
                      className="p-0.5 rounded text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Quick-create strip buttons per channel */}
                  <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                    {channels.map((ch) => (
                      <button
                        key={ch}
                        onClick={(e) => {
                          e.stopPropagation();
                          createStripFromBlot(blot.id, ch);
                        }}
                        className={`text-[10px] font-medium px-2 py-0.5 rounded flex items-center gap-1 border transition-colors ${
                          ch === '700'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30 hover:bg-rose-500/25'
                            : ch === '800'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                              : 'bg-slate-600/20 text-slate-200 border-slate-500/30 hover:bg-slate-600/35'
                        }`}
                      >
                        <Plus className="w-2.5 h-2.5" />
                        <span>{ch === 'gray' ? 'Strip' : `${ch} nm`}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Created Strips Section */}
      <div className="p-3 flex-1 flex flex-col min-h-0">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Protein Strips ({strips.length})
          </h2>
        </div>

        <div className="overflow-y-auto space-y-1.5 pr-1 flex-1">
          {strips.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              Click a channel pill above to add a protein strip.
            </p>
          ) : (
            strips.map((strip, idx) => {
              const selected = strip.id === selectedStripId;
              const isLinear = Math.abs(strip.levels.gamma - 1) < 0.01;
              return (
                <div
                  key={strip.id}
                  onClick={() => setSelectedStripId(strip.id)}
                  className={`rounded-lg p-2 border cursor-pointer transition-colors ${
                    selected
                      ? 'bg-[#1D2535] border-cyan-400/60 shadow-sm shadow-cyan-500/10'
                      : 'bg-[#181C26] border-[#252B38] hover:border-[#343E52]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          strip.channel === '700'
                            ? 'bg-rose-400'
                            : strip.channel === '800'
                              ? 'bg-emerald-400'
                              : 'bg-slate-400'
                        }`}
                      />
                      <span className="text-xs font-medium text-slate-100 truncate">
                        {strip.name}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">
                      {strip.channel === 'gray' ? 'gray' : `${strip.channel}`}
                    </span>
                  </div>

                  <div className="flex items-center justify-between mt-1.5">
                    <div className="flex items-center gap-1 text-[10px] text-slate-400">
                      <span>{strip.mwMarkers.length} MW</span>
                      <span>·</span>
                      <span className={isLinear ? 'text-emerald-400' : 'text-amber-400'}>
                        {isLinear ? 'linear' : `γ=${strip.levels.gamma.toFixed(2)}`}
                      </span>
                    </div>

                    <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => moveStrip(strip.id, -1)}
                        disabled={idx === 0}
                        title="Move up"
                        className="p-0.5 rounded text-slate-400 hover:text-slate-100 disabled:opacity-25"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => moveStrip(strip.id, 1)}
                        disabled={idx === strips.length - 1}
                        title="Move down"
                        className="p-0.5 rounded text-slate-400 hover:text-slate-100 disabled:opacity-25"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => duplicateStrip(strip.id)}
                        title="Duplicate strip"
                        className="p-0.5 rounded text-slate-400 hover:text-cyan-300"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => updateStrip(strip.id, { visibleInFigure: !strip.visibleInFigure })}
                        title={strip.visibleInFigure ? 'Hide from figure' : 'Show in figure'}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-100"
                      >
                        {strip.visibleInFigure ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-slate-600" />}
                      </button>
                      <button
                        onClick={() => removeStrip(strip.id)}
                        title="Delete strip"
                        className="p-0.5 rounded text-slate-400 hover:text-rose-400"
                      >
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
