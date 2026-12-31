---
name: blotwizard
description: Process raw LI-COR Odyssey (.zip), TIFF, or PNG Western blot scans into reproducible, journal-compliant, non-destructively clipped figures with BlotWizard (via MCP tools or the headless CLI). Enforces linear K=1.0 leveling, 700 nm ladder peak snapping, visual self-verification, uncropped source-data audit supplements, and human handoff via project.bwz.zip.
---

# BlotWizard Agent Workflow

Use BlotWizard to turn raw Western blot scans into publication-grade, fully reproducible figures that a human can open and fine-tune in the BlotWizard GUI.

You can drive BlotWizard using either:
- **MCP tools** (`blot_*` — preferred for interactive multimodal sessions because inspection and preview PNGs return inline), or
- **Headless CLI** (`node dist-agent/blotwizard.mjs <cmd>` — preferred for batch jobs and replayable JSON recipes).

## Scientific Integrity Guardrails (Always Follow)

1. **Enforce linear levels (`gamma = 1.0`).** Never pass `allowNonLinear: true` or `--allow-nonlinear` unless the user explicitly asks and documents why.
2. **Never skip full uncropped source data.** Always export via `blot_export_workspace` / `export` so `exports/*_SourceData_Audit.pdf`, `strips/*.tif`, `metadata_and_audit.xlsx`, `audit_trail.json`, and `project.bwz.zip` are written together.
3. **Never fabricate metadata.** Leave unknown antibody catalogs, dilutions, vendors, and protocol fields blank rather than guessing. Apply only values provided by the user, the Excel sheet, or verified filename hints.
4. **Skip LI-COR preview scans.** By default `includePreviews` is `false`; keep it `false` so crops always come from full-resolution scans.
5. **Preserve unmodified raw pixels.** All crops are non-destructive clipping masks; never splice lanes across gels or alter individual bands locally.

## Standard Multimodal Workflow (MCP)

1. **Open or create a session:**
   Call `blot_open_or_create` with `inputPaths` (and optional `excelPath`) to decode raw scans into memory.
2. **Visually inspect every blot:**
   Call `blot_inspect_scan` with `showLadderPeaks: true` and `showLadderOverlay: true` (for `800` nm scans with a `700` nm ladder channel). Read the pixel-coordinate rulers on the top and left edges to locate:
   - The molecular-weight ladder lane X range (`ladderXRange`).
   - Any slight tilt/horizon angle: use `horizon --paired-ladders` (or `blot_detect_ladder_peaks` with `pairedLadders: true`) when left and right 700 nm ladders exist, since paired ladders ignore bright specks/cut edges.
   - The target protein band regions (`crop: { x, y, width, height }`) across all sample lanes **including the ladder lane** if MW ticks will be placed. Pass `cropSpace: "unrotated"` if reading coordinates directly from an unrotated `inspect` PNG, or inspect directly post-rotation with `inspect --rotation <deg>`.
3. **Detect ladder bands:**
   Call `blot_detect_ladder_peaks` (defaults to the `700` nm channel) to get exact sub-pixel `yPx` positions of candidate ladder bands. Match them against the user's ladder preset (`biorad_dual`: 250, 150, 100, 75, 50, 37, 25, 20, 15, 10; `licor_chameleon`: 260, 160, 125, 90, 70, 50, 38, 30, 25, 15, 8; `pageruler_plus`: 250, 130, 100, 70, 55, 35, 25, 15, 10).
4. **Create/refine strips (with ROI-aware linear auto-levels):**
   Call `blot_upsert_strip` with `autoLevelsRoi: true` (or explicit `min`/`max` with `gamma: 1.0`). Use `displayMode: "dual"` when the user wants a 700+800 merge (e.g., `dualColorScheme: "magenta-green"` for colorblind-safe output).
   Inspect the returned zoomed verification PNG to confirm:
   - No target bands are clipped by the crop rectangle.
   - Background is clean and bands are not excessively saturated (`saturatedHighPct` check).
   - Lanes are level horizontally.
