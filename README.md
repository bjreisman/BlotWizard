<p>
  <img src="public/icon-512.png" alt="BlotWizard logo" width="84" />
</p>

# BlotWizard

**A reproducible Western blot workflow for humans and AI agents.**

BlotWizard is a free, open-source Western blot figure builder that runs locally on your computer. The interactive app requires no account and never uploads data to the cloud; it takes raw imager scans to editable figures with uncropped source data and an audit trail. If you enable optional AI agent mode, your AI host app may send rendered blot previews and project metadata to its configured LLM provider (see [PRIVACY.md](PRIVACY.md)).

**[Open BlotWizard in your browser](https://benjaminreisman.com/BlotWizard/)** (runs locally in your browser tab).

> **Early release (v0.2.0):** BlotWizard is in active beta development. Always review exported figures, quantification, and source-data supplements before publication.

## Why BlotWizard?

- **Raw data to final figure:** Traditional Western blot workflows split image adjustments in vendor or photo-editing software from figure assembly in Illustrator or PowerPoint. Reproducible research should go directly from raw scan to finished figure through a clear, traceable set of transformations.
- **Designed to support journal requirements:** Journals have varying requirements around linear display adjustments, molecular weight ladders, and uncropped source blots. Tracking these manually adds work at submission time and creates reproducibility gaps when original scans go missing. BlotWizard defaults to linear adjustments and generates an uncropped source-data supplement and audit trail automatically.
- **No vendor lock-in:** Open native scans directly from LI-COR Odyssey (`.zip`), Bio-Rad ChemiDoc (`.scn`/`.mscn`), Thermo iBright (`_raw.tif`), and multi-channel or multi-page TIFFs without proprietary software. Every crop, adjustment, annotation, and SHA-256 checksum is stored in human-readable plain text (`project.bwz.json`, `audit_trail.json`), and outputs use open standard formats (`PDF`, `SVG`, `TIFF`, `XLSX`).
- **Standardized for humans and AI agents:** Formalizing cropping, leveling, labeling, quantification, and export into one deterministic workflow makes it straightforward for both bench scientists and AI agents to compose or audit Western blot figures.
- **Making reproducibility as scalable as scrutiny:** AI is increasingly enabling scientific image analysis and forensic scrutiny at scale, while figure preparation and documentation remain largely manual. BlotWizard helps close this gap by making new figures reproducible by construction and providing a structured workflow for independently verifying existing figures against their original data.

## Getting Started

1. **In your browser (no install):** Open [https://benjaminreisman.com/BlotWizard/](https://benjaminreisman.com/BlotWizard/) in any modern browser and load your scan.
2. **Locally on your computer (recommended for regular use):** Clone or download this repository and double-click `Launch BlotWizard.command` on macOS (or run `npm install && npm run dev`) for native folder picking, direct disk saving, and Finder reveal.
3. **AI agent and CLI mode (optional):** Connect BlotWizard to Claude Code, Codex, Claude Desktop, or Antigravity, or run batch recipes from the command line.

See [INSTALL.md](INSTALL.md) for full setup instructions (browser, macOS launcher, terminal, desktop app, and AI agent integration).

## How It Works (4 Steps + Optional Quantify)

1. **Import:** Drop in your raw scans (or reopen a saved `.bwz.zip` session). Optionally choose an output folder and enter or import experiment metadata from Excel.
2. **Process Strips:** Add strips for each target protein (single-channel or dual-channel merge with colorblind-safe palettes). Adjust linear brightness and contrast, straighten tilted gels, draw non-destructive crop boxes, place molecular weight markers, and record antibody details.
3. **Compose Figure:** Arrange strips, enter or paste lane labels and multi-tier group annotations (with bold, italic, and superscript/subscript formatting), align lanes across strips, check for label collisions, and adjust typography and DPI on a live print preview.
4. **Audit & Export:** Click **Save All Files to Folder** (or export individual files).

**Optional (Quantify tab):** Click-to-snap or auto-fit band boxes on linear raw intensity data (independent of display contrast), apply local background subtraction, and calculate loading-control normalized values and fold changes.

### Exported Files

| File | Purpose |
| --- | --- |
| `exports/<name>.pdf` | Layered vector PDF with editable text and non-destructive clipping masks (editable in Affinity Designer, Illustrator, and Inkscape). |
| `exports/<name>_linked.svg` | Vector SVG linked directly to the uncompressed full-blot TIFFs in `strips/`. |
| `exports/<name>_SourceData_Audit.pdf` | Multi-page source-data supplement with experiment metadata, antibody table, and full uncropped blots marked with red dashed crop outlines. |
| `strips/*.tif` | Uncompressed 8-bit RGB TIFFs of each strip's full rotated blot. |
| `metadata_and_audit.xlsx` | Excel workbook covering experiment metadata, lanes, antibodies, audit trail, and quantification results. |
| `audit_trail.json` | Machine-readable provenance log (raw channel SHA-256 checksums, display levels, linear compliance, DPI, and warnings). |
| `project.bwz.zip` | Self-contained, reopenable project bundle containing the raw channel image data and project state (retain original scanner files for archival use). |

## Documentation

- [INSTALL.md](INSTALL.md): Running locally (macOS launcher, terminal, desktop app), self-hosting, and AI agent installation (Claude Code, Codex, Claude Desktop, Antigravity).
- [METHODS.md](METHODS.md): Technical methods (file decoding, linear LUTs, resampling, densitometry math, provenance, and sample manuscript Methods text).
- [PRIVACY.md](PRIVACY.md): Data handling, client-side architecture, local bridge security, and privacy considerations for optional AI agent mode.
- [agent/README.md](agent/README.md): MCP tool reference, headless CLI commands, and JSON recipe runner.

## About & Credits

BlotWizard was inspired by the astrophotography app AstroWizard, which organizes complex image processing into a guided step-by-step workflow. BlotWizard applies a similar approach to Western blot figures.

BlotWizard was built for my personal workflow and is free to use under the MIT License. The software is provided "AS IS", without warranty of any kind. Users are solely responsible for verifying the accuracy, scientific integrity, and journal compliance of all exported figures and source data. If you find a bug or have a suggestion, please [open an issue on GitHub](https://github.com/bjreisman/BlotWizard/issues).

- **Creator:** Benjamin Reisman, MD PhD
- **Built with:** Google Antigravity (Gemini 4 Neon)

## License

MIT (see [LICENSE](LICENSE)). Bundled `Liberation Sans` fonts are licensed under the SIL Open Font License 1.1.
