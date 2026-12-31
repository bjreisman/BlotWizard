import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist-agent');
const pluginDir = path.join(root, 'agent', 'plugin');
const pluginDistDir = path.join(pluginDir, 'dist');
const fontsSrc = path.join(root, 'public', 'fonts');
const skillSrc = path.join(root, 'agent', 'skills', 'blotwizard', 'SKILL.md');
const pluginSkillDst = path.join(pluginDir, 'skills', 'blotwizard', 'SKILL.md');

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(pluginDistDir, { recursive: true });
fs.mkdirSync(path.dirname(pluginSkillDst), { recursive: true });

// Standard ESM banner providing `require` for CJS dependencies bundled inside Node ESM output.
const bannerJs = `#!/usr/bin/env node
import { createRequire as __bwzCreateRequire } from 'node:module';
const require = __bwzCreateRequire(import.meta.url);
`;

const sharedOptions = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  banner: { js: bannerJs },
  logLevel: 'info',
  sourcemap: false,
};

await build({
  ...sharedOptions,
  entryPoints: [path.join(root, 'src', 'agent', 'cli.ts')],
  outfile: path.join(outDir, 'blotwizard.mjs'),
});

await build({
  ...sharedOptions,
  entryPoints: [path.join(root, 'src', 'agent', 'mcpServer.ts')],
  outfile: path.join(outDir, 'blotwizard-mcp.mjs'),
});

fs.chmodSync(path.join(outDir, 'blotwizard.mjs'), 0o755);
fs.chmodSync(path.join(outDir, 'blotwizard-mcp.mjs'), 0o755);

// Copy bundled Liberation Sans TTFs for headless PDF generation
const copyFonts = (dest) => {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(fontsSrc)) {
    if (name.endsWith('.ttf')) {
      fs.copyFileSync(path.join(fontsSrc, name), path.join(dest, name));
    }
  }
};
copyFonts(path.join(outDir, 'fonts'));
copyFonts(path.join(pluginDistDir, 'fonts'));

// Populate self-contained plugin dist/ and sync SKILL.md
fs.copyFileSync(
  path.join(outDir, 'blotwizard-mcp.mjs'),
  path.join(pluginDistDir, 'blotwizard-mcp.mjs')
);
fs.chmodSync(path.join(pluginDistDir, 'blotwizard-mcp.mjs'), 0o755);

if (fs.existsSync(skillSrc)) {
  fs.copyFileSync(skillSrc, pluginSkillDst);
}

console.log('Built BlotWizard agent bundles in dist-agent/ and agent/plugin/dist/');
