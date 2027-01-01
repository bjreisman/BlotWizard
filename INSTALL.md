# Installing & Running BlotWizard

BlotWizard can run in a web browser, locally on your computer, as an optional Electron desktop app, or through an AI agent.

1. [Use in your browser (no install)](#1-use-in-your-browser-no-install): open the hosted web app directly.
2. [Run locally on your computer](#2-run-locally-on-your-computer): adds native macOS file/folder pickers, direct disk workspace saving, and Finder reveal.
3. [Optional Electron desktop app](#3-optional-electron-desktop-app): run as a standalone desktop window.
4. [Installing BlotWizard for AI Agents](#4-installing-blotwizard-for-ai-agents): MCP server, agent skill, and headless CLI for Claude Code, Codex, Claude Desktop, and Antigravity.

## 1. Use in Your Browser (No Install)

Open [https://benjaminreisman.com/BlotWizard/](https://benjaminreisman.com/BlotWizard/) in Chrome, Edge, Safari, or Firefox.

- Processing runs locally inside your browser tab, and nothing is uploaded (see [PRIVACY.md](PRIVACY.md)).
- In Chromium-based browsers (Chrome and Edge), BlotWizard can save the full workspace directly to a folder you select via the File System Access API. In other browsers, you can download exported files and `.bwz.zip` bundles directly.

## 2. Run Locally on Your Computer

**Prerequisite:** [Node.js](https://nodejs.org/) 20 or newer (macOS: `brew install node`).

### Clone or download the repository

```bash
git clone https://github.com/bjreisman/BlotWizard.git
cd BlotWizard
```

### macOS One-Click Launcher

Double-click `Launch BlotWizard.command` in the `BlotWizard` folder. On first run it installs dependencies, starts the local server on `http://localhost:5178`, and opens BlotWizard in your browser with native macOS file/folder pickers and Finder reveal.

### From the Terminal (macOS, Linux, Windows)

**macOS / Linux:**
```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install
npm run dev
```

**Windows (PowerShell):**
```powershell
$env:ELECTRON_SKIP_BINARY_DOWNLOAD=1; npm install
npm run dev
```

Setting `ELECTRON_SKIP_BINARY_DOWNLOAD=1` keeps installation fast and avoids binary download failures behind corporate or institutional TLS proxies.

### npm Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start local Vite dev server (includes local macOS folder/file picker middleware) |
| `npm run typecheck` | Run TypeScript strict type checking |
| `npm run test` | Run Vitest unit and integration test suite |
| `npm run build` | Production build to `dist/` |
| `npm run build:agent` | Bundle headless CLI and MCP server to `dist-agent/` and `agent/plugin/dist/` |
| `npm run install:agent` | Run deterministic cross-platform agent installer (`--host ...` or `--check`) |
| `npm run electron:dev` | Launch the optional Electron desktop wrapper |
| `npm run electron:build` | Package desktop installers via `electron-builder` |

### Self-Hosting on GitHub Pages

This repository includes `.github/workflows/pages.yml`, which runs `typecheck`, `test`, `build`, and deploys `dist/` to GitHub Pages on pushes to `main`. In a fork, enable **Settings > Pages > Source: GitHub Actions**.

## 3. Optional Electron Desktop App

If you prefer a standalone desktop window instead of a browser tab:

```bash
npm install
npm run build
npm run electron:dev
```

To package platform installers with `electron-builder`:

```bash
npm run electron:build
```

> **Note behind corporate or institutional TLS proxies:** If `npm install` fails while downloading the Electron binary, use browser or local terminal mode with `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install` (macOS/Linux) or `$env:ELECTRON_SKIP_BINARY_DOWNLOAD=1; npm install` (Windows PowerShell).

## 4. Installing BlotWizard for AI Agents

BlotWizard supports both agent-assisted installation (paste one prompt into Claude Code, Codex, Claude Desktop, or Antigravity) and manual CLI installation.

> **Privacy note:** In AI agent mode, the BlotWizard MCP server runs locally, but rendered inspection/preview PNGs and metadata returned to your AI host app are sent to your configured LLM provider. See [PRIVACY.md](PRIVACY.md) before using AI agent mode with unpublished or sensitive data.

### Prompt-Based Install

Paste this prompt into Claude Code, Codex, Claude Desktop, or Antigravity:

> **Install BlotWizard from https://github.com/bjreisman/BlotWizard**

### Instructions for AI Agents

If a user asked you to *"Install BlotWizard from https://github.com/bjreisman/BlotWizard"*, run these exact steps:

1. **Locate or clone the repository** (requires Node.js >= 20):
   ```bash
   git clone https://github.com/bjreisman/BlotWizard.git
   cd BlotWizard
   ```
   *(If you are already inside the BlotWizard repository, stay there.)*

2. **Install dependencies** (skip the Electron binary download to stay fast and avoid TLS proxy issues):
   - **macOS / Linux:**
     ```bash
     ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install
     ```
   - **Windows (PowerShell):**
     ```powershell
     $env:ELECTRON_SKIP_BINARY_DOWNLOAD=1; npm install
     ```

3. **Run the deterministic installer** for your host (`claude-code`, `codex`, `claude-desktop`, `antigravity`, or `auto`):
   - **macOS / Linux:**
     ```bash
     sh scripts/install-blotwizard --host HOST
     ```
   - **Windows (PowerShell):**
     ```powershell
     & .\scripts\install-blotwizard.cmd --host HOST
     ```
   - If the host CLI executable is not on `PATH`, append `--cli /absolute/path/to/cli`.

4. **Verify the JSON output:**
   Confirm both:
   - `"status": "installed"`
   - `"mcpSmokeCheck": { "ok": true, ... }` (verifies live stdio MCP startup and `>= 11` tools)

5. **Finish:**
   Tell the user installation succeeded and ask them to restart their host app so the BlotWizard skill and MCP tools load. If any host reported `"cli_not_found"`, also share the exact `manualCommand` printed in the JSON output.

### Manual CLI Installation

| Host | Skill / Plugin Installed | MCP Registration |
| --- | --- | --- |
| `claude-code` (`claude-cli`, `claude`) | `~/.claude/skills/blotwizard` | `claude mcp add --scope user blotwizard -- node <mcpBundle>` |
| `codex` | `~/.agents/skills/blotwizard` | `codex mcp add` (or `[mcp_servers.blotwizard]` in `~/.codex/config.toml`) |
| `claude-desktop` | None | `mcpServers.blotwizard` in `claude_desktop_config.json` |
| `antigravity` | `~/.gemini/config/plugins/blotwizard` | Bundled in plugin `mcp_config.json` |
| `auto` | Auto-detects all installed hosts above | Runs each detected host's installer |

```bash
# Install for multiple hosts at once
sh scripts/install-blotwizard --host claude-code,codex

# Health-check bundles and live stdio MCP startup without editing configs
sh scripts/install-blotwizard --check

# Preview actions without touching disk
sh scripts/install-blotwizard --dry-run --host auto

# Force rebuild of dist-agent/ bundles and reinstall
sh scripts/install-blotwizard --host codex --rebuild

# Uninstall (preserves all other MCP servers and config entries)
sh scripts/install-blotwizard --uninstall --host codex
```

### Manual Fallback Configs

If your environment blocks automated CLI edits, build the bundles (`npm run build:agent`) and add the MCP server pointing to `/absolute/path/to/BlotWizard/dist-agent/blotwizard-mcp.mjs`:

**Claude Code (`.mcp.json` or `~/.claude.json`):**
```json
{
  "mcpServers": {
    "blotwizard": {
      "command": "node",
      "args": ["/absolute/path/to/BlotWizard/dist-agent/blotwizard-mcp.mjs"]
    }
  }
}
```

**Codex (`~/.codex/config.toml`):**
```toml
[mcp_servers.blotwizard]
command = "node"
args = ["/absolute/path/to/BlotWizard/dist-agent/blotwizard-mcp.mjs"]
```

**Claude Desktop (`claude_desktop_config.json`):**
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

Use the same `mcpServers.blotwizard` JSON block above.

### Post-Install Verification & GUI Handoff

After restarting your host app, try:

> *"Use BlotWizard to process `my_scan.zip` with Bio-Rad Precision Plus Dual Color ladder. Put 800 nm as pAMPK and 700 nm as β-Tubulin, auto-detect lanes, verify the figure preview, and export to `./figure_out`."*

Every exported workspace contains `project.bwz.zip`. With the local BlotWizard server running via `npm run dev` (port `5173`), open the agent's returned URL to review and adjust the figure in the GUI:

```text
http://localhost:5173/?open=/absolute/path/to/figure_out/project.bwz.zip
```

If you started BlotWizard using `Launch BlotWizard.command` on macOS, replace port `5173` with `5178` in that URL.

See [agent/README.md](agent/README.md) for the MCP tool reference, headless CLI commands, and JSON recipe runner.

## Acknowledgments

The agent-assisted installation pattern and deterministic MCP/skill installer were inspired by [SpecDeck](https://github.com/oxpig/SpecDeck) (Oxford Protein Informatics Group).