5. **Place & snap MW markers:**
   Call `blot_place_mw_markers` with `snapToPeaks: true`, `ladderXRange`, and your approximate `kDa`/`yPx` assignments. Check the returned verification PNG with the 700 nm ladder peek overlaid.
6. **Configure lanes, annotations, figure styling, and metadata:**
   - Call `blot_configure_lanes_and_annotations` (can run `autoDetectFromStripId` to snap lane centers automatically and add multi-tier `annotationRows`). Check any low-confidence warning before enabling cross-strip alignment.
   - Adding bottom-only or between-strip `annotationRows` keeps the top legacy `lanes` labels visible automatically. To place a live ratio row directly beneath a phospho/total pair, set `dock: "after_strip"`, `afterStripId: "<stripId>"`, and `quantBinding: { targetKey: "<stripId>::<channel>", metric: "foldChange", decimals: 1 }`.
   - Call `blot_configure_figure_and_metadata` to set strip width, DPI (`300` or `600`), font family, label angle, MW side, and experiment metadata.
7. **Optional densitometry quantification:**
   Call `blot_quantify` with `autoFitBands: true`, `loadingControlTargetKey`, and `referenceLaneIndices` if requested. Always inspect the returned **quant ROI verification PNGs** (or run `preview --kind quant`) — especially for protein doublets (e.g., total AMPK) where auto-fit may grab only one band — and override `perTarget` band boxes if needed.
8. **Visually self-verify the composed figure:**
   Call `blot_preview_figure` with `includeBlotOverviews: true`. Inspect the rendered figure PNG for overlapping labels, clipped margins, mismatched MW ticks, poor contrast, or DPI warnings. Iterate until clean.
9. **Export & hand off to the human:**
   Call `blot_export_workspace` with `outDir`. Share:
   - Summary of strips, levels (`min`/`max`, `K=1.0`), MW markers, and any warnings.
   - Key output paths (`exports/*.pdf`, `exports/*_SourceData_Audit.pdf`, `exports/*_preview.png`, `metadata_and_audit.xlsx`, `project.bwz.zip`).
   - The `guiOpenUrl` (`http://localhost:5173/?open=...`) so the user can open `project.bwz.zip` in BlotWizard for visual fine-tuning.

## Headless CLI Workflow

```bash
# 1. Inspect raw scan and generate gridded PNGs
node dist-agent/blotwizard.mjs inspect scan.zip --out /tmp/inspect

# 2. Initialize project bundle
node dist-agent/blotwizard.mjs init --out work/project.bwz.zip --input scan.zip --title "My Blot" --notebook-id NB-001

# 3. Add strips with ROI-aware linear auto-levels
node dist-agent/blotwizard.mjs strip add work/project.bwz.zip --blot 0 --channel 800 --name pAMPK --crop 20,18,120,28 --auto-levels
node dist-agent/blotwizard.mjs strip add work/project.bwz.zip --blot 0 --channel 700 --name Tubulin --crop 20,42,120,28 --auto-levels

# 4. Estimate tilt from paired 700 nm ladders & snap ladder markers
node dist-agent/blotwizard.mjs horizon work/project.bwz.zip --blot 0 --paired-ladders
node dist-agent/blotwizard.mjs ladder detect work/project.bwz.zip --blot 0 --channel 700
node dist-agent/blotwizard.mjs ladder snap work/project.bwz.zip --strip <stripId> --markers 75:32,50:56 --x-range 20,38

# 5. Detect lanes, quantify, visually check quant ROIs, preview, and export workspace
node dist-agent/blotwizard.mjs lanes set work/project.bwz.zip --labels "Ctrl,Drug A,Drug B"
node dist-agent/blotwizard.mjs quantify work/project.bwz.zip --auto-fit
node dist-agent/blotwizard.mjs preview work/project.bwz.zip --out /tmp/preview --kind quant
node dist-agent/blotwizard.mjs preview work/project.bwz.zip --out /tmp/preview --kind all
node dist-agent/blotwizard.mjs export work/project.bwz.zip --out work/output --dpi 300
```

For reproducible batch runs, emit a declarative JSON recipe and run:
```bash
node dist-agent/blotwizard.mjs apply-recipe recipe.json --out work/output
```
