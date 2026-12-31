# WBStudio

**WBStudio** is a local-first, reproducible Western blot figure builder for turning raw **LI-COR Odyssey** scans (and standard TIFF/PNG blots) into publication-grade, non-destructively clipped vector PDF figures — with full provenance tracking, cross-channel molecular weight ladder alignment, and built-in journal source-data supplement generation.

Everything runs **100% locally in your browser** (no servers, no uploads, zero-install via GitHub Pages) or as an optional **Electron desktop app**.

---

## Features

- **Native LI-COR Odyssey Support (`.zip`)**: Directly decodes tiled IEEE `float16` 700 nm / 800 nm TIFFs and `*_acq.txt` metadata (`InstrumentModel`, `InstrumentName`, `AcqResolution`, `TimeStamp`, `Remarks`, saved `ChannelSettings`). Automatically flags low-resolution `preview` scans.
- **Cross-Channel Ladder Reference Overlay**: Overlay your 700 nm MW ladder directly onto your 800 nm target blot (tinted red/cyan/magenta/green with adjustable opacity and independent contrast) to place journal-accurate kDa markers effortlessly.
- **Non-Destructive Blot Processing**:
  - Pan/zoom viewport with interactive **Crop Mask**, **Horizon Leveling Tool** (click-drag along a tilted band to auto-straighten), and **Click-to-Place MW Markers** (with Bio-Rad Dual Color, LI-COR Chameleon Duo, PageRuler Plus, and custom kDa presets).
  - Live log-scaled intensity **Histogram** with numeric Min / Max / Gamma sliders, Auto Levels, LI-COR Default reset, saturation warning highlight, and a **Linear (Journal Compliant)** vs **Non-Linear γ** indicator.
  - One-click **Duplicate crop & markers to other channel** for multi-protein membranes.
- **Publication Figure Composer**:
  - True-to-print live artboard driven by a single deterministic layout engine shared with the PDF and raster exporters.
  - Paste lane labels from Excel/notebooks (`tab`, `comma`, or newline), mark blank **spacer / ladder gaps**, style individual lanes (**color**, **bold**, **italic**), rotate lane labels (`0°`, `-45°`, `-60°`, `-90°`), and add multi-tier top/bottom **group brackets**.
  - **Show Clipping Overflow** toggle to preview the uncropped raw blots hidden behind each mask.
- **Lab Notebook & Auditability**:
  - Record notebook page ID, date, cell lines, treatments, lysis buffer, protein load, gel/membrane/transfer conditions, Markdown notes, and a structured **Antibody & Probing Registry**.
  - Automatic read-only provenance table with **SHA-256** checksums computed from the unmodified raw scan bytes.
- **Non-Vendor-Locked Exports**:
  1. **Layered Vector PDF** — embeds full uncropped rotated blot images inside native PDF vector clipping masks (`re W n`), with crisp borders, MW ticks, group bars, and editable Unicode text (bundled **Liberation Sans** TTF supporting `β`, `μ`, `°`). Opens cleanly in **Affinity Designer**, **Adobe Illustrator**, and **Inkscape**.
  2. **Journal Source-Data & Audit Supplement PDF** — multi-page PDF with experiment metadata, antibody registry, linear-compliance provenance table, and full uncropped original blots showing red dashed crop boxes.
  3. **High-DPI Flattened PNG / Uncompressed TIFF** (300 or 600 DPI with proper DPI resolution metadata).
  4. **Portable Project Bundle (`.wbs.zip`)** — saves unmodified raw files, all strip settings, layout, and lab notebook notes in one shareable archive.

---

## Quick Start

**macOS one-click launcher:** Double-click `Launch WBStudio.command` in the project folder to start the app and open it in your browser automatically.

**From the terminal:**

```bash
npm install
npm run dev
```

Open the local URL shown by Vite and drag-and-drop a LI-COR `.zip` export (or `.tif` / `.png` files) onto the window.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite development server |
| `npm run typecheck` | Run TypeScript strict type checking |
| `npm run test` | Run Vitest unit & integration test suite |
| `npm run build` | Production build to `dist/` |
| `npm run electron:dev` | Launch the optional Electron desktop wrapper |
| `npm run electron:build` | Package desktop installers via `electron-builder` |

> **Note on Electron behind corporate/institutional TLS proxies:** If `npm install` fails during Electron's binary download, install with `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install` for web development and GitHub Pages builds.

---

## Deploying to GitHub Pages

This repository includes `.github/workflows/pages.yml`, which automatically runs `typecheck`, `test`, `build`, and deploys `dist/` to GitHub Pages on pushes to `main`. Simply enable **Settings → Pages → Source: GitHub Actions** in your GitHub repository.

---

## License

MIT — see [LICENSE](LICENSE). Bundled `Liberation Sans` fonts are licensed under the SIL Open Font License 1.1.
