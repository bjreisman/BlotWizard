import fs from 'node:fs';
import path from 'node:path';
import type {
  CropRect,
  DualColorScheme,
  FigureFontFamily,
  TargetOutputDpi,
} from '../types/project';
import {
  detectLadderPeaks,
  estimateHorizonAngle,
  estimateTiltFromPairedLadders,
  snapMwMarkersToPeaks,
} from '../headless/analysisHelpers';
import {
  renderFigurePreviewPng,
  renderInspectionImagePng,
  renderQuantificationVerificationPng,
  renderStripVerificationPng,
} from '../headless/headlessRenderer';
import { listQuantTargets } from '../lib/quantification';
import {
  type BlotWizardRecipe,
  applyRecipeToWorkspace,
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

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string[]>;
  booleans: Set<string>;
}

const VALUE_FLAGS = new Set([
  'out',
  'input',
  'excel',
  'title',
  'notebook-id',
  'channel',
  'ladder-x',
  'blot',
  'name',
  'sub-label',
  'crop',
  'crop-space',
  'rotation',
  'left-ladder',
  'right-ladder',
  'max-angle',
  'min',
  'max',
  'gamma',
  'dual-scheme',
  'antibody',
  'id',
  'visible',
  'order',
  'strip',
  'x-range',
  'radius',
  'markers',
  'labels',
  'spacers',
  'json',
  'width-pt',
  'dpi',
  'font',
  'angle',
  'mw-side',
  'protein-side',
  'loading-control',
  'reference-lanes',
  'kind',
  'fonts-dir',
]);

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string[]> = {};
  const booleans = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      if (eq > 0) {
        const key = tok.slice(2, eq);
        const val = tok.slice(eq + 1);
        (flags[key] ??= []).push(val);
      } else {
        const key = tok.slice(2);
        if (VALUE_FLAGS.has(key) && i + 1 < argv.length) {
          (flags[key] ??= []).push(argv[++i]);
        } else {
          booleans.add(key);
        }
      }
    } else if (tok === '-h') {
      booleans.add('help');
    } else {
      positionals.push(tok);
    }
  }
  return { positionals, flags, booleans };
}

function getFlag(args: ParsedArgs, name: string): string | undefined {
  const arr = args.flags[name];
  return arr && arr.length > 0 ? arr[arr.length - 1] : undefined;
}

function requireFlag(args: ParsedArgs, name: string): string {
  const v = getFlag(args, name);
  if (!v) throw new Error(`Missing required flag --${name}`);
  return v;
}

function parseCrop(raw: string): CropRect {
  const nums = raw.split(',').map((s) => Number.parseFloat(s.trim()));
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid --crop "${raw}": expected x,y,w,h`);
  }
  return { x: nums[0], y: nums[1], width: nums[2], height: nums[3] };
}

function parseRange(raw: string): [number, number] {
  const nums = raw.split(',').map((s) => Number.parseFloat(s.trim()));
  if (nums.length !== 2 || nums.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid range "${raw}": expected x1,x2`);
  }
  return [nums[0], nums[1]];
}

function parseJsonOrFile<T>(raw: string): T {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[') && fs.existsSync(trimmed)) {
    return JSON.parse(fs.readFileSync(trimmed, 'utf8')) as T;
  }
  return JSON.parse(trimmed) as T;
}

function printJson(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}

