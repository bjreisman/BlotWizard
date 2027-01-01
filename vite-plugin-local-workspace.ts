import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';
import {
  WORKSPACE_TX_MARKER_FILE,
  commitWorkspaceFilesAtomic,
} from './src/lib/atomicWorkspaceWriter';

export const LOCAL_TOKEN_HEADER = 'x-bwz-local-token';
export const LOCAL_TOKEN_META_NAME = 'bwz-local-token';

const LOOPBACK_REMOTE_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function parseHostHeader(rawHost: string | undefined): { hostname: string; host: string } | null {
  if (!rawHost) return null;
  const host = rawHost.trim().toLowerCase();
  if (!host) return null;
  // IPv6 literal with optional port: [::1]:5178 or [::1]
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end === -1) return null;
    const hostname = host.slice(0, end + 1);
    const rest = host.slice(end + 1);
    if (rest && !/^:\d+$/.test(rest)) return null;
    return { hostname, host };
  }
  // Hostname/IPv4 with optional port
  const match = host.match(/^([^:\s]+)(?::\d+)?$/);
  if (!match) return null;
  return { hostname: match[1], host };
}

function isLoopbackRemote(req: IncomingMessage): boolean {
  const remote = req.socket?.remoteAddress;
  if (!remote) return false;
  return LOOPBACK_REMOTE_ADDRESSES.has(remote);
}

function isAllowedHostAndOrigin(req: IncomingMessage): { ok: boolean; reason?: string } {
  const parsedHost = parseHostHeader(req.headers.host);
  if (!parsedHost || !LOOPBACK_HOSTNAMES.has(parsedHost.hostname)) {
    return { ok: false, reason: 'Forbidden: localhost only' };
  }

  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return { ok: false, reason: 'Forbidden: cross-site request rejected' };
  }

  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim().length > 0) {
    try {
      const originUrl = new URL(origin);
      if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
        return { ok: false, reason: 'Forbidden: invalid origin protocol' };
      }
      if (originUrl.host.toLowerCase() !== parsedHost.host) {
        return { ok: false, reason: 'Forbidden: origin mismatch' };
      }
    } catch {
      return { ok: false, reason: 'Forbidden: invalid origin header' };
    }
  }

  return { ok: true };
}

function timingSafeTokenMatch(expected: string, provided: string | string[] | undefined): boolean {
  if (typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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
  res.setHeader('Cache-Control', 'no-store');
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

function canonicalizePath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (fs.existsSync(resolved)) {
    return fs.realpathSync(resolved);
  }
  const missingSegments: string[] = [];
  let cursor = resolved;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    missingSegments.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realBase = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
  return path.join(realBase, ...missingSegments);
}

function isSameOrInsideDir(candidate: string, allowedDir: string): boolean {
  const normalizedCandidate = path.resolve(candidate);
  const normalizedDir = path.resolve(allowedDir);
  if (normalizedCandidate === normalizedDir) return true;
  const prefix = normalizedDir.endsWith(path.sep) ? normalizedDir : `${normalizedDir}${path.sep}`;
  return normalizedCandidate.startsWith(prefix);
}

function isAllowedInSet(candidate: string, allowSet: Set<string>): boolean {
  for (const allowed of allowSet) {
    if (isSameOrInsideDir(candidate, allowed)) return true;
  }
  return false;
}

function hasZipMagic(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06))
  );
}

function validateRelativeFilePath(relPath: string): string | null {
  if (!relPath || relPath.includes('\0')) return null;
  if (path.isAbsolute(relPath)) return null;
  const normalized = path.posix.normalize(relPath.replace(/\\/g, '/'));
  if (
    !normalized ||
    normalized === '.' ||
    normalized.startsWith('/') ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.includes('/../')
  ) {
    return null;
  }
  return normalized;
}

export interface LocalWorkspaceMiddlewareOptions {
  sessionToken?: string;
  platform?: NodeJS.Platform;
  approvedWriteDirs?: Set<string>;
  approvedRevealPaths?: Set<string>;
  pickFilesRunner?: (mode: 'raw' | 'bundle') => Promise<string[]>;
  pickFolderRunner?: (defaultPath?: string) => Promise<string | null>;
  revealRunner?: (targetPath: string) => Promise<void>;
}

