import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderOutput,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { exportAuditExcelBytes } from '../lib/excelMetadata';
import {
  computeFigureLayout,
  formatDimInUnit,
  suggestReadableLaneTypography,
} from '../lib/figureLayout';
import { exportLayeredVectorPdf } from '../lib/pdfExporter';
import { exportFlattenedPng, exportFlattenedTiff, triggerDownload } from '../lib/rasterExporter';
import { exportSupplementPdf } from '../lib/supplementPdfExporter';
import { useProjectStore } from '../store/useProjectStore';

export const ExportModal: React.FC = () => {
  const open = useProjectStore((s) => s.exportModalOpen);
  const setOpen = useProjectStore((s) => s.setExportModalOpen);
  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const lanes = useProjectStore((s) => s.lanes);
  const groups = useProjectStore((s) => s.groups);
  const annotationRows = useProjectStore((s) => s.annotationRows);
  const quantification = useProjectStore((s) => s.quantification);
  const figureSettings = useProjectStore((s) => s.figureSettings);
  const updateFigureSettings = useProjectStore((s) => s.updateFigureSettings);
  const getProjectData = useProjectStore((s) => s.getProjectData);
  const saveBundle = useProjectStore((s) => s.saveBundle);
  const saveAllToWorkspace = useProjectStore((s) => s.saveAllToWorkspace);
  const runWithAlignmentReview = useProjectStore((s) => s.runWithAlignmentReview);
  const linkedTiffPaths = useProjectStore((s) => s.linkedTiffPaths);
  const metadata = useProjectStore((s) => s.metadata);
  const showToast = useProjectStore((s) => s.showToast);

  const dpi = figureSettings.targetDpi ?? 300;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const layout = useMemo(
    () => computeFigureLayout(blots, strips, lanes, groups, figureSettings, annotationRows, quantification),
    [blots, strips, lanes, groups, figureSettings, annotationRows, quantification]
  );
  const unit = figureSettings.displayUnit ?? 'mm';

  if (!open) return null;

  const baseName =
    (metadata.notebookId || metadata.title || 'blotwizard_figure')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'blotwizard_figure';

  const runExport = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => !busy && setOpen(false)}>
      <div className="w-full max-w-lg bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-panel)] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[var(--fg)]">Quick Export</h2>
            <p className="text-[11px] text-[var(--fg-muted)] mt-0.5 tabular-nums">
              Base name: <code className="text-[var(--code-fg)]">{baseName}</code>
              {layout.placedStrips.length > 0 && (
                <span>
                  {' '}· {formatDimInUnit(layout.widthPt, unit)} × {formatDimInUnit(layout.heightPt, unit)} {unit} ·{' '}
                  {layout.anyBlotLimited
                    ? `${Math.round(layout.minOutputDpi)} DPI (blot limit)`
                    : `${dpi} DPI`}
                </span>
              )}
            </p>
          </div>
          <button onClick={() => setOpen(false)} disabled={Boolean(busy)} className="p-1 rounded text-[var(--fg-muted)] hover:text-[var(--fg)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-2.5">
          {error && (
            <div className="text-xs text-[var(--danger-fg)] bg-[var(--danger-bg)] border border-[var(--danger-border)] rounded-lg p-3">{error}</div>
          )}

          {layout.hasLabelCollisions && (
            <div className="text-xs text-[var(--warn-fg)] bg-[var(--warn-bg)] border border-[var(--warn-fg)]/40 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {layout.labelCollisions.length} lane label pair
                  {layout.labelCollisions.length === 1 ? '' : 's'} overlap at this width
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
                className="shrink-0 px-2 py-0.5 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--warn-border)] text-[var(--fg)] text-[10.5px] font-medium"
              >
                Auto-fit Labels
              </button>
            </div>
          )}

          <button
            disabled={Boolean(busy)}
            onClick={() => void runExport('ws', async () => { await saveAllToWorkspace(); setOpen(false); })}
            className="w-full text-left p-3 rounded-xl bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] flex items-center gap-3"
          >
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-card)] border border-[var(--accent-border)] flex items-center justify-center shrink-0">
              {busy === 'ws' ? <Loader2 className="w-4 h-4 text-[var(--accent-text)] animate-spin" /> : <FolderOutput className="w-4 h-4 text-[var(--accent-text)]" />}
            </div>
            <div>
              <div className="text-xs font-semibold text-[var(--fg)]">Save All Files to Output Folder</div>
              <div className="text-[10.5px] text-[var(--fg-muted)]">Writes linked TIFFs, PDF, linked SVG, Audit PDF, Excel & JSON audit trail.</div>
            </div>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button disabled={Boolean(busy)} onClick={() => void runWithAlignmentReview('PDF export', () => runExport('pdf', async () => { const bytes = await exportLayeredVectorPdf(getProjectData(), { clipMode: 'full' }); triggerDownload(bytes, `${baseName}.pdf`, 'application/pdf'); showToast('Exported Layered Vector PDF'); }))} className="p-3 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-left flex items-center gap-2.5">
              {busy === 'pdf' ? <Loader2 className="w-4 h-4 text-[var(--accent-text)] animate-spin" /> : <FileText className="w-4 h-4 text-[var(--accent-text)] shrink-0" />}
              <div><div className="text-xs font-semibold text-[var(--fg)]">Layered PDF</div><div className="text-[10px] text-[var(--fg-muted)]">Vector clipping masks</div></div>
            </button>

            <button disabled={Boolean(busy)} onClick={() => void runWithAlignmentReview('Audit PDF export', () => runExport('supp', async () => { const bytes = await exportSupplementPdf(getProjectData()); triggerDownload(bytes, `${baseName}_SourceData_Audit.pdf`, 'application/pdf'); showToast('Exported Source-Data Audit PDF'); }))} className="p-3 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-left flex items-center gap-2.5">
              {busy === 'supp' ? <Loader2 className="w-4 h-4 text-[var(--info-fg)] animate-spin" /> : <ShieldCheck className="w-4 h-4 text-[var(--info-fg)] shrink-0" />}
              <div><div className="text-xs font-semibold text-[var(--fg)]">Audit PDF</div><div className="text-[10px] text-[var(--fg-muted)]">Uncropped blots + SHA</div></div>
            </button>

            <button disabled={Boolean(busy)} onClick={() => void runWithAlignmentReview('Excel export', () => runExport('xlsx', async () => { const bytes = exportAuditExcelBytes(getProjectData(), linkedTiffPaths); triggerDownload(bytes, `${baseName}_Audit.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); showToast('Exported Excel Audit Workbook'); }))} className="p-3 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-left flex items-center gap-2.5">
              <FileSpreadsheet className="w-4 h-4 text-[var(--sheet-fg)] shrink-0" />
              <div><div className="text-xs font-semibold text-[var(--fg)]">Excel Audit (.xlsx)</div><div className="text-[10px] text-[var(--fg-muted)]">Metadata + audit trail</div></div>
            </button>

            <button disabled={Boolean(busy)} onClick={() => void runExport('bundle', async () => { const bytes = await saveBundle(); triggerDownload(bytes, `${baseName}.bwz.zip`, 'application/zip'); showToast('Saved portable .bwz.zip bundle'); })} className="p-3 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border)] text-left flex items-center gap-2.5">
              <FileArchive className="w-4 h-4 text-[var(--violet-fg)] shrink-0" />
              <div><div className="text-xs font-semibold text-[var(--fg)]">.bwz.zip Bundle</div><div className="text-[10px] text-[var(--fg-muted)]">Raw scans + edits</div></div>
            </button>
          </div>

          <div className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileImage className="w-4 h-4 text-[var(--fg-muted)]" />
              <span className="text-xs text-[var(--fg)]">Flattened Image</span>
              {([300, 600] as const).map((val) => (
                <button key={val} onClick={() => updateFigureSettings({ targetDpi: val })} className={`px-1.5 py-0.5 rounded text-[10px] border ${dpi === val ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)] font-medium' : 'border-[var(--border)] text-[var(--fg-muted)]'}`}>
                  {val} DPI
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <button disabled={Boolean(busy)} onClick={() => void runWithAlignmentReview('PNG export', () => runExport('png', async () => { const blob = await exportFlattenedPng(getProjectData(), dpi); triggerDownload(blob, `${baseName}_${dpi}dpi.png`, 'image/png'); }))} className="px-2.5 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]">PNG</button>
              <button disabled={Boolean(busy)} onClick={() => void runWithAlignmentReview('TIFF export', () => runExport('tiff', async () => { const bytes = exportFlattenedTiff(getProjectData(), dpi); triggerDownload(bytes, `${baseName}_${dpi}dpi.tif`, 'image/tiff'); }))} className="px-2.5 py-1 rounded bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs text-[var(--fg)]">TIFF</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