function printUsage(): void {
  process.stdout.write(`BlotWizard Headless CLI

Usage:
  blotwizard inspect <files_or_dirs...> --out <dir> [--include-previews] [--channel <ch>] [--ladder-x <x1,x2>] [--rotation <deg>] [--flip-h] [--flip-v]
  blotwizard init --out <project.bwz.zip> --input <file_or_dir> [--input <file2>...] [--excel <file.xlsx>] [--title <t>] [--notebook-id <id>] [--include-previews]
  blotwizard status <project.bwz.zip>
  blotwizard strip add <project.bwz.zip> --blot <ref> --channel <ch> --name <label> --crop <x,y,w,h> [--crop-space <rotated|unrotated>] [--rotation <deg>] [--flip-h] [--flip-v] [--auto-levels] [--min <n> --max <n>] [--gamma <n> --allow-nonlinear] [--dual] [--dual-scheme <scheme>] [--dual-white-bg] [--antibody <json|file>] [--order <n>]
  blotwizard strip update <project.bwz.zip> --id <stripId> [same flags + --visible <true|false>]
  blotwizard strip remove <project.bwz.zip> --id <stripId>
  blotwizard ladder detect <project.bwz.zip> --blot <ref> [--channel 700] [--x-range <x1,x2>] [--rotation <deg>]
  blotwizard ladder snap <project.bwz.zip> --strip <stripId> --markers <kDa:yPx,...> --x-range <x1,x2> [--channel 700] [--radius 15]
  blotwizard horizon <project.bwz.zip> --blot <ref> [--channel 800] [--crop <x,y,w,h>] [--max-angle <deg>] [--paired-ladders] [--left-ladder <x1,x2>] [--right-ladder <x1,x2>]
  blotwizard lanes detect <project.bwz.zip> --strip <stripId> [--detect-count]
  blotwizard lanes set <project.bwz.zip> --labels <a,b,c,...> [--spacers <0-based-idx,...>]
  blotwizard annotations set <project.bwz.zip> --json <json|file>
  blotwizard figure set <project.bwz.zip> [--json <json|file>] [--width-pt <n>] [--dpi <300|600>] [--font <id>] [--angle <deg>] [--mw-side <left|right>] [--protein-side <left|right>]
  blotwizard metadata set <project.bwz.zip> [--json <json|file>] [--excel <file.xlsx>]
  blotwizard quantify <project.bwz.zip> [--auto-fit] [--loading-control <targetKey>] [--reference-lanes <idx,...>]
  blotwizard preview <project.bwz.zip> --out <dir> [--kind figure|strips|blots|quant|all] [--dpi 150] [--show-saturation] [--show-ladder-peek]
  blotwizard export <project.bwz.zip> --out <workspace-dir> [--dpi 300] [--fonts-dir <dir>]
  blotwizard apply-recipe <recipe.json> --out <workspace-dir> [--dpi 300] [--fonts-dir <dir>]
`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.booleans.has('help') || args.positionals.length === 0) {
    printUsage();
    return;
  }

  const cmd = args.positionals[0];
  const sub = args.positionals[1];

  if (cmd === 'inspect') {
    const files = args.positionals.slice(1);
    if (files.length === 0) throw new Error('inspect requires at least one input file');
    const outDir = path.resolve(requireFlag(args, 'out'));
    fs.mkdirSync(outDir, { recursive: true });

    const project = createEmptyProject();
    const { addedBlots, skippedPreviews, suggestions } = await importBlotsIntoProject(project, files, {
      includePreviews: args.booleans.has('include-previews'),
    });

    const explicitCh = getFlag(args, 'channel');
    const ladderX = getFlag(args, 'ladder-x') ? parseRange(getFlag(args, 'ladder-x')!) : undefined;
    const rotationDeg = getFlag(args, 'rotation') ? Number.parseFloat(getFlag(args, 'rotation')!) : 0;
    const flipH = args.booleans.has('flip-h');
    const flipV = args.booleans.has('flip-v');
    const outputs: unknown[] = [];

    for (let i = 0; i < addedBlots.length; i++) {
      const blot = addedBlots[i];
      const chKeys = Object.keys(blot.channels).sort();
      const channelsToRender = explicitCh
        ? [explicitCh]
        : chKeys.length >= 2
          ? [...chKeys, 'dual']
          : chKeys;

      const ladderDet = detectLadderPeaks(blot, {
        ladderXRange: ladderX,
        rotationDeg,
        flipH,
        flipV,
      });
      const images: { channel: string; path: string; width: number; height: number }[] = [];

      for (const ch of channelsToRender) {
        if (ch !== 'dual' && !blot.channels[ch]) continue;
        const safeName = blot.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || `blot_${i}`;
        const imgPath = path.join(outDir, `${String(i + 1).padStart(2, '0')}_${safeName}_${ch}.png`);
        const rendered = renderInspectionImagePng(blot, {
          channel: ch,
          rotationDeg,
          flipH,
          flipV,
          showLadderOverlay: ch === '800' && Boolean(blot.channels['700']),
          ladderPeaks: ch === ladderDet.channel ? ladderDet.peaks : undefined,
          ladderXRange: ch === ladderDet.channel ? ladderDet.ladderXRange : undefined,
        });
        fs.writeFileSync(imgPath, rendered.pngBytes);
        images.push({ channel: ch, path: imgPath, width: rendered.width, height: rendered.height });
      }

      outputs.push({
        index: i,
        id: blot.id,
        name: blot.name,
        sourceFile: blot.sourceFullPath || blot.sourceFileName,
        isPreview: blot.isPreview,
        width: blot.width,
        height: blot.height,
        rotationDeg,
        acquisition: { ...blot.acquisition, rawAcqText: undefined },
        channels: chKeys,
        ladderSuggestion: ladderDet,
        images,
      });
    }

    printJson({ ok: true, outDir, skippedPreviews, suggestions, blots: outputs });
    return;
  }

  if (cmd === 'init') {
    const outPath = requireFlag(args, 'out');
    const inputs = args.flags['input'] ?? [];
    if (inputs.length === 0) throw new Error('init requires at least one --input <file>');

    const project = createEmptyProject();
    const { addedBlots, skippedPreviews, suggestions } = await importBlotsIntoProject(project, inputs, {
      includePreviews: args.booleans.has('include-previews'),
    });
    const title = getFlag(args, 'title');
    const figurePanel = getFlag(args, 'figure-panel');
    const notebookId = getFlag(args, 'notebook-id');
    if (title || figurePanel || notebookId) {
      configureFigureAndMetadata(project, {
        metadata: {
          ...(title ? { title } : {}),
          ...(figurePanel ? { figurePanel } : {}),
          ...(notebookId ? { notebookId } : {}),
        },
      });
    }
    const excelPath = getFlag(args, 'excel');
    const excelResult = excelPath ? importExcelIntoProject(project, excelPath) : null;
    const saved = await saveProjectBundleFile(project, outPath);
    printJson({
      ok: true,
      bundlePath: saved,
      blotCount: addedBlots.length,
      skippedPreviews,
      suggestions,
      excelResult,
      summary: summarizeProject(project),
    });
    return;
  }

  if (cmd === 'status') {
    const bundlePath = args.positionals[1];
    if (!bundlePath) throw new Error('status requires <project.bwz.zip>');
    const project = await loadProjectFromBundleFile(bundlePath);
    printJson(summarizeProject(project));
    return;
  }

  if (cmd === 'strip') {
    const bundlePath = args.positionals[2];
    if (!sub || !bundlePath) {
      throw new Error('Usage: blotwizard strip <add|update|remove> <project.bwz.zip> ...');
    }
    const project = await loadProjectFromBundleFile(bundlePath);

    if (sub === 'remove') {
      const id = requireFlag(args, 'id');
      const removed = removeStripInProject(project, id);
      if (!removed) throw new Error(`Strip not found: ${id}`);
      await saveProjectBundleFile(project, bundlePath);
      printJson({ ok: true, removedId: id });
      return;
    }

    if (sub === 'add' || sub === 'update') {
      const isDual = args.booleans.has('dual');
      const minFlag = getFlag(args, 'min');
      const maxFlag = getFlag(args, 'max');
      const gammaFlag = getFlag(args, 'gamma');
      const levelsPatch =
        minFlag !== undefined || maxFlag !== undefined || gammaFlag !== undefined
          ? {
              ...(minFlag !== undefined ? { min: Number.parseFloat(minFlag) } : {}),
              ...(maxFlag !== undefined ? { max: Number.parseFloat(maxFlag) } : {}),
              ...(gammaFlag !== undefined ? { gamma: Number.parseFloat(gammaFlag) } : {}),
            }
          : undefined;

      const antibodyRaw = getFlag(args, 'antibody');
      const res = upsertStripInProject(project, {
        id: sub === 'update' ? requireFlag(args, 'id') : getFlag(args, 'id'),
        blotRef: getFlag(args, 'blot'),
        channel: getFlag(args, 'channel'),
        name: getFlag(args, 'name'),
        subLabel: getFlag(args, 'sub-label'),
        displayMode: isDual ? 'dual' : undefined,
        dualColorScheme: getFlag(args, 'dual-scheme') as DualColorScheme | undefined,
        dualInvertBg: args.booleans.has('dual-white-bg') ? true : undefined,
        crop: getFlag(args, 'crop') ? parseCrop(getFlag(args, 'crop')!) : undefined,
        cropSpace: getFlag(args, 'crop-space') as 'rotated' | 'unrotated' | undefined,
        rotationDeg: getFlag(args, 'rotation') ? Number.parseFloat(getFlag(args, 'rotation')!) : undefined,
        flipH: args.booleans.has('flip-h') ? true : undefined,
        flipV: args.booleans.has('flip-v') ? true : undefined,
        levels: levelsPatch,
        autoLevelsRoi: args.booleans.has('auto-levels'),
        allowNonLinear: args.booleans.has('allow-nonlinear'),
        visibleInFigure: getFlag(args, 'visible') ? getFlag(args, 'visible') !== 'false' : undefined,
        order: getFlag(args, 'order') ? Number.parseInt(getFlag(args, 'order')!, 10) : undefined,
        antibody: antibodyRaw ? parseJsonOrFile(antibodyRaw) : undefined,
      });
      await saveProjectBundleFile(project, bundlePath);
      printJson({ ok: true, created: res.created, strip: res.strip, levelsQuality: res.levelsQuality });
      return;
    }

    throw new Error(`Unknown strip subcommand: ${sub}`);
  }

  if (cmd === 'ladder') {
    const bundlePath = args.positionals[2];
    if (!sub || !bundlePath) {
      throw new Error('Usage: blotwizard ladder <detect|snap> <project.bwz.zip> ...');
    }
    const project = await loadProjectFromBundleFile(bundlePath);

    if (sub === 'detect') {
      const blot = resolveBlot(project, requireFlag(args, 'blot'));
      const res = detectLadderPeaks(blot, {
        channel: getFlag(args, 'channel'),
        ladderXRange: getFlag(args, 'x-range') ? parseRange(getFlag(args, 'x-range')!) : undefined,
        rotationDeg: getFlag(args, 'rotation') ? Number.parseFloat(getFlag(args, 'rotation')!) : undefined,
      });
      printJson({ ok: true, blotId: blot.id, ...res });
      return;
    }

    if (sub === 'snap') {
      const stripId = requireFlag(args, 'strip');
      const strip = project.strips.find((s) => s.id === stripId);
      if (!strip) throw new Error(`Strip not found: ${stripId}`);
      const blot = resolveBlot(project, strip.blotId);
      const xRange = parseRange(requireFlag(args, 'x-range'));
      const markersRaw = requireFlag(args, 'markers');
      const markers = markersRaw.split(',').map((pair) => {
        const [k, y] = pair.split(':').map((s) => Number.parseFloat(s.trim()));
        if (!Number.isFinite(k) || !Number.isFinite(y)) {
          throw new Error(`Invalid marker entry "${pair}": expected kDa:yPx`);
        }
        return { kDa: k, approxYPx: y };
      });
      const snapped = snapMwMarkersToPeaks(blot, markers, {
        channel: getFlag(args, 'channel'),
        rotationDeg: strip.rotationDeg,
        flipH: strip.flipH,
        flipV: strip.flipV,
        ladderXRange: xRange,
        searchRadiusPx: getFlag(args, 'radius') ? Number.parseFloat(getFlag(args, 'radius')!) : undefined,
      });
      setStripMwMarkers(project, stripId, snapped.snapped);
      await saveProjectBundleFile(project, bundlePath);
      printJson({ ok: true, stripId, markers: snapped.snapped, deltas: snapped.deltas });
      return;
    }

    throw new Error(`Unknown ladder subcommand: ${sub}`);
  }

  if (cmd === 'horizon') {
    const bundlePath = args.positionals[1];
    if (!bundlePath) throw new Error('horizon requires <project.bwz.zip>');
    const project = await loadProjectFromBundleFile(bundlePath);
    const blot = resolveBlot(project, requireFlag(args, 'blot'));
    const leftRaw = getFlag(args, 'left-ladder');
    const rightRaw = getFlag(args, 'right-ladder');
    const maxAngle = getFlag(args, 'max-angle') ? Number.parseFloat(getFlag(args, 'max-angle')!) : undefined;

    if (args.booleans.has('paired-ladders') || leftRaw || rightRaw) {
      const est = estimateTiltFromPairedLadders(blot, {
        channel: getFlag(args, 'channel'),
        leftXRange: leftRaw ? parseRange(leftRaw) : undefined,
        rightXRange: rightRaw ? parseRange(rightRaw) : undefined,
        maxTiltDeg: maxAngle,
      });
      printJson({ ok: true, blotId: blot.id, ...est });
      return;
    }

    const chKey = getFlag(args, 'channel') ?? (blot.channels['800'] ? '800' : Object.keys(blot.channels)[0]);
    const ch = blot.channels[chKey];
    if (!ch) throw new Error(`Channel not found: ${chKey}`);
    const est = estimateHorizonAngle(
      ch,
      getFlag(args, 'crop') ? parseCrop(getFlag(args, 'crop')!) : undefined,
      { maxAngleDeg: maxAngle }
    );
    printJson({
      ok: true,
      blotId: blot.id,
      channel: chKey,
      method: 'row_variance',
      suggestedRotationDeg: est.suggestedRotationDeg,
      confidence: est.confidence,
    });
    return;
  }

  if (cmd === 'lanes') {
    const bundlePath = args.positionals[2];
    if (!sub || !bundlePath) {
      throw new Error('Usage: blotwizard lanes <detect|set> <project.bwz.zip> ...');
    }
    const project = await loadProjectFromBundleFile(bundlePath);

    if (sub === 'detect') {
      const stripId = requireFlag(args, 'strip');
      const res = configureLanesAndAnnotations(project, {
        autoDetectFromStripId: stripId,
        detectCount: args.booleans.has('detect-count'),
      });
      await saveProjectBundleFile(project, bundlePath);
      printJson({ ok: true, stripId, ...res, lanes: project.lanes });
      return;
    }

    if (sub === 'set') {
      const labels = requireFlag(args, 'labels')
        .split(',')
        .map((s) => s.trim());
      const spacerSet = new Set(
        (getFlag(args, 'spacers') ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => Number.parseInt(s, 10))
      );
      const res = configureLanesAndAnnotations(project, {
        lanes: labels.map((label, i) => ({ label, isSpacer: spacerSet.has(i) })),
      });
      await saveProjectBundleFile(project, bundlePath);
      printJson({ ok: true, ...res, lanes: project.lanes });
      return;
    }

    throw new Error(`Unknown lanes subcommand: ${sub}`);
  }

  if (cmd === 'annotations' && sub === 'set') {
    const bundlePath = args.positionals[2];
    if (!bundlePath) throw new Error('Usage: blotwizard annotations set <project.bwz.zip> --json <json|file>');
    const project = await loadProjectFromBundleFile(bundlePath);
    const rows = parseJsonOrFile<any[]>(requireFlag(args, 'json'));
    const res = configureLanesAndAnnotations(project, { annotationRows: rows });
    await saveProjectBundleFile(project, bundlePath);
    printJson({ ok: true, ...res });
    return;
  }

  if (cmd === 'figure' && sub === 'set') {
    const bundlePath = args.positionals[2];
    if (!bundlePath) throw new Error('Usage: blotwizard figure set <project.bwz.zip> ...');
    const project = await loadProjectFromBundleFile(bundlePath);
    const rawJson = getFlag(args, 'json');
    const patch = rawJson ? parseJsonOrFile<Record<string, unknown>>(rawJson) : {};
    if (getFlag(args, 'width-pt')) patch.stripWidthPt = Number.parseFloat(getFlag(args, 'width-pt')!);
    if (getFlag(args, 'dpi')) patch.targetDpi = Number.parseInt(getFlag(args, 'dpi')!, 10) as TargetOutputDpi;
    if (getFlag(args, 'font')) patch.fontFamily = getFlag(args, 'font') as FigureFontFamily;
    if (getFlag(args, 'angle')) patch.laneLabelAngleDeg = Number.parseFloat(getFlag(args, 'angle')!);
    if (getFlag(args, 'mw-side')) patch.mwSide = getFlag(args, 'mw-side') as 'left' | 'right';
    if (getFlag(args, 'protein-side')) patch.proteinLabelSide = getFlag(args, 'protein-side') as 'left' | 'right';
    const res = configureFigureAndMetadata(project, { figureSettings: patch });
    await saveProjectBundleFile(project, bundlePath);
    printJson({ ok: true, figureSettings: res.figureSettings });
    return;
  }

  if (cmd === 'metadata' && sub === 'set') {
    const bundlePath = args.positionals[2];
    if (!bundlePath) throw new Error('Usage: blotwizard metadata set <project.bwz.zip> ...');
    const project = await loadProjectFromBundleFile(bundlePath);
    const excelPath = getFlag(args, 'excel');
    const excelResult = excelPath ? importExcelIntoProject(project, excelPath) : null;
    const rawJson = getFlag(args, 'json');
    if (rawJson) {
      configureFigureAndMetadata(project, { metadata: parseJsonOrFile(rawJson) });
    }
    await saveProjectBundleFile(project, bundlePath);
    printJson({ ok: true, excelResult, metadata: project.metadata });
    return;
  }

  if (cmd === 'quantify') {
    const bundlePath = args.positionals[1];
    if (!bundlePath) throw new Error('quantify requires <project.bwz.zip>');
    const project = await loadProjectFromBundleFile(bundlePath);
    const refLanes = getFlag(args, 'reference-lanes')
      ? getFlag(args, 'reference-lanes')!
          .split(',')
          .map((s) => Number.parseInt(s.trim(), 10))
          .filter((n) => Number.isFinite(n))
      : undefined;
    const { result, rows } = runQuantificationInProject(project, {
      autoFitBands: args.booleans.has('auto-fit'),
      loadingControlTargetKey: getFlag(args, 'loading-control'),
      referenceLaneIndices: refLanes,
    });
    await saveProjectBundleFile(project, bundlePath);
    printJson({
      ok: true,
      loadingControl: result.loadingControlTarget?.label ?? null,
      referenceBaseline: result.referenceBaselineLabel,
      rowCount: rows.length,
      rows,
    });
    return;
  }

  if (cmd === 'preview') {
    const bundlePath = args.positionals[1];
    if (!bundlePath) throw new Error('preview requires <project.bwz.zip>');
    const outDir = path.resolve(requireFlag(args, 'out'));
    fs.mkdirSync(outDir, { recursive: true });
    const kind = getFlag(args, 'kind') ?? 'all';
    const dpi = getFlag(args, 'dpi') ? Number.parseInt(getFlag(args, 'dpi')!, 10) : 150;
    const project = await loadProjectFromBundleFile(bundlePath);
    const written: { kind: string; path: string; method?: string }[] = [];

    if (kind === 'figure' || kind === 'all') {
      const fig = await renderFigurePreviewPng(project, {
        dpi,
        fontsDir: getFlag(args, 'fonts-dir'),
      });
      const figPath = path.join(outDir, 'figure_preview.png');
      fs.writeFileSync(figPath, fig.pngBytes);
      written.push({ kind: 'figure', path: figPath, method: fig.method });
    }

    if (kind === 'strips' || kind === 'all') {
      for (let i = 0; i < project.strips.length; i++) {
        const st = project.strips[i];
        const blot = resolveBlot(project, st.blotId);
        const png = renderStripVerificationPng(st, blot, project.lanes, {
          showSaturation: args.booleans.has('show-saturation'),
          showLadderPeek: args.booleans.has('show-ladder-peek'),
        });
        const safe = st.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || `strip_${i}`;
        const p = path.join(outDir, `strip_${String(i + 1).padStart(2, '0')}_${safe}.png`);
        fs.writeFileSync(p, png);
        written.push({ kind: 'strip', path: p });
      }
    }

    if (kind === 'blots' || kind === 'all') {
      for (let i = 0; i < project.blots.length; i++) {
        const blot = project.blots[i];
        const stripsOnBlot = project.strips.filter((s) => s.blotId === blot.id);
        const ch = blot.channels['800'] ? '800' : Object.keys(blot.channels)[0];
        const rendered = renderInspectionImagePng(blot, {
          channel: ch,
          overlayStrips: stripsOnBlot,
          showLadderOverlay: ch === '800' && Boolean(blot.channels['700']),
        });
        const safe = blot.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || `blot_${i}`;
        const p = path.join(outDir, `blot_${String(i + 1).padStart(2, '0')}_${safe}_crops.png`);
        fs.writeFileSync(p, rendered.pngBytes);
        written.push({ kind: 'blot', path: p });
      }
    }

    if (kind === 'quant' || (kind === 'all' && project.quantification)) {
      const targets = listQuantTargets(project.strips, project.blots, project.quantification);
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        const png = renderQuantificationVerificationPng(project, t.key);
        const safe = t.label.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || `target_${i}`;
        const p = path.join(outDir, `quant_${String(i + 1).padStart(2, '0')}_${safe}.png`);
        fs.writeFileSync(p, png);
        written.push({ kind: 'quant', path: p });
      }
    }

    printJson({ ok: true, outDir, written });
    return;
  }

  if (cmd === 'export') {
    const bundlePath = args.positionals[1];
    if (!bundlePath) throw new Error('export requires <project.bwz.zip>');
    const outDir = requireFlag(args, 'out');
    const project = await loadProjectFromBundleFile(bundlePath);
    const res = await exportWorkspaceHeadless(project, outDir, {
      targetDpi: getFlag(args, 'dpi') ? Number.parseInt(getFlag(args, 'dpi')!, 10) : undefined,
      fontsDir: getFlag(args, 'fonts-dir'),
      createdBy: 'blotwizard-cli',
    });
    printJson({ ok: true, ...res });
    return;
  }

  if (cmd === 'apply-recipe') {
    const recipePath = args.positionals[1];
    if (!recipePath) throw new Error('apply-recipe requires <recipe.json>');
    const outDir = requireFlag(args, 'out');
    const recipe = JSON.parse(fs.readFileSync(path.resolve(recipePath), 'utf8')) as BlotWizardRecipe;
    const res = await applyRecipeToWorkspace(recipe, outDir, {
      targetDpi: getFlag(args, 'dpi') ? Number.parseInt(getFlag(args, 'dpi')!, 10) : undefined,
      fontsDir: getFlag(args, 'fonts-dir'),
    });
    printJson({ ok: true, ...res });
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run with --help for usage.`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
