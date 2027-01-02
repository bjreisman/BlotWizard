# Scientific & Technical Methods

This page documents how BlotWizard decodes raw imager files, applies display adjustments and geometric transforms, performs densitometry quantification, and records provenance for reproducible Western blot figures.

## 1. Raw Image Decoding & Imager Support

BlotWizard decodes native imager files directly in memory into linear `Float32Array` channel buffers without pre-converting to lossy formats:

- **LI-COR Odyssey (`.zip` archives):** Decodes tiled and stripped TIFF channels (including IEEE `float16`, `uint8`, `uint16`, and `float32`) alongside `*_acq.txt` acquisition metadata. Scans are grouped by folder and acquisition stem, macOS resource-fork metadata is skipped, and low-resolution preview scans (`Resolution=Preview` or `Quality=Lowest`) are flagged and excluded by default so figure crops come from full-resolution acquisitions.
- **Bio-Rad ChemiDoc / Image Lab (`.scn` / `.mscn`):** Parses native Bio-Rad MIME containers, extracting 8-bit and 16-bit raw channel planes along with imager metadata (instrument, date, exposure time, serial number, excitation/emission filters, and display hints).
- **Thermo iBright (`_raw.tif` exports):** Detects parenthesized channel names and `_raw.tif` sibling files exported alongside `.g2i` archives. Encrypted vendor `.g2i` archives are flagged with instructions to import the sibling `_raw.tif` files (or export TIFFs via *Export > Analysis > TIFF* in iBright).
- **Multi-page & Multi-channel TIFFs:** Decodes all IFDs in multi-page TIFFs and conservatively groups sibling single-channel TIFFs that share a filename stem plus a recognized channel token (wavelengths such as `700`/`800`/`680`/`647`/`488`, modalities such as `chemi`/`colorimetric`/`stain-free`, or common fluorophores). Plain sequential filenames (e.g., `gel_1.tif`, `gel_2.tif`) are never merged automatically; users can optionally combine same-dimension scans manually in Step 1.
- **Standard raster images:** `.png` and `.jpg`/`.jpeg` images are supported for legacy workflows, though raw 16-bit or `float16` imager exports are recommended for dynamic range and densitometry.

Every imported channel is hashed with SHA-256 (`channelSha256`) at import time and carried through the audit trail and project bundle.

## 2. Display Adjustments, Rotation & Non-Destructive Cropping

### Global Linear Display LUT (`K = 1.0`)

Display contrast adjustments are applied globally across the entire membrane using a linear window-level mapping from raw intensity $v$ to normalized display intensity $t \in [0, 1]$:

$$t = \mathrm{clamp}\!\left(\frac{v - \text{Min}}{\text{Max} - \text{Min}},\ 0,\ 1\right)$$

When the optional gamma parameter $K$ (`gamma`) is changed from `1.0`, BlotWizard applies $t' = t^{1/K}$ globally and flags the strip as non-linear (`linearCompliant: false`) in the UI, `audit_trail.json`, Excel workbook, and Source Data Supplement PDF. By default, BlotWizard enforces $K = 1.0$, and headless or AI agent workflows reject non-linear gamma unless explicitly overridden.

- **Fluorescence scans** (dark background, bright bands) default to inverted black-on-white presentation in single-channel mode, or additive and white-background print blends in dual-channel mode (`Red/Green`, colorblind-safe `Magenta/Green`, or `Magenta/Cyan`).
- **Brightfield / colorimetric scans** (bright background, dark bands) are detected from bit depth and median intensity so bands orient consistently.
- **No local edits:** BlotWizard does not provide cloning, smudging, lane splicing, or region-specific contrast tools.

### Float32 Rotation & Flip Resampling

When a blot is straightened (`rotationDeg`) or flipped (`flipH` / `flipV`), BlotWizard resamples the raw linear `Float32Array` buffer via bilinear interpolation before applying the display LUT (`sampleRotatedRawBuffer`). Out-of-bounds rotated corners are marked as `NaN` so padding never affects histograms, background medians, or band sums. Both the interactive GUI and the headless CLI/MCP renderer share this float32 resampling pipeline for bit-exact parity.

### Non-Destructive Vector Clipping & Source-Data Projection

- **Layered Vector PDF (`exports/<name>.pdf`) and Linked SVG (`exports/<name>_linked.svg`):** Each strip embeds or links the full uncropped rotated blot inside a native vector clipping mask (PDF `re W n` path or SVG `<clipPath>`). Collaborators can inspect or adjust crops non-destructively in Affinity Designer, Adobe Illustrator, or Inkscape.
- **Target DPI handling:** Embedded strip rasters and `strips/*.tif` files are downsampled only when native resolution exceeds the chosen target DPI (e.g., `300` or `600` DPI) and are never upsampled. Native PPI and output DPI are recorded per strip in `audit_trail.json`.
- **Uncropped Source Data Supplement (`exports/<name>_SourceData_Audit.pdf`):** Renders every uncropped source blot channel used in the figure and projects each strip's rotated or flipped crop corners back into the unrotated source coordinate frame (`projectCropCornersToView`), drawing a red dashed crop polygon on the original membrane.

## 3. Densitometry Quantification

