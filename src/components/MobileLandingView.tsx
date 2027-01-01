import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Mail,
  Monitor,
  Moon,
  Share,
  ShieldCheck,
  Sun,
  Terminal,
} from 'lucide-react';
import { copyTextToClipboard, getShareableBlotWizardUrl } from '../lib/mobileViewport';
import { useProjectStore } from '../store/useProjectStore';
import { BlotWizardLogo } from './BlotWizardLogo';

interface MobileLandingViewProps {
  onContinueToWorkspace: () => void;
  hasActiveWorkspace?: boolean;
}

const GITHUB_REPO_URL = 'https://github.com/bjreisman/BlotWizard';
const GITHUB_ISSUES_URL = 'https://github.com/bjreisman/BlotWizard/issues';
const GITHUB_INSTALL_URL = 'https://github.com/bjreisman/BlotWizard/blob/main/INSTALL.md';
const AUTHOR_URL = 'https://www.benjaminreisman.com';

const WORKFLOW_STEPS = [
  {
    num: 1,
    title: 'Import Raw Scans',
    description:
      'LI-COR Odyssey .zip (float16), Bio-Rad ChemiDoc .scn/.mscn, Thermo iBright / multi-channel TIFF & PNG, plus Excel metadata templates.',
  },
  {
    num: 2,
    title: 'Process Strips',
    description:
      'Linear LUT histograms, horizon leveling, non-destructive clipping masks, dual-channel R/G or colorblind-safe palettes, and MW calibration.',
  },
  {
    num: 3,
    title: 'Compose & Quantify',
    description:
      'Multi-panel print artboard with lane group brackets, angled Unicode typography (β, μ, °), and optional band densitometry.',
  },
  {
    num: 4,
    title: 'Audit & Export',
    description:
      'Layered vector PDF, linked uncompressed TIFFs, uncropped source-data supplement PDF, 4-sheet Excel workbook, and SHA-256 provenance trail.',
  },
] as const;

