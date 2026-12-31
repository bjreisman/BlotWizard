import React, { useRef } from 'react';
import {
  BookOpen,
  Download,
  FolderOpen,
  Layers,
  LayoutPanelTop,
  Redo2,
  Save,
  Undo2,
  Upload,
} from 'lucide-react';
import { triggerDownload } from '../lib/rasterExporter';
import { useProjectStore, type WorkspaceTab } from '../store/useProjectStore';

export const TopBar: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bundleInputRef = useRef<HTMLInputElement>(null);

  const activeTab = useProjectStore((s) => s.activeTab);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const importFiles = useProjectStore((s) => s.importFiles);
  const loadBundle = useProjectStore((s) => s.loadBundle);
  const saveBundle = useProjectStore((s) => s.saveBundle);
  const metadata = useProjectStore((s) => s.metadata);
  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const pastLen = useProjectStore((s) => s.past.length);
  const futureLen = useProjectStore((s) => s.future.length);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const setExportModalOpen = useProjectStore((s) => s.setExportModalOpen);
  const showToast = useProjectStore((s) => s.showToast);

  const handleSaveBundle = async () => {
    const bytes = await saveBundle();
    const safeName = (metadata.notebookId || metadata.title || 'project')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 48);
    triggerDownload(bytes, `${safeName}.wbs.zip`, 'application/zip');
    showToast('Saved portable .wbs.zip bundle');
  };

  const tabs: { id: WorkspaceTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'blots', label: '1. Blots & Strips', icon: <Layers className="w-3.5 h-3.5" />, badge: strips.length || undefined },
    { id: 'figure', label: '2. Figure Composer', icon: <LayoutPanelTop className="w-3.5 h-3.5" /> },
    { id: 'notebook', label: '3. Lab Notebook & Audit', icon: <BookOpen className="w-3.5 h-3.5" /> },
  ];

  return (
    <header className="h-12 shrink-0 bg-[#141720] border-b border-[#252B38] px-3 flex items-center justify-between gap-3 select-none">
      {/* Left: Branding */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-7 h-7 rounded-md bg-gradient-to-br from-cyan-500 to-emerald-500 flex items-center justify-center shadow-sm shadow-cyan-500/20">
          <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#0B0E14]" fill="currentColor">
            <rect x="3" y="5" width="18" height="2.4" rx="0.8" />
            <rect x="3" y="10.8" width="13" height="2.4" rx="0.8" />
            <rect x="3" y="16.6" width="18" height="2.4" rx="0.8" opacity="0.65" />
          </svg>
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold tracking-tight text-slate-100">WBStudio</div>
          <div className="text-[10px] text-slate-400 truncate max-w-[160px]">
            {metadata.notebookId ? metadata.notebookId : 'Reproducible Western Blots'}
          </div>
        </div>
      </div>

      {/* Center: 3-Step Workflow Tabs */}
      <nav className="flex items-center bg-[#0D1017] border border-[#252B38] rounded-lg p-0.5 gap-0.5">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                active
                  ? 'bg-[#1E2433] text-cyan-300 shadow-sm border border-[#2E384D]'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#161B26] border border-transparent'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                    active ? 'bg-cyan-500/20 text-cyan-200' : 'bg-slate-700/60 text-slate-300'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Right: Actions */}
      <div className="flex items-center gap-1.5">
        <div className="flex items-center border-r border-[#252B38] pr-1.5 mr-0.5 gap-0.5">
          <button
            onClick={undo}
            disabled={pastLen === 0}
            title="Undo (Ctrl/Cmd+Z)"
            className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-[#1E2433] disabled:opacity-30 disabled:pointer-events-none"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={redo}
            disabled={futureLen === 0}
            title="Redo (Ctrl/Cmd+Shift+Z)"
            className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-[#1E2433] disabled:opacity-30 disabled:pointer-events-none"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".zip,.tif,.tiff,.png,.jpg,.jpeg,.webp"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void importFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          className="px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-200 bg-[#1C2130] hover:bg-[#252C3E] border border-[#2D3548] flex items-center gap-1.5 transition-colors"
        >
          <Upload className="w-3.5 h-3.5 text-cyan-400" />
          <span>Import Blot</span>
        </button>

        <input
          ref={bundleInputRef}
          type="file"
          accept=".zip"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void loadBundle(f);
            e.target.value = '';
          }}
        />
        <button
          onClick={() => bundleInputRef.current?.click()}
          title="Open WBStudio project (.wbs.zip)"
          className="p-1.5 rounded-md text-slate-300 bg-[#1C2130] hover:bg-[#252C3E] border border-[#2D3548]"
        >
          <FolderOpen className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => void handleSaveBundle()}
          disabled={blots.length === 0}
          title="Save portable project bundle (.wbs.zip)"
          className="p-1.5 rounded-md text-slate-300 bg-[#1C2130] hover:bg-[#252C3E] border border-[#2D3548] disabled:opacity-40"
        >
          <Save className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setExportModalOpen(true)}
          disabled={strips.length === 0}
          className="ml-1 px-3 py-1.5 rounded-md text-xs font-semibold text-[#0B0E14] bg-cyan-400 hover:bg-cyan-300 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-1.5 shadow-sm transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export</span>
        </button>
      </div>
    </header>
  );
};
