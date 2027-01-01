import React, { useEffect } from 'react';
import { AlertTriangle, Sparkles, X } from 'lucide-react';
import { formatDimInUnit } from '../lib/figureLayout';
import { useProjectStore } from '../store/useProjectStore';

export const LabelCollisionReviewModal: React.FC = () => {
  const pending = useProjectStore((s) => s.pendingLabelCollisionReview);
  const approve = useProjectStore((s) => s.approveLabelCollisionReview);
  const cancel = useProjectStore((s) => s.cancelLabelCollisionReview);
  const autoFit = useProjectStore((s) => s.autoFitLabelsFromReview);

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, cancel]);

  if (!pending) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={cancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="label-collision-review-title"
    >
      <div
        className="w-full max-w-lg bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[var(--warn-fg)]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <h2 id="label-collision-review-title" className="text-sm font-semibold text-[var(--fg)]">
              Overlapping lane labels detected before {pending.actionLabel}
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
            At the current strip width (
            <strong className="text-[var(--fg)] tabular-nums">
              {formatDimInUnit(pending.stripWidthPt, pending.unit)} {pending.unit}
            </strong>
            ), {pending.collisions.length} adjacent label pair
            {pending.collisions.length === 1 ? '' : 's'} overlap and may be unreadable in the
            exported figure.
          </p>

          <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
            {pending.collisions.map((c, idx) => (
              <div
                key={`${c.source}_${c.rowId ?? ''}_${idx}`}
                className="rounded-lg border border-[var(--warn-fg)]/35 bg-[var(--warn-bg)] px-3 py-1.5 flex items-center justify-between gap-2"
              >
                <div className="font-medium text-[var(--fg)] truncate">
                  {c.rowLabel ? <span className="text-[var(--fg-muted)] mr-1">{c.rowLabel}:</span> : null}
                  {c.leftLabel} <span className="text-[var(--warn-fg)]">↔</span> {c.rightLabel}
                </div>
                <span className="text-[10px] font-mono text-[var(--warn-fg)] shrink-0 tabular-nums">
                  {c.angleDeg}° · {c.fontSizePt}pt · −{c.overlapPt.toFixed(1)}pt
                </span>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-[var(--fg-muted)]">
            <strong>Auto-fit Labels</strong> adjusts the label angle and font size (preserving your
            current 300/600 DPI strip width when possible) so you can inspect the readable layout
            before exporting.
          </p>
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--bg-panel)] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={cancel}
            className="px-3 py-1.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg-secondary)]"
          >
            Cancel
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void approve()}
              className="px-3 py-1.5 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]"
            >
              Export Anyway
            </button>
            <button
              type="button"
              onClick={autoFit}
              className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-xs font-semibold flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-fit Labels
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
