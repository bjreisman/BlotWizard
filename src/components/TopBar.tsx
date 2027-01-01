import React, { useRef } from 'react';
import {
  BarChart3,
  Check,
  Download,
  Folder,
  Info,
  Layers,
  LayoutPanelTop,
  Moon,
  Redo2,
  Settings,
  ShieldCheck,
  Sun,
  Undo2,
  Upload,
} from 'lucide-react';
import { revealPathInFinder } from '../lib/workspaceFs';
import { useProjectStore, type WorkspaceTab } from '../store/useProjectStore';
import { BlotWizardLogo } from './BlotWizardLogo';

export const TopBar: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeTab = useProjectStore((s) => s.activeTab);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const theme = useProjectStore((s) => s.theme);
  const toggleTheme = useProjectStore((s) => s.toggleTheme);
  const importViaNativeOrFallback = useProjectStore((s) => s.importViaNativeOrFallback);
  const importFiles = useProjectStore((s) => s.importFiles);
  const blotCount = useProjectStore((s) => s.blots.length);
  const stripCount = useProjectStore((s) => s.strips.length);
  const workspaceDirPath = useProjectStore((s) => s.workspaceDirPath);
  const localFsAvailable = useProjectStore((s) => s.localFsAvailable);
  const chooseWorkspaceFolder = useProjectStore((s) => s.chooseWorkspaceFolder);
  const pastLen = useProjectStore((s) => s.past.length);
  const futureLen = useProjectStore((s) => s.future.length);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const setExportModalOpen = useProjectStore((s) => s.setExportModalOpen);
  const setAboutModalOpen = useProjectStore((s) => s.setAboutModalOpen);
  const setPreferencesModalOpen = useProjectStore((s) => s.setPreferencesModalOpen);

  const handleImportClick = async () => {
    const handled = await importViaNativeOrFallback();
    if (!handled) fileInputRef.current?.click();
  };

  const folderShort = workspaceDirPath
    ? workspaceDirPath.split('/').filter(Boolean).pop() || workspaceDirPath
    : null;

  const isDark = theme === 'dark';

  const steps: { id: WorkspaceTab; num: number; label: string; icon: React.ReactNode; done: boolean; badge?: number }[] = [
    {
      id: 'import',
      num: 1,
      label: 'Import',
      icon: <Upload className="w-3 h-3" />,
      done: blotCount > 0,
    },
    {
      id: 'blots',
      num: 2,
      label: 'Process Strips',
      icon: <Layers className="w-3 h-3" />,
      done: stripCount > 0,
      badge: stripCount || undefined,
    },
    {
      id: 'figure',
      num: 3,
      label: 'Compose Figure',
      icon: <LayoutPanelTop className="w-3 h-3" />,
      done: false,
    },
    {
      id: 'export',
      num: 4,
      label: 'Audit & Export',
      icon: <ShieldCheck className="w-3 h-3" />,
      done: false,
    },
  ];

  return (
    <header className="h-12 shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)] px-3 flex items-center justify-between gap-2 select-none shadow-[0_1px_2px_rgba(0,0,0,0.04)] overflow-x-auto overflow-y-hidden">
      {/* Left: Branding */}
      <div className="flex items-center gap-2 shrink-0">
        <BlotWizardLogo size={30} variant="mark" theme={theme} className="shrink-0" />
        <div className="leading-tight whitespace-nowrap">
          <div className="text-[13px] font-semibold tracking-tight text-[var(--fg)]">BlotWizard</div>
          <div className="text-[10px] text-[var(--fg-muted)]">Western Blot Builder</div>
        </div>
      </div>

      {/* Center: 4-Step Guided Stepper + Optional Quantify */}
      <div className="flex items-center gap-1.5 shrink-0">
        <nav className="flex items-center bg-[var(--bg-panel-bar)] border border-[var(--border)] rounded-lg p-0.5 gap-0.5 whitespace-nowrap">
          {steps.map((step, i) => {
            const active = activeTab === step.id;
            return (
              <React.Fragment key={step.id}>
                <button
                  onClick={() => setActiveTab(step.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-[var(--bg-card)] text-[var(--fg)] border border-[var(--border-strong)] shadow-xs'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)] border border-transparent'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : step.done
                          ? 'bg-[var(--success-bg)] text-[var(--success-fg)] border border-[var(--success-border)]'
                          : 'bg-[var(--bg-surface)] text-[var(--fg-muted)]'
                    }`}
                  >
                    {step.done && !active ? <Check className="w-2.5 h-2.5" /> : step.num}
                  </span>
                  <span>{step.label}</span>
                  {step.badge !== undefined && (
                    <span className="text-[10px] px-1 rounded bg-[var(--accent-soft)] text-[var(--accent-text)] tabular-nums">
                      {step.badge}
                    </span>
                  )}
                </button>
                {i < steps.length - 1 && <span className="text-[var(--fg-muted)] opacity-50 text-[10px] px-0.5">›</span>}
              </React.Fragment>
            );
          })}
        </nav>

        <button
          onClick={() => setActiveTab('quantify')}
          title="Optional densitometry & loading-control quantification"
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
            activeTab === 'quantify'
              ? 'bg-[var(--bg-card)] text-[var(--accent-text)] border-[var(--accent-border)] shadow-xs'
              : 'bg-[var(--bg-panel-bar)] text-[var(--fg-secondary)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)] border-[var(--border)]'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5 text-[var(--accent-text)]" />
          <span>Quantify</span>
          <span className="text-[9px] uppercase tracking-wider px-1 rounded bg-[var(--bg-surface)] text-[var(--fg-muted)]">
            Opt
          </span>
        </button>
      </div>

      {/* Right: Theme Slider + Workspace Folder + Actions */}
      <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
        {/* Preferences / Defaults Button */}
        <button
          type="button"
          onClick={() => setPreferencesModalOpen(true)}
          title="Saved Defaults & Preferences"
          aria-label="Open Saved Defaults and Preferences"
          className="px-2 py-1 rounded text-[11px] font-medium text-[var(--fg-secondary)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg)] border border-[var(--border)] flex items-center gap-1 shrink-0"
        >
          <Settings className="w-3.5 h-3.5 text-[var(--accent-text)]" />
          <span className="hidden lg:inline">Defaults</span>
        </button>

        {/* About Button */}
        <button
          type="button"
          onClick={() => setAboutModalOpen(true)}
          title="About BlotWizard"
          className="px-2 py-1 rounded text-[11px] font-medium text-[var(--fg-secondary)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg)] border border-[var(--border)] flex items-center gap-1 shrink-0"
        >
          <Info className="w-3.5 h-3.5 text-[var(--accent-text)]" />
          <span className="hidden lg:inline">About</span>
        </button>

        {/* Light / Dark Mode Slider */}
        <button
          type="button"
          role="switch"
          aria-checked={isDark}
          aria-label="Toggle dark mode"
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          onClick={toggleTheme}
          className="relative h-7 w-[54px] rounded-full bg-[var(--bg-panel-bar)] border border-[var(--border-strong)] p-0.5 flex items-center justify-between transition-colors cursor-pointer shrink-0"
        >
          <Sun className={`w-3.5 h-3.5 ml-1 z-10 transition-colors ${!isDark ? 'text-amber-600' : 'text-[var(--fg-muted)] opacity-60'}`} />
          <Moon className={`w-3.5 h-3.5 mr-1 z-10 transition-colors ${isDark ? 'text-sky-300' : 'text-[var(--fg-muted)] opacity-55'}`} />
          <span
            className={`absolute top-[2px] left-[2px] w-[22px] h-[22px] rounded-full bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-sm transition-transform duration-200 ${
              isDark ? 'translate-x-[26px]' : 'translate-x-0'
            }`}
          />
        </button>

        {(localFsAvailable || workspaceDirPath) && (
          <button
            onClick={() => {
              if (workspaceDirPath && localFsAvailable && workspaceDirPath.startsWith('/')) {
                void revealPathInFinder(workspaceDirPath);
              } else {
                void chooseWorkspaceFolder();
              }
            }}
            title={
              workspaceDirPath
                ? `Output folder: ${workspaceDirPath} (click to reveal in Finder)`
                : 'Choose output folder on disk'
            }
            className="hidden xl:flex items-center gap-1.5 px-2 py-1 rounded text-[11px] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--fg-secondary)] max-w-[155px]"
          >
            <Folder className={`w-3.5 h-3.5 shrink-0 ${workspaceDirPath ? 'text-[var(--folder-fg)]' : 'text-[var(--fg-muted)]'}`} />
            <span className="truncate">{folderShort || 'Set Output Folder'}</span>
          </button>
        )}

        <div className="flex items-center border-r border-[var(--border)] pr-1 mr-0.5 gap-0.5">
          <button
            onClick={undo}
            disabled={pastLen === 0}
            title="Undo (Cmd/Ctrl+Z)"
            className="p-1.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={redo}
            disabled={futureLen === 0}
            title="Redo (Cmd/Ctrl+Shift+Z)"
            className="p-1.5 rounded text-[var(--fg-muted)] hover:text-[var(--fg)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".zip,.scn,.mscn,.tif,.tiff,.png,.jpg,.jpeg,.webp,.xlsx,.csv"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void importFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          onClick={() => void handleImportClick()}
          title="Import LI-COR .zip, Bio-Rad .scn/.mscn, TIFF/PNG scans, Excel (.xlsx), or saved .bwz.zip bundle"
          className="px-2.5 py-1.5 rounded text-xs font-medium text-[var(--fg)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] flex items-center gap-1.5"
        >
          <Upload className="w-3.5 h-3.5 text-[var(--accent-text)]" />
          <span>Import</span>
        </button>

        <button
          onClick={() => setExportModalOpen(true)}
          disabled={stripCount === 0}
          className="px-2.5 py-1.5 rounded text-xs font-semibold text-[var(--accent-fg)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 flex items-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Quick Export</span>
        </button>
      </div>
    </header>
  );
};
