import { execFile } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';

function isLocalHost(req: IncomingMessage): boolean {
  const host = (req.headers.host || '').split(':')[0].toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? (JSON.parse(text) as T) : ({} as T));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function runOsascript(lines: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const args: string[] = [];
    for (const line of lines) {
      args.push('-e', line);
    }
    execFile('osascript', args, { maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = `${stderr || err.message}`;
        if (msg.includes('-128') || msg.toLowerCase().includes('canceled') || msg.toLowerCase().includes('cancelled')) {
          resolve('');
          return;
        }
        reject(new Error(msg.trim()));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function escapeAppleScriptString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Vite dev-server plugin exposing localhost-only file/folder pickers and disk saving
 * for local macOS/desktop usage (Launch BlotWizard.command / npm run dev).
 * Has zero effect on static GitHub Pages builds (`dist/`).
 */
export function localWorkspacePlugin(): Plugin {
  return {
    name: 'blotwizard-local-workspace',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url || '').split('?')[0];
        if (!url.startsWith('/api/local/')) {
          next();
          return;
        }
        if (!isLocalHost(req)) {
          sendJson(res, 403, { error: 'Forbidden: localhost only' });
          return;
        }

        try {
          if (req.method === 'GET' && url === '/api/local/status') {
            sendJson(res, 200, { available: process.platform === 'darwin', platform: process.platform });
            return;
          }

          if (req.method === 'POST' && url === '/api/local/pick-files') {
            if (process.platform !== 'darwin') {
              sendJson(res, 501, { error: 'Native file picker is only available on macOS dev server' });
              return;
            }
            const body = await readJsonBody<{ mode?: 'raw' | 'bundle' }>(req).catch(
              () => ({} as { mode?: 'raw' | 'bundle' })
            );
            const script =
              body.mode === 'bundle'
                ? [
                    'set chosenFile to choose file with prompt "Select a BlotWizard saved session (.bwz.zip)" of type {"zip"}',
                    'return POSIX path of chosenFile',
                  ]
                : [
                    'set chosenFiles to choose file with prompt "Select LI-COR .zip, TIFF, PNG, or Excel files" of type {"zip", "tif", "tiff", "png", "jpg", "jpeg", "xlsx", "csv"} with multiple selections allowed',
                    'set outPaths to {}',
                    'repeat with f in chosenFiles',
                    '  set end of outPaths to POSIX path of f',
                    'end repeat',
                    'set AppleScript\'s text item delimiters to linefeed',
                    'return outPaths as text',
                  ];
            const out = await runOsascript(script);
            if (!out) {
              sendJson(res, 200, { canceled: true, files: [] });
              return;
            }
            const paths = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
            const files = paths.map((fullPath) => {
              const buf = fs.readFileSync(fullPath);
              return {
                name: path.basename(fullPath),
                fullPath,
                parentDir: path.dirname(fullPath),
                base64: buf.toString('base64'),
              };
            });
            sendJson(res, 200, { canceled: false, files });
            return;
          }

          if (req.method === 'POST' && url === '/api/local/pick-folder') {
            if (process.platform !== 'darwin') {
              sendJson(res, 501, { error: 'Native folder picker is only available on macOS dev server' });
              return;
            }
            const body = await readJsonBody<{ defaultPath?: string }>(req);
            const lines: string[] = [];
            const hasDefault =
              body.defaultPath &&
              path.isAbsolute(body.defaultPath) &&
              fs.existsSync(body.defaultPath);
            if (hasDefault) {
              lines.push(
                `set defaultLoc to POSIX file "${escapeAppleScriptString(body.defaultPath!)}"`,
                'set chosenFolder to choose folder with prompt "Choose BlotWizard output folder" default location defaultLoc'
              );
            } else {
              lines.push('set chosenFolder to choose folder with prompt "Choose BlotWizard output folder"');
            }
            lines.push('return POSIX path of chosenFolder');

            const out = await runOsascript(lines);
            if (!out) {
              sendJson(res, 200, { canceled: true, folderPath: null });
              return;
            }
            sendJson(res, 200, { canceled: false, folderPath: out.replace(/\/+$/, '') });
            return;
          }

          if (req.method === 'POST' && url === '/api/local/read-file') {
            const body = await readJsonBody<{ path?: string }>(req);
            if (!body.path || !path.isAbsolute(body.path)) {
              sendJson(res, 400, { error: 'Invalid path: absolute path required' });
              return;
            }
            const resolved = path.resolve(body.path);
            if (!fs.existsSync(resolved)) {
              sendJson(res, 404, { error: `Path does not exist: ${resolved}` });
              return;
            }
            let target = resolved;
            if (fs.statSync(resolved).isDirectory()) {
              target = path.join(resolved, 'project.bwz.zip');
            }
            if (!target.toLowerCase().endsWith('.bwz.zip')) {
              sendJson(res, 400, { error: 'Only .bwz.zip project bundles can be opened via /api/local/read-file' });
              return;
            }
            if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
              sendJson(res, 404, { error: `Project bundle not found: ${target}` });
              return;
            }
            const buf = fs.readFileSync(target);
            sendJson(res, 200, {
              name: path.basename(target),
              fullPath: target,
              parentDir: path.dirname(target),
              base64: buf.toString('base64'),
            });
            return;
          }

          if (req.method === 'POST' && url === '/api/local/write-files') {
            const body = await readJsonBody<{
              baseDir?: string;
              files?: { relPath: string; base64: string }[];
            }>(req);
            const baseDir = body.baseDir;
            const files = body.files;
            if (!baseDir || !path.isAbsolute(baseDir) || !Array.isArray(files)) {
              sendJson(res, 400, { error: 'Invalid baseDir or files array' });
              return;
            }
            const resolvedBase = path.resolve(baseDir);
            fs.mkdirSync(resolvedBase, { recursive: true });
            const written: string[] = [];

            for (const f of files) {
              if (!f || typeof f.relPath !== 'string' || typeof f.base64 !== 'string') continue;
              const target = path.resolve(resolvedBase, f.relPath);
              if (!target.startsWith(resolvedBase + path.sep)) {
                sendJson(res, 400, { error: `Path traversal rejected: ${f.relPath}` });
                return;
              }
              fs.mkdirSync(path.dirname(target), { recursive: true });
              fs.writeFileSync(target, Buffer.from(f.base64, 'base64'));
              written.push(target);
            }

            sendJson(res, 200, { baseDir: resolvedBase, written });
            return;
          }

          if (req.method === 'POST' && url === '/api/local/reveal') {
            if (process.platform !== 'darwin') {
              sendJson(res, 501, { error: 'Finder reveal is only available on macOS' });
              return;
            }
            const body = await readJsonBody<{ path?: string }>(req);
            if (!body.path || !path.isAbsolute(body.path) || !fs.existsSync(body.path)) {
              sendJson(res, 404, { error: 'Path does not exist' });
              return;
            }
            const stat = fs.statSync(body.path);
            const args = stat.isDirectory() ? [body.path] : ['-R', body.path];
            execFile('open', args, (err) => {
              if (err) sendJson(res, 500, { error: err.message });
              else sendJson(res, 200, { ok: true });
            });
            return;
          }

          sendJson(res, 404, { error: 'Unknown local workspace endpoint' });
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
      });
    },
  };
}