BlotWizard's optional Quantify module measures band signal from linear raw intensity values (`Float32Array`), independent of display `Min`, `Max`, `K`, inversion, or colormap settings. Unrotated strips are integrated directly on the raw sensor array. When a strip is rotated (`rotationDeg != 0`), linear `Float32Array` values are bilinearly resampled into the straightened frame (`sampleRotatedRawBuffer`) prior to integration, while sensor saturation continues to be evaluated against the original unrotated pixels.

### Pixel Bounds & Background Subtraction

Each band region of interest (ROI) is resolved to canonical half-open integer pixel bounds $[x_0, x_1) \times [y_0, y_1)$ shared by band integration, background borders, and lane-profile flanks so band pixels are never double-counted as background.

For each lane band ROI of area $A$ pixels with oriented raw pixel sum $I_{\text{raw}}$, net signal is:

$$S_{\text{net}} = I_{\text{raw}} - B_{\text{total}}$$

Supported background estimation methods (`backgroundMethod`):

| Method | Description |
| --- | --- |
| `local_median` (default) | Median intensity of pixels in a user-sized border surrounding the band (`top_bottom`, `left_right`, or `all` sides, without double-counting corners), multiplied by $A$. |
| `local_average` | Mean intensity of the same surrounding border pixels, multiplied by $A$. |
| `lane_profile` | Linear baseline interpolated row-by-row between the 15th-percentile valleys of the upper and lower flanks (middle 75% of lane width inside the strip crop). |
| `user_roi` | Median intensity of a user-placed background rectangle, multiplied by $A$. |
| `none` | No background subtraction ($B_{\text{total}} = 0$). |

Signal-to-noise ratio (SNR) is reported as $(\text{rawMax} - \text{bgPerPx}) / \sigma_{\text{bg}}$ whenever background subtraction is enabled and $\sigma_{\text{bg}} > 0$.

### Raw Sensor Saturation Detection

Saturated pixel counts are evaluated against the original unrotated sensor pixels before display leveling or bilinear rotation resampling (`countSaturatedPixelsInRect`), using sensor-appropriate ceilings (`255` for 8-bit integer, `65535` for 16-bit integer, and `65500` for IEEE `float16` / LI-COR scans; or `<= 0` for inverted bright-background signals). This ensures rotation interpolation cannot mask clipped bands.

### Loading-Control Normalization & Fold Change

- **Normalization modes:** `loading_control` (default) or `none` (raw net signal).
- **No silent fallbacks:** If `loading_control` normalization is active and no loading control is selected (or a previously selected loading control or reference lane is removed), BlotWizard surfaces an explicit warning rather than substituting another strip or lane.
- **Reference baselines:** Fold change can be referenced to one or more selected `control_lane` lanes (mean of selected reference lanes = `1.0`), `all_lanes_mean`, or `max_lane`.
- Group summaries report $n$, mean, and sample SD (Bessel-corrected, $n - 1$) of net signal, normalized signal, and fold change, plus SEM of fold change.

## 4. Figure Guardrails & Reproducibility Provenance

- **Cross-strip lane alignment review:** When cross-strip alignment shifts or rescales a strip in a way that reveals pixels outside the requested crop, excludes part of the requested crop, or leaves incomplete image coverage, BlotWizard records those flags in `audit_trail.json` and gates export behind a review modal (`AlignmentReviewModal`).
- **Label collision detection:** Before export, BlotWizard checks geometric bounding boxes of lane labels and multi-tier annotation rows for overlaps (`labelCollisions`), offers typography and width suggestions, and gates export with `LabelCollisionReviewModal`.
- **Workspace audit bundle:** Saving a workspace produces:
  - `exports/<name>.pdf` and `exports/<name>_linked.svg`
  - `exports/<name>_SourceData_Audit.pdf`
  - `strips/<idx>_<name>_full.tif` (uncompressed 8-bit RGB TIFFs)
  - `metadata_and_audit.xlsx` (`Experiment`, `Lanes`, `Strips_Antibodies`, `Lane_Table`, `Audit_Trail`, and `Quantification` when enabled)
  - `audit_trail.json` (structured schema v1 log with per-channel SHA-256 hashes, acquisition metadata, levels, linear compliance, crops, DPI, label collisions, and quantification warnings)
  - `project.bwz.json` (human-readable state) and `project.bwz.zip` (self-contained reopenable bundle preserving raw channel bytes, including extracted pixel planes for Bio-Rad `.scn`/`.mscn` and channel TIFF/image bytes for LI-COR/TIFF/PNG, plus project state; retain the original scanner files for long-term archival)
- **Crash-safe workspace saves:** Local saves use a write-ahead transaction journal (`atomicWorkspaceWriter.ts`) with SHA-256 verification and automatic rollback or complete-forward recovery if a write is interrupted, and prompt before overwriting existing outputs.

## 5. Sample Manuscript Methods Text

You can copy and adapt the sentence below for a manuscript Methods section:

> Western blots were processed directly from raw [imager] files in BlotWizard (v0.3.0; https://github.com/bjreisman/BlotWizard) using uniform linear contrast adjustments ($K = 1.0$), with uncropped source blots provided in the Source Data.
