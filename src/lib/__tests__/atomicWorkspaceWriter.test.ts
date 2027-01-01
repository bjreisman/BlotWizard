// @vitest-environment node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSync } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WORKSPACE_MANIFEST_FILE,
  WORKSPACE_TX_MARKER_FILE,
  commitWorkspaceFilesAtomic,
  recoverInterruptedWorkspaceTx,
  type WorkspaceFileEntry,
} from '../atomicWorkspaceWriter';
import { sha256Hex } from '../sha256';
import {
  clearCachedWorkspaceDirHandle,
  pickWorkspaceFolder,
  recoverBrowserWorkspaceTx,
  writeFilesToWorkspace,
  type DirHandleLike,
} from '../workspaceFs';
import { exportProjectBundle, importProjectBundle } from '../projectBundle';
import {
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  createDefaultQuantificationSettings,
  type BlotAsset,
  type BlotStrip,
  type ProjectData,
  type RawChannelBuffer,
} from '../../types/project';
import { encodeTiffFromRgba } from '../tiffEncoder';

async function makeValidBundleBytes(title: string): Promise<Uint8Array> {
  const w = 16;
  const h = 16;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 80;
    rgba[i * 4 + 1] = 80;
    rgba[i * 4 + 2] = 80;
    rgba[i * 4 + 3] = 255;
  }
  const rawBytes = encodeTiffFromRgba(rgba, w, h, 300);
  const ch: RawChannelBuffer = {
    channelName: '800',
    width: w,
    height: h,
    data: new Float32Array(w * h).fill(80),
    min: 80,
    max: 80,
    p01: 80,
    p15: 80,
    p50: 80,
    p99: 80,
    p996: 80,
    p999: 80,
    bitDepth: 8,
    sampleFormat: 1,
    sha256: await sha256Hex(rawBytes),
    originalFileName: `${title}.tif`,
    rawBytes,
  };
  const blot: BlotAsset = {
    id: `blot_${title}`,
    name: title,
    sourceFileName: `${title}.tif`,
    isPreview: false,
    width: w,
    height: h,
    channels: { '800': ch },
    acquisition: {},
  };
  const strip: BlotStrip = {
    id: `strip_${title}`,
    name: title,
    blotId: blot.id,
    channel: '800',
    displayMode: 'single',
    dualColorScheme: 'red-green',
    dualInvertBg: false,
    showReferenceOverlay: false,
    referenceOpacity: 0.45,
    referenceColor: 'red',
    levels: { min: 0, max: 255, gamma: 1, invert: true, colormap: 'grayscale' },
    rotationDeg: 0,
    flipH: false,
    flipV: false,
    crop: { x: 0, y: 0, width: w, height: h },
    mwMarkers: [],
    visibleInFigure: true,
    xOffsetPt: 0,
    antibody: createDefaultAntibody(title),
  };
  const project: ProjectData = {
    schemaVersion: 1,
    blots: [blot],
    strips: [strip],
    lanes: [{ id: 'la', label: 'Ctrl', isSpacer: false, color: '#000', bold: false, italic: false }],
    groups: [],
    figureSettings: createDefaultFigureSettings(),
    metadata: { ...createDefaultMetadata(), title },
    quantification: createDefaultQuantificationSettings(),
  };
  return exportProjectBundle(project);
}

function snapshotFiles(root: string): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = path.relative(root, full).split(path.sep).join('/');
        out[rel] = fs.readFileSync(full);
      }
    }
  };
  walk(root);
  return out;
}

