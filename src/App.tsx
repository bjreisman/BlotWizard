import React, { useEffect, useState } from 'react';
import { AlertCircle, Monitor, X } from 'lucide-react';
import { AboutModal } from './components/AboutModal';
import { AlignmentReviewModal } from './components/AlignmentReviewModal';
import { LabelCollisionReviewModal } from './components/LabelCollisionReviewModal';
import { BlotEditorCanvas } from './components/BlotEditorCanvas';
import { BlotSidebar } from './components/BlotSidebar';
import { ExportModal } from './components/ExportModal';
import { FigureComposer } from './components/FigureComposer';
import { ImportSetupView } from './components/ImportSetupView';
import { MobileLandingView } from './components/MobileLandingView';
import { NotebookAndExportView } from './components/NotebookAndExportView';
import { OverwriteConfirmModal } from './components/OverwriteConfirmModal';
import { QuantificationView } from './components/QuantificationView';
import { StripInspector } from './components/StripInspector';
import { TopBar } from './components/TopBar';
import { useMobileGate } from './lib/mobileViewport';
import { useProjectStore } from './store/useProjectStore';

export const App: React.FC = () => {
  const {
    isCompactViewport,
    showMobileLanding,
    continueToWorkspace,
    returnToMobileOverview,
  } = useMobileGate();
  const [compactNoticeDismissed, setCompactNoticeDismissed] = useState(false);
  const [hasMountedWorkspace, setHasMountedWorkspace] = useState(!showMobileLanding);

  useEffect(() => {
    if (!showMobileLanding) setHasMountedWorkspace(true);
  }, [showMobileLanding]);

  const renderWorkspace = hasMountedWorkspace || !showMobileLanding;

  const activeTab = useProjectStore((s) => s.activeTab);
  const importError = useProjectStore((s) => s.importError);
  const clearError = useProjectStore((s) => s.clearError);
  const toastMessage = useProjectStore((s) => s.toastMessage);
  const isImporting = useProjectStore((s) => s.isImporting);
  const initLocalEnv = useProjectStore((s) => s.initLocalEnv);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);

  useEffect(() => {
    void initLocalEnv();
  }, [initLocalEnv]);

  useEffect(() => {
    if (showMobileLanding) return;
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
  }, [undo, redo, showMobileLanding]);

  return (
    <>
      {showMobileLanding && (
        <MobileLandingView
          hasActiveWorkspace={hasMountedWorkspace}
          onContinueToWorkspace={() => {
            setCompactNoticeDismissed(false);
            continueToWorkspace();
          }}
        />
      )}

      {renderWorkspace && (
        <div
          data-testid="workspace-shell"
          aria-hidden={showMobileLanding || undefined}
          className={`h-screen w-screen flex-col bg-[var(--bg-app)] text-[var(--fg)] overflow-hidden transition-colors duration-150 ${
            showMobileLanding ? 'hidden' : 'flex'
          }`}
        >
          {isCompactViewport && !compactNoticeDismissed && (
            <div className="shrink-0 bg-[var(--bg-panel-bar)] border-b border-[var(--border)] px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--fg-secondary)]">
              <div className="flex items-center gap-1.5 min-w-0">
                <Monitor className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                <span className="truncate">Desktop layout active — best on a wider screen.</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={returnToMobileOverview}
                  className="text-[var(--accent-text)] hover:underline font-medium cursor-pointer"
                >
                  Overview
                </button>
                <button
                  type="button"
                  onClick={() => setCompactNoticeDismissed(true)}
                  aria-label="Dismiss compact screen notice"
                  className="p-0.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <TopBar />

          {importError && (
            <div className="bg-[var(--danger-bg)] border-b border-[var(--danger-border)] px-4 py-2 flex items-center justify-between text-xs text-[var(--danger-fg)]">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{importError}</span>
              </div>
              <button onClick={clearError} className="p-0.5 hover:opacity-75">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isImporting && (
            <div className="bg-[var(--accent-soft)] border-b border-[var(--accent-border)] px-4 py-1.5 text-xs text-[var(--accent-text)] text-center">
              Decoding raw blot data…
            </div>
          )}

          <div className="flex-1 flex min-h-0 overflow-hidden">
            {activeTab === 'import' && <ImportSetupView />}
            {activeTab === 'blots' && (
              <>
                <BlotSidebar />
                <BlotEditorCanvas />
                <StripInspector />
              </>
            )}
            {activeTab === 'figure' && <FigureComposer />}
            {activeTab === 'quantify' && <QuantificationView />}
            {activeTab === 'export' && <NotebookAndExportView />}
          </div>

          <ExportModal />
          <AlignmentReviewModal />
          <LabelCollisionReviewModal />
          <OverwriteConfirmModal />
          <AboutModal />

          {toastMessage && (
            <div className="fixed bottom-4 right-4 z-50 bg-[var(--bg-card)] border border-[var(--accent-border)] text-[var(--fg)] text-xs px-3.5 py-2 rounded-lg shadow-xl">
              {toastMessage}
            </div>
          )}
        </div>
      )}
    </>
  );
};
export default App;