export function createLocalWorkspaceMiddleware(options: LocalWorkspaceMiddlewareOptions = {}): {
  sessionToken: string;
  approvedWriteDirs: Set<string>;
  approvedRevealPaths: Set<string>;
  handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => Promise<void>;
} {
  const sessionToken = options.sessionToken ?? crypto.randomBytes(32).toString('hex');
  const platform = options.platform ?? process.platform;
  const approvedWriteDirs = options.approvedWriteDirs ?? new Set<string>();
  const approvedRevealPaths = options.approvedRevealPaths ?? new Set<string>();

  const defaultPickFiles = async (mode: 'raw' | 'bundle'): Promise<string[]> => {
    const script =
      mode === 'bundle'
        ? [
            'set chosenFile to choose file with prompt "Select a BlotWizard saved session (.bwz.zip)" of type {"zip"}',
            'return POSIX path of chosenFile',
          ]
        : [
            'set chosenFiles to choose file with prompt "Select LI-COR .zip, Bio-Rad .scn/.mscn, TIFF, PNG, or Excel files" of type {"zip", "scn", "mscn", "tif", "tiff", "png", "jpg", "jpeg", "xlsx", "csv"} with multiple selections allowed',
            'set outPaths to {}',
            'repeat with f in chosenFiles',
            '  set end of outPaths to POSIX path of f',
            'end repeat',
            'set AppleScript\'s text item delimiters to linefeed',
            'return outPaths as text',
          ];
    const out = await runOsascript(script);
    if (!out) return [];
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  };

  const defaultPickFolder = async (defaultPath?: string): Promise<string | null> => {
    const lines: string[] = [];
    const hasDefault =
      defaultPath && path.isAbsolute(defaultPath) && fs.existsSync(defaultPath);
    if (hasDefault) {
      lines.push(
        `set defaultLoc to POSIX file "${escapeAppleScriptString(defaultPath!)}"`,
        'set chosenFolder to choose folder with prompt "Choose BlotWizard output folder" default location defaultLoc'
      );
    } else {
      lines.push('set chosenFolder to choose folder with prompt "Choose BlotWizard output folder"');
    }
    lines.push('return POSIX path of chosenFolder');
    const out = await runOsascript(lines);
    return out ? out.replace(/\/+$/, '') : null;
  };

  const defaultReveal = async (targetPath: string): Promise<void> => {
    const stat = fs.statSync(targetPath);
    const args = stat.isDirectory() ? [targetPath] : ['-R', targetPath];
    await new Promise<void>((resolve, reject) => {
      execFile('open', args, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  };

  const pickFilesRunner = options.pickFilesRunner ?? defaultPickFiles;
  const pickFolderRunner = options.pickFolderRunner ?? defaultPickFolder;
  const revealRunner = options.revealRunner ?? defaultReveal;

  const handler = async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    const url = (req.url || '').split('?')[0];
    if (!url.startsWith('/api/local/')) {
      next();
      return;
    }

    if (!isLoopbackRemote(req)) {
      sendJson(res, 403, { error: 'Forbidden: loopback connection required' });
      return;
    }

    const hostOrigin = isAllowedHostAndOrigin(req);
    if (!hostOrigin.ok) {
      sendJson(res, 403, { error: hostOrigin.reason || 'Forbidden' });
      return;
    }

    if (!timingSafeTokenMatch(sessionToken, req.headers[LOCAL_TOKEN_HEADER])) {
      sendJson(res, 403, { error: 'Forbidden: invalid or missing local session token' });
      return;
    }

    if (req.method === 'POST') {
      const contentType = (req.headers['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        sendJson(res, 415, { error: 'Unsupported Media Type: application/json required' });
        return;
      }
    }

    try {
      if (req.method === 'GET' && url === '/api/local/status') {
        sendJson(res, 200, { available: platform === 'darwin', platform });
        return;
      }

      if (req.method === 'POST' && url === '/api/local/pick-files') {
        if (platform !== 'darwin') {
          sendJson(res, 501, { error: 'Native file picker is only available on macOS dev server' });
          return;
        }
        const body = await readJsonBody<{ mode?: 'raw' | 'bundle' }>(req).catch(
          () => ({} as { mode?: 'raw' | 'bundle' })
        );
        const mode: 'raw' | 'bundle' = body.mode === 'bundle' ? 'bundle' : 'raw';
        const paths = await pickFilesRunner(mode);
        if (!paths.length) {
          sendJson(res, 200, { canceled: true, files: [] });
          return;
        }
        const files = paths.map((fullPath) => {
          const realFile = fs.realpathSync(fullPath);
          const realParent = fs.realpathSync(path.dirname(realFile));
          approvedRevealPaths.add(realParent);
          if (mode === 'bundle') {
            approvedWriteDirs.add(realParent);
          }
          const buf = fs.readFileSync(realFile);
          return {
            name: path.basename(fullPath),
            fullPath: realFile,
            parentDir: realParent,
            base64: buf.toString('base64'),
          };
        });
        sendJson(res, 200, { canceled: false, files });
        return;
      }

      if (req.method === 'POST' && url === '/api/local/pick-folder') {
        if (platform !== 'darwin') {
          sendJson(res, 501, { error: 'Native folder picker is only available on macOS dev server' });
          return;
        }
        const body = await readJsonBody<{ defaultPath?: string }>(req);
        const chosen = await pickFolderRunner(body.defaultPath);
        if (!chosen) {
          sendJson(res, 200, { canceled: true, folderPath: null });
          return;
        }
        const realFolder = canonicalizePath(chosen).replace(/\/+$/, '');
        approvedWriteDirs.add(realFolder);
        approvedRevealPaths.add(realFolder);
        sendJson(res, 200, { canceled: false, folderPath: realFolder });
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
        const initialStat = fs.lstatSync(resolved);
        if (initialStat.isSymbolicLink()) {
          sendJson(res, 403, { error: 'Forbidden: symlinks are not allowed' });
          return;
        }
        let target = resolved;
        if (initialStat.isDirectory()) {
          target = path.join(resolved, 'project.bwz.zip');
        }
        if (!target.toLowerCase().endsWith('.bwz.zip')) {
          sendJson(res, 400, { error: 'Only .bwz.zip project bundles can be opened via /api/local/read-file' });
          return;
        }
        if (!fs.existsSync(target)) {
          sendJson(res, 404, { error: `Project bundle not found: ${target}` });
          return;
        }
        const targetStat = fs.lstatSync(target);
        if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
          sendJson(res, 403, { error: 'Forbidden: target must be a regular non-symlink file' });
          return;
        }
        const buf = fs.readFileSync(target);
        if (!hasZipMagic(buf)) {
          sendJson(res, 400, { error: 'Invalid .bwz.zip bundle: missing ZIP header' });
          return;
        }
        const realTarget = fs.realpathSync(target);
        const realParent = fs.realpathSync(path.dirname(realTarget));
        // Only grant reveal access — writing requires explicit user selection via pick-folder / pick-files(bundle).
        approvedRevealPaths.add(realParent);
        sendJson(res, 200, {
          name: path.basename(target),
          fullPath: realTarget,
          parentDir: realParent,
          base64: buf.toString('base64'),
        });
        return;
      }

      if (req.method === 'POST' && url === '/api/local/check-dir') {
        const body = await readJsonBody<{ baseDir?: string }>(req);
        if (!body.baseDir || !path.isAbsolute(body.baseDir)) {
          sendJson(res, 400, { error: 'Invalid baseDir: absolute path required' });
          return;
        }
        const canonicalBase = canonicalizePath(body.baseDir);
        if (!isAllowedInSet(canonicalBase, approvedWriteDirs)) {
          sendJson(res, 403, {
            error: 'Forbidden: output folder has not been selected by the user in this session',
          });
          return;
        }
        if (!fs.existsSync(canonicalBase) || !fs.statSync(canonicalBase).isDirectory()) {
          sendJson(res, 200, { hasExistingOutputs: false, existingFiles: [] });
          return;
        }

        const existingFiles: string[] = [];
        for (const name of [
          'project.bwz.zip',
          'project.bwz.json',
          'audit_trail.json',
          'metadata_and_audit.xlsx',
        ]) {
          const p = path.join(canonicalBase, name);
          if (fs.existsSync(p)) existingFiles.push(name);
        }
        for (const sub of ['strips', 'exports']) {
          const subPath = path.join(canonicalBase, sub);
          if (fs.existsSync(subPath) && fs.statSync(subPath).isDirectory()) {
            const entries = fs.readdirSync(subPath);
            if (entries.length > 0) existingFiles.push(`${sub}/`);
          }
        }

        let existingTitle: string | undefined;
        let existingNotebookId: string | undefined;
        const pjPath = path.join(canonicalBase, 'project.bwz.json');
        if (fs.existsSync(pjPath)) {
          try {
            const st = fs.lstatSync(pjPath);
            if (st.isFile() && !st.isSymbolicLink()) {
              const parsed = JSON.parse(fs.readFileSync(pjPath, 'utf8')) as {
                metadata?: { title?: string; notebookId?: string };
              };
              if (typeof parsed.metadata?.title === 'string' && parsed.metadata.title.trim()) {
                existingTitle = parsed.metadata.title.trim();
              }
              if (
                typeof parsed.metadata?.notebookId === 'string' &&
                parsed.metadata.notebookId.trim()
              ) {
                existingNotebookId = parsed.metadata.notebookId.trim();
              }
            }
          } catch {
            // ignore unreadable or malformed existing JSON
          }
        }

        const dirEntries = fs.readdirSync(canonicalBase);
        const interruptedSaveDetected =
          dirEntries.includes(WORKSPACE_TX_MARKER_FILE) ||
          dirEntries.some((name) => name.startsWith('.bwz_backup_'));
        sendJson(res, 200, {
          hasExistingOutputs: existingFiles.length > 0,
          existingFiles,
          interruptedSaveDetected,
          ...(existingTitle ? { existingTitle } : {}),
          ...(existingNotebookId ? { existingNotebookId } : {}),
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

        const canonicalBase = canonicalizePath(baseDir);
        if (!isAllowedInSet(canonicalBase, approvedWriteDirs)) {
          sendJson(res, 403, {
            error: 'Forbidden: output folder has not been selected by the user in this session',
          });
          return;
        }

        const entries: { relPath: string; bytes: Uint8Array }[] = [];
        for (const f of files) {
          if (!f || typeof f.relPath !== 'string' || typeof f.base64 !== 'string') continue;
          const cleanRel = validateRelativeFilePath(f.relPath);
          if (!cleanRel) {
            sendJson(res, 400, { error: `Path traversal rejected: ${f.relPath}` });
            return;
          }
          const target = path.resolve(canonicalBase, cleanRel);
          if (!isSameOrInsideDir(target, canonicalBase)) {
            sendJson(res, 400, { error: `Path traversal rejected: ${f.relPath}` });
            return;
          }
          entries.push({ relPath: cleanRel, bytes: Buffer.from(f.base64, 'base64') });
        }

        try {
          const result = commitWorkspaceFilesAtomic(canonicalBase, entries);
          sendJson(res, 200, result);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = msg.startsWith('Forbidden:')
            ? 403
            : msg.startsWith('Path traversal')
              ? 400
              : 500;
          sendJson(res, status, { error: msg });
        }
        return;
      }

      if (req.method === 'POST' && url === '/api/local/reveal') {
        if (platform !== 'darwin') {
          sendJson(res, 501, { error: 'Finder reveal is only available on macOS' });
          return;
        }
        const body = await readJsonBody<{ path?: string }>(req);
        if (!body.path || !path.isAbsolute(body.path) || !fs.existsSync(body.path)) {
          sendJson(res, 404, { error: 'Path does not exist' });
          return;
        }
        const realTarget = fs.realpathSync(body.path);
        if (
          !isAllowedInSet(realTarget, approvedWriteDirs) &&
          !isAllowedInSet(realTarget, approvedRevealPaths)
        ) {
          sendJson(res, 403, { error: 'Forbidden: path has not been approved in this session' });
          return;
        }
        await revealRunner(realTarget);
        sendJson(res, 200, { ok: true });
        return;
      }

      sendJson(res, 404, { error: 'Unknown local workspace endpoint' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };

  return { sessionToken, approvedWriteDirs, approvedRevealPaths, handler };
}

/**
 * Vite dev-server plugin exposing localhost-only file/folder pickers and disk saving
 * for local macOS/desktop usage (Launch BlotWizard.command / npm run dev).
 * Has zero effect on static GitHub Pages builds (`dist/`).
 */
export function localWorkspacePlugin(): Plugin {
  const bridge = createLocalWorkspaceMiddleware();
  return {
    name: 'blotwizard-local-workspace',
    apply: 'serve',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: {
            name: LOCAL_TOKEN_META_NAME,
            content: bridge.sessionToken,
          },
          injectTo: 'head',
        },
      ];
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void bridge.handler(req, res, next);
      });
    },
  };
}
