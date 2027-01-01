/**
 * Client-side filesystem bridge:
 * 1. Local Vite dev middleware (`/api/local/*`) when running locally on macOS (knows real OS paths & Finder reveal).
 * 2. Browser File System Access API (`showDirectoryPicker`) in Chromium on GitHub Pages.
 * 3. Graceful download fallback everywhere else.
 */

export interface LocalPickedFile {
  name: string;
  fullPath: string;
  parentDir: string;
  bytes: Uint8Array;
}

export interface FileToWrite {
  relPath: string;
  bytes: Uint8Array;
}

import { sha256Hex } from './sha256';

export interface WorkspaceOverwriteCheck {
  hasExistingOutputs: boolean;
  existingFiles: string[];
  existingTitle?: string;
  existingNotebookId?: string;
  interruptedSaveDetected?: boolean;
}

interface FileHandleLike {
  getFile?: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: ArrayBuffer) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

export interface DirHandleLike {
  name: string;
  getDirectoryHandle: (name: string, opts?: { create?: boolean }) => Promise<DirHandleLike>;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FileHandleLike>;
  removeEntry?: (name: string, opts?: { recursive?: boolean }) => Promise<void>;
  values?: () => AsyncIterable<{ name: string; kind: string }>;
}

const BROWSER_MANIFEST_FILE = '.bwz_manifest.json';
const BROWSER_TX_MARKER_FILE = '.bwz_tx_in_progress.json';
const BROWSER_BACKUP_PREFIX = '.bwz_backup_';
const SHA256_RE = /^[a-f0-9]{64}$/i;

interface BrowserPlannedFile {
  relPath: string;
  sha256: string;
  byteLength: number;
}

interface BrowserTxMarker {
  schemaVersion: 2;
  txId: string;
  backupDir: string;
  startedAt: string;
  plannedBackup: BrowserPlannedFile[];
  plannedInstall: BrowserPlannedFile[];
}

function normalizeBrowserRelPath(relPath: string): string | null {
  if (!relPath || relPath.includes('\0') || relPath.startsWith('/')) return null;
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length === 0) return null;
  for (const p of parts) {
    if (p === '.' || p === '..') return null;
  }
  return parts.join('/');
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function getDirHandleForPath(
  root: DirHandleLike,
  dirParts: string[],
  create: boolean
): Promise<DirHandleLike> {
  let dir = root;
  for (const part of dirParts) {
    dir = await dir.getDirectoryHandle(part, { create });
  }
  return dir;
}

async function tryGetFileHandle(
  root: DirHandleLike,
  relPath: string
): Promise<FileHandleLike | null> {
  const parts = relPath.split('/').filter(Boolean);
  const fileName = parts.pop();
  if (!fileName) return null;
  try {
    const dir = await getDirHandleForPath(root, parts, false);
    return await dir.getFileHandle(fileName, { create: false });
  } catch {
    return null;
  }
}

async function readHandleFileBytes(fh: FileHandleLike): Promise<Uint8Array> {
  if (typeof fh.getFile !== 'function') {
    throw new Error(
      'This browser directory handle does not support reading files back for verification (missing getFile). No files were modified.'
    );
  }
  const file = await fh.getFile();
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  const text = await file.text();
  return new TextEncoder().encode(text);
}

async function writeBytesToDirHandle(
  root: DirHandleLike,
  relPath: string,
  bytes: Uint8Array
): Promise<void> {
  const parts = relPath.split('/').filter(Boolean);
  const fileName = parts.pop();
  if (!fileName) throw new Error(`Invalid relative path: ${relPath}`);
  const dir = await getDirHandleForPath(root, parts, true);
  const fh = await dir.getFileHandle(fileName, { create: true });
  const writable = await fh.createWritable();
  await writable.write(toArrayBuffer(bytes));
  await writable.close();
}