const BlotTransformationPreview: React.FC = () => (
  <figure
    aria-label="Diagram illustrating raw dual-channel fluorescent scan transforming into a clean clipped vector Western blot figure"
    className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl overflow-hidden shadow-xs"
  >
    <div className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between gap-2 text-[10.5px]">
      <span className="font-semibold tracking-wide uppercase text-[var(--fg-secondary)] inline-flex items-center gap-1">
        <span>Raw Scan</span>
        <ArrowRight className="w-3 h-3 text-[var(--accent-text)]" />
        <span>Publication Figure</span>
      </span>
      <div className="flex items-center gap-2 text-[var(--fg-muted)] font-mono">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-rose-500" />
          700
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          800
        </span>
      </div>
    </div>

    <div className="p-3.5 bg-[var(--bg-surface)]">
      <svg
        viewBox="0 0 360 154"
        className="w-full h-auto block"
        role="img"
        aria-label="Left: Raw 700 and 800 nanometer fluorescent Western blot gel with dashed crop boxes. Right: Clean grayscale publication figure with pAMPK, beta-Tubulin, molecular weight ticks, and lane labels."
      >
        <defs>
          <filter id="bwz-mob-glow-g" x="-30%" y="-40%" width="160%" height="180%">
            <feGaussianBlur stdDeviation="1.6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="bwz-mob-glow-r" x="-30%" y="-40%" width="160%" height="180%">
            <feGaussianBlur stdDeviation="1.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="bwz-mob-band" x="-15%" y="-25%" width="130%" height="150%">
            <feGaussianBlur stdDeviation="0.65" />
          </filter>
          <linearGradient id="bwz-mob-gel" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#121720" />
            <stop offset="100%" stopColor="#0b0e14" />
          </linearGradient>
        </defs>

        {/* Left Panel: Raw Fluorescent Scan */}
        <g transform="translate(6, 6)">
          <rect
            x="0"
            y="0"
            width="146"
            height="122"
            rx="8"
            fill="url(#bwz-mob-gel)"
            stroke="#2c3648"
            strokeWidth="1"
          />

          {/* Subtle gel membrane outline (slightly tilted like a real scan) */}
          <g transform="rotate(-1.2 73 61)">
            <rect
              x="11"
              y="12"
              width="124"
              height="98"
              rx="2"
              fill="#161c27"
              stroke="#242e40"
              strokeWidth="0.75"
            />

            {/* 700 nm MW Ladder on left lane */}
            <g fill="#f43f5e" filter="url(#bwz-mob-glow-r)">
              <rect x="19" y="23" width="12" height="3.2" rx="1.4" opacity="0.65" />
              <rect x="19" y="38" width="12" height="3.6" rx="1.5" opacity="0.88" />
              <rect x="19" y="61" width="12" height="3.2" rx="1.4" opacity="0.72" />
              <rect x="19" y="83" width="12" height="4.0" rx="1.6" opacity="0.92" />
              <rect x="19" y="98" width="12" height="3.0" rx="1.4" opacity="0.58" />
            </g>

            {/* 800 nm Signal Bands (pAMPK ~62 kDa, dose-dependent) */}
            <g fill="#34d399" filter="url(#bwz-mob-glow-g)">
              <rect x="43" y="45" width="16" height="5.2" rx="2.3" opacity="0.28" />
              <rect x="65" y="44.5" width="16" height="5.4" rx="2.3" opacity="0.58" />
              <rect x="87" y="44" width="16" height="5.8" rx="2.4" opacity="0.86" />
              <rect x="109" y="43.8" width="16" height="6.0" rx="2.5" opacity="0.98" />
            </g>

            {/* Faint background smear / non-specific band */}
            <g fill="#34d399" opacity="0.14">
              <rect x="43" y="26" width="16" height="3" rx="1.5" />
              <rect x="65" y="26" width="16" height="3" rx="1.5" />
              <rect x="87" y="26" width="16" height="3" rx="1.5" />
              <rect x="109" y="26" width="16" height="3" rx="1.5" />
            </g>

            {/* 700 nm Loading Control (beta-Tubulin ~50 kDa, uniform) */}
            <g fill="#fb7185" filter="url(#bwz-mob-glow-r)">
              <rect x="43" y="79" width="16" height="5.5" rx="2.4" opacity="0.92" />
              <rect x="65" y="79.2" width="16" height="5.5" rx="2.4" opacity="0.88" />
              <rect x="87" y="78.8" width="16" height="5.5" rx="2.4" opacity="0.94" />
              <rect x="109" y="79.1" width="16" height="5.5" rx="2.4" opacity="0.9" />
            </g>

            {/* Non-destructive crop mask boxes */}
            <rect
              x="38"
              y="36"
              width="92"
              height="22"
              rx="2"
              fill="rgba(56, 189, 248, 0.08)"
              stroke="#38bdf8"
              strokeWidth="1.15"
              strokeDasharray="3.5 2.5"
            />
            <rect
              x="38"
              y="71"
              width="92"
              height="22"
              rx="2"
              fill="rgba(251, 113, 133, 0.08)"
              stroke="#fb7185"
              strokeWidth="1.15"
              strokeDasharray="3.5 2.5"
            />
          </g>

          <text
            x="73"
            y="138"
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="600"
            fill="currentColor"
            className="text-[var(--fg-muted)]"
          >
            Uncropped Raw Scan
          </text>
        </g>

        {/* Center Transform Arrow */}
        <g transform="translate(158, 55)">
          <circle cx="14" cy="12" r="12" fill="var(--accent-soft)" stroke="var(--accent-border)" strokeWidth="1" />
          <path
            d="M9.5 12 H18.5 M15.2 8.5 L18.8 12 L15.2 15.5"
            fill="none"
            stroke="var(--accent-text)"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Right Panel: Crisp Publication Artboard */}
        <g transform="translate(192, 6)">
          <rect
            x="0"
            y="0"
            width="162"
            height="122"
            rx="8"
            fill="#ffffff"
            stroke="#cbd5e1"
            strokeWidth="1"
          />

          {/* Group bracket: Drug A */}
          <text x="103" y="17" textAnchor="middle" fontSize="8" fontWeight="700" fill="#18202c">
            Drug A (24 h)
          </text>
          <path d="M72 21.5 H134" stroke="#18202c" strokeWidth="1" strokeLinecap="round" />

          {/* Lane Labels */}
          <g fontSize="7.1" fontWeight="600" fill="#334155" textAnchor="middle">
            <text x="58" y="34">Veh</text>
            <text x="80" y="34">0.5</text>
            <text x="101" y="34">2.5</text>
            <text x="123" y="34">10 μM</text>
          </g>

          {/* Strip 1: pAMPK */}
          <text x="43" y="56" textAnchor="end" fontSize="7.8" fontWeight="700" fill="#0f172a">
            pAMPK
          </text>
          <rect x="47" y="41" width="88" height="25" fill="#f8fafc" stroke="#1e293b" strokeWidth="1" />
          <g fill="#0f172a" filter="url(#bwz-mob-band)">
            <rect x="51" y="50.5" width="13.5" height="5.2" rx="2.2" opacity="0.22" />
            <rect x="72.5" y="50.5" width="13.5" height="5.4" rx="2.2" opacity="0.52" />
            <rect x="94" y="50.2" width="13.5" height="5.8" rx="2.3" opacity="0.84" />
            <rect x="115.5" y="50.0" width="13.5" height="6.0" rx="2.4" opacity="0.96" />
          </g>
          {/* MW ticks Strip 1 */}
          <g stroke="#334155" strokeWidth="0.9">
            <line x1="135" y1="46" x2="139.5" y2="46" />
            <line x1="135" y1="60" x2="139.5" y2="60" />
          </g>
          <g fontSize="6.8" fill="#475569" fontFamily="monospace">
            <text x="142" y="48.3">75</text>
            <text x="142" y="62.3">50</text>
          </g>

          {/* Strip 2: beta-Tubulin */}
          <text x="43" y="89" textAnchor="end" fontSize="7.4" fontWeight="700" fill="#0f172a">
            β-Tubulin
          </text>
          <rect x="47" y="74" width="88" height="25" fill="#f8fafc" stroke="#1e293b" strokeWidth="1" />
          <g fill="#0f172a" filter="url(#bwz-mob-band)">
            <rect x="51" y="83.5" width="13.5" height="5.6" rx="2.3" opacity="0.9" />
            <rect x="72.5" y="83.5" width="13.5" height="5.6" rx="2.3" opacity="0.88" />
            <rect x="94" y="83.5" width="13.5" height="5.6" rx="2.3" opacity="0.93" />
            <rect x="115.5" y="83.5" width="13.5" height="5.6" rx="2.3" opacity="0.89" />
          </g>
          {/* MW ticks Strip 2 */}
          <g stroke="#334155" strokeWidth="0.9">
            <line x1="135" y1="86.5" x2="139.5" y2="86.5" />
          </g>
          <text x="142" y="88.8" fontSize="6.8" fill="#475569" fontFamily="monospace">
            50
          </text>

          {/* Clean kDa label aligned directly beneath MW column */}
          <text x="142" y="112" fontSize="6.6" fontWeight="600" fill="#64748b">
            kDa
          </text>
          <text x="47" y="112" fontSize="6.4" fill="#64748b" fontFamily="monospace">
            PDF · Linked TIFF
          </text>

          <text
            x="81"
            y="138"
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="600"
            fill="currentColor"
            className="text-[var(--fg-muted)]"
          >
            Clipped Vector Figure + Audit
          </text>
        </g>
      </svg>
    </div>
  </figure>
);

