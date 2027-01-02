import React, { useRef } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  FolderOpen,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  formatChannelDisplayName,
  isColorimetricOrLadderChannel,
  pickPreferredSignalChannel,
} from '../types/project';
import { generateExcelTemplateBytes } from '../lib/excelMetadata';
import { triggerDownload } from '../lib/rasterExporter';
import { revealPathInFinder } from '../lib/workspaceFs';
import { useProjectStore } from '../store/useProjectStore';

export const ImportSetupView: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bundleInputRef = useRef<HTMLInputElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);

  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const metadata = useProjectStore((s) => s.metadata);
  const suggestions = useProjectStore((s) => s.metadataSuggestions);
  const workspaceDirPath = useProjectStore((s) => s.workspaceDirPath);
  const sourceParentDir = useProjectStore((s) => s.sourceParentDir);
  const localFsAvailable = useProjectStore((s) => s.localFsAvailable);

  const importViaNativeOrFallback = useProjectStore((s) => s.importViaNativeOrFallback);
  const openSavedSessionViaNativeOrFallback = useProjectStore((s) => s.openSavedSessionViaNativeOrFallback);
  const importFiles = useProjectStore((s) => s.importFiles);
  const importExcelFile = useProjectStore((s) => s.importExcelFile);
  const mergeBlotsAsChannels = useProjectStore((s) => s.mergeBlotsAsChannels);
  const chooseWorkspaceFolder = useProjectStore((s) => s.chooseWorkspaceFolder);
  const updateMetadata = useProjectStore((s) => s.updateMetadata);
  const applyMetadataSuggestions = useProjectStore((s) => s.applyMetadataSuggestions);
  const dismissMetadataSuggestions = useProjectStore((s) => s.dismissMetadataSuggestions);
  const createStripFromBlot = useProjectStore((s) => s.createStripFromBlot);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const getProjectData = useProjectStore((s) => s.getProjectData);
  const showToast = useProjectStore((s) => s.showToast);

  const fullBlots = blots.filter((b) => !b.isPreview);
  const previewCount = blots.length - fullBlots.length;

  const handleLoadClick = async () => {
    const handled = await importViaNativeOrFallback();
    if (!handled) fileInputRef.current?.click();
  };

  const handleOpenSavedSession = async () => {
    const handled = await openSavedSessionViaNativeOrFallback();
    if (!handled) bundleInputRef.current?.click();
  };

  const handleNext = () => {
    if (strips.length === 0 && fullBlots.length > 0) {
      const first = fullBlots[0];
      const keys = Object.keys(first.channels);
      const preferred = pickPreferredSignalChannel(first);
      const autoDual = keys.length >= 2 && !keys.some((k) => isColorimetricOrLadderChannel(k));
      createStripFromBlot(first.id, preferred, {
        displayMode: autoDual ? 'dual' : 'single',
      });
    }
    setActiveTab('blots');
  };

  // Detect single-channel blots sharing identical dimensions so users can combine arbitrary TIFF exports
  const mergeableGroups = React.useMemo(() => {
    const byDim = new Map<string, typeof fullBlots>();
    for (const b of fullBlots) {
      const key = `${b.width}x${b.height}`;
      const list = byDim.get(key);
      if (list) list.push(b);
      else byDim.set(key, [b]);
    }
    return Array.from(byDim.values()).filter((g) => g.length >= 2);
  }, [fullBlots]);

  const handleDownloadTemplate = () => {
    const bytes = generateExcelTemplateBytes(getProjectData());
    triggerDownload(bytes, 'BlotWizard_Metadata_Template.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    showToast('Downloaded Excel metadata template');
  };

  return (
    <main
      className="flex-1 bg-[var(--bg-app)] overflow-y-auto p-6"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files?.length) void importFiles(e.dataTransfer.files);
      }}
    >
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-[var(--fg)]">Step 1: Import Scans & Set Output Folder</h1>
            <p className="text-xs text-[var(--fg-muted)] mt-0.5">
              Load your raw LI-COR Odyssey, Bio-Rad ChemiDoc, Thermo iBright / multi-channel TIFF files, pick where linked TIFFs &amp; audit files will be saved, and optionally attach experiment metadata.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={bundleInputRef}
              type="file"
              accept=".bwz.zip,.wbs.zip,.zip"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void importFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => void handleOpenSavedSession()}
              className="shrink-0 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] text-[var(--fg)] border border-[var(--border-strong)] flex items-center gap-1.5 shadow-xs"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[var(--folder-fg)]" />
              <span>Open Saved Session (.bwz.zip)</span>
            </button>
            {blots.length > 0 && (
              <button
                onClick={handleNext}
                className="shrink-0 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] flex items-center gap-1.5 shadow-sm"
              >
                <span>Next: Process Strips</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Step 1A */}
        <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${blots.length > 0 ? 'bg-[var(--success-fg)] text-white' : 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent-border)]'}`}>
                1A
              </span>
              <div>
                <h2 className="text-sm font-semibold text-[var(--fg)]">Load Raw Blot Files</h2>
                <p className="text-[11px] text-[var(--fg-muted)]">
                  LI-COR <code className="text-[var(--code-fg)]">.zip</code>, Bio-Rad ChemiDoc <code className="text-[var(--code-fg)]">.scn</code>/<code className="text-[var(--code-fg)]">.mscn</code>, Thermo iBright / multi-channel <code className="text-[var(--code-fg)]">.tif</code>, or <code className="text-[var(--code-fg)]">.png</code>.
                </p>
              </div>
            </div>
            {blots.length > 0 && (
              <span className="text-[11px] text-[var(--success-fg)] flex items-center gap-1 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {fullBlots.length} scan{fullBlots.length === 1 ? '' : 's'} loaded
                {previewCount > 0 ? ` (+${previewCount} preview)` : ''}
              </span>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".zip,.scn,.mscn,.tif,.tiff,.png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void importFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div
            onClick={() => void handleLoadClick()}
            className="border border-dashed border-[var(--border-strong)] hover:border-[var(--accent)] bg-[var(--bg-surface)] rounded-lg p-6 text-center cursor-pointer transition-colors"
          >
            <Upload className="w-6 h-6 text-[var(--accent-text)] mx-auto mb-2" />
            <div className="text-xs font-medium text-[var(--fg)]">
              Click to choose LI-COR <span className="text-[var(--code-fg)] font-semibold">.zip</span>, Bio-Rad <span className="text-[var(--code-fg)] font-semibold">.scn/.mscn</span>, TIFF/PNG (select multiple channel TIFFs to group), or a saved <span className="text-[var(--code-fg)] font-semibold">.bwz.zip</span> session (or drag &amp; drop here)
            </div>
            <div className="text-[10px] text-[var(--fg-muted)] mt-1">
              {localFsAvailable
                ? 'Local mode active — BlotWizard detects the original folder so outputs can be saved right alongside it.'
                : 'Files are processed 100% locally in your browser and never leave your computer.'}
            </div>
          </div>

          {fullBlots.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
              {fullBlots.map((b) => (
                <div key={b.id} className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 flex items-center justify-between text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--fg)] truncate">{b.name}</div>
                    <div className="text-[10px] text-[var(--fg-muted)]">
                      {b.width}×{b.height} px · {b.acquisition.resolution || '—'} · {Object.keys(b.channels).map(formatChannelDisplayName).join(' / ')}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0 ml-2">
                    {Object.keys(b.channels).includes('700') && <span className="w-2.5 h-2.5 rounded-full bg-rose-500" title="700 nm channel" />}
                    {Object.keys(b.channels).includes('800') && <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" title="800 nm channel" />}
                    {Object.keys(b.channels).some((k) => k.toLowerCase() === 'chemi') && <span className="w-2.5 h-2.5 rounded-full bg-sky-500" title="Chemi channel" />}
                    {Object.keys(b.channels).some((k) => isColorimetricOrLadderChannel(k)) && <span className="w-2.5 h-2.5 rounded-full bg-amber-500" title="Colorimetric / marker channel" />}
                  </div>
                </div>
              ))}
            </div>
          )}

          {mergeableGroups.length > 0 && (
            <div className="flex items-center justify-between gap-2 flex-wrap pt-1 text-[11px]">
              <span className="text-[var(--fg-muted)]">
                Multiple loaded blots share identical dimensions — combine them as channels of one blot?
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {mergeableGroups.map((grp) => (
                  <button
                    key={grp.map((b) => b.id).join('-')}
                    type="button"
                    onClick={() => mergeBlotsAsChannels(grp.map((b) => b.id))}
                    className="px-2.5 py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] font-medium text-[var(--fg)]"
                  >
                    Combine {grp.length} ({grp[0].width}×{grp[0].height}) as channels
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Step 1B */}
        <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center gap-2.5">
            <span className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${workspaceDirPath ? 'bg-[var(--success-fg)] text-white' : 'bg-[var(--bg-surface)] text-[var(--fg-secondary)] border border-[var(--border)]'}`}>
              1B
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--fg)]">Output Folder (Linked TIFFs, PDF, Excel & Audit Trail)</h2>
              <p className="text-[11px] text-[var(--fg-muted)]">
                When you save in Step 4, BlotWizard writes physical <code className="text-[var(--code-fg)]">strips/*.tif</code>, <code className="text-[var(--code-fg)]">exports/*.pdf</code>, <code className="text-[var(--code-fg)]">exports/*_linked.svg</code>, <code className="text-[var(--code-fg)]">metadata_and_audit.xlsx</code>, and <code className="text-[var(--code-fg)]">audit_trail.json</code> here.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2.5">
            <FolderOpen className="w-4 h-4 text-[var(--folder-fg)] shrink-0" />
            <div className="flex-1 min-w-0">
              {workspaceDirPath ? (
                <div className="text-xs font-mono text-[var(--fg)] truncate" title={workspaceDirPath}>
                  {workspaceDirPath}
                </div>
              ) : (
                <div className="text-xs text-[var(--fg-muted)]">
                  {sourceParentDir
                    ? `Suggested alongside source: ${sourceParentDir}/BlotWizard_Output`
                    : 'Not chosen yet — click "Choose Folder" (defaults alongside your loaded file when using the local launcher).'}
                </div>
              )}
            </div>
            <button
              onClick={() => void chooseWorkspaceFolder()}
              className="px-3 py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)] shrink-0"
            >
              {workspaceDirPath ? 'Change Folder' : 'Choose Folder'}
            </button>
            {workspaceDirPath && localFsAvailable && workspaceDirPath.startsWith('/') && (
              <button
                onClick={() => void revealPathInFinder(workspaceDirPath)}
                className="px-2.5 py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg-secondary)] shrink-0"
              >
                Reveal
              </button>
            )}
          </div>
        </section>

        {/* Step 1C */}
        <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center bg-[var(--bg-surface)] text-[var(--fg-secondary)] border border-[var(--border)]">
                1C
              </span>
              <div>
                <h2 className="text-sm font-semibold text-[var(--fg)]">Experiment Metadata</h2>
                <p className="text-[11px] text-[var(--fg-muted)]">
                  Optional — enter key details now, fill per strip later, or prefill the <span className="text-[var(--sheet-fg)] font-medium">structured Excel</span> template (including the editable <code className="text-[var(--code-fg)]">Lane_Table</code> sheet for nested labels &amp; +/− matrices).
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={handleDownloadTemplate}
                className="px-2.5 py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] text-[var(--fg)] flex items-center gap-1"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--sheet-fg)]" />
                <span>Download Excel Template</span>
              </button>
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importExcelFile(f);
                  e.target.value = '';
                }}
              />
              <button
                onClick={() => excelInputRef.current?.click()}
                className="px-2.5 py-1 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] text-[var(--fg)]"
              >
                Import Excel (.xlsx)
              </button>
            </div>
          </div>

          {suggestions && (suggestions.date || suggestions.notebookId || suggestions.title) && (
            <div className="bg-[var(--accent-soft)] border border-[var(--accent-border)] rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[var(--accent-text)] min-w-0">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Detected from filename:
                  {suggestions.date && <strong className="ml-1.5">Date={suggestions.date}</strong>}
                  {suggestions.notebookId && <strong className="ml-1.5">NB={suggestions.notebookId}</strong>}
                  {suggestions.title && <strong className="ml-1.5">Title={suggestions.title}</strong>}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={applyMetadataSuggestions}
                  className="px-2.5 py-1 rounded bg-[var(--accent)] text-[var(--accent-fg)] text-[11px] font-semibold hover:bg-[var(--accent-hover)]"
                >
                  Apply to Empty Fields
                </button>
                <button onClick={dismissMetadataSuggestions} className="p-1 text-[var(--accent-text)] hover:opacity-75">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            {[
              { label: 'Title', key: 'title' as const, placeholder: 'Optional experiment title' },
              { label: 'Figure / Panel', key: 'figurePanel' as const, placeholder: 'e.g. Fig. 2C' },
              { label: 'Notebook Page / ID', key: 'notebookId' as const, placeholder: 'e.g. NB-042' },
              { label: 'Date', key: 'date' as const, placeholder: 'YYYY-MM-DD' },
            ].map((f) => (
              <label key={f.key} className="space-y-1 block">
                <span className="text-[11px] text-[var(--fg-muted)]">{f.label}</span>
                <input
                  type="text"
                  value={metadata[f.key] ?? ''}
                  onChange={(e) => updateMetadata({ [f.key]: e.target.value })}
                  placeholder={f.placeholder}
                  className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 focus:outline-none focus:border-[var(--accent)]"
                />
              </label>
            ))}
          </div>
        </section>

        <div className="flex justify-end pt-1">
          <button
            onClick={handleNext}
            disabled={blots.length === 0}
            className="px-5 py-2.5 rounded-lg text-xs font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-fg)] flex items-center gap-2 shadow-sm"
          >
            <span>Next: Process Strips (Crop, Levels, MW, Antibody)</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </main>
  );
};
