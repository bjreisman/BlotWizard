# BlotWizard

**BlotWizard** is a local-first, reproducible Western blot figure builder inspired by **AstroWizard** — designed to turn raw **LI-COR Odyssey** scans (and standard TIFF/PNG blots) into publication-grade, non-destructively clipped vector PDF figures with full provenance tracking, dual-channel Red/Green support, physical output folders, and structured Excel metadata templates.

Everything runs **100% locally** — either via the one-click macOS launcher (`Launch BlotWizard.command`, with native folder picking & Finder reveal) or zero-install in any browser via GitHub Pages.

---

## 4-Step Guided Workflow

1. **Import**: Load raw LI-COR `.zip` archives (tiled IEEE `float16` 700/800 nm TIFFs + `*_acq.txt`), standalone `.tif`, or `.png` scans. Choose a physical **Output Folder** (defaults alongside your loaded scan folder in local mode). Optionally enter experiment metadata, apply filename suggestions, or import a structured `.xlsx` metadata template.
2. **Process Strips** *(repeat per target)*: Add strips as **`700`** (Red), **`800`** (Green), or **`Dual R/G`** (`700+800` merge). Familiar LI-COR Display LUT controls (`Min`, `Max`, `K`) show stacked Red and Green histograms in Dual-Channel mode, with Red/Green, Magenta/Green (colorblind-safe), or Magenta/Cyan schemes and an optional White Background print blend. Rotate (`Level Horizon`), crop, click-to-place MW markers (with temporary 700 nm ladder peek in single-channel mode), and enter inline **Protein & Antibody** info per strip with quick-pick suggestions for common lab workflows (`iBlot3`, `BroadRange`, `Intercept TBS`, `LiCor 800 CW` and `Invitrogen AlexaFluor 680+` at `1:20000`).
3. **Compose Figure**: Order strips, paste or **import lanes & group brackets from Excel**, style lane colors/bold/italic/spacer gaps, angle labels (`0°`, `-45°`, `-60°`, `-90°`), toggle **Show Clipping Overflow**, and tune typography on a live print artboard.
4. **Audit & Export**: One-click **Save All Files to Folder** writes directly to disk:
   - `strips/<idx>_<name>_full.tif` — uncompressed 8-bit RGB TIFF for every strip's full rotated blot
   - `exports/<name>.pdf` — **Layered Vector PDF** with native clipping masks (`re W n`) and editable Unicode Liberation Sans text (`β`, `μ`, `°`)
   - `exports/<name>_linked.svg` — vector SVG with `<clipPath>` linked directly to `../strips/*.tif`
   - `exports/<name>_SourceData_Audit.pdf` — multi-page **Journal Source-Data & Audit Supplement PDF** showing full uncropped blots with red dashed crop boxes
   - `metadata_and_audit.xlsx` — 4-sheet Excel workbook (`Experiment`, `Lanes`, `Strips_Antibodies`, `Audit_Trail`)
   - `audit_trail.json`, `project.bwz.json` & `project.bwz.zip` — structured machine-readable provenance logs (including SHA-256 checksums and linear `K=1.0` compliance) plus a self-contained reopenable project bundle

---

## AI Agent Integration (Claude Code, Codex & Antigravity)

BlotWizard works seamlessly as an **MCP server + Skill** so AI agents can inspect raw LI-COR `.zip` / TIFF / PNG scans visually, apply ROI-aware linear (`K = 1.0`) levels, detect and snap 700 nm MW ladder bands, self-verify composed figure previews, and export the full reproducible workspace — including `project.bwz.zip` for direct handoff back into the GUI.

### Option 1 — Ask your agent (easiest)

Paste this prompt into **Claude Code**, **Codex**, **Claude Desktop**, or **Antigravity**:

> **Install BlotWizard from https://github.com/bjreisman/BlotWizard**

Your agent follows [INSTALL.md](INSTALL.md), builds the local bundles, registers the skill and MCP server, verifies live MCP startup, and asks you to restart the app.

### Option 2 — One-command installer

```bash
# macOS / Linux (replace HOST with: claude-code | codex | claude-desktop | antigravity | auto)
sh scripts/install-blotwizard --host HOST

# Windows (PowerShell)
& .\scripts\install-blotwizard.cmd --host HOST
```

Check health anytime with `sh scripts/install-blotwizard --check`.

### Example Prompt

> *"Use BlotWizard to process `20261020_NB042_Blots.zip` with Bio-Rad Precision Plus Dual Color ladder. 800 nm is pAMPK (~62 kDa), 700 nm is β-Tubulin (~50 kDa). Lanes are Ctrl, Drug A 1 μM, Drug B 2.5 μM. Export to `./figure_out`."*

Then click the returned `http://localhost:5173/?open=...` link (with BlotWizard running locally) to inspect and fine-tune the figure in the GUI.

See [INSTALL.md](INSTALL.md) for host details and uninstall instructions, or [agent/README.md](agent/README.md) for the MCP tool reference, headless CLI, and JSON recipe runner.

---

## Quick Start

**macOS one-click launcher:** Double-click `Launch BlotWizard.command` in the project folder to start the app and open it in your browser automatically.

**From the terminal:**

```bash
npm install
npm run dev
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite development server (includes local macOS folder/file picker middleware) |
| `npm run typecheck` | Run TypeScript strict type checking |
| `npm run test` | Run Vitest unit & integration test suite |
| `npm run build` | Production build to `dist/` |
| `npm run build:agent` | Bundle headless CLI & MCP server to `dist-agent/` and `agent/plugin/dist/` |
| `npm run install:agent` | Run deterministic cross-platform agent installer (`--host ...` or `--check`) |
| `npm run electron:dev` | Launch the optional Electron desktop wrapper |
| `npm run electron:build` | Package desktop installers via `electron-builder` |

> **Note on Electron behind corporate/institutional TLS proxies:** If `npm install` fails during Electron's binary download, install with `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install`.

---

## Deploying to GitHub Pages

This repository includes `.github/workflows/pages.yml`, which automatically runs `typecheck`, `test`, `build`, and deploys `dist/` to GitHub Pages on pushes to `main`. Enable **Settings → Pages → Source: GitHub Actions** in your repository settings.

---

## About & Credits

This software was inspired by the astrophotography app AstroWizard, which simplifies complex image processing into a guided step-by-step workflow. BlotWizard brings the same reproducibility and ease of use to Western blot figures. It combines raw LI-COR Odyssey `float16` channel decoding, linear (`K = 1.0`) level adjustments, non-destructive vector clipping masks, linked uncompressed TIFFs, uncropped source-data supplements, and structured, human-readable metadata with SHA-256 audit trails in a single local-first workflow.

BlotWizard was built for my personal workflow and is free to use under the MIT License. The source code is available on [GitHub](https://github.com/bjreisman/BlotWizard) and is provided "AS IS", without warranty of any kind. Users are solely responsible for verifying the accuracy, scientific integrity, and journal compliance of all exported figures and source data. If you find a bug or have suggestions, please [open an issue on GitHub](https://github.com/bjreisman/BlotWizard/issues).

- **Creator:** Benjamin Reisman, MD PhD
- **Built with:** Google Antigravity (Gemini 4 Neon)

## License

MIT — see [LICENSE](LICENSE). Bundled `Liberation Sans` fonts are licensed under the SIL Open Font License 1.1.
