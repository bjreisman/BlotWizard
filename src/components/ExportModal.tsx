import React, { useState } from 'react';
import {
  FileArchive,
  FileImage,
  FileText,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { exportLayeredVectorPdf } from '../lib/pdfExporter';
import { exportFlattenedPng, exportFlattenedTiff, triggerDownload } from '../lib/rasterExporter';
import { exportSupplementPdf } from '../lib/supplementPdfExporter';
import { useProjectStore } from '../store/useProjectStore';

export const ExportModal: React.FC = () => {
  const open = useProjectStore((s) => s.exportModalOpen);
  const setOpen = useProjectStore((s) => s.setExportModalOpen);
  const getProjectData = useProjectStore((s) => s.getProjectData);
  const saveBundle = useProjectStore((s) => s.saveBundle);
  const metadata = useProjectStore((s) => s.metadata);
  const showToast = useProjectStore((s) => s.showToast);

  const [dpi, setDpi] = useState<300 | 600>(300);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const baseName = (metadata.notebookId || metadata.title || 'wbstudio_figure')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'wbstudio_figure';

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
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => !busy && setOpen(false)}
    >
      <div
        className="w-full max-w-lg bg-[#141720] border border-[#2A3244] rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#252B38] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Export Publication Deliverables</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Base filename: <code className="text-cyan-300">{baseName}</code>
            </p>
          </div>
          <button
            onClick={() => setOpen(false)}
            disabled={Boolean(busy)}
            className="p-1 rounded text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {error && (
            <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
              {error}
            </div>
          )}

          {/* 1. Layered Vector PDF */}
          <button
            disabled={Boolean(busy)}
            onClick={() =>
              void runExport('pdf', async () => {
                const bytes = await exportLayeredVectorPdf(getProjectData(), { clipMode: 'full' });
                triggerDownload(bytes, `${baseName}.pdf`, 'application/pdf');
                showToast('Exported layered vector PDF with clipping masks');
              })
            }
            className="w-full text-left p-3.5 rounded-xl bg-[#191E2A] hover:bg-[#1F2636] border border-cyan-500/35 hover:border-cyan-400/60 flex items-start gap-3 transition-colors"
          >
            <div className="w-9 h-9 rounded-lg bg-cyan-500/15 flex items-center justify-center shrink-0">
              {busy === 'pdf' ? (
                <Loader2 className="w-4 h-4 text-cyan-300 animate-spin" />
              ) : (
                <FileText className="w-4 h-4 text-cyan-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-100 flex items-center gap-2">
                <span>Layered Vector PDF (Affinity / Illustrator Ready)</span>
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 uppercase">
                  Recommended
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                Embeds full uncropped rotated blot images inside native PDF clipping masks with editable Unicode text (Liberation Sans) and vector borders.
              </p>
            </div>
          </button>

          {/* 2. Journal Source-Data Supplement PDF */}
          <button
            disabled={Boolean(busy)}
            onClick={() =>
              void runExport('supp', async () => {
                const bytes = await exportSupplementPdf(getProjectData());
                triggerDownload(bytes, `${baseName}_SourceData_Audit.pdf`, 'application/pdf');
                showToast('Exported Journal Source-Data Supplement PDF');
              })
            }
            className="w-full text-left p-3.5 rounded-xl bg-[#191E2A] hover:bg-[#1F2636] border border-[#2C3548] hover:border-emerald-500/50 flex items-start gap-3 transition-colors"
          >
            <div className="w-9 h-9 rounded-lg bg-emerald-500/15 flex items-center justify-center shrink-0">
              {busy === 'supp' ? (
                <Loader2 className="w-4 h-4 text-emerald-300 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-100">
                Journal Source-Data & Audit Supplement PDF
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                Multi-page PDF with metadata, antibody table, SHA-256 provenance, and full uncropped original blots showing red dashed crop boxes.
              </p>
            </div>
          </button>

          {/* 3. High-DPI Flattened PNG / TIFF */}
          <div className="p-3.5 rounded-xl bg-[#191E2A] border border-[#2C3548] space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-slate-600/20 flex items-center justify-center shrink-0">
                  <FileImage className="w-4 h-4 text-slate-300" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-100">High-DPI Flattened Image</div>
                  <p className="text-[11px] text-slate-400">For slides, drafts, or direct journal submission</p>
                </div>
              </div>
              <div className="flex bg-[#0E1118] border border-[#2A3140] rounded-md p-0.5 text-[10px]">
                {([300, 600] as const).map((val) => (
                  <button
                    key={val}
                    onClick={() => setDpi(val)}
                    className={`px-2 py-0.5 rounded ${
                      dpi === val ? 'bg-cyan-500/25 text-cyan-200 font-semibold' : 'text-slate-400'
                    }`}
                  >
                    {val} DPI
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-2 pl-11">
              <button
                disabled={Boolean(busy)}
                onClick={() =>
                  void runExport('png', async () => {
                    const blob = await exportFlattenedPng(getProjectData(), dpi);
                    triggerDownload(blob, `${baseName}_${dpi}dpi.png`, 'image/png');
                    showToast(`Exported ${dpi} DPI PNG`);
                  })
                }
                className="flex-1 py-1.5 rounded-lg bg-[#232A3B] hover:bg-[#2C354A] border border-[#343E54] text-xs text-slate-100 flex items-center justify-center gap-1.5"
              >
                {busy === 'png' && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Download PNG</span>
              </button>
              <button
                disabled={Boolean(busy)}
                onClick={() =>
                  void runExport('tiff', async () => {
                    const bytes = exportFlattenedTiff(getProjectData(), dpi);
                    triggerDownload(bytes, `${baseName}_${dpi}dpi.tif`, 'image/tiff');
                    showToast(`Exported uncompressed ${dpi} DPI TIFF`);
                  })
                }
                className="flex-1 py-1.5 rounded-lg bg-[#232A3B] hover:bg-[#2C354A] border border-[#343E54] text-xs text-slate-100 flex items-center justify-center gap-1.5"
              >
                {busy === 'tiff' && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Download TIFF</span>
              </button>
            </div>
          </div>

          {/* 4. Portable Project Bundle */}
          <button
            disabled={Boolean(busy)}
            onClick={() =>
              void runExport('bundle', async () => {
                const bytes = await saveBundle();
                triggerDownload(bytes, `${baseName}.wbs.zip`, 'application/zip');
                showToast('Saved portable .wbs.zip project bundle');
              })
            }
            className="w-full text-left p-3 rounded-xl bg-[#191E2A] hover:bg-[#1F2636] border border-[#2C3548] flex items-center gap-3 transition-colors"
          >
            <div className="w-8 h-8 rounded-lg bg-violet-500/15 flex items-center justify-center shrink-0">
              {busy === 'bundle' ? (
                <Loader2 className="w-4 h-4 text-violet-300 animate-spin" />
              ) : (
                <FileArchive className="w-4 h-4 text-violet-300" />
              )}
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-100">Save Portable Project (.wbs.zip)</div>
              <p className="text-[11px] text-slate-400">
                Packages unmodified raw files + all edits + lab notebook metadata.
              </p>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};