describe('P0 3A — write-ahead journal & verified crash recovery (atomicWorkspaceWriter)', () => {
  let tmpDir: string;
  let bundledWriterPath: string;
  let oldBundle: Uint8Array;
  let newBundle: Uint8Array;
  let oldEntries: WorkspaceFileEntry[];
  let newEntries: WorkspaceFileEntry[];

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwz-atomic-'));
    bundledWriterPath = path.join(tmpDir, 'writer.cjs');
    buildSync({
      entryPoints: [path.resolve('src/lib/atomicWorkspaceWriter.ts')],
      platform: 'node',
      bundle: true,
      outfile: bundledWriterPath,
    });
    oldBundle = await makeValidBundleBytes('OldExp');
    newBundle = await makeValidBundleBytes('NewExp');
    oldEntries = [
      { relPath: 'project.bwz.zip', bytes: oldBundle },
      { relPath: 'audit_trail.json', bytes: Buffer.from('{"gen":"old"}') },
      { relPath: 'exports/old_linked.svg', bytes: Buffer.from('<svg>old</svg>') },
    ];
    newEntries = [
      { relPath: 'project.bwz.zip', bytes: newBundle },
      { relPath: 'audit_trail.json', bytes: Buffer.from('{"gen":"new"}') },
      { relPath: 'exports/new_linked.svg', bytes: Buffer.from('<svg>new</svg>') },
    ];
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function writeEntriesToDir(dir: string, entries: WorkspaceFileEntry[]) {
    for (const e of entries) {
      const full = path.join(dir, e.relPath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, e.bytes);
    }
  }

  function runChildCrash(root: string, nextDir: string, mode: string): void {
    const script = `
      const fs = require('node:fs');
      const path = require('node:path');
      const { commitWorkspaceFilesAtomic } = require(process.argv[1]);
      const root = process.argv[2];
      const nextDir = process.argv[3];
      const mode = process.argv[4];
      const nextFiles = JSON.parse(process.argv[5]).map((relPath) => ({
        relPath,
        bytes: fs.readFileSync(path.join(nextDir, relPath)),
      }));
      const origRename = fs.renameSync;
      fs.renameSync = (from, to) => {
        if (mode === 'after_backup_zip') {
          origRename(from, to);
          if (String(to).includes('.bwz_backup_') && String(to).endsWith('project.bwz.zip')) process.exit(71);
          return;
        }
        if (mode === 'after_install_new_svg') {
          origRename(from, to);
          if (String(from).includes('.bwz_staging_') && String(to).endsWith('exports/new_linked.svg')) process.exit(71);
          return;
        }
        if (mode === 'after_install_manifest') {
          origRename(from, to);
          if (String(from).includes('.bwz_staging_') && String(to).endsWith('.bwz_manifest.json')) process.exit(71);
          return;
        }
        origRename(from, to);
      };
      commitWorkspaceFilesAtomic(root, nextFiles, {
        onBeforeBackupFile: (rel) => {
          if (mode === 'before_backup_zip' && rel === 'project.bwz.zip') process.exit(71);
        },
        onBeforeInstallFile: (rel) => {
          if (mode === 'before_install_zip' && rel === 'project.bwz.zip') process.exit(71);
        },
      });
    `;
    const child = spawnSync(
      process.execPath,
      ['-e', script, bundledWriterPath, root, nextDir, mode, JSON.stringify(newEntries.map((e) => e.relPath))],
      { encoding: 'utf8' }
    );
    expect(child.status, child.stderr).toBe(71);
  }

  it.each([
    'before_backup_zip',
    'after_backup_zip',
    'before_install_zip',
    'after_install_new_svg',
  ])('recovers complete verified prior workspace and reopenable bundle after child exit (%s)', async (mode) => {
    const root = path.join(tmpDir, `ws_${mode}`);
    const nextDir = path.join(tmpDir, `next_${mode}`);
    commitWorkspaceFilesAtomic(root, oldEntries);
    writeEntriesToDir(nextDir, newEntries);
    const before = snapshotFiles(root);

    runChildCrash(root, nextDir, mode);
    const rec = recoverInterruptedWorkspaceTx(root);
    expect(rec.recovered).toBe(true);
    expect(rec.mode).toBe('rolled_back');

    const after = snapshotFiles(root);
    expect(after).toEqual(before);
    const reopened = await importProjectBundle(new Uint8Array(after['project.bwz.zip']));
    expect(reopened.metadata.title).toBe('OldExp');
    expect(fs.existsSync(path.join(root, WORKSPACE_TX_MARKER_FILE))).toBe(false);
  });

  it('completes forward when child exits after installing manifest before marker removal', async () => {
    const root = path.join(tmpDir, 'ws_forward');
    const nextDir = path.join(tmpDir, 'next_forward');
    commitWorkspaceFilesAtomic(root, oldEntries);
    writeEntriesToDir(nextDir, newEntries);

    runChildCrash(root, nextDir, 'after_install_manifest');
    const rec = recoverInterruptedWorkspaceTx(root);
    expect(rec.recovered).toBe(true);
    expect(rec.mode).toBe('completed_forward');

    expect(fs.existsSync(path.join(root, 'exports/old_linked.svg'))).toBe(false);
    expect(fs.existsSync(path.join(root, WORKSPACE_TX_MARKER_FILE))).toBe(false);
    const reopened = await importProjectBundle(fs.readFileSync(path.join(root, 'project.bwz.zip')));
    expect(reopened.metadata.title).toBe('NewExp');
    expect(fs.existsSync(path.join(root, WORKSPACE_MANIFEST_FILE))).toBe(true);
  });

  it('handles interrupted recovery idempotently on a second recovery pass', async () => {
    const root = path.join(tmpDir, 'ws_interrupted_rec');
    const nextDir = path.join(tmpDir, 'next_interrupted_rec');
    commitWorkspaceFilesAtomic(root, oldEntries);
    writeEntriesToDir(nextDir, newEntries);
    const before = snapshotFiles(root);

    runChildCrash(root, nextDir, 'after_install_new_svg');

    // Simulate crash halfway through recovery: restore one file manually, leaving marker & rest of backup
    const backupName = fs.readdirSync(root).find((n) => n.startsWith('.bwz_backup_'))!;
    const backupAudit = path.join(root, backupName, 'audit_trail.json');
    fs.renameSync(backupAudit, path.join(root, 'audit_trail.json'));

    const rec = recoverInterruptedWorkspaceTx(root);
    expect(rec.recovered).toBe(true);
    expect(rec.mode).toBe('rolled_back');
    expect(snapshotFiles(root)).toEqual(before);
    const reopened = await importProjectBundle(fs.readFileSync(path.join(root, 'project.bwz.zip')));
    expect(reopened.metadata.title).toBe('OldExp');
  });

  it('fails closed and preserves backups on truncated marker, orphaned backup, and corrupted backup file', () => {
    // 1. Truncated marker
    const rootTrunc = path.join(tmpDir, 'ws_trunc');
    commitWorkspaceFilesAtomic(rootTrunc, oldEntries);
    const bkpTrunc = path.join(rootTrunc, '.bwz_backup_test1');
    fs.mkdirSync(bkpTrunc, { recursive: true });
    fs.writeFileSync(path.join(bkpTrunc, 'project.bwz.zip'), oldBundle);
    fs.writeFileSync(path.join(rootTrunc, WORKSPACE_TX_MARKER_FILE), '{"schemaVersion":2,"txId":');

    expect(() => recoverInterruptedWorkspaceTx(rootTrunc)).toThrow(/truncated|corrupted/i);
    expect(fs.existsSync(path.join(bkpTrunc, 'project.bwz.zip'))).toBe(true);
    expect(fs.existsSync(path.join(rootTrunc, WORKSPACE_TX_MARKER_FILE))).toBe(true);

    // 2. Orphaned non-empty backup without marker
    const rootOrphan = path.join(tmpDir, 'ws_orphan');
    commitWorkspaceFilesAtomic(rootOrphan, oldEntries);
    const bkpOrphan = path.join(rootOrphan, '.bwz_backup_orphan');
    fs.mkdirSync(bkpOrphan, { recursive: true });
    fs.writeFileSync(path.join(bkpOrphan, 'saved.txt'), 'precious');

    expect(() => recoverInterruptedWorkspaceTx(rootOrphan)).toThrow(/orphaned/i);
    expect(fs.readFileSync(path.join(bkpOrphan, 'saved.txt'), 'utf8')).toBe('precious');

    // 3. Corrupted backup file
    const rootBadBkp = path.join(tmpDir, 'ws_bad_bkp');
    const nextDir = path.join(tmpDir, 'next_bad_bkp');
    commitWorkspaceFilesAtomic(rootBadBkp, oldEntries);
    writeEntriesToDir(nextDir, newEntries);
    runChildCrash(rootBadBkp, nextDir, 'after_backup_zip');
    const backupName = fs.readdirSync(rootBadBkp).find((n) => n.startsWith('.bwz_backup_'))!;
    const badZipPath = path.join(rootBadBkp, backupName, 'project.bwz.zip');
    fs.writeFileSync(badZipPath, Buffer.from('corrupted-data'));

    expect(() => recoverInterruptedWorkspaceTx(rootBadBkp)).toThrow(/corrupted|sha-256/i);
    expect(fs.existsSync(badZipPath)).toBe(true);
    expect(fs.existsSync(path.join(rootBadBkp, WORKSPACE_TX_MARKER_FILE))).toBe(true);
  });
});

