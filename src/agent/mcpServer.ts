import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { CropRect, ProjectData } from '../types/project';
import { computeStripClippingStats, serializeStripClippingStats } from '../lib/rawSampler';
import {
  detectLadderPeaks,
  estimateTiltFromPairedLadders,
  snapMwMarkersToPeaks,
} from '../headless/analysisHelpers';
import {
  renderFigurePreviewPng,
  renderInspectionImagePng,
  renderQuantificationVerificationPng,
  renderStripVerificationPng,
} from '../headless/headlessRenderer';
import {
  configureFigureAndMetadata,
  configureLanesAndAnnotations,
  createEmptyProject,
  exportWorkspaceHeadless,
  importBlotsIntoProject,
  importExcelIntoProject,
  loadProjectFromBundleFile,
  removeStripInProject,
  resolveBlot,
  runQuantificationInProject,
  saveProjectBundleFile,
  setStripMwMarkers,
  summarizeProject,
  upsertStripInProject,
} from '../headless/projectEngine';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: 'image/png' };

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface SessionState {
  project: ProjectData;
  bundlePath?: string;
}

const TOOL_DEFINITIONS: McpToolDefinition[] = [
  {
    name: 'blot_open_or_create',
    description:
      'Open an existing BlotWizard .bwz.zip bundle OR create a new in-memory session and import raw LI-COR .zip, Bio-Rad .scn/.mscn, multi-channel .tif folders/files, or .png files (plus optional Excel metadata).',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Optional session ID (defaults to "default").' },
        bundlePath: { type: 'string', description: 'Absolute path to an existing .bwz.zip bundle to open.' },
        inputPaths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Raw blot files (.zip, .scn, .mscn, .tif, .tiff, .png) or folders to import.',
        },
        excelPath: { type: 'string', description: 'Optional .xlsx metadata/lanes template to import.' },
        includePreviews: { type: 'boolean', description: 'Include low-res LI-COR preview scans (default false).' },
      },
    },
  },
  {
    name: 'blot_inspect_scan',
    description:
      'Render an annotated inspection PNG with X/Y pixel-coordinate rulers, optional crop/MW/lane overlays, and ladder peak markers for multimodal visual inspection.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        blotRef: { type: ['string', 'number'], description: 'Blot ID, name substring, or 0-based index.' },
        channel: { type: 'string', description: 'Channel key (e.g. "700", "800", "gray") or "dual".' },
        rotationDeg: { type: 'number' },
        flipH: { type: 'boolean' },
        flipV: { type: 'boolean' },
        showLadderOverlay: { type: 'boolean' },
        showSaturation: { type: 'boolean' },
        showStrips: { type: 'boolean', description: 'Overlay current strip crop boxes on this blot.' },
        showLadderPeaks: { type: 'boolean', description: 'Overlay auto-detected ladder peak ticks.' },
        viewRegion: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
          },
          required: ['x', 'y', 'width', 'height'],
        },
      },
    },
  },
  {
    name: 'blot_detect_ladder_peaks',
    description:
      'Detect candidate molecular-weight ladder bands on a blot channel (defaults to 700 nm), returning exact sub-pixel peak Y coordinates, preset names, and optional paired left/right ladder tilt estimation.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        blotRef: { type: ['string', 'number'] },
        channel: { type: 'string' },
        rotationDeg: { type: 'number' },
        flipH: { type: 'boolean' },
        flipV: { type: 'boolean' },
        ladderXRange: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
        },
        pairedLadders: { type: 'boolean' },
        leftXRange: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        rightXRange: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        maxPeaks: { type: 'number' },
      },
    },
  },
  {
    name: 'blot_upsert_strip',
    description:
      'Add or update a Western blot strip (crop, rotation, flips, ROI-aware linear K=1.0 levels, dual-channel merge, antibody metadata). Returns a zoomed verification PNG.',
    inputSchema: {
      type: 'object',
      required: ['crop'],
      properties: {
        sessionId: { type: 'string' },
        id: { type: 'string', description: 'Existing strip ID to update; omit to create.' },
        blotRef: { type: ['string', 'number'] },
        channel: { type: 'string' },
        name: { type: 'string' },
        subLabel: { type: 'string' },
        displayMode: { type: 'string', enum: ['single', 'dual'] },
        dualColorScheme: { type: 'string', enum: ['red-green', 'magenta-green', 'cyan-magenta'] },
        dualInvertBg: { type: 'boolean' },
        crop: {
          type: 'object',
          required: ['x', 'y', 'width', 'height'],
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
          },
        },
        cropSpace: {
          type: 'string',
          enum: ['rotated', 'unrotated'],
          description: 'Set "unrotated" when reading crop coordinates directly from an unrotated inspection PNG.',
        },
        laneMarks: {
          type: 'array',
          items: { type: 'object' },
          description: 'Optional explicit per-lane X centers/widths for lossless replay.',
        },
        rotationDeg: { type: 'number' },
        flipH: { type: 'boolean' },
        flipV: { type: 'boolean' },
        autoLevelsRoi: { type: 'boolean' },
        levels: { type: 'object' },
        levels700: { type: 'object' },
        levels800: { type: 'object' },
        allowNonLinear: {
          type: 'boolean',
          description: 'Must be true to allow gamma != 1.0 (blocked by default for linear integrity).',
        },
        visibleInFigure: { type: 'boolean' },
        order: { type: 'number' },
        antibody: { type: 'object' },
        antibodySecondaryChannel: { type: 'object' },
        showSaturation: { type: 'boolean' },
        showLadderPeek: { type: 'boolean' },
      },
    },
  },
  {
    name: 'blot_remove_strip',
    description: 'Remove a strip from the active session by ID.',
    inputSchema: {
      type: 'object',
      required: ['stripId'],
      properties: {
        sessionId: { type: 'string' },
        stripId: { type: 'string' },
      },
    },
  },
  {
    name: 'blot_place_mw_markers',
    description:
      'Set molecular weight (kDa) markers on a strip, optionally snapping approximate Y coordinates to exact 700 nm ladder peak centroids. Returns a zoomed verification PNG.',
    inputSchema: {
      type: 'object',
      required: ['stripId', 'markers'],
      properties: {
        sessionId: { type: 'string' },
        stripId: { type: 'string' },
        markers: {
          type: 'array',
          items: {
            type: 'object',
            required: ['kDa', 'yPx'],
            properties: {
              kDa: { type: 'number' },
              yPx: { type: 'number' },
              visible: { type: 'boolean' },
            },
          },
        },
        snapToPeaks: { type: 'boolean' },
        ladderXRange: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
        },
        ladderChannel: { type: 'string' },
        searchRadiusPx: { type: 'number' },
      },
    },
  },
  {
    name: 'blot_configure_lanes_and_annotations',
    description:
      'Configure lane labels/spacers, auto-detect lane centers from a strip, and set group brackets or multi-tier annotation rows.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        lanes: {
          type: 'array',
          items: {
            type: 'object',
            required: ['label'],
            properties: {
              label: { type: 'string' },
              isSpacer: { type: 'boolean' },
              color: { type: 'string' },
              bold: { type: 'boolean' },
              italic: { type: 'boolean' },
            },
          },
        },
        autoDetectFromStripId: { type: 'string' },
        detectCount: { type: 'boolean' },
        groups: { type: 'array', items: { type: 'object' } },
        annotationRows: { type: 'array', items: { type: 'object' } },
      },
    },
  },
  {
    name: 'blot_configure_figure_and_metadata',
    description:
      'Update figure layout/typography settings (strip width, DPI, font, angle, MW side) and/or experiment metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        figureSettings: { type: 'object' },
        metadata: { type: 'object' },
      },
    },
  },
  {
    name: 'blot_quantify',
    description:
      'Run background-corrected densitometry quantification with optional band ROI auto-fitting and loading control normalization. Returns inline ROI verification PNGs by default so missed doublet bands are immediately visible.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        autoFitBands: { type: 'boolean' },
        loadingControlTargetKey: { type: 'string' },
        referenceLaneIndices: { type: 'array', items: { type: 'number' } },
        settings: { type: 'object' },
        perTarget: { type: 'object' },
        includePreviews: { type: 'boolean', description: 'Attach inline quant ROI PNGs (default true).' },
      },
    },
  },
  {
    name: 'blot_preview_figure',
    description:
      'Render a composed figure preview PNG (via pdftoppm from the exact layered vector PDF when available, else pure-TS compositor) plus layout/DPI/integrity summary.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        dpi: { type: 'number' },
        includeBlotOverviews: { type: 'boolean' },
        includeQuantRois: { type: 'boolean' },
      },
    },
  },
  {
    name: 'blot_export_workspace',
    description:
      'Export the full reproducible BlotWizard workspace (strips/*.tif, layered PDF, linked SVG, Source-Data Supplement PDF, preview PNG, Excel workbook, audit_trail.json, project.bwz.json, and project.bwz.zip).',
    inputSchema: {
      type: 'object',
      required: ['outDir'],
      properties: {
        sessionId: { type: 'string' },
        outDir: { type: 'string' },
        targetDpi: { type: 'number' },
        previewDpi: { type: 'number' },
        createdBy: { type: 'string' },
      },
    },
  },
];

