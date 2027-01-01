import { type ProjectData } from '../types/project';
import { buildAuditTrail } from './auditTrail';
import { exportAuditExcelBytes } from './excelMetadata';
import { computeFigureLayout } from './figureLayout';
import { renderStripFullBlotCanvas, resampleCanvasForTargetDpi } from './imageRenderer';
import { exportLayeredVectorPdf } from './pdfExporter';
import { exportProjectBundle } from './projectBundle';
import { exportSupplementPdf } from './supplementPdfExporter';
import { exportLinkedSvg, stripSafeFileName } from './svgLinkedExporter';
import { encodeTiffFromRgba } from './tiffEncoder';
import { type FileToWrite, writeFilesToWorkspace } from './workspaceFs';

export interface SaveWorkspaceResult {
  mode: 'local' | 'browser';
  baseDir: string;
  written: string[];
  linkedTiffPaths: Record<string, string>;
  removedObsolete?: string[];
  skippedManualFiles?: string[];
  uncertainOwnershipFiles?: string[];
}

/**
 * Writes the complete reproducible BlotWizard workspace to a physical folder on disk:
 * - `strips/<idx>_<name>_full.tif` (uncompressed 8-bit RGB TIFF for every strip)
 * - `exports/<base>.pdf` (Layered Vector PDF with native clipping masks)
 * - `exports/<base>_linked.svg` (Vector SVG linking `../strips/*.tif` inside `<clipPath>`)
 * - `exports/<base>_SourceData_Audit.pdf` (Journal Source-Data & Audit Supplement PDF)
 * - `metadata_and_audit.xlsx` (4-sheet Excel workbook)
 * - `audit_trail.json` (structured reproducibility log)
 * - `project.bwz.json` (human-readable project state without binary blobs)
 * - `project.bwz.zip` (self-contained reopenable project bundle with raw unmodified data)
 */
export async function saveWorkspaceFolder(
  baseDir: string,
  project: ProjectData
): Promise<SaveWorkspaceResult> {
  const encoder = new TextEncoder();
  const baseName =
    (project.metadata.notebookId || project.metadata.title || 'blotwizard_figure')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'blotwizard_figure';

  const files: FileToWrite[] = [];
  const relativeFromExports: Record<string, string> = {};
  const linkedTiffPaths: Record<string, string> = {};
  const blotMap = new Map(project.blots.map((b) => [b.id, b]));
  const layout = computeFigureLayout(
    project.blots,
    project.strips,
    project.lanes,
    project.groups,
    project.figureSettings,
    project.annotationRows,
    project.quantification
  );
  const targetDpi = project.figureSettings.targetDpi ?? 300;
  const placedMap = new Map(layout.placedStrips.map((ps) => [ps.strip.id, ps]));

  // 1. Physical uncompressed TIFF for each strip's full rotated blot (downsampled to targetDpi, never upsampled)
  for (let i = 0; i < project.strips.length; i++) {
    const st = project.strips[i];
    const blot = blotMap.get(st.blotId);
    if (!blot) continue;
    const rawCanvas = renderStripFullBlotCanvas(st, blot);
    const ps = placedMap.get(st.id);
    const resampled = ps
      ? resampleCanvasForTargetDpi(rawCanvas, ps.imgWidth, ps.imgHeight, targetDpi)
      : { canvas: rawCanvas, effectiveDpiX: targetDpi, downsampled: false };
    const canvas = resampled.canvas;
    const tiffDpi = Math.max(1, Math.round(resampled.effectiveDpiX));
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const tiffBytes = encodeTiffFromRgba(imgData.data, canvas.width, canvas.height, tiffDpi);

    const fileName = stripSafeFileName(i, st.name);
    const relPath = `strips/${fileName}`;
    files.push({ relPath, bytes: tiffBytes });
    relativeFromExports[st.id] = `../strips/${fileName}`;
    linkedTiffPaths[st.id] = baseDir.startsWith('/') ? `${baseDir}/${relPath}` : relPath;
  }

  // 2. Linked SVG pointing directly to ../strips/*.tif
  const svgString = exportLinkedSvg(project, relativeFromExports);
  files.push({
    relPath: `exports/${baseName}_linked.svg`,
    bytes: encoder.encode(svgString),
  });

  // 3. Layered Vector PDF (Affinity / Illustrator / Inkscape ready)
  const pdfBytes = await exportLayeredVectorPdf(project, { clipMode: 'full' });
  files.push({
    relPath: `exports/${baseName}.pdf`,
    bytes: pdfBytes,
  });

  // 4. Journal Source-Data & Audit Supplement PDF
  const suppBytes = await exportSupplementPdf(project);
  files.push({
    relPath: `exports/${baseName}_SourceData_Audit.pdf`,
    bytes: suppBytes,
  });

  // 5. Machine-readable 4-sheet Excel Audit Workbook
  const xlsxBytes = exportAuditExcelBytes(project, linkedTiffPaths);
  files.push({
    relPath: 'metadata_and_audit.xlsx',
    bytes: xlsxBytes,
  });

  // 6. Structured JSON Audit Trail (shared schema with headless/MCP exports)
  const auditTrail = buildAuditTrail(project, {
    outputFolder: baseDir,
    linkedTiffPaths,
    layout,
    createdBy: 'blotwizard-gui',
  });
  files.push({
    relPath: 'audit_trail.json',
    bytes: encoder.encode(JSON.stringify(auditTrail, null, 2)),
  });

  // 7. Human-readable project JSON (without binary pixel buffers)
  const lightweightProject = {
    schemaVersion: 1,
    savedAt: new Date().toISOString(),
    blots: project.blots.map((b) => ({
      id: b.id,
      name: b.name,
      sourceFileName: b.sourceFileName,
      sourceFullPath: b.sourceFullPath,
      width: b.width,
      height: b.height,
      isPreview: b.isPreview,
      acquisition: { ...b.acquisition, rawAcqText: undefined },
      channels: Object.fromEntries(
        Object.entries(b.channels).map(([k, ch]) => [
          k,
          { sha256: ch.sha256, width: ch.width, height: ch.height, bitDepth: ch.bitDepth },
        ])
      ),
    })),
    strips: project.strips,
    lanes: project.lanes,
    groups: project.groups,
    annotationRows: project.annotationRows,
    figureSettings: project.figureSettings,
    metadata: project.metadata,
    quantification: project.quantification,
  };
  files.push({
    relPath: 'project.bwz.json',
    bytes: encoder.encode(JSON.stringify(lightweightProject, null, 2)),
  });

  // 8. Self-contained reopenable project bundle (.bwz.zip) with raw unmodified source bytes
  const bundleBytes = await exportProjectBundle(project);
  files.push({
    relPath: 'project.bwz.zip',
    bytes: bundleBytes,
  });

  const writeRes = await writeFilesToWorkspace(baseDir, files);
  return {
    mode: writeRes.mode,
    baseDir,
    written: writeRes.written,
    linkedTiffPaths,
    removedObsolete: writeRes.removedObsolete,
    skippedManualFiles: writeRes.skippedManualFiles,
    uncertainOwnershipFiles: writeRes.uncertainOwnershipFiles,
  };
}