interface MockMemNode {
  kind: 'file' | 'dir';
  bytes?: Uint8Array;
  children?: Map<string, MockMemNode>;
}

function createMockDirHandle(
  name: string,
  node: MockMemNode,
  hooks?: { onClose?: (fileName: string) => void }
): DirHandleLike {
  if (!node.children) node.children = new Map();
  const children = node.children;
  return {
    name,
    async getDirectoryHandle(subName: string, opts?: { create?: boolean }): Promise<DirHandleLike> {
      let child = children.get(subName);
      if (!child) {
        if (!opts?.create) {
          const e = new Error(`Not found: ${subName}`);
          e.name = 'NotFoundError';
          throw e;
        }
        child = { kind: 'dir', children: new Map() };
        children.set(subName, child);
      }
      if (child.kind !== 'dir') {
        const e = new Error(`Not a directory: ${subName}`);
        e.name = 'TypeMismatchError';
        throw e;
      }
      return createMockDirHandle(subName, child, hooks);
    },
    async getFileHandle(fileName: string, opts?: { create?: boolean }) {
      let child = children.get(fileName);
      if (!child) {
        if (!opts?.create) {
          const e = new Error(`Not found: ${fileName}`);
          e.name = 'NotFoundError';
          throw e;
        }
        child = { kind: 'file', bytes: new Uint8Array() };
        children.set(fileName, child);
      }
      if (child.kind !== 'file') {
        const e = new Error(`Not a file: ${fileName}`);
        e.name = 'TypeMismatchError';
        throw e;
      }
      const targetNode = child;
      return {
        async getFile(): Promise<File> {
          const copy = new Uint8Array(targetNode.bytes ?? []);
          const ab = copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
          const f = new File([ab], fileName);
          if (typeof f.arrayBuffer !== 'function') {
            Object.defineProperty(f, 'arrayBuffer', { value: async () => ab });
          }
          return f;
        },
        async createWritable() {
          let pending = new Uint8Array();
          return {
            async write(data: ArrayBuffer) {
              pending = new Uint8Array(data.slice(0));
            },
            async close() {
              hooks?.onClose?.(fileName);
              targetNode.bytes = pending;
            },
          };
        },
      };
    },
    async removeEntry(entryName: string, opts?: { recursive?: boolean }) {
      const child = children.get(entryName);
      if (!child) {
        const e = new Error(`Not found: ${entryName}`);
        e.name = 'NotFoundError';
        throw e;
      }
      if (child.kind === 'dir' && child.children && child.children.size > 0 && !opts?.recursive) {
        throw new Error(`Directory not empty: ${entryName}`);
      }
      children.delete(entryName);
    },
    async *values() {
      for (const [k, v] of children.entries()) {
        yield { name: k, kind: v.kind === 'dir' ? 'directory' : 'file' };
      }
    },
  };
}