export class BlotWizardMcpServer {
  private sessions = new Map<string, SessionState>();

  private getSession(sessionId?: string): SessionState {
    const id = sessionId || 'default';
    let s = this.sessions.get(id);
    if (!s) {
      s = { project: createEmptyProject() };
      this.sessions.set(id, s);
    }
    return s;
  }

  async handleRequest(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = req.id ?? null;
    if (req.method.startsWith('notifications/')) {
      return null;
    }

    try {
      if (req.method === 'initialize') {
        const clientVersion =
          typeof req.params?.protocolVersion === 'string'
            ? req.params.protocolVersion
            : '2024-11-05';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: clientVersion,
            serverInfo: { name: 'blotwizard', version: '0.3.0' },
            capabilities: { tools: {} },
          },
        };
      }

      if (req.method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }

      if (req.method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS } };
      }

      if (req.method === 'tools/call') {
        const toolName = String(req.params?.name ?? '');
        const toolArgs = (req.params?.arguments ?? {}) as Record<string, unknown>;
        const content = await this.callTool(toolName, toolArgs);
        return { jsonrpc: '2.0', id, result: { content, isError: false } };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (req.method === 'tools/call') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: message }) }],
            isError: true,
          },
        };
      }
      return { jsonrpc: '2.0', id, error: { code: -32000, message } };
    }
  }

  private async callTool(name: string, args: Record<string, unknown>): Promise<ToolContent[]> {
    const sessionId = typeof args.sessionId === 'string' ? args.sessionId : 'default';

    if (name === 'blot_open_or_create') {
      const project =
        typeof args.bundlePath === 'string' && args.bundlePath.trim()
          ? await loadProjectFromBundleFile(args.bundlePath)
          : createEmptyProject();
      const state: SessionState = {
        project,
        bundlePath: typeof args.bundlePath === 'string' ? args.bundlePath : undefined,
      };
      this.sessions.set(sessionId, state);

      let importInfo = null;
      if (Array.isArray(args.inputPaths) && args.inputPaths.length > 0) {
        importInfo = await importBlotsIntoProject(
          project,
          args.inputPaths.map(String),
          { includePreviews: Boolean(args.includePreviews) }
        );
      }
      let excelInfo = null;
      if (typeof args.excelPath === 'string' && args.excelPath.trim()) {
        excelInfo = importExcelIntoProject(project, args.excelPath);
      }

      return [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              sessionId,
              skippedPreviews: importInfo?.skippedPreviews ?? 0,
              suggestions: importInfo?.suggestions ?? null,
              excelInfo,
              summary: summarizeProject(project),
            },
            null,
            2
          ),
        },
      ];
    }

    const session = this.getSession(sessionId);
    const { project } = session;

    if (name === 'blot_inspect_scan') {
      const blot = resolveBlot(project, (args.blotRef as string | number) ?? 0);
      const ladderDet = args.showLadderPeaks
        ? detectLadderPeaks(blot, {
            channel: typeof args.channel === 'string' ? args.channel : undefined,
            rotationDeg: typeof args.rotationDeg === 'number' ? args.rotationDeg : 0,
          })
        : undefined;

      const rendered = renderInspectionImagePng(blot, {
        channel: typeof args.channel === 'string' ? args.channel : undefined,
        rotationDeg: typeof args.rotationDeg === 'number' ? args.rotationDeg : 0,
        flipH: Boolean(args.flipH),
        flipV: Boolean(args.flipV),
        showLadderOverlay: Boolean(args.showLadderOverlay),
        showSaturation: Boolean(args.showSaturation),
        viewRegion: args.viewRegion as CropRect | undefined,
        overlayStrips: args.showStrips
          ? project.strips.filter((s) => s.blotId === blot.id)
          : undefined,
        ladderPeaks: ladderDet?.peaks,
        ladderXRange: ladderDet?.ladderXRange,
      });

      return [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              blotId: blot.id,
              name: blot.name,
              width: blot.width,
              height: blot.height,
              channels: Object.keys(blot.channels),
              gridStepPx: rendered.gridStepPx,
              viewRegion: rendered.viewRegion,
              rulerMarginPx: rendered.rulerMarginPx,
              ladderPeaks: ladderDet?.peaks,
              ladderXRange: ladderDet?.ladderXRange,
            },
            null,
            2
          ),
        },
        {
          type: 'image',
          data: Buffer.from(rendered.pngBytes).toString('base64'),
          mimeType: 'image/png',
        },
      ];
    }

    if (name === 'blot_detect_ladder_peaks') {
      const blot = resolveBlot(project, (args.blotRef as string | number) ?? 0);
      const res = detectLadderPeaks(blot, {
        channel: typeof args.channel === 'string' ? args.channel : undefined,
        rotationDeg: typeof args.rotationDeg === 'number' ? args.rotationDeg : 0,
        flipH: Boolean(args.flipH),
        flipV: Boolean(args.flipV),
        ladderXRange: Array.isArray(args.ladderXRange)
          ? [Number(args.ladderXRange[0]), Number(args.ladderXRange[1])]
          : undefined,
        maxPeaks: typeof args.maxPeaks === 'number' ? args.maxPeaks : undefined,
      });
      const pairedLadderTilt = args.pairedLadders
        ? estimateTiltFromPairedLadders(blot, {
            channel: typeof args.channel === 'string' ? args.channel : undefined,
            leftXRange: Array.isArray(args.leftXRange)
              ? [Number(args.leftXRange[0]), Number(args.leftXRange[1])]
              : undefined,
            rightXRange: Array.isArray(args.rightXRange)
              ? [Number(args.rightXRange[0]), Number(args.rightXRange[1])]
              : undefined,
          })
        : undefined;
      return [
        {
          type: 'text',
          text: JSON.stringify({ ok: true, blotId: blot.id, ...res, pairedLadderTilt }, null, 2),
        },
      ];
    }

    if (name === 'blot_upsert_strip') {
      const res = upsertStripInProject(project, {
        id: typeof args.id === 'string' ? args.id : undefined,
        blotRef: args.blotRef as string | number | undefined,
        channel: typeof args.channel === 'string' ? args.channel : undefined,
        name: typeof args.name === 'string' ? args.name : undefined,
        subLabel: typeof args.subLabel === 'string' ? args.subLabel : undefined,
        displayMode: args.displayMode as 'single' | 'dual' | undefined,
        dualColorScheme: args.dualColorScheme as any,
        dualInvertBg: typeof args.dualInvertBg === 'boolean' ? args.dualInvertBg : undefined,
        crop: args.crop as CropRect,
        cropSpace: args.cropSpace as 'rotated' | 'unrotated' | undefined,
        laneMarks: args.laneMarks as any,
        rotationDeg: typeof args.rotationDeg === 'number' ? args.rotationDeg : undefined,
        flipH: typeof args.flipH === 'boolean' ? args.flipH : undefined,
        flipV: typeof args.flipV === 'boolean' ? args.flipV : undefined,
        autoLevelsRoi: typeof args.autoLevelsRoi === 'boolean' ? args.autoLevelsRoi : undefined,
        levels: args.levels as any,
        levels700: args.levels700 as any,
        levels800: args.levels800 as any,
        allowNonLinear: Boolean(args.allowNonLinear),
        visibleInFigure: typeof args.visibleInFigure === 'boolean' ? args.visibleInFigure : undefined,
        order: typeof args.order === 'number' ? args.order : undefined,
        antibody: args.antibody as any,
        antibodySecondaryChannel: args.antibodySecondaryChannel as any,
      });

      const blot = resolveBlot(project, res.strip.blotId);
      const png = renderStripVerificationPng(res.strip, blot, project.lanes, {
        showSaturation: Boolean(args.showSaturation),
        showLadderPeek: Boolean(args.showLadderPeek),
      });

      const clippingStats = serializeStripClippingStats(computeStripClippingStats(res.strip, blot));

      return [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              created: res.created,
              strip: res.strip,
              levelsQuality: res.levelsQuality,
              clippingStats,
            },
            null,
            2
          ),
        },
        {
          type: 'image',
          data: Buffer.from(png).toString('base64'),
          mimeType: 'image/png',
        },
      ];
    }

    if (name === 'blot_remove_strip') {
      const removed = removeStripInProject(project, String(args.stripId));
      return [{ type: 'text', text: JSON.stringify({ ok: removed, stripId: args.stripId }) }];
    }

    if (name === 'blot_place_mw_markers') {
      const stripId = String(args.stripId);
      const strip = project.strips.find((s) => s.id === stripId);
      if (!strip) throw new Error(`Strip not found: ${stripId}`);
      const blot = resolveBlot(project, strip.blotId);
      const rawMarkers = (args.markers as { kDa: number; yPx: number; visible?: boolean }[]) ?? [];

      let finalMarkers;
      let deltas = null;
      if (args.snapToPeaks && Array.isArray(args.ladderXRange)) {
        const snapped = snapMwMarkersToPeaks(
          blot,
          rawMarkers.map((m) => ({ kDa: m.kDa, approxYPx: m.yPx })),
          {
            channel: typeof args.ladderChannel === 'string' ? args.ladderChannel : undefined,
            rotationDeg: strip.rotationDeg,
            flipH: strip.flipH,
            flipV: strip.flipV,
            ladderXRange: [Number(args.ladderXRange[0]), Number(args.ladderXRange[1])],
            searchRadiusPx:
              typeof args.searchRadiusPx === 'number' ? args.searchRadiusPx : undefined,
          }
        );
        finalMarkers = snapped.snapped;
        deltas = snapped.deltas;
      } else {
        finalMarkers = rawMarkers.map((m, i) => ({
          id: `mw_${i}_${Math.round(m.kDa)}`,
          kDa: m.kDa,
          yPx: m.yPx,
          visible: m.visible !== false,
        }));
      }

      const updated = setStripMwMarkers(project, stripId, finalMarkers);
      const png = renderStripVerificationPng(updated, blot, project.lanes, {
        showLadderPeek: true,
        showMwMarkers: true,
      });

      return [
        {
          type: 'text',
          text: JSON.stringify({ ok: true, stripId, markers: updated.mwMarkers, deltas }, null, 2),
        },
        {
          type: 'image',
          data: Buffer.from(png).toString('base64'),
          mimeType: 'image/png',
        },
      ];
    }

    if (name === 'blot_configure_lanes_and_annotations') {
      const res = configureLanesAndAnnotations(project, {
        lanes: args.lanes as any,
        autoDetectFromStripId:
          typeof args.autoDetectFromStripId === 'string' ? args.autoDetectFromStripId : undefined,
        detectCount: Boolean(args.detectCount),
        groups: args.groups as any,
        annotationRows: args.annotationRows as any,
      });
      return [{ type: 'text', text: JSON.stringify({ ok: true, ...res, lanes: project.lanes }, null, 2) }];
    }

    if (name === 'blot_configure_figure_and_metadata') {
      const res = configureFigureAndMetadata(project, {
        figureSettings: args.figureSettings as any,
        metadata: args.metadata as any,
      });
      return [{ type: 'text', text: JSON.stringify({ ok: true, ...res }, null, 2) }];
    }

    if (name === 'blot_quantify') {
      const { result, rows } = runQuantificationInProject(project, {
        autoFitBands: Boolean(args.autoFitBands),
        loadingControlTargetKey:
          typeof args.loadingControlTargetKey === 'string' ? args.loadingControlTargetKey : undefined,
        referenceLaneIndices: Array.isArray(args.referenceLaneIndices)
          ? args.referenceLaneIndices.map(Number)
          : undefined,
        settings: args.settings as any,
        perTarget: args.perTarget as any,
      });
      const content: ToolContent[] = [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              loadingControl: result.loadingControlTarget?.label ?? null,
              referenceBaseline: result.referenceBaselineLabel,
              crossBlotTargetKeys: result.crossBlotTargetKeys ?? [],
              crossBlotWarning: result.crossBlotWarning ?? null,
              warnings: [
                result.loadingControlWarning,
                result.referenceWarning,
                result.crossBlotWarning,
                ...result.targets.flatMap((t) => [t.roiWarning, t.foldChangeWarning]),
              ].filter((w): w is string => Boolean(w)),
              rowCount: rows.length,
              rows,
            },
            null,
            2
          ),
        },
      ];
      if (args.includePreviews !== false) {
        for (const tRes of result.targets) {
          const png = renderQuantificationVerificationPng(project, tRes.target.key);
          content.push({
            type: 'image',
            data: Buffer.from(png).toString('base64'),
            mimeType: 'image/png',
          });
        }
      }
      return content;
    }

    if (name === 'blot_preview_figure') {
      const preview = await renderFigurePreviewPng(project, {
        dpi: typeof args.dpi === 'number' ? args.dpi : 150,
      });
      const content: ToolContent[] = [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              previewMethod: preview.method,
              summary: summarizeProject(project),
            },
            null,
            2
          ),
        },
        {
          type: 'image',
          data: Buffer.from(preview.pngBytes).toString('base64'),
          mimeType: 'image/png',
        },
      ];

      if (args.includeBlotOverviews) {
        for (const blot of project.blots) {
          const stripsOnBlot = project.strips.filter((s) => s.blotId === blot.id);
          if (stripsOnBlot.length === 0) continue;
          const ch = blot.channels['800'] ? '800' : Object.keys(blot.channels)[0];
          const ov = renderInspectionImagePng(blot, {
            channel: ch,
            overlayStrips: stripsOnBlot,
            showLadderOverlay: ch === '800' && Boolean(blot.channels['700']),
          });
          content.push({
            type: 'image',
            data: Buffer.from(ov.pngBytes).toString('base64'),
            mimeType: 'image/png',
          });
        }
      }

      if (args.includeQuantRois && project.quantification) {
        const qrTargets = runQuantificationInProject(project).result.targets;
        for (const tRes of qrTargets) {
          const png = renderQuantificationVerificationPng(project, tRes.target.key);
          content.push({
            type: 'image',
            data: Buffer.from(png).toString('base64'),
            mimeType: 'image/png',
          });
        }
      }

      return content;
    }

    if (name === 'blot_export_workspace') {
      const outDir = String(args.outDir);
      const res = await exportWorkspaceHeadless(project, outDir, {
        targetDpi: typeof args.targetDpi === 'number' ? args.targetDpi : undefined,
        previewDpi: typeof args.previewDpi === 'number' ? args.previewDpi : undefined,
        createdBy: typeof args.createdBy === 'string' ? args.createdBy : 'blotwizard-mcp',
      });
      if (session.bundlePath) {
        await saveProjectBundleFile(project, session.bundlePath);
      }
      return [{ type: 'text', text: JSON.stringify({ ok: true, ...res }, null, 2) }];
    }

    throw new Error(`Unknown tool: ${name}`);
  }
}

export function startStdioMcpServer(): void {
  const server = new BlotWizardMcpServer();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      const errResp: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      };
      process.stdout.write(JSON.stringify(errResp) + '\n');
      return;
    }
    void server.handleRequest(parsed).then((resp) => {
      if (resp) {
        process.stdout.write(JSON.stringify(resp) + '\n');
      }
    });
  });
}

// Run stdio server only when executed directly as an entrypoint (not when imported by tests)
const isEntrypoint = (() => {
  try {
    return (
      typeof process !== 'undefined' &&
      Array.isArray(process.argv) &&
      Boolean(process.argv[1]) &&
      fileURLToPath(import.meta.url) === process.argv[1]
    );
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  startStdioMcpServer();
}
