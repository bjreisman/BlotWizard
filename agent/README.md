# BlotWizard Agentic & Headless Processing

BlotWizard shares a single pure-TypeScript scientific engine between the interactive GUI and AI agents. Agents can inspect raw LI-COR `.zip` / TIFF / PNG scans visually, apply ROI-aware linear (`K = 1.0`) display levels, detect and snap molecular-weight ladder bands, auto-detect lanes, visually self-verify the composed figure preview, and export the full reproducible workspace — **including `project.bwz.zip`** so a human can open it in BlotWizard and fine-tune anything visually.

---

## Quick Install (Claude Code, Codex, Claude Desktop & Antigravity)

Paste this prompt into your AI app:

> **Install BlotWizard from https://github.com/bjreisman/BlotWizard**

Or run the deterministic installer from the repo root:

```bash
sh scripts/install-blotwizard --host auto          # or: claude-code | codex | claude-desktop | antigravity
sh scripts/install-blotwizard --check                # verify bundles + live MCP startup
sh scripts/install-blotwizard --uninstall --host X   # clean uninstall
```

See [INSTALL.md](../INSTALL.md) for Windows PowerShell commands, `--cli` overrides, and manual fallback configs.

---

## Building the Agent Bundles

Zero extra npm dependencies are required:

```bash
npm run build:agent
```

This creates:
- `dist-agent/blotwizard.mjs` — Headless CLI
- `dist-agent/blotwizard-mcp.mjs` — Stateful stdio MCP server
- `dist-agent/fonts/` — Bundled `Liberation Sans` TTF fonts for headless PDF generation
- `agent/plugin/dist/` — Ready-to-use self-contained Antigravity plugin payload (with synced `SKILL.md`)

---

## Headless CLI (Scripts, Batch & Recipes)

```bash
node dist-agent/blotwizard.mjs --help

# Inspect raw scan and write gridded coordinate PNGs
node dist-agent/blotwizard.mjs inspect scan.zip --out ./inspect_out

# Build & export reproducibly from a JSON recipe
node dist-agent/blotwizard.mjs apply-recipe recipe.json --out ./figure_workspace
```

Every command prints structured JSON to stdout.

---

## Exposed MCP Tools

Paired with the workflow SOP in [skills/blotwizard/SKILL.md](skills/blotwizard/SKILL.md):

- `blot_open_or_create`
- `blot_inspect_scan` *(returns inline gridded PNG)*
- `blot_detect_ladder_peaks`
- `blot_upsert_strip` *(enforces linear `K = 1.0` by default; returns inline zoomed PNG)*
- `blot_remove_strip`
- `blot_place_mw_markers` *(supports peak snapping; returns inline zoomed PNG)*
- `blot_configure_lanes_and_annotations`
- `blot_configure_figure_and_metadata`
- `blot_quantify`
- `blot_preview_figure` *(returns inline composed figure PNG via `pdftoppm` when installed, else built-in compositor)*
- `blot_export_workspace` *(writes all 9 workspace outputs + `project.bwz.zip` + `guiOpenUrl`)*

---

## Seamless Human Handoff

Every exported workspace contains `project.bwz.zip` (with raw channel data and project state; retain your original scanner files for archival use). With the local BlotWizard server running (`npm run dev` on port `5173`, or `Launch BlotWizard.command` on port `5178`), open the agent's exact `guiOpenUrl`:

```text
http://localhost:5173/?open=/absolute/path/to/workspace/project.bwz.zip
```

The GUI loads the bundle directly with the output folder pre-selected so you can inspect, tweak crops/levels/labels, and re-export.
