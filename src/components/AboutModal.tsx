import React, { useEffect } from 'react';
import { Sparkles, User, X } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { BlotWizardLogo } from './BlotWizardLogo';

export const AboutModal: React.FC = () => {
  const open = useProjectStore((s) => s.aboutModalOpen);
  const setOpen = useProjectStore((s) => s.setAboutModalOpen);
  const theme = useProjectStore((s) => s.theme);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-blotwizard-title"
    >
      <div
        className="w-full max-w-lg max-h-[90vh] flex flex-col bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Brand Header */}
        <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BlotWizardLogo size={44} variant="squircle" theme={theme} className="shrink-0 drop-shadow-xs" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 id="about-blotwizard-title" className="text-base font-semibold tracking-tight text-[var(--fg)]">
                  BlotWizard
                </h2>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent-border)]">
                  v0.2.0
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={() => setOpen(false)}
            aria-label="Close About dialog"
            className="p-1 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs leading-relaxed overflow-y-auto">
          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-secondary)]">
              Why BlotWizard?
            </h3>
            <p className="text-[var(--fg-secondary)]">
              Preparing Western blot figures for publication often requires exporting intermediate TIFFs from
              scanner software and manually re-assembling clipping masks, lane labels, and molecular weight
              markers in separate vector editors — a slow process that creates a reproducibility gap between
              raw data and final figures. Journals also increasingly require uncropped source blots and strict
              standards for molecular weight markers and cropping, which can be tedious to track and document.
            </p>
            <p className="text-[var(--fg-secondary)]">
              This software was inspired by the astrophotography app AstroWizard, which simplifies complex
              image processing into a guided step-by-step workflow. BlotWizard brings the same reproducibility
              and ease of use to Western blot figures. It combines raw LI-COR Odyssey{' '}
              <code className="text-[var(--code-fg)]">float16</code> channel decoding, linear (
              <code className="text-[var(--code-fg)]">K = 1.0</code>) level adjustments, non-destructive
              vector clipping masks, linked uncompressed TIFFs, uncropped source-data supplements, and
              structured, human-readable metadata with SHA-256 audit trails in a single local-first workflow.
            </p>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-secondary)]">
              Open Source &amp; Disclaimer
            </h3>
            <p className="text-[var(--fg-secondary)]">
              BlotWizard was built for my personal workflow and is free to use under the MIT License. The
              source code is available on{' '}
              <a
                href="https://github.com/bjreisman/BlotWizard"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--accent-text)] hover:underline font-medium"
              >
                GitHub
              </a>{' '}
              and is provided &quot;AS IS&quot;, without warranty of any kind. Users are solely responsible
              for verifying the accuracy, scientific integrity, and journal compliance of all exported figures
              and source data. If you find a bug or have suggestions, please{' '}
              <a
                href="https://github.com/bjreisman/BlotWizard/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--accent-text)] hover:underline font-medium"
              >
                open an issue on GitHub
              </a>
              .
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                <User className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span>Created by</span>
              </div>
              <div className="text-xs font-semibold text-[var(--fg)]">Benjamin Reisman, MD PhD</div>
              <div className="text-[11px] text-[var(--fg-muted)]">Medical Oncology Fellow</div>
              <div className="text-[11px] text-[var(--fg-muted)]">Johns Hopkins Sidney Kimmel Cancer Center</div>
              <a
                href="https://www.benjaminreisman.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-[11px] text-[var(--accent-text)] hover:underline font-medium"
              >
                www.benjaminreisman.com
              </a>
            </div>

            <div className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span>Built with</span>
              </div>
              <div className="text-xs font-semibold text-[var(--fg)]">Google Antigravity (Gemini 4 Neon)</div>
              <div className="text-[11px] text-[var(--fg-muted)]">
                Iterative AI-assisted engineering grounded in real LI-COR Odyssey Western blot workflows
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between gap-3">
          <span className="text-[10.5px] text-[var(--fg-muted)]">
            100% local-first — your raw scans never leave your computer · MIT License
          </span>
          <button
            onClick={() => setOpen(false)}
            className="px-3 py-1.5 rounded-md text-xs font-medium bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--fg)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