async function removeFileFromDirHandle(root: DirHandleLike, relPath: string): Promise<boolean> {
  const parts = relPath.split('/').filter(Boolean);
  const fileName = parts.pop();
  if (!fileName) return false;
  try {
    const dir = await getDirHandleForPath(root, parts, false);
    if (typeof dir.removeEntry !== 'function') {
      throw new Error('Directory handle does not support removeEntry.');
    }
    await dir.removeEntry(fileName);
    return true;
  } catch (err) {
    // Missing file/directory is expected during idempotent cleanup
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotFoundError' || name === 'TypeMismatchError') return false;
    // Double-check if the file still exists; if not, treat as already removed
    const stillThere = await tryGetFileHandle(root, relPath);
    if (!stillThere) return false;
    throw err;
  }
}

async function listDirHandleFilesRecursive(
  dir: DirHandleLike,
  prefix = ''
): Promise<string[]> {
  if (typeof dir.values !== 'function') return [];
  const out: string[] = [];
  for await (const entry of dir.values()) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === 'directory') {
      const sub = await dir.getDirectoryHandle(entry.name, { create: false });
      out.push(...(await listDirHandleFilesRecursive(sub, rel)));
    } else if (entry.kind === 'file') {
      out.push(rel);
    }
  }
  out.sort();
  return out;
}

async function verifyHandleFileMatches(
  root: DirHandleLike,
  expected: BrowserPlannedFile
): Promise<boolean> {
  const fh = await tryGetFileHandle(root, expected.relPath);
  if (!fh) return false;
  const bytes = await readHandleFileBytes(fh);
  if (bytes.byteLength !== expected.byteLength) return false;
  const hash = await sha256Hex(bytes);
  return hash === expected.sha256.toLowerCase();
}

function isValidBrowserPlannedFile(entry: unknown): entry is BrowserPlannedFile {
  if (!entry || typeof entry !== 'object') return false;
  const e = entry as Partial<BrowserPlannedFile>;
  if (typeof e.relPath !== 'string' || normalizeBrowserRelPath(e.relPath) !== e.relPath) {
    return false;
  }
  if (typeof e.sha256 !== 'string' || !SHA256_RE.test(e.sha256)) return false;
  if (typeof e.byteLength !== 'number' || !Number.isInteger(e.byteLength) || e.byteLength < 0) {
    return false;
  }
  return true;
}

