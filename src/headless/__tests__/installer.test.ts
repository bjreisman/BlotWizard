import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const INSTALLER = path.resolve(process.cwd(), 'scripts/install-blotwizard.mjs');
const MCP_BUNDLE = path.resolve(process.cwd(), 'dist-agent/blotwizard-mcp.mjs');

const tmpDirs: string[] = [];
function makeTmpHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwz-installer-test-'));
  tmpDirs.push(dir);
  return dir;
}

function runInstaller(args: string[]) {
  const out = execFileSync(process.execPath, [INSTALLER, ...args], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  return JSON.parse(out);
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('install-blotwizard.mjs', () => {
  it.skipIf(!fs.existsSync(MCP_BUNDLE))(
    'passes live stdio MCP smoke check with --check',
    () => {
      const res = runInstaller(['--check']);
      expect(res.status).toBe('ok');
      expect(res.mcpSmokeCheck.ok).toBe(true);
      expect(res.mcpSmokeCheck.toolCount).toBeGreaterThanOrEqual(11);
      expect(res.mcpSmokeCheck.serverInfo.name).toBe('blotwizard');
    }
  );

  it.skipIf(!fs.existsSync(MCP_BUNDLE))(
    'installs and cleanly uninstalls codex skill + config.toml entry while preserving sibling servers',
    () => {
      const home = makeTmpHome();
      const codexDir = path.join(home, '.codex');
      fs.mkdirSync(codexDir, { recursive: true });
      const tomlPath = path.join(codexDir, 'config.toml');
      fs.writeFileSync(
        tomlPath,
        '[mcp_servers.other]\ncommand = "echo"\nargs = ["hi"]\n',
        'utf8'
      );

      const installed = runInstaller(['--host', 'codex', '--home', home]);
      expect(installed.status).toBe('installed');
      expect(fs.existsSync(path.join(home, '.agents', 'skills', 'blotwizard', 'SKILL.md'))).toBe(
        true
      );
      const tomlAfter = fs.readFileSync(tomlPath, 'utf8');
      expect(tomlAfter).toContain('[mcp_servers.other]');
      expect(tomlAfter).toContain('[mcp_servers.blotwizard]');
      expect(tomlAfter).toContain('blotwizard-mcp.mjs');
      expect(fs.existsSync(`${tomlPath}.bak`)).toBe(true);

      const uninstalled = runInstaller(['--uninstall', '--host', 'codex', '--home', home]);
      expect(uninstalled.status).toBe('uninstalled');
      expect(fs.existsSync(path.join(home, '.agents', 'skills', 'blotwizard'))).toBe(false);
      const tomlRemoved = fs.readFileSync(tomlPath, 'utf8');
      expect(tomlRemoved).toContain('[mcp_servers.other]');
      expect(tomlRemoved).not.toContain('[mcp_servers.blotwizard]');
    }
  );

  it.skipIf(!fs.existsSync(MCP_BUNDLE))(
    'installs and uninstalls claude-desktop MCP entry without disturbing existing servers',
    () => {
      const home = makeTmpHome();
      const cfgDir =
        process.platform === 'darwin'
          ? path.join(home, 'Library', 'Application Support', 'Claude')
          : process.platform === 'win32'
            ? path.join(home, 'AppData', 'Roaming', 'Claude')
            : path.join(home, '.config', 'Claude');
      fs.mkdirSync(cfgDir, { recursive: true });
      const cfgPath = path.join(cfgDir, 'claude_desktop_config.json');
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({ mcpServers: { sibling: { command: 'node', args: ['sibling.js'] } } }, null, 2)
      );

      const installed = runInstaller(['--host', 'claude-desktop', '--home', home]);
      expect(installed.status).toBe('installed');
      const after = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      expect(after.mcpServers.sibling).toBeDefined();
      expect(after.mcpServers.blotwizard.command).toBe('node');
      expect(after.mcpServers.blotwizard.args[0]).toContain('blotwizard-mcp.mjs');

      const uninstalled = runInstaller(['--uninstall', '--host', 'claude-desktop', '--home', home]);
      expect(uninstalled.status).toBe('uninstalled');
      const removed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      expect(removed.mcpServers.sibling).toBeDefined();
      expect(removed.mcpServers.blotwizard).toBeUndefined();
    }
  );

  it.skipIf(!fs.existsSync(MCP_BUNDLE))(
    'installs and uninstalls antigravity plugin without creating config.json',
    () => {
      const home = makeTmpHome();
      const installed = runInstaller(['--host', 'antigravity', '--home', home]);
      expect(installed.status).toBe('installed');
      const pluginLink = path.join(home, '.gemini', 'config', 'plugins', 'blotwizard');
      expect(fs.existsSync(path.join(pluginLink, 'plugin.json'))).toBe(true);
      expect(fs.existsSync(path.join(home, '.gemini', 'config', 'config.json'))).toBe(false);

      const uninstalled = runInstaller(['--uninstall', '--host', 'antigravity', '--home', home]);
      expect(uninstalled.status).toBe('uninstalled');
      expect(fs.existsSync(pluginLink)).toBe(false);
    }
  );

  it('supports --dry-run without modifying disk', () => {
    const home = makeTmpHome();
    const res = runInstaller(['--dry-run', '--host', 'claude-code,codex', '--home', home]);
    expect(res.status).toBe('dry_run');
    expect(res.hosts).toHaveLength(2);
    expect(fs.existsSync(path.join(home, '.claude'))).toBe(false);
    expect(fs.existsSync(path.join(home, '.codex'))).toBe(false);
    expect(fs.existsSync(path.join(home, '.agents'))).toBe(false);
  });
});
