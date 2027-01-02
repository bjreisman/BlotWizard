import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  FolderOutput,
  Loader2,
  Save,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  formatStripChannelHashes,
  formatStripChannelLabel,
  getStripChannelHashes,
  isStripLinear,
} from '../types/project';
import { exportAuditExcelBytes, generateExcelTemplateBytes } from '../lib/excelMetadata';
import {
  computeFigureLayout,
  formatDimInUnit,
  suggestReadableLaneTypography,
} from '../lib/figureLayout';
import { exportLayeredVectorPdf } from '../lib/pdfExporter';
import { exportFlattenedPng, exportFlattenedTiff, triggerDownload } from '../lib/rasterExporter';
import { exportSupplementPdf } from '../lib/supplementPdfExporter';
import {
  type DropdownOptionField,
  getDropdownOptions,
  getEffectiveStandardProtocol,
} from '../lib/userPreferences';
import { revealPathInFinder } from '../lib/workspaceFs';
import { useProjectStore } from '../store/useProjectStore';

export const NotebookAndExportView: React.FC = () => {
  const excelInputRef = useRef<HTMLInputElement>(null);

  const metadata = useProjectStore((s) => s.metadata);
  const suggestions = useProjectStore((s) => s.metadataSuggestions);
  const updateMetadata = useProjectStore((s) => s.updateMetadata);
  const applyMetadataSuggestions = useProjectStore((s) => s.applyMetadataSuggestions);
  const dismissMetadataSuggestions = useProjectStore((s) => s.dismissMetadataSuggestions);
  const strips = useProjectStore((s) => s.strips);
  const blots = useProjectStore((s) => s.blots);
  const lanes = useProjectStore((s) => s.lanes);
  const groups = useProjectStore((s) => s.groups);
  const annotationRows = useProjectStore((s) => s.annotationRows);
  const quantification = useProjectStore((s) => s.quantification);
  const figureSettings = useProjectStore((s) => s.figureSettings);
  const updateFigureSettings = useProjectStore((s) => s.updateFigureSettings);
  const updateStripAntibody = useProjectStore((s) => s.updateStripAntibody);
  const workspaceDirPath = useProjectStore((s) => s.workspaceDirPath);
  const localFsAvailable = useProjectStore((s) => s.localFsAvailable);
  const lastSavedFiles = useProjectStore((s) => s.lastSavedFiles);
  const linkedTiffPaths = useProjectStore((s) => s.linkedTiffPaths);
  const isSavingWorkspace = useProjectStore((s) => s.isSavingWorkspace);
  const chooseWorkspaceFolder = useProjectStore((s) => s.chooseWorkspaceFolder);
  const saveAllToWorkspace = useProjectStore((s) => s.saveAllToWorkspace);
  const runWithAlignmentReview = useProjectStore((s) => s.runWithAlignmentReview);
  const importExcelFile = useProjectStore((s) => s.importExcelFile);
  const getProjectData = useProjectStore((s) => s.getProjectData);
  const saveBundle = useProjectStore((s) => s.saveBundle);
  const showToast = useProjectStore((s) => s.showToast);
  const userPreferences = useProjectStore((s) => s.userPreferences);
  const rememberDropdownOption = useProjectStore((s) => s.rememberDropdownOption);

  const dpi = figureSettings.targetDpi ?? 300;
  const [busy, setBusy] = useState<string | null>(null);
  const [showProtocolDetails, setShowProtocolDetails] = useState(false);
  const [showAntibodyRegistry, setShowAntibodyRegistry] = useState(false);
  const [showAuditTrail, setShowAuditTrail] = useState(false);

  const standardProtocol = getEffectiveStandardProtocol(userPreferences.workflow);
  const lysisOptions = getDropdownOptions(userPreferences, 'lysisBuffer');
  const gelOptions = getDropdownOptions(userPreferences, 'gelType');
  const membraneOptions = getDropdownOptions(userPreferences, 'membrane');
  const blockingOptions = getDropdownOptions(userPreferences, 'blockingBuffer');
  const transferOptions = getDropdownOptions(userPreferences, 'transferConditions');
  const hostOptions = getDropdownOptions(userPreferences, 'primaryHost');
  const incubationOptions = getDropdownOptions(userPreferences, 'primaryIncubation');
  const secAb700Options = getDropdownOptions(userPreferences, 'secondaryAb', '700');
  const secAb800Options = getDropdownOptions(userPreferences, 'secondaryAb', '800');
  const secAbOtherOptions = getDropdownOptions(userPreferences, 'secondaryAb', 'chemi');
  const secDilutionOptions = getDropdownOptions(userPreferences, 'secondaryDilution');

  const protocolFilledCount = [
    metadata.cellLines,
    metadata.treatment,
    metadata.lysisBuffer,
    metadata.proteinLoadUg,
    metadata.gelType,
    metadata.membrane,
    metadata.blockingBuffer,
    metadata.transferConditions,
    metadata.notesMarkdown,
  ].filter((v) => v && v.trim().length > 0).length;
  const allLinear = strips.length > 0 && strips.every(isStripLinear);
  const abChannelCount = strips.reduce(
    (sum, st) => sum + (st.displayMode === 'dual' && st.antibodySecondaryChannel ? 2 : 1),
    0
  );

  const layout = useMemo(
    () => computeFigureLayout(blots, strips, lanes, groups, figureSettings, annotationRows, quantification),
    [blots, strips, lanes, groups, figureSettings, annotationRows, quantification]
  );
  const unit = figureSettings.displayUnit ?? 'mm';

  const blotMap = new Map(blots.map((b) => [b.id, b]));
  const baseName =
    (metadata.notebookId || metadata.title || 'blotwizard_figure')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'blotwizard_figure';

  const runDl = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  const field = (
    label: string,
    key: keyof typeof metadata,
    placeholder = '',
    listId?: string,
    rememberField?: DropdownOptionField
  ) => (
    <label className="space-y-1 block">
      <span className="text-[11px] font-medium text-[var(--fg-muted)]">{label}</span>
      <input
        type="text"
        list={listId}
        value={metadata[key] ?? ''}
        onChange={(e) => updateMetadata({ [key]: e.target.value })}
        onBlur={
          rememberField ? (e) => rememberDropdownOption(rememberField, e.target.value) : undefined
        }
        placeholder={placeholder}
        className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded px-2.5 py-1.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 focus:outline-none focus:border-[var(--accent)]"
      />
    </label>
  );

  const handleFillEmptyStandardMetadata = () => {
    const patch: Partial<typeof metadata> = {};
    if (!metadata.gelType.trim() && standardProtocol.gelType) {
      patch.gelType = standardProtocol.gelType;
    }
    if (!metadata.transferConditions.trim() && standardProtocol.transferConditions) {
      patch.transferConditions = standardProtocol.transferConditions;
    }
    if (!metadata.blockingBuffer.trim() && standardProtocol.blockingBuffer) {
      patch.blockingBuffer = standardProtocol.blockingBuffer;
    }
    if (!metadata.membrane.trim() && standardProtocol.membrane) {
      patch.membrane = standardProtocol.membrane;
    }
    if (!metadata.lysisBuffer.trim() && standardProtocol.lysisBuffer) {
      patch.lysisBuffer = standardProtocol.lysisBuffer;
    }
    if (Object.keys(patch).length > 0) {
      updateMetadata(patch);
      showToast('Filled empty standard workflow fields');
    } else {
      showToast('Standard metadata fields already populated');
    }
  };

  return (
    <main className="flex-1 bg-[var(--bg-app)] overflow-y-auto p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* ① Output Folder & Export Hub */}
        <section className="bg-[var(--bg-card)] border border-[var(--accent-border)] rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-[var(--warn-bg)] border border-[var(--warn-border)] flex items-center justify-center">
                <FolderOutput className="w-4 h-4 text-[var(--folder-fg)]" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[var(--fg)]">Output Folder — Linked TIFFs, Vector Files & Audit Trail</h2>
                <p className="text-[11px] text-[var(--fg-muted)]">
                  Saves physical uncompressed <code className="text-[var(--code-fg)]">strips/*.tif</code>, <code className="text-[var(--code-fg)]">exports/*.pdf</code>, <code className="text-[var(--code-fg)]">exports/*_linked.svg</code>, <code className="text-[var(--code-fg)]">metadata_and_audit.xlsx</code>, and <code className="text-[var(--code-fg)]">audit_trail.json</code> right to disk.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2.5 flex-wrap">
            <FolderOpen className="w-4 h-4 text-[var(--folder-fg)] shrink-0" />
            <div className="flex-1 min-w-[200px] text-xs font-mono text-[var(--fg)] truncate" title={workspaceDirPath || ''}>
              {workspaceDirPath || 'No output folder chosen yet'}
            </div>
            <button onClick={() => void chooseWorkspaceFolder()} className="px-2.5 py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]">
              {workspaceDirPath ? 'Change Folder' : 'Choose Folder'}
            </button>
            {workspaceDirPath && localFsAvailable && workspaceDirPath.startsWith('/') && (
              <button onClick={() => void revealPathInFinder(workspaceDirPath)} className="px-2.5 py-1.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg-secondary)]">
                Reveal in Finder
              </button>
            )}
            <button
              onClick={() => void saveAllToWorkspace()}
              disabled={isSavingWorkspace || strips.length === 0}
              className="px-3.5 py-1.5 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-fg)] text-xs font-semibold flex items-center gap-1.5"
            >
              {isSavingWorkspace ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save All Files to Folder</span>
            </button>
          </div>

          {lastSavedFiles.length > 0 && (
            <div className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg p-3 space-y-1.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--success-fg)]">
                Files Written on Disk ({lastSavedFiles.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-1 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                {lastSavedFiles.map((fp) => (
                  <div key={fp} className="flex items-center justify-between gap-2 bg-[var(--bg-card)] border border-[var(--border)] rounded px-2 py-1 truncate">
                    <span className="truncate" title={fp}>{fp.split('/').slice(-2).join('/')}</span>
                    {localFsAvailable && fp.startsWith('/') && (
                      <button onClick={() => void revealPathInFinder(fp)} className="text-[10px] font-sans text-[var(--accent-text)] hover:underline shrink-0">
                        Reveal
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {layout.hasLabelCollisions && (
            <div className="bg-[var(--warn-bg)] border border-[var(--warn-fg)]/40 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs text-[var(--warn-fg)]">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {layout.labelCollisions.length} lane label pair
                  {layout.labelCollisions.length === 1 ? '' : 's'} overlap at the current strip width
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const fix = suggestReadableLaneTypography(
                    blots,
                    strips,
                    lanes,
                    groups,
                    figureSettings,
                    annotationRows,
                    quantification
                  );
                  if (!fix) return;
                  updateFigureSettings(fix.patch);
                  showToast('Auto-fitted lane labels to prevent overlap');
                }}
                className="shrink-0 px-2.5 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--warn-border)] text-[var(--fg)] text-[11px] font-medium"
              >
                Auto-fit Labels
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-1">
            <button disabled={strips.length === 0 || Boolean(busy)} onClick={() => void runWithAlignmentReview('PDF export', () => runDl('pdf', async () => { const bytes = await exportLayeredVectorPdf(getProjectData(), { clipMode: 'full' }); triggerDownload(bytes, `${baseName}.pdf`, 'application/pdf'); showToast('Downloaded Layered Vector PDF'); }))} className="p-2.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-left flex items-center gap-2 disabled:opacity-40">
              {busy === 'pdf' ? <Loader2 className="w-4 h-4 text-[var(--accent-text)] animate-spin" /> : <FileText className="w-4 h-4 text-[var(--accent-text)] shrink-0" />}
              <div className="text-[11px]">
                <div className="font-semibold text-[var(--fg)]">Layered PDF</div>
                <div className="text-[10px] text-[var(--fg-muted)]">Vector masks</div>
              </div>
            </button>

            <button disabled={strips.length === 0 || Boolean(busy)} onClick={() => void runWithAlignmentReview('Audit PDF export', () => runDl('supp', async () => { const bytes = await exportSupplementPdf(getProjectData()); triggerDownload(bytes, `${baseName}_SourceData_Audit.pdf`, 'application/pdf'); showToast('Downloaded Audit Supplement PDF'); }))} className="p-2.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-left flex items-center gap-2 disabled:opacity-40">
              {busy === 'supp' ? <Loader2 className="w-4 h-4 text-[var(--info-fg)] animate-spin" /> : <ShieldCheck className="w-4 h-4 text-[var(--info-fg)] shrink-0" />}
              <div className="text-[11px]">
                <div className="font-semibold text-[var(--fg)]">Audit PDF</div>
                <div className="text-[10px] text-[var(--fg-muted)]">Uncropped blots</div>
              </div>
            </button>

            <button disabled={strips.length === 0 || Boolean(busy)} onClick={() => void runWithAlignmentReview('Excel export', () => runDl('xlsx', async () => { const bytes = exportAuditExcelBytes(getProjectData(), linkedTiffPaths); triggerDownload(bytes, `${baseName}_Audit.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); showToast('Downloaded Excel Audit Workbook'); }))} className="p-2.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-left flex items-center gap-2 disabled:opacity-40">
              <FileSpreadsheet className="w-4 h-4 text-[var(--sheet-fg)] shrink-0" />
              <div className="text-[11px]">
                <div className="font-semibold text-[var(--fg)]">Excel Audit</div>
                <div className="text-[10px] text-[var(--fg-muted)]">Metadata + audit .xlsx</div>
              </div>
            </button>

            <button disabled={blots.length === 0 || Boolean(busy)} onClick={() => void runDl('zip', async () => { const bytes = await saveBundle(); triggerDownload(bytes, `${baseName}.bwz.zip`, 'application/zip'); showToast('Downloaded portable .bwz.zip archive'); })} className="p-2.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-left flex items-center gap-2 disabled:opacity-40">
              <FileArchive className="w-4 h-4 text-[var(--violet-fg)] shrink-0" />
              <div className="text-[11px]">
                <div className="font-semibold text-[var(--fg)]">.bwz.zip Bundle</div>
                <div className="text-[10px] text-[var(--fg-muted)]">Raw + edits</div>
              </div>
            </button>
          </div>

          <div className="flex items-center justify-between flex-wrap gap-2 text-[11px]">
            <span className="text-[var(--fg-muted)] tabular-nums">
              {layout.placedStrips.length > 0 && (
                <>
                  Figure: <strong className="text-[var(--fg)]">{formatDimInUnit(layout.widthPt, unit)} × {formatDimInUnit(layout.heightPt, unit)} {unit}</strong>
                  {' · '}
                  {layout.anyBlotLimited
                    ? `Blots at ${Math.round(layout.minOutputDpi)} DPI (native limit)`
                    : `Output ${dpi} DPI`}
                </>
              )}
            </span>
            <div className="flex items-center gap-2">
              <span className="text-[var(--fg-muted)]">Output DPI:</span>
              {([300, 600] as const).map((v) => (
                <button key={v} onClick={() => updateFigureSettings({ targetDpi: v })} className={`px-1.5 py-0.5 rounded border ${dpi === v ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium' : 'border-[var(--border)] text-[var(--fg-muted)]'}`}>
                  {v} DPI
                </button>
              ))}
              <button disabled={strips.length === 0} onClick={() => void runWithAlignmentReview('PNG export', () => runDl('png', async () => { const blob = await exportFlattenedPng(getProjectData(), dpi); triggerDownload(blob, `${baseName}_${dpi}dpi.png`, 'image/png'); }))} className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--fg)] disabled:opacity-40">PNG</button>
              <button disabled={strips.length === 0} onClick={() => void runWithAlignmentReview('TIFF export', () => runDl('tiff', async () => { const bytes = exportFlattenedTiff(getProjectData(), dpi); triggerDownload(bytes, `${baseName}_${dpi}dpi.tif`, 'image/tiff'); }))} className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--fg)] disabled:opacity-40">TIFF</button>
            </div>
          </div>
        </section>

        {/* ② Experiment Metadata */}
        <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--fg)]">Experiment Metadata</h2>
              <p className="text-xs text-[var(--fg-muted)] mt-0.5">
                Fill manually, pick a standard workflow preset, or use the <span className="text-[var(--sheet-fg)] font-medium">structured Excel</span> workbook (includes editable <code className="text-[var(--code-fg)]">Lane_Table</code> sheet for nested labels &amp; +/− matrices).
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button onClick={() => { const bytes = generateExcelTemplateBytes(getProjectData()); triggerDownload(bytes, 'BlotWizard_Metadata_Template.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); showToast('Downloaded Excel template'); }} className="px-2.5 py-1.5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)] flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--sheet-fg)]" />
                <span>Export Template</span>
              </button>
              <input ref={excelInputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importExcelFile(f); e.target.value = ''; }} />
              <button onClick={() => excelInputRef.current?.click()} className="px-2.5 py-1.5 rounded bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]">
                Import Excel (.xlsx)
              </button>
            </div>
          </div>

          {suggestions && (suggestions.date || suggestions.notebookId || suggestions.title) && (
            <div className="bg-[var(--accent-soft)] border border-[var(--accent-border)] rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[var(--accent-text)] min-w-0">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Filename suggestions:
                  {suggestions.date && <strong className="ml-1.5">{suggestions.date}</strong>}
                  {suggestions.notebookId && <strong className="ml-1.5">{suggestions.notebookId}</strong>}
                  {suggestions.title && <strong className="ml-1.5">{suggestions.title}</strong>}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button onClick={applyMetadataSuggestions} className="px-2 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-fg)] text-[11px] font-semibold">Apply</button>
                <button onClick={dismissMetadataSuggestions} className="p-0.5 text-[var(--accent-text)] hover:opacity-75"><X className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            {field('Figure / Experiment Title', 'title', 'e.g. Target KO screen')}
            {field('Figure / Panel', 'figurePanel', 'e.g. Fig. 2C')}
            {field('Notebook Page / ID', 'notebookId', 'e.g. NB-042')}
            {field('Experiment Date', 'date', 'YYYY-MM-DD')}
            {field('Researcher', 'researcher', 'Name / Initials')}
          </div>

          <button
            type="button"
            onClick={() => setShowProtocolDetails((v) => !v)}
            className="w-full py-1.5 px-3 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-xs text-[var(--fg-secondary)] flex items-center justify-between"
          >
            <span className="flex items-center gap-1.5 font-medium">
              {showProtocolDetails ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              Protocol Details &amp; Notes
            </span>
            <span className="text-[11px] text-[var(--fg-muted)] tabular-nums">
              {protocolFilledCount}/9 filled
            </span>
          </button>

          {showProtocolDetails && (
            <div className="space-y-4 pt-1">
              <div className="flex items-center flex-wrap gap-1.5 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-[11px]">
                <span className="text-[var(--fg-muted)] font-medium mr-1">Standard Workflow Suggestions:</span>
                <button
                  type="button"
                  onClick={() =>
                    updateMetadata({ transferConditions: standardProtocol.transferConditions })
                  }
                  className="px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--fg)]"
                >
                  Transfer: {standardProtocol.transferConditions}
                </button>
                <button
                  type="button"
                  onClick={() => updateMetadata({ gelType: standardProtocol.gelType })}
                  className="px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--fg)]"
                >
                  Gel: {standardProtocol.gelType}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateMetadata({ blockingBuffer: standardProtocol.blockingBuffer })
                  }
                  className="px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--fg)]"
                >
                  Blocking: {standardProtocol.blockingBuffer}
                </button>
                {standardProtocol.membrane && (
                  <button
                    type="button"
                    onClick={() => updateMetadata({ membrane: standardProtocol.membrane })}
                    className="px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--fg)]"
                  >
                    Membrane: {standardProtocol.membrane}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleFillEmptyStandardMetadata}
                  className="ml-auto px-2.5 py-0.5 rounded bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[var(--accent-text)] font-medium"
                >
                  Fill Empty Standard Fields
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                {field('Cell Lines / Samples', 'cellLines', 'e.g. MOLM-14, MV-411')}
                {field('Treatment / Timepoint', 'treatment', 'e.g. Drug A 1 μM, 30 min')}
                {field(
                  'Lysis Buffer',
                  'lysisBuffer',
                  `e.g. ${standardProtocol.lysisBuffer || 'RIPA + inhibitors'}`,
                  'bwz-meta-lysis',
                  'lysisBuffer'
                )}
                {field('Protein Loaded (μg)', 'proteinLoadUg', 'e.g. 20')}
                {field(
                  'Gel Type',
                  'gelType',
                  `e.g. ${standardProtocol.gelType}`,
                  'bwz-meta-gel',
                  'gelType'
                )}
                {field(
                  'Membrane',
                  'membrane',
                  `e.g. ${standardProtocol.membrane || 'iBlot3 Nitrocellulose'}`,
                  'bwz-meta-membrane',
                  'membrane'
                )}
                {field(
                  'Blocking Buffer',
                  'blockingBuffer',
                  `e.g. ${standardProtocol.blockingBuffer}`,
                  'bwz-meta-blocking',
                  'blockingBuffer'
                )}
                {field(
                  'Transfer Conditions',
                  'transferConditions',
                  `e.g. ${standardProtocol.transferConditions}`,
                  'bwz-meta-transfer',
                  'transferConditions'
                )}
              </div>

              <label className="space-y-1 block">
                <span className="text-[11px] font-medium text-[var(--fg-muted)]">Protocol & Bench Notes (Markdown)</span>
                <textarea rows={3} value={metadata.notesMarkdown} onChange={(e) => updateMetadata({ notesMarkdown: e.target.value })} placeholder="Observations, re-probing order, antibody lots, or exclusions..." className="w-full bg-[var(--bg-input)] border border-[var(--border)] rounded-md p-2.5 text-xs text-[var(--fg)] placeholder:text-[var(--fg-muted)] placeholder:opacity-60 font-mono focus:outline-none focus:border-[var(--accent)]" />
              </label>
            </div>
          )}

          <datalist id="bwz-meta-lysis">
            {lysisOptions.map((v) => <option key={v} value={v} />)}
          </datalist>
          <datalist id="bwz-meta-gel">
            {gelOptions.map((v) => <option key={v} value={v} />)}
          </datalist>
          <datalist id="bwz-meta-membrane">
            {membraneOptions.map((v) => <option key={v} value={v} />)}
          </datalist>
          <datalist id="bwz-meta-blocking">
            {blockingOptions.map((v) => <option key={v} value={v} />)}
          </datalist>
          <datalist id="bwz-meta-transfer">
            {transferOptions.map((v) => <option key={v} value={v} />)}
          </datalist>
        </section>

        {/* ③ Antibody Registry (collapsible) */}
        <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowAntibodyRegistry((v) => !v)}
              className="flex items-center gap-2 text-left"
            >
              {showAntibodyRegistry ? <ChevronDown className="w-4 h-4 text-[var(--fg-muted)]" /> : <ChevronRight className="w-4 h-4 text-[var(--fg-muted)]" />}
              <div>
                <h2 className="text-sm font-semibold text-[var(--fg)]">Antibody &amp; Probing Registry</h2>
                <p className="text-xs text-[var(--fg-muted)] mt-0.5">
                  {abChannelCount} channel{abChannelCount === 1 ? '' : 's'} · Synced live with Step 2 (Process Strips)
                </p>
              </div>
            </button>
          </div>
          {showAntibodyRegistry && (strips.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)] py-3">No protein strips created yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">
                    <th className="py-2 pr-2">Strip (Ch)</th>
                    <th className="py-2 px-1">Target</th>
                    <th className="py-2 px-1">Vendor</th>
                    <th className="py-2 px-1">Catalog #</th>
                    <th className="py-2 px-1">Host</th>
                    <th className="py-2 px-1">Dilution</th>
                    <th className="py-2 px-1">Incubation</th>
                    <th className="py-2 px-1">Secondary Ab</th>
                    <th className="py-2 pl-1">Sec. Dil.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {strips.flatMap((st) => {
                    const rows: {
                      key: string;
                      label: string;
                      channelKey: string;
                      ab: typeof st.antibody;
                      isSec: boolean;
                    }[] = [];
                    if (st.displayMode === 'dual' && st.dualChannels) {
                      rows.push({
                        key: `${st.id}-a`,
                        label: `${st.name} (${st.dualChannels.ch700Key})`,
                        channelKey: st.dualChannels.ch700Key,
                        ab: st.antibody,
                        isSec: false,
                      });
                      if (st.antibodySecondaryChannel) {
                        rows.push({
                          key: `${st.id}-b`,
                          label: `${st.name} (${st.dualChannels.ch800Key})`,
                          channelKey: st.dualChannels.ch800Key,
                          ab: st.antibodySecondaryChannel,
                          isSec: true,
                        });
                      }
                    } else {
                      rows.push({
                        key: st.id,
                        label: `${st.name} (${st.channel})`,
                        channelKey: st.channel,
                        ab: st.antibody,
                        isSec: false,
                      });
                    }
                    const rememberMap: Partial<Record<keyof typeof st.antibody, DropdownOptionField>> = {
                      primaryHost: 'primaryHost',
                      primaryIncubation: 'primaryIncubation',
                      secondaryAb: 'secondaryAb',
                      secondaryDilution: 'secondaryDilution',
                    };
                    return rows.map((row) => {
                      const chLower = row.channelKey.trim().toLowerCase();
                      const secListId =
                        chLower === '700' || chLower.startsWith('700')
                          ? 'bwz-reg-sec-ab-700'
                          : chLower === '800' || chLower.startsWith('800')
                            ? 'bwz-reg-sec-ab-800'
                            : 'bwz-reg-sec-ab-other';
                      const listMap: Partial<Record<keyof typeof st.antibody, string>> = {
                        primaryHost: 'bwz-reg-host',
                        primaryIncubation: 'bwz-reg-incubation',
                        secondaryAb: secListId,
                        secondaryDilution: 'bwz-reg-sec-dil',
                      };
                      return (
                        <tr key={row.key}>
                          <td className="py-1.5 pr-2 font-medium text-[var(--fg)] whitespace-nowrap text-[11px]">{row.label}</td>
                          {(['target', 'primaryVendor', 'primaryCatalog', 'primaryHost', 'primaryDilution', 'primaryIncubation', 'secondaryAb', 'secondaryDilution'] as const).map((k) => {
                            const rememberField = rememberMap[k];
                            return (
                              <td key={k} className="py-1 px-1">
                                <input
                                  list={listMap[k]}
                                  value={row.ab[k]}
                                  onChange={(e) => updateStripAntibody(st.id, { [k]: e.target.value }, row.isSec)}
                                  onBlur={
                                    rememberField
                                      ? (e) => rememberDropdownOption(rememberField, e.target.value)
                                      : undefined
                                  }
                                  className="w-20 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-[11px] text-[var(--fg)]"
                                />
                              </td>
                            );
                          })}
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
              <datalist id="bwz-reg-host">
                {hostOptions.map((v) => <option key={v} value={v} />)}
              </datalist>
              <datalist id="bwz-reg-incubation">
                {incubationOptions.map((v) => <option key={v} value={v} />)}
              </datalist>
              <datalist id="bwz-reg-sec-ab-700">
                {secAb700Options.map((v) => <option key={v} value={v} />)}
              </datalist>
              <datalist id="bwz-reg-sec-ab-800">
                {secAb800Options.map((v) => <option key={v} value={v} />)}
              </datalist>
              <datalist id="bwz-reg-sec-ab-other">
                {secAbOtherOptions.map((v) => <option key={v} value={v} />)}
              </datalist>
              <datalist id="bwz-reg-sec-dil">
                {secDilutionOptions.map((v) => <option key={v} value={v} />)}
              </datalist>
            </div>
          ))}
        </section>

        {/* ④ Provenance & Audit Trail (collapsible) */}
        <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-5 space-y-3 shadow-xs">
          <button
            type="button"
            onClick={() => setShowAuditTrail((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2">
              {showAuditTrail ? <ChevronDown className="w-4 h-4 text-[var(--fg-muted)]" /> : <ChevronRight className="w-4 h-4 text-[var(--fg-muted)]" />}
              <ShieldCheck className="w-4 h-4 text-[var(--success-fg)]" />
              <div>
                <h2 className="text-sm font-semibold text-[var(--fg)]">Reproducibility &amp; Raw Data Audit Trail</h2>
                <p className="text-xs text-[var(--fg-muted)]">Read-only cryptographic provenance from your unmodified raw scan files.</p>
              </div>
            </div>
            {strips.length > 0 && (
              <span
                className={`text-[10.5px] px-2 py-0.5 rounded font-medium shrink-0 border ${
                  allLinear
                    ? 'bg-[var(--bg-surface)] text-[var(--fg-secondary)] border-[var(--border)]'
                    : 'bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]'
                }`}
              >
                {strips.length} strip{strips.length === 1 ? '' : 's'}
                {!allLinear && ' · Non-linear (K≠1)'}
              </span>
            )}
          </button>
          {showAuditTrail && (strips.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)] py-2">Add strips in Step 2 to inspect provenance.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">
                    <th className="py-2 pr-2">Strip</th>
                    <th className="py-2 px-2">Source</th>
                    <th className="py-2 px-2">Channel / Mode</th>
                    <th className="py-2 px-2">Rotate</th>
                    <th className="py-2 px-2">Crop (px)</th>
                    <th className="py-2 px-2">K (γ)</th>
                    <th className="py-2 pl-2">SHA-256</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)] font-mono text-[10.5px]">
                  {strips.map((st) => {
                    const blot = blotMap.get(st.blotId);
                    const chHashes = getStripChannelHashes(st, blot);
                    const fullHashTitle = formatStripChannelHashes(chHashes);
                    const shortHashLabel = formatStripChannelHashes(chHashes, 12);
                    const hashCount = Object.keys(chHashes).length;
                    const linear = isStripLinear(st);
                    const isDual = st.displayMode === 'dual' && Boolean(st.dualChannels);
                    const kLabel = isDual && st.dualChannels
                      ? (() => {
                          const g700 = st.dualChannels.levels700.gamma;
                          const g800 = st.dualChannels.levels800.gamma;
                          if (st.dualChannels.show700 && st.dualChannels.show800) {
                            return Math.abs(g700 - g800) < 0.005
                              ? g700.toFixed(2)
                              : `${st.dualChannels.ch700Key}:${g700.toFixed(2)} / ${st.dualChannels.ch800Key}:${g800.toFixed(2)}`;
                          }
                          return (st.dualChannels.show700 ? g700 : g800).toFixed(2);
                        })()
                      : st.levels.gamma.toFixed(2);
                    return (
                      <tr key={st.id} className="text-[var(--fg-secondary)]">
                        <td className="py-2 pr-2 font-sans font-medium text-[var(--fg)]">{st.name}</td>
                        <td className="py-2 px-2 font-sans text-[10.5px]">{blot?.name ?? '—'}</td>
                        <td className="py-2 px-2">{formatStripChannelLabel(st)}</td>
                        <td className="py-2 px-2">{st.rotationDeg.toFixed(1)}°</td>
                        <td className="py-2 px-2">{st.crop.x},{st.crop.y},{st.crop.width},{st.crop.height}</td>
                        <td className="py-2 px-2">
                          {linear ? (
                            <span className="text-[var(--fg-muted)]">{kLabel}</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[var(--warn-fg)] font-sans">
                              <AlertTriangle className="w-3 h-3" /> {kLabel} (non-linear)
                            </span>
                          )}
                        </td>
                        <td className="py-2 pl-2 text-[var(--code-fg)]" title={fullHashTitle || undefined}>
                          {shortHashLabel ? (hashCount > 1 ? shortHashLabel : `${shortHashLabel}…`) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      </div>
    </main>
  );
};