function parseBrowserTxMarker(rawText: string): BrowserTxMarker {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Corrupted or truncated browser workspace transaction marker (${BROWSER_TX_MARKER_FILE}): ` +
        `${err instanceof Error ? err.message : String(err)}. Backup folders were preserved.`
    );
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(
      `Invalid browser workspace transaction marker (${BROWSER_TX_MARKER_FILE}). Backup folders were preserved.`
    );
  }
  const m = parsed as Partial<BrowserTxMarker>;
  if (
    m.schemaVersion !== 2 ||
    typeof m.txId !== 'string' ||
    !m.txId ||
    typeof m.backupDir !== 'string' ||
    normalizeBrowserRelPath(m.backupDir) !== m.backupDir ||
    m.backupDir.includes('/') ||
    !m.backupDir.startsWith(BROWSER_BACKUP_PREFIX) ||
    !Array.isArray(m.plannedBackup) ||
    !Array.isArray(m.plannedInstall) ||
    !m.plannedBackup.every(isValidBrowserPlannedFile) ||
    !m.plannedInstall.every(isValidBrowserPlannedFile)
  ) {
    throw new Error(
      `Malformed browser workspace transaction marker (${BROWSER_TX_MARKER_FILE}). Backup folders were preserved.`
    );
  }
  return {
    schemaVersion: 2,
    txId: m.txId,
    backupDir: m.backupDir,
    startedAt: typeof m.startedAt === 'string' ? m.startedAt : '',
    plannedBackup: m.plannedBackup.map((f) => ({ ...f, sha256: f.sha256.toLowerCase() })),
    plannedInstall: m.plannedInstall.map((f) => ({ ...f, sha256: f.sha256.toLowerCase() })),
  };
}

export async function recoverBrowserWorkspaceTx(dirHandle: DirHandleLike): Promise<{
  recovered: boolean;
  mode?: 'rolled_back' | 'completed_forward';
  restored: string[];
  removedPartial: string[];
}> {
  const markerHandle = await tryGetFileHandle(dirHandle, BROWSER_TX_MARKER_FILE);
  if (!markerHandle) {
    if (typeof dirHandle.values === 'function') {
      const orphaned: string[] = [];
      for await (const entry of dirHandle.values()) {
        if (entry.kind === 'directory' && entry.name.startsWith(BROWSER_BACKUP_PREFIX)) {
          const bkp = await dirHandle.getDirectoryHandle(entry.name, { create: false });
          const files = await listDirHandleFilesRecursive(bkp);
          if (files.length > 0) orphaned.push(entry.name);
        }
      }
      if (orphaned.length > 0) {
        throw new Error(
          `Orphaned browser workspace backup folder found without transaction marker (${orphaned.join(', ')}). ` +
            `Backup files were preserved for manual inspection.`
        );
      }
    }
    return { recovered: false, restored: [], removedPartial: [] };
  }

  const markerBytes = await readHandleFileBytes(markerHandle);
  const marker = parseBrowserTxMarker(new TextDecoder().decode(markerBytes));

  const plannedBackupMap = new Map<string, BrowserPlannedFile>();
  for (const f of marker.plannedBackup) plannedBackupMap.set(f.relPath, f);
  const plannedInstallMap = new Map<string, BrowserPlannedFile>();
  for (const f of marker.plannedInstall) plannedInstallMap.set(f.relPath, f);

  // Check if commit already completed forward before marker cleanup
  let allInstalledValid = true;
  for (const item of marker.plannedInstall) {
    if (!(await verifyHandleFileMatches(dirHandle, item))) {
      allInstalledValid = false;
      break;
    }
  }
  let obsoleteOnlyGone = true;
  if (allInstalledValid) {
    for (const item of marker.plannedBackup) {
      if (plannedInstallMap.has(item.relPath)) continue;
      if (await tryGetFileHandle(dirHandle, item.relPath)) {
        obsoleteOnlyGone = false;
        break;
      }
    }
  }

  if (allInstalledValid && obsoleteOnlyGone) {
    if (typeof dirHandle.removeEntry === 'function') {
      try {
        await dirHandle.removeEntry(marker.backupDir, { recursive: true });
      } catch {
        // already removed
      }
      await dirHandle.removeEntry(BROWSER_TX_MARKER_FILE);
    }
    return { recovered: true, mode: 'completed_forward', restored: [], removedPartial: [] };
  }

  // Otherwise roll back from backupDir
  let backupHandle: DirHandleLike | null = null;
  try {
    backupHandle = await dirHandle.getDirectoryHandle(marker.backupDir, { create: false });
  } catch {
    backupHandle = null;
  }

  let backupFiles: string[] = [];
  if (backupHandle) {
    if (typeof backupHandle.values === 'function') {
      backupFiles = await listDirHandleFilesRecursive(backupHandle);
    } else {
      for (const item of marker.plannedBackup) {
        if (await tryGetFileHandle(backupHandle, item.relPath)) {
          backupFiles.push(item.relPath);
        }
      }
    }
  }

  // Verify every backup file matches the transaction plan before mutating live files
  for (const rel of backupFiles) {
    const expected = plannedBackupMap.get(rel);
    if (!expected) {
      throw new Error(
        `Ambiguous backup file (${rel}) not listed in browser transaction plan. Backups were preserved.`
      );
    }
    if (!backupHandle || !(await verifyHandleFileMatches(backupHandle, expected))) {
      throw new Error(
        `Corrupted backup file (${rel}) failed SHA-256 verification. Backups were preserved.`
      );
    }
  }

  // Validate and remove brand-new partial files
  const removedPartial: string[] = [];
  for (const item of marker.plannedInstall) {
    if (plannedBackupMap.has(item.relPath)) continue;
    const fh = await tryGetFileHandle(dirHandle, item.relPath);
    if (!fh) continue;
    if (!(await verifyHandleFileMatches(dirHandle, item))) {
      throw new Error(
        `Ambiguous live file (${item.relPath}) does not match staged digest. Backups were preserved.`
      );
    }
    await removeFileFromDirHandle(dirHandle, item.relPath);
    removedPartial.push(item.relPath);
  }

  // Restore every backup file and verify live digest
  const restored: string[] = [];
  if (backupHandle) {
    for (const rel of backupFiles) {
      const fh = await tryGetFileHandle(backupHandle, rel);
      if (!fh) continue;
      const bytes = await readHandleFileBytes(fh);
      await writeBytesToDirHandle(dirHandle, rel, bytes);
      restored.push(rel);
    }
  }

  // Mandatory post-restore verification before cleanup
  for (const expected of marker.plannedBackup) {
    if (!(await verifyHandleFileMatches(dirHandle, expected))) {
      throw new Error(
        `Incomplete browser workspace recovery: ${expected.relPath} is missing or failed SHA-256 verification. ` +
          `Backup folder (${marker.backupDir}) and transaction marker were preserved.`
      );
    }
  }
  for (const item of marker.plannedInstall) {
    if (plannedBackupMap.has(item.relPath)) continue;
    if (await tryGetFileHandle(dirHandle, item.relPath)) {
      throw new Error(
        `Incomplete browser workspace recovery: partial new file ${item.relPath} still exists. ` +
          `Backup folder (${marker.backupDir}) and transaction marker were preserved.`
      );
    }
  }

  if (typeof dirHandle.removeEntry === 'function') {
    if (backupHandle) {
      try {
        await dirHandle.removeEntry(marker.backupDir, { recursive: true });
      } catch {
        // leave if browser refuses recursive remove
      }
    }
    await dirHandle.removeEntry(BROWSER_TX_MARKER_FILE);
  }

  return { recovered: true, mode: 'rolled_back', restored, removedPartial };
}

let cachedDirHandle: DirHandleLike | null = null;
let cachedLocalStatus: { available: boolean; platform: string } | null = null;

export function clearCachedWorkspaceDirHandle(): void {
  cachedDirHandle = null;
}

function getLocalSessionToken(): string | null {
  if (typeof document === 'undefined') return null;
  const meta = document.querySelector('meta[name="bwz-local-token"]');
  const token = meta?.getAttribute('content')?.trim();
  return token || null;
}

function buildLocalHeaders(isJsonPost = false): Record<string, string> {
  const headers: Record<string, string> = {};
  const token = getLocalSessionToken();
  if (token) headers['X-BWZ-Local-Token'] = token;
  if (isJsonPost) headers['Content-Type'] = 'application/json';
  return headers;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function checkLocalFsAvailable(): Promise<{ available: boolean; platform: string }> {
  if (cachedLocalStatus) return cachedLocalStatus;
  if (!getLocalSessionToken()) {
    cachedLocalStatus = { available: false, platform: 'web' };
    return cachedLocalStatus;
  }
  try {
    const res = await fetch('/api/local/status', {
      method: 'GET',
      headers: buildLocalHeaders(false),
    });
    if (!res.ok) {
      cachedLocalStatus = { available: false, platform: 'web' };
      return cachedLocalStatus;
    }
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      cachedLocalStatus = { available: false, platform: 'web' };
      return cachedLocalStatus;
    }
    const data = (await res.json()) as { available?: boolean; platform?: string };
    cachedLocalStatus = { available: Boolean(data.available), platform: data.platform || 'web' };
    return cachedLocalStatus;
  } catch {
    cachedLocalStatus = { available: false, platform: 'web' };
    return cachedLocalStatus;
  }
}

export function supportsBrowserDirPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as Record<string, unknown>).showDirectoryPicker === 'function';
}

export async function pickLocalFilesWithPaths(options?: {
  mode?: 'raw' | 'bundle';
}): Promise<LocalPickedFile[] | null> {
  const res = await fetch('/api/local/pick-files', {
    method: 'POST',
    headers: buildLocalHeaders(true),
    body: JSON.stringify({ mode: options?.mode ?? 'raw' }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'File picker failed' }));
    throw new Error(err.error || 'File picker failed');
  }
  const data = (await res.json()) as {
    canceled: boolean;
    files: { name: string; fullPath: string; parentDir: string; base64: string }[];
  };
  if (data.canceled || !data.files.length) return null;
  return data.files.map((f) => ({
    name: f.name,
    fullPath: f.fullPath,
    parentDir: f.parentDir,
    bytes: base64ToUint8(f.base64),
  }));
}

export async function readLocalProjectBundle(targetPath: string): Promise<LocalPickedFile> {
  const res = await fetch('/api/local/read-file', {
    method: 'POST',
    headers: buildLocalHeaders(true),
    body: JSON.stringify({ path: targetPath }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Failed to read project bundle' }));
    throw new Error(err.error || 'Failed to read project bundle');
  }
  const data = (await res.json()) as {
    name: string;
    fullPath: string;
    parentDir: string;
    base64: string;
  };
  return {
    name: data.name,
    fullPath: data.fullPath,
    parentDir: data.parentDir,
    bytes: base64ToUint8(data.base64),
  };
}

export async function pickWorkspaceFolder(defaultPath?: string): Promise<string | null> {
  const status = await checkLocalFsAvailable();
  if (status.available) {
    const res = await fetch('/api/local/pick-folder', {
      method: 'POST',
      headers: buildLocalHeaders(true),
      body: JSON.stringify({ defaultPath }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Folder picker failed' }));
      throw new Error(err.error || 'Folder picker failed');
    }
    const data = (await res.json()) as { canceled: boolean; folderPath: string | null };
    return data.canceled ? null : data.folderPath;
  }

  if (supportsBrowserDirPicker()) {
    const picker = (window as unknown as { showDirectoryPicker: (o?: { mode?: string }) => Promise<DirHandleLike> })
      .showDirectoryPicker;
    try {
      const handle = await picker({ mode: 'readwrite' });
      cachedDirHandle = handle;
      return handle.name;
    } catch {
      return null;
    }
  }

  return null;
}

export async function inspectWorkspaceDir(baseDir: string): Promise<WorkspaceOverwriteCheck> {
  const status = await checkLocalFsAvailable();
  if (status.available && baseDir.startsWith('/')) {
    const res = await fetch('/api/local/check-dir', {
      method: 'POST',
      headers: buildLocalHeaders(true),
      body: JSON.stringify({ baseDir }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to inspect workspace folder' }));
      throw new Error(err.error || 'Failed to inspect workspace folder');
    }
    const data = (await res.json()) as WorkspaceOverwriteCheck;
    return {
      hasExistingOutputs: Boolean(data.hasExistingOutputs),
      existingFiles: Array.isArray(data.existingFiles) ? data.existingFiles : [],
      existingTitle: data.existingTitle,
      existingNotebookId: data.existingNotebookId,
    };
  }

  if (cachedDirHandle) {
    const existingFiles: string[] = [];
    let existingTitle: string | undefined;
    let existingNotebookId: string | undefined;

    for (const name of [
      'project.bwz.zip',
      'project.bwz.json',
      'audit_trail.json',
      'metadata_and_audit.xlsx',
    ]) {
      try {
        const fh = await cachedDirHandle.getFileHandle(name, { create: false });
        existingFiles.push(name);
        if (name === 'project.bwz.json' && typeof fh.getFile === 'function') {
          try {
            const file = await fh.getFile();
            const parsed = JSON.parse(await file.text()) as {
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
          } catch {
            // ignore unreadable JSON
          }
        }
      } catch {
        // file does not exist
      }
    }

    for (const sub of ['strips', 'exports']) {
      try {
        const subHandle = await cachedDirHandle.getDirectoryHandle(sub, { create: false });
        let hasEntries = false;
        if (typeof subHandle.values === 'function') {
          for await (const _entry of subHandle.values()) {
            void _entry;
            hasEntries = true;
            break;
          }
        } else {
          hasEntries = true;
        }
        if (hasEntries) existingFiles.push(`${sub}/`);
      } catch {
        // subdir does not exist
      }
    }

    let interruptedSaveDetected = Boolean(
      await tryGetFileHandle(cachedDirHandle, BROWSER_TX_MARKER_FILE)
    );
    if (!interruptedSaveDetected && typeof cachedDirHandle.values === 'function') {
      for await (const entry of cachedDirHandle.values()) {
        if (entry.kind === 'directory' && entry.name.startsWith(BROWSER_BACKUP_PREFIX)) {
          interruptedSaveDetected = true;
          break;
        }
      }
    }

    return {
      hasExistingOutputs: existingFiles.length > 0,
      existingFiles,
      interruptedSaveDetected,
      ...(existingTitle ? { existingTitle } : {}),
      ...(existingNotebookId ? { existingNotebookId } : {}),
    };
  }

  return { hasExistingOutputs: false, existingFiles: [] };
}

export async function writeFilesToWorkspace(
  baseDir: string,
  files: FileToWrite[]
): Promise<{
  mode: 'local' | 'browser';
  written: string[];
  removedObsolete?: string[];
  skippedManualFiles?: string[];
  uncertainOwnershipFiles?: string[];
}> {
  const status = await checkLocalFsAvailable();
  if (status.available && baseDir.startsWith('/')) {
    const payload = {
      baseDir,
      files: files.map((f) => ({ relPath: f.relPath, base64: uint8ToBase64(f.bytes) })),
    };
    const res = await fetch('/api/local/write-files', {
      method: 'POST',
      headers: buildLocalHeaders(true),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Failed to write workspace files' }));
      throw new Error(err.error || 'Failed to write workspace files');
    }
    const data = (await res.json()) as {
      written: string[];
      removedObsolete?: string[];
      skippedManualFiles?: string[];
      uncertainOwnershipFiles?: string[];
    };
    return {
      mode: 'local',
      written: data.written,
      removedObsolete: data.removedObsolete,
      skippedManualFiles: data.skippedManualFiles,
      uncertainOwnershipFiles: data.uncertainOwnershipFiles,
    };
  }

  if (cachedDirHandle) {
    if (
      typeof cachedDirHandle.getDirectoryHandle !== 'function' ||
      typeof cachedDirHandle.getFileHandle !== 'function' ||
      typeof cachedDirHandle.removeEntry !== 'function'
    ) {
      throw new Error(
        'This browser directory handle does not support recoverable transactional writes (missing directory/remove APIs). No files were modified.'
      );
    }

    // Validate all paths before touching any file in the directory handle
    const seen = new Set<string>();
    const normalizedEntries: { relPath: string; bytes: Uint8Array; sha256: string }[] = [];
    for (const f of files) {
      const normRel = normalizeBrowserRelPath(f.relPath);
      if (!normRel) {
        throw new Error(`Invalid workspace output path: ${f.relPath}`);
      }
      if (normRel === BROWSER_MANIFEST_FILE || normRel === BROWSER_TX_MARKER_FILE) {
        throw new Error(`Reserved workspace metadata path cannot be overwritten: ${normRel}`);
      }
      if (seen.has(normRel)) {
        throw new Error(`Duplicate workspace output path: ${normRel}`);
      }
      seen.add(normRel);
      normalizedEntries.push({
        relPath: normRel,
        bytes: f.bytes,
        sha256: await sha256Hex(f.bytes),
      });
    }

    // Recover any prior interrupted browser transaction first
    await recoverBrowserWorkspaceTx(cachedDirHandle);

    let prevFiles: Record<string, string> = {};
    const prevManifestHandle = await tryGetFileHandle(cachedDirHandle, BROWSER_MANIFEST_FILE);
    if (prevManifestHandle) {
      const prevBytes = await readHandleFileBytes(prevManifestHandle);
      try {
        const parsed = JSON.parse(new TextDecoder().decode(prevBytes)) as {
          files?: Record<string, string>;
        };
        if (parsed.files && typeof parsed.files === 'object') {
          prevFiles = parsed.files;
        }
      } catch {
        // ignore unreadable previous manifest
      }
    }

    const newFilesMap: Record<string, string> = {};
    for (const entry of normalizedEntries) {
      newFilesMap[entry.relPath] = entry.sha256;
    }

    const obsoleteToRemove: string[] = [];
    const skippedManualFiles: string[] = [];
    for (const [oldRel, oldHash] of Object.entries(prevFiles)) {
      const cleanOld = normalizeBrowserRelPath(oldRel);
      if (!cleanOld || newFilesMap[cleanOld]) continue;
      const fh = await tryGetFileHandle(cachedDirHandle, cleanOld);
      if (!fh) continue;
      const bytes = await readHandleFileBytes(fh);
      const curHash = await sha256Hex(bytes);
      if (curHash === String(oldHash).toLowerCase()) {
        obsoleteToRemove.push(cleanOld);
      } else {
        skippedManualFiles.push(cleanOld);
      }
    }

    const manifestBytes = new TextEncoder().encode(
      JSON.stringify(
        { schemaVersion: 1, committedAt: new Date().toISOString(), files: newFilesMap },
        null,
        2
      )
    );
    const manifestHash = await sha256Hex(manifestBytes);

    const plannedInstall: BrowserPlannedFile[] = [
      ...normalizedEntries.map((e) => ({
        relPath: e.relPath,
        sha256: e.sha256,
        byteLength: e.bytes.byteLength,
      })),
      {
        relPath: BROWSER_MANIFEST_FILE,
        sha256: manifestHash,
        byteLength: manifestBytes.byteLength,
      },
    ];

    // Check existing files and verify read-back capability before writing any backup or live file
    const backupCandidates = new Set<string>([
      ...plannedInstall.map((f) => f.relPath),
      ...obsoleteToRemove,
    ]);
    const existingToBackup: { relPath: string; bytes: Uint8Array; sha256: string }[] = [];
    for (const rel of backupCandidates) {
      const fh = await tryGetFileHandle(cachedDirHandle, rel);
      if (!fh) continue;
      const bytes = await readHandleFileBytes(fh);
      existingToBackup.push({
        relPath: rel,
        bytes,
        sha256: await sha256Hex(bytes),
      });
    }

    const randHex = Array.from(crypto.getRandomValues(new Uint8Array(6)))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const txId = `${Date.now().toString(36)}_${randHex}`;
    const backupDirName = `${BROWSER_BACKUP_PREFIX}${txId}`;
    const backupDirHandle = await cachedDirHandle.getDirectoryHandle(backupDirName, {
      create: true,
    });

    const plannedBackup: BrowserPlannedFile[] = [];
    try {
      for (const item of existingToBackup) {
        await writeBytesToDirHandle(backupDirHandle, item.relPath, item.bytes);
        const verifyTarget: BrowserPlannedFile = {
          relPath: item.relPath,
          sha256: item.sha256,
          byteLength: item.bytes.byteLength,
        };
        if (!(await verifyHandleFileMatches(backupDirHandle, verifyTarget))) {
          throw new Error(
            `Browser workspace backup verification failed for ${item.relPath}. No live files were modified.`
          );
        }
        plannedBackup.push(verifyTarget);
      }

      const marker: BrowserTxMarker = {
        schemaVersion: 2,
        txId,
        backupDir: backupDirName,
        startedAt: new Date().toISOString(),
        plannedBackup,
        plannedInstall,
      };
      await writeBytesToDirHandle(
        cachedDirHandle,
        BROWSER_TX_MARKER_FILE,
        new TextEncoder().encode(JSON.stringify(marker, null, 2))
      );
    } catch (backupErr) {
      try {
        await cachedDirHandle.removeEntry(backupDirName, { recursive: true });
      } catch {
        // leave backup if cleanup fails
      }
      throw backupErr;
    }

    const written: string[] = [];
    const removedObsolete: string[] = [];
    try {
      for (const e of normalizedEntries) {
        await writeBytesToDirHandle(cachedDirHandle, e.relPath, e.bytes);
        if (
          !(await verifyHandleFileMatches(cachedDirHandle, {
            relPath: e.relPath,
            sha256: e.sha256,
            byteLength: e.bytes.byteLength,
          }))
        ) {
          throw new Error(`Committed browser file verification failed for ${e.relPath}`);
        }
        written.push(`${cachedDirHandle.name}/${e.relPath}`);
      }

      for (const oldRel of obsoleteToRemove) {
        if (await removeFileFromDirHandle(cachedDirHandle, oldRel)) {
          removedObsolete.push(`${cachedDirHandle.name}/${oldRel}`);
        }
      }

      await writeBytesToDirHandle(cachedDirHandle, BROWSER_MANIFEST_FILE, manifestBytes);
      if (
        !(await verifyHandleFileMatches(cachedDirHandle, {
          relPath: BROWSER_MANIFEST_FILE,
          sha256: manifestHash,
          byteLength: manifestBytes.byteLength,
        }))
      ) {
        throw new Error(`Committed browser manifest verification failed for ${BROWSER_MANIFEST_FILE}`);
      }
    } catch (err) {
      try {
        await recoverBrowserWorkspaceTx(cachedDirHandle);
      } catch (recErr) {
        const origMsg = err instanceof Error ? err.message : String(err);
        const recMsg = recErr instanceof Error ? recErr.message : String(recErr);
        throw new Error(`${origMsg} (automatic rollback incomplete: ${recMsg})`);
      }
      throw err;
    }

    // Success — remove backup dir first, then remove marker (so interruption completes forward)
    try {
      await cachedDirHandle.removeEntry(backupDirName, { recursive: true });
    } catch {
      // leave if browser refuses recursive remove
    }
    await cachedDirHandle.removeEntry(BROWSER_TX_MARKER_FILE);

    return { mode: 'browser', written, removedObsolete, skippedManualFiles };
  }

  throw new Error('No writable workspace folder is selected.');
}

export async function revealPathInFinder(targetPath: string): Promise<void> {
  const res = await fetch('/api/local/reveal', {
    method: 'POST',
    headers: buildLocalHeaders(true),
    body: JSON.stringify({ path: targetPath }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Could not reveal path' }));
    throw new Error(err.error || 'Could not reveal path');
  }
}

export function localFileToFile(picked: LocalPickedFile): File {
  const buf = picked.bytes.buffer.slice(picked.bytes.byteOffset, picked.bytes.byteOffset + picked.bytes.byteLength) as ArrayBuffer;
  return new File([buf], picked.name);
}

export function suggestWorkspaceDir(sourceParentDir: string | null, folderHint?: string): string | null {
  if (!sourceParentDir) return null;
  const cleanHint = (folderHint || 'Output')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return `${sourceParentDir.replace(/\/+$/, '')}/BlotWizard_${cleanHint || 'Output'}`;
}
