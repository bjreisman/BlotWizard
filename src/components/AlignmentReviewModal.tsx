import React, { useEffect } from 'react';
import { AlertTriangle, Eye, X } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';

export const AlignmentReviewModal: React.FC = () => {
  const pending = useProjectStore((s) => s.pendingAlignmentReview);
  const approve = useProjectStore((s) => s.approveAlignmentReview);
  const cancel = useProjectStore((s) => s.cancelAlignmentReview);
  const disableAlignment = useProjectStore((s) => s.disableAlignmentFromReview);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const setShowClipOverflow = useProjectStore((s) => s.setShowClipOverflow);

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, cancel]);

  if (!pending) return null;

  const fmtRect = (r: { x: number; y: number; width: number; height: number }) =>
    `x=${Math.round(r.x)}, y=${Math.round(r.y)}, ${Math.round(r.width)}×${Math.round(r.height)} px`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={cancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="alignment-review-title"
    >
      <div
        className="w-full max-w-lg bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[var(--warn-fg)]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <h2 id="alignment-review-title" className="text-sm font-semibold text-[var(--fg)]">
              Review alignment crop changes before {pending.actionLabel}
            </h2>
          </div>
          <button
            onClick={cancel}
            aria-label="Cancel export"
            className="p-1 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-[var(--fg-secondary)] leading-relaxed">
          <p>
            Lane alignment shifted or rescaled one or more strips so the final visible window
            differs from the requested crop. Your saved requested crop is preserved, and the audit
            exports will record both regions.
          </p>

          <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
            {pending.items.map((item) => {
              const reasons = [
                item.revealsOutside ? 'reveals outside requested crop' : '',
                item.excludesRequested ? 'excludes part of requested crop' : '',
                item.incompleteCoverage ? 'extends past blot edge' : '',
              ].filter(Boolean);
              return (
                <div
                  key={item.stripId}
                  className="rounded-lg border border-[var(--warn-fg)]/35 bg-[var(--warn-bg)] px-3 py-2 space-y-1"
                >
                  <div className="font-semibold text-[var(--fg)] flex items-center justify-between gap-2">
                    <span>{item.stripName}</span>
                    <span className="text-[10px] font-medium text-[var(--warn-fg)]">
                      {reasons.join(' · ')}
                    </span>
                  </div>
                  <div className="font-mono text-[10.5px] text-[var(--fg-secondary)]">
                    Requested: {fmtRect(item.requestedCrop)}
                  </div>
                  <div className="font-mono text-[10.5px] text-[var(--fg)] font-semibold">
                    Visible: &nbsp;&nbsp;{fmtRect(item.visibleCrop)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--bg-panel)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowClipOverflow(true);
                setActiveTab('figure');
                cancel();
              }}
              className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)] flex items-center gap-1"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview
            </button>
            <button
              type="button"
              onClick={disableAlignment}
              className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg-secondary)]"
            >
              Disable Alignment
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={cancel}
              className="px-3 py-1.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg-secondary)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void approve()}
              className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold"
            >
              Approve &amp; Continue
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
