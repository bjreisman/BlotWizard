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

interface DirHandleLike {
  name: string;
  getDirectoryHandle: (name: string, opts?: { create?: boolean }) => Promise<DirHandleLike>;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<{
    createWritable: () => Promise<{
      write: (data: ArrayBuffer) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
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

export async function writeFilesToWorkspace(
  baseDir: string,
  files: FileToWrite[]
): Promise<{ mode: 'local' | 'browser'; written: string[] }> {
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
    const data = (await res.json()) as { written: string[] };
    return { mode: 'local', written: data.written };
  }

  if (cachedDirHandle) {
    const written: string[] = [];
    for (const f of files) {
      const parts = f.relPath.split('/').filter(Boolean);
      const fileName = parts.pop()!;
      let dir = cachedDirHandle;
      for (const p of parts) {
        dir = await dir.getDirectoryHandle(p, { create: true });
      }
      const fh = await dir.getFileHandle(fileName, { create: true });
      const writable = await fh.createWritable();
      const buf = f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer;
      await writable.write(buf);
      await writable.close();
      written.push(`${cachedDirHandle.name}/${f.relPath}`);
    }
    return { mode: 'browser', written };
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
