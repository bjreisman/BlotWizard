import React, { useEffect } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { BlotEditorCanvas } from './components/BlotEditorCanvas';
import { BlotSidebar } from './components/BlotSidebar';
import { ExportModal } from './components/ExportModal';
import { FigureComposer } from './components/FigureComposer';
import { NotebookView } from './components/NotebookView';
import { StripInspector } from './components/StripInspector';
import { TopBar } from './components/TopBar';
import { useProjectStore } from './store/useProjectStore';

export const App: React.FC = () => {
  const activeTab = useProjectStore((s) => s.activeTab);
  const importError = useProjectStore((s) => s.importError);
  const clearError = useProjectStore((s) => s.clearError);
  const toastMessage = useProjectStore((s) => s.toastMessage);
  const isImporting = useProjectStore((s) => s.isImporting);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);

  // Global keyboard shortcuts (Cmd/Ctrl+Z undo/redo, arrow keys to nudge crop)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !isInput) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }

      if (isInput) return;
      const state = useProjectStore.getState();
      if (state.activeTab === 'blots' && state.selectedStripId && state.editorTool === 'crop') {
        const strip = state.strips.find((s) => s.id === state.selectedStripId);
        if (!strip) return;
        const step = e.shiftKey ? 5 : 1;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          state.updateStripCrop(strip.id, { ...strip.crop, x: Math.max(0, strip.crop.x - step) });
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          state.updateStripCrop(strip.id, { ...strip.crop, x: strip.crop.x + step });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          state.updateStripCrop(strip.id, { ...strip.crop, y: Math.max(0, strip.crop.y - step) });
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          state.updateStripCrop(strip.id, { ...strip.crop, y: strip.crop.y + step });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0F1117] text-slate-100 overflow-hidden">
      <TopBar />

      {importError && (
        <div className="bg-rose-500/15 border-b border-rose-500/40 px-4 py-2 flex items-center justify-between text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{importError}</span>
          </div>
          <button onClick={clearError} className="p-0.5 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {isImporting && (
        <div className="bg-cyan-500/10 border-b border-cyan-500/30 px-4 py-1.5 text-xs text-cyan-200 text-center">
          Decoding raw blot data…
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {activeTab === 'blots' && (
          <>
            <BlotSidebar />
            <BlotEditorCanvas />
            <StripInspector />
          </>
        )}
        {activeTab === 'figure' && <FigureComposer />}
        {activeTab === 'notebook' && <NotebookView />}
      </div>

      <ExportModal />

      {toastMessage && (
        <div className="fixed bottom-4 right-4 z-50 bg-[#1B2230] border border-cyan-500/40 text-slate-100 text-xs px-3.5 py-2 rounded-lg shadow-xl">
          {toastMessage}
        </div>
      )}
    </div>
  );
};
export default App;