export const MobileLandingView: React.FC<MobileLandingViewProps> = ({
  onContinueToWorkspace,
  hasActiveWorkspace = false,
}) => {
  const theme = useProjectStore((s) => s.theme);
  const toggleTheme = useProjectStore((s) => s.toggleTheme);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const fallbackUrlInputRef = useRef<HTMLInputElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const shareTimerRef = useRef<number | null>(null);

  const isDark = theme === 'dark';
  const shareUrl = useMemo(() => getShareableBlotWizardUrl(), []);
  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!copyFailed) return;
    const el = fallbackUrlInputRef.current;
    if (!el) return;
    el.focus();
    el.select();
    el.setSelectionRange?.(0, shareUrl.length);
  }, [copyFailed, shareUrl]);

  const copyLink = async (): Promise<boolean> => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopyFailed(false);
      setCopied(true);
      setShareFeedback(null);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2400);
      return true;
    }
    setCopied(false);
    setShareFeedback(null);
    setCopyFailed(true);
    return false;
  };

  const handleNativeShare = async () => {
    if (!canNativeShare) {
      await copyLink();
      return;
    }
    if (shareTimerRef.current !== null) {
      window.clearTimeout(shareTimerRef.current);
      shareTimerRef.current = null;
    }
    try {
      await navigator.share({
        title: 'BlotWizard — Reproducible Western Blot Figure Builder',
        text: 'Local-first Western blot figure builder for LI-COR, Bio-Rad, and multi-channel TIFF scans. Open on desktop:',
        url: shareUrl,
      });
      setCopyFailed(false);
      setShareFeedback('Link shared');
      shareTimerRef.current = window.setTimeout(() => {
        setShareFeedback(null);
        shareTimerRef.current = null;
      }, 2400);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      await copyLink();
    }
  };

  const mailtoHref = useMemo(() => {
    const subject = encodeURIComponent('BlotWizard — open on desktop');
    const body = encodeURIComponent(
      `Open BlotWizard on a desktop browser to process raw Western blot scans:\n${shareUrl}\n\nGitHub: ${GITHUB_REPO_URL}`
    );
    return `mailto:?subject=${subject}&body=${body}`;
  }, [shareUrl]);

  return (
    <div className="min-h-[100dvh] w-full bg-[var(--bg-app)] text-[var(--fg)] transition-colors duration-150">
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-20 bg-[var(--bg-panel)]/95 backdrop-blur-sm border-b border-[var(--border)] px-4 h-13 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <BlotWizardLogo size={28} variant="mark" theme={theme} className="shrink-0" />
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-sm font-semibold tracking-tight text-[var(--fg)] truncate">
              BlotWizard
            </span>
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent-border)]">
              v0.2.0
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasActiveWorkspace && (
            <button
              id="mobile-header-return-workspace-btn"
              type="button"
              onClick={onContinueToWorkspace}
              className="px-2.5 py-1 rounded-lg text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] flex items-center gap-1 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Workspace</span>
            </button>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={isDark}
            aria-label="Toggle dark mode"
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            onClick={toggleTheme}
            className="relative h-7 w-[54px] rounded-full bg-[var(--bg-panel-bar)] border border-[var(--border-strong)] p-0.5 flex items-center justify-between transition-colors cursor-pointer shrink-0"
          >
            <Sun
              className={`w-3.5 h-3.5 ml-1 z-10 transition-colors ${
                !isDark ? 'text-amber-600' : 'text-[var(--fg-muted)] opacity-60'
              }`}
            />
            <Moon
              className={`w-3.5 h-3.5 mr-1 z-10 transition-colors ${
                isDark ? 'text-sky-300' : 'text-[var(--fg-muted)] opacity-55'
              }`}
            />
            <span
              className={`absolute top-[2px] left-[2px] w-[22px] h-[22px] rounded-full bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-sm transition-transform duration-200 ${
                isDark ? 'translate-x-[26px]' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </header>

      {/* Scrollable Main Content */}
      <main className="max-w-lg mx-auto px-4 pt-5 pb-10 space-y-5">
        {/* Hero Section */}
        <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5 space-y-4 shadow-xs">
          <div className="flex items-start gap-3.5">
            <BlotWizardLogo
              size={54}
              variant="squircle"
              theme={theme}
              className="shrink-0 drop-shadow-xs mt-0.5"
            />
            <div className="min-w-0 space-y-1">
              <h1 className="text-[19px] leading-[1.22] font-semibold tracking-tight text-[var(--fg)]">
                Reproducible Western blot figures from raw scans.
              </h1>
              <p className="text-xs leading-relaxed text-[var(--fg-muted)]">
                Turn raw LI-COR Odyssey, Bio-Rad ChemiDoc, and multi-channel TIFF scans into
                non-destructively clipped vector PDFs with uncropped source data — 100% locally in
                your browser.
              </p>
            </div>
          </div>

          {/* Desktop-first callout */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl px-3.5 py-3 flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] flex items-center justify-center shrink-0 mt-0.5">
              <Monitor className="w-4 h-4 text-[var(--accent-text)]" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-semibold text-[var(--fg)]">
                Best experienced on a desktop browser
              </div>
              <p className="text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                Precision cropping, 16-bit scanner files, and multi-panel figure layout need a full
                screen. Save or send this link to open BlotWizard at your workstation.
              </p>
            </div>
          </div>

          {/* Primary Mobile Actions */}
          <div className="space-y-2.5 pt-0.5">
            {canNativeShare ? (
              <button
                id="mobile-share-link-btn"
                type="button"
                onClick={() => void handleNativeShare()}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-semibold text-[var(--accent-fg)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] active:scale-[0.99] transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer"
              >
                {shareFeedback ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>{shareFeedback}</span>
                  </>
                ) : (
                  <>
                    <Share className="w-4 h-4" />
                    <span>Send Link to Computer</span>
                  </>
                )}
              </button>
            ) : (
              <button
                id="mobile-copy-link-btn"
                type="button"
                onClick={() => void copyLink()}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-semibold text-[var(--accent-fg)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] active:scale-[0.99] transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Link Copied to Clipboard</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Copy Link for Desktop</span>
                  </>
                )}
              </button>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              {canNativeShare ? (
                <button
                  id="mobile-copy-secondary-btn"
                  type="button"
                  onClick={() => void copyLink()}
                  className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-medium text-[var(--fg)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[var(--success-fg)]" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[var(--fg-muted)]" />
                      <span>Copy Link</span>
                    </>
                  )}
                </button>
              ) : (
                <a
                  id="mobile-email-link-btn"
                  href={mailtoHref}
                  className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-medium text-[var(--fg)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] transition-colors flex items-center justify-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5 text-[var(--fg-muted)]" />
                  <span>Email Myself</span>
                </a>
              )}

              <a
                id="mobile-github-link"
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-medium text-[var(--fg)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] transition-colors flex items-center justify-center gap-1.5"
              >
                <span>View on GitHub</span>
                <ExternalLink className="w-3.5 h-3.5 text-[var(--fg-muted)]" />
              </a>
            </div>

            {copyFailed && (
              <div
                role="status"
                className="bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-xl p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="font-medium text-[var(--fg)]">
                    Clipboard unavailable — copy this link manually:
                  </span>
                  <button
                    type="button"
                    onClick={() => setCopyFailed(false)}
                    className="text-[var(--accent-text)] hover:underline font-medium shrink-0 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
                <input
                  ref={fallbackUrlInputRef}
                  id="mobile-manual-copy-url"
                  type="text"
                  readOnly
                  value={shareUrl}
                  aria-label="BlotWizard desktop link"
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.currentTarget.select()}
                  className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-input)] text-[var(--fg)] border border-[var(--border)] font-mono text-xs select-all focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            )}
          </div>
        </section>

        {/* Visual Transformation Preview */}
        <BlotTransformationPreview />

        {/* 4-Step Guided Workflow */}
        <section
          aria-labelledby="mobile-workflow-heading"
          className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl overflow-hidden shadow-xs"
        >
          <div className="px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-panel)]">
            <h2
              id="mobile-workflow-heading"
              className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-secondary)]"
            >
              4-Step Guided Workflow
            </h2>
          </div>
          <ol className="divide-y divide-[var(--border)]">
            {WORKFLOW_STEPS.map((step) => (
              <li key={step.num} className="px-4 py-3.5 flex items-start gap-3">
                <span className="w-6 h-6 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent-border)] tabular-nums">
                  {step.num}
                </span>
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-[var(--fg)]">{step.title}</div>
                  <p className="text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                    {step.description}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* Privacy + AI Agent Integration */}
        <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl divide-y divide-[var(--border)] shadow-xs">
          <div className="px-4 py-3.5 flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-[var(--success-fg)] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-semibold text-[var(--fg)]">100% Local-First Privacy</div>
              <p className="text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                All image decoding, LUT rendering, and PDF generation run directly on your machine —
                your unpublished blots never leave your computer.
              </p>
            </div>
          </div>

          <div className="px-4 py-3.5 flex items-start gap-3">
            <Terminal className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-semibold text-[var(--fg)]">
                Desktop Launcher &amp; AI Agent MCP Server
              </div>
              <p className="text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                Run zero-install in any desktop browser, use the one-click macOS launcher for direct
                folder saving, or connect BlotWizard&apos;s MCP server to Claude Code, Codex, or
                Antigravity.{' '}
                <a
                  href={GITHUB_INSTALL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--accent-text)] hover:underline font-medium"
                >
                  Setup guide →
                </a>
              </p>
            </div>
          </div>
        </section>

        {/* Escape Hatch */}
        <section className="pt-1 text-center space-y-2">
          <button
            id="mobile-continue-workspace-btn"
            type="button"
            onClick={onContinueToWorkspace}
            className="w-full min-h-[42px] px-4 py-2.5 rounded-xl text-xs font-medium text-[var(--fg-secondary)] hover:text-[var(--fg)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>{hasActiveWorkspace ? 'Return to workspace' : 'Open desktop workspace anyway'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <p className="text-[11px] text-[var(--fg-muted)]">
            For tablets or a quick peek — full editor controls are sized for wide screens.
          </p>
        </section>

        {/* Footer Credits */}
        <footer className="pt-3 border-t border-[var(--border)] text-center space-y-1.5 text-[11px] text-[var(--fg-muted)]">
          <div>
            Created by{' '}
            <a
              href={AUTHOR_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--fg-secondary)] hover:text-[var(--accent-text)] hover:underline font-medium"
            >
              Benjamin Reisman, MD PhD
            </a>
          </div>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <span>MIT License</span>
            <span aria-hidden="true">·</span>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--accent-text)] hover:underline"
            >
              GitHub
            </a>
            <span aria-hidden="true">·</span>
            <a
              href={GITHUB_ISSUES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--accent-text)] hover:underline"
            >
              Report an Issue
            </a>
          </div>
        </footer>
      </main>
    </div>
  );
};