describe('P0 3B — browser File System Access transactional backup & rollback (workspaceFs)', () => {
  beforeEach(() => {
    clearCachedWorkspaceDirHandle();
  });

  afterEach(() => {
    clearCachedWorkspaceDirHandle();
    vi.unstubAllGlobals();
  });

  it('rolls back existing files and removes new partial files when a write fails mid-batch', async () => {
    const rootNode: MockMemNode = {
      kind: 'dir',
      children: new Map([
        ['a', { kind: 'file', bytes: Buffer.from('old') }],
        ['b', { kind: 'file', bytes: Buffer.from('old') }],
      ]),
    };
    let failOnB = true;
    const handle = createMockDirHandle('test', rootNode, {
      onClose: (fileName) => {
        if (failOnB && fileName === 'b') {
          failOnB = false;
          throw new Error('injected');
        }
      },
    });
    vi.stubGlobal('window', { showDirectoryPicker: async () => handle });
    expect(await pickWorkspaceFolder()).toBe('test');

    await expect(
      writeFilesToWorkspace('test', [
        { relPath: 'c', bytes: Buffer.from('new-c') },
        { relPath: 'a', bytes: Buffer.from('new-a') },
        { relPath: 'b', bytes: Buffer.from('new-b') },
      ])
    ).rejects.toThrow(/injected/);

    expect(Buffer.from(rootNode.children!.get('a')!.bytes!).toString()).toBe('old');
    expect(Buffer.from(rootNode.children!.get('b')!.bytes!).toString()).toBe('old');
    expect(rootNode.children!.has('c')).toBe(false);
    expect(rootNode.children!.has('.bwz_tx_in_progress.json')).toBe(false);
    expect([...rootNode.children!.keys()].some((k) => k.startsWith('.bwz_backup_'))).toBe(false);
  });

  it('recovers an interrupted browser workspace transaction and cleans up backup/marker', async () => {
    const oldA = Buffer.from('old-a');
    const oldB = Buffer.from('old-b');
    const newA = Buffer.from('new-a');
    const newB = Buffer.from('new-b');
    const newC = Buffer.from('new-c');

    const marker = {
      schemaVersion: 2,
      txId: 'tx_test',
      backupDir: '.bwz_backup_tx_test',
      startedAt: new Date().toISOString(),
      plannedBackup: [
        { relPath: 'a', sha256: await sha256Hex(oldA), byteLength: oldA.byteLength },
        { relPath: 'b', sha256: await sha256Hex(oldB), byteLength: oldB.byteLength },
      ],
      plannedInstall: [
        { relPath: 'a', sha256: await sha256Hex(newA), byteLength: newA.byteLength },
        { relPath: 'b', sha256: await sha256Hex(newB), byteLength: newB.byteLength },
        { relPath: 'c', sha256: await sha256Hex(newC), byteLength: newC.byteLength },
      ],
    };

    const rootNode: MockMemNode = {
      kind: 'dir',
      children: new Map<string, MockMemNode>([
        ['a', { kind: 'file', bytes: newA }],
        ['b', { kind: 'file', bytes: oldB }],
        ['c', { kind: 'file', bytes: newC }],
        ['.bwz_tx_in_progress.json', { kind: 'file', bytes: Buffer.from(JSON.stringify(marker)) }],
        [
          '.bwz_backup_tx_test',
          {
            kind: 'dir',
            children: new Map([
              ['a', { kind: 'file', bytes: oldA }],
              ['b', { kind: 'file', bytes: oldB }],
            ]),
          },
        ],
      ]),
    };

    const handle = createMockDirHandle('test', rootNode);
    const rec = await recoverBrowserWorkspaceTx(handle);
    expect(rec.recovered).toBe(true);
    expect(rec.mode).toBe('rolled_back');
    expect(Buffer.from(rootNode.children!.get('a')!.bytes!).toString()).toBe('old-a');
    expect(Buffer.from(rootNode.children!.get('b')!.bytes!).toString()).toBe('old-b');
    expect(rootNode.children!.has('c')).toBe(false);
    expect(rootNode.children!.has('.bwz_tx_in_progress.json')).toBe(false);
    expect(rootNode.children!.has('.bwz_backup_tx_test')).toBe(false);
  });

  it('rejects before modifying any file when the directory handle lacks transactional APIs', async () => {
    const disk = new Map([
      ['a', 'old'],
      ['b', 'old'],
    ]);
    const minimalHandle = {
      name: 'minimal',
      getFileHandle: async (n: string) => ({
        createWritable: async () => {
          let data = '';
          return {
            write: async (b: ArrayBuffer) => {
              data = Buffer.from(b).toString();
            },
            close: async () => {
              if (n === 'b') throw new Error('injected');
              disk.set(n, data);
            },
          };
        },
      }),
    };
    vi.stubGlobal('window', { showDirectoryPicker: async () => minimalHandle });
    expect(await pickWorkspaceFolder()).toBe('minimal');

    await expect(
      writeFilesToWorkspace(
        'minimal',
        ['a', 'b'].map((relPath) => ({ relPath, bytes: Buffer.from('new') }))
      )
    ).rejects.toThrow(/does not support recoverable transactional writes/i);
    expect(Object.fromEntries(disk)).toEqual({ a: 'old', b: 'old' });
  });
});
