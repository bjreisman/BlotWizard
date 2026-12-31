import {
  type ProjectData,
  formatStripChannelLabel,
  isStripLinear,
} from '../types/project';
import { exportAuditExcelBytes } from './excelMetadata';
import { renderStripFullBlotCanvas } from './imageRenderer';
import { exportLayeredVectorPdf } from './pdfExporter';
import { buildQuantificationExportRows, computeProjectQuantification } from './quantification';
import { exportSupplementPdf } from './supplementPdfExporter';
import { exportLinkedSvg, stripSafeFileName } from './svgLinkedExporter';
import { encodeTiffFromRgba } from './tiffEncoder';
import { type FileToWrite, writeFilesToWorkspace } from './workspaceFs';

export interface SaveWorkspaceResult {
  mode: 'local' | 'browser';
  baseDir: string;
  written: string[];
  linkedTiffPaths: Record<string, string>;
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

  // 1. Physical uncompressed TIFF for each strip's full rotated blot
  for (let i = 0; i < project.strips.length; i++) {
    const st = project.strips[i];
    const blot = blotMap.get(st.blotId);
    if (!blot) continue;
    const canvas = renderStripFullBlotCanvas(st, blot);
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const tiffBytes = encodeTiffFromRgba(imgData.data, canvas.width, canvas.height, 300);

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

  // 6. Structured JSON Audit Trail
  const auditTrail = {
    generatedAt: new Date().toISOString(),
    blotwizardSchemaVersion: 1,
    outputFolder: baseDir,
    experiment: project.metadata,
    strips: project.strips.map((st, idx) => {
      const blot = blotMap.get(st.blotId);
      const ch = blot?.channels[st.channel];
      return {
        order: idx + 1,
        id: st.id,
        name: st.name,
        sourceFile: blot?.sourceFullPath || blot?.sourceFileName || '',
        acquisition: blot ? { ...blot.acquisition, rawAcqText: undefined } : {},
        displayMode: st.displayMode,
        channel: formatStripChannelLabel(st),
        dualColorScheme: st.displayMode === 'dual' ? st.dualColorScheme : undefined,
        rotationDeg: st.rotationDeg,
        flipH: st.flipH,
        flipV: st.flipV,
        cropPx: st.crop,
        levels: st.displayMode === 'dual' && st.dualChannels ? st.dualChannels : st.levels,
        linearCompliant: isStripLinear(st),
        mwMarkers: st.mwMarkers,
        laneMarks: st.laneMarks,
        rawSha256: ch?.sha256 || '',
        linkedTiff: linkedTiffPaths[st.id] || '',
        antibody: st.antibody,
        antibodySecondaryChannel: st.antibodySecondaryChannel,
      };
    }),
    quantification: project.quantification
      ? (() => {
          const qr = computeProjectQuantification(project);
          return {
            backgroundMethod: qr.config.backgroundMethod,
            borderSides: qr.config.borderSides,
            borderWidthPx: qr.config.borderWidthPx,
            normalizationMode: qr.config.normalizationMode,
            loadingControl: qr.loadingControlTarget?.label ?? null,
            referenceBaseline: qr.referenceBaselineLabel,
            rowCount: buildQuantificationExportRows(qr).length,
          };
        })()
      : undefined,
  };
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
    figureSettings: project.figureSettings,
    metadata: project.metadata,
    quantification: project.quantification,
  };
  files.push({
    relPath: 'project.bwz.json',
    bytes: encoder.encode(JSON.stringify(lightweightProject, null, 2)),
  });

  const writeRes = await writeFilesToWorkspace(baseDir, files);
  return {
    mode: writeRes.mode,
    baseDir,
    written: writeRes.written,
    linkedTiffPaths,
  };
}
