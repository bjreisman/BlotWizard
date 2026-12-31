# Installing BlotWizard for AI Agents

This guide supports both **agent-assisted installation** (paste one prompt into Claude Code, Codex, Claude Desktop, or Antigravity) and **manual CLI installation**.

---

## Instructions for AI Agents

If a user asked you to *"Install BlotWizard from https://github.com/bjreisman/BlotWizard"*, run these exact steps:

1. **Locate or clone the repository** (requires Node.js >= 20):
   ```bash
   git clone https://github.com/bjreisman/BlotWizard.git
   cd BlotWizard
   ```
   *(If you are already inside the BlotWizard repository, stay there.)*

2. **Install dependencies** (skip the Electron binary download to stay fast and avoid TLS proxy issues):
   ```bash
   ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install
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
   Tell the user installation succeeded and ask them to **restart their host app** so the BlotWizard skill and MCP tools load. If any host reported `"cli_not_found"`, also share the exact `manualCommand` printed in the JSON output.

---

## Manual CLI Installation

| Host | Skill / Plugin Installed | MCP Registration |
| --- | --- | --- |
| `claude-code` (`claude-cli`, `claude`) | `~/.claude/skills/blotwizard` | `claude mcp add --scope user blotwizard -- node <mcpBundle>` |
| `codex` | `~/.agents/skills/blotwizard` | `codex mcp add` (or `[mcp_servers.blotwizard]` in `~/.codex/config.toml`) |
| `claude-desktop` | — | `mcpServers.blotwizard` in `claude_desktop_config.json` |
| `antigravity` | `~/.gemini/config/plugins/blotwizard` | Bundled in plugin `mcp_config.json` |
| `auto` | Auto-detects all installed hosts above | Runs each detected host's installer |

### Useful Commands

```bash
# Install for multiple hosts at once
sh scripts/install-blotwizard --host claude-code,codex

# Health-check bundles and live stdio MCP startup without editing configs
sh scripts/install-blotwizard --check

# Preview actions without touching disk
sh scripts/install-blotwizard --dry-run --host auto

# Force rebuild of dist-agent/ bundles and reinstall
sh scripts/install-blotwizard --host codex --rebuild

# Cleanly uninstall (preserves all other MCP servers & config entries)
sh scripts/install-blotwizard --uninstall --host codex
```

---

## Manual Fallback Configs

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

---

## Post-Install Verification & GUI Handoff

After restarting your host app, try:

> *"Use BlotWizard to process `my_scan.zip` with Bio-Rad Precision Plus Dual Color ladder. Put 800 nm as pAMPK and 700 nm as β-Tubulin, auto-detect lanes, verify the figure preview, and export to `./figure_out`."*

Every exported workspace contains `project.bwz.zip`. With the local BlotWizard server running (`npm run dev` or `Launch BlotWizard.command`), open the agent's returned URL to review and fine-tune directly in the GUI:

```text
http://localhost:5173/?open=/absolute/path/to/figure_out/project.bwz.zip
```

---

## Acknowledgments

The agent-assisted installation pattern and deterministic MCP/skill installer were inspired by [SpecDeck](https://github.com/oxpig/SpecDeck) (Oxford Protein Informatics Group).
