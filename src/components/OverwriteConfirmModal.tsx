import React, { useEffect } from 'react';
import { AlertTriangle, FolderOpen, X } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';

export const OverwriteConfirmModal: React.FC = () => {
  const pending = useProjectStore((s) => s.pendingOverwriteConfirm);
  const confirmOverwrite = useProjectStore((s) => s.confirmWorkspaceOverwrite);
  const cancelOverwrite = useProjectStore((s) => s.cancelWorkspaceOverwrite);
  const chooseDifferent = useProjectStore((s) => s.chooseDifferentFolderAndSave);

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelOverwrite();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, cancelOverwrite]);

  if (!pending) return null;

  const existingSummary = [pending.existingNotebookId, pending.existingTitle]
    .filter(Boolean)
    .join(' — ');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={cancelOverwrite}
      role="dialog"
      aria-modal="true"
      aria-labelledby="overwrite-confirm-title"
    >
      <div
        className="w-full max-w-md bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[var(--warn-fg)]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <h2 id="overwrite-confirm-title" className="text-sm font-semibold text-[var(--fg)]">
              {pending.isDifferentProject
                ? "Overwrite a different project's files?"
                : 'Overwrite existing files?'}
            </h2>
          </div>
          <button
            onClick={cancelOverwrite}
            aria-label="Cancel overwrite"
            className="p-1 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-[var(--fg-secondary)] leading-relaxed">
          <p>
            This output folder already contains BlotWizard files. Clicking{' '}
            <strong className="text-[var(--fg)]">OK, Overwrite</strong> will replace them in place
            and update linked strip TIFFs inside this folder.
          </p>

          <div className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 font-mono text-[11px] text-[var(--fg)] break-all">
            {pending.baseDir}
          </div>

          {existingSummary && (
            <div
              className={`rounded-lg border px-3 py-2 text-[11px] ${
                pending.isDifferentProject
                  ? 'bg-[var(--warn-bg)] border-[var(--warn-fg)]/40 text-[var(--warn-fg)]'
                  : 'bg-[var(--bg-surface)] border-[var(--border)] text-[var(--fg-secondary)]'
              }`}
            >
              <span className="font-semibold">Existing saved project:</span> {existingSummary}
              {pending.isDifferentProject && (
                <div className="mt-1">
                  This does not match the currently open project&apos;s title or notebook ID.
                </div>
              )}
            </div>
          )}

          {pending.existingFiles.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                Existing outputs found
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pending.existingFiles.map((name) => (
                  <span
                    key={name}
                    className="px-2 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border)] font-mono text-[10.5px] text-[var(--fg)]"
                  >
                    {name}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={cancelOverwrite}
            className="px-3 py-1.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg-secondary)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void chooseDifferent()}
            className="px-3 py-1.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)] flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Choose Folder…
          </button>
          <button
            type="button"
            onClick={() => void confirmOverwrite()}
            className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold"
          >
            OK, Overwrite
          </button>
        </div>
      </div>
    </div>
  );
};
