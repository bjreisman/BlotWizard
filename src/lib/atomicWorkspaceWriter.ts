import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const WORKSPACE_MANIFEST_FILE = '.bwz_manifest.json';
export const WORKSPACE_TX_MARKER_FILE = '.bwz_tx_in_progress.json';

const BACKUP_DIR_PREFIX = '.bwz_backup_';
const STAGING_DIR_PREFIX = '.bwz_staging_';
const MARKER_TEMP_PREFIX = `${WORKSPACE_TX_MARKER_FILE}.tmp_`;
const SHA256_RE = /^[a-f0-9]{64}$/i;

export interface WorkspaceManifest {
  schemaVersion: 1;
  committedAt: string;
  files: Record<string, string>; // POSIX relative path -> lowercase sha256 hex
}

export interface WorkspacePlannedFile {
  relPath: string;
  sha256: string;
  byteLength: number;
}

export interface WorkspaceTxMarker {
  schemaVersion: 2;
  txId: string;
  stagingDir: string;
  backupDir: string;
  startedAt: string;
  plannedBackup: WorkspacePlannedFile[];
  plannedInstall: WorkspacePlannedFile[];
}

export interface WorkspaceFileEntry {
  relPath: string;
  bytes: Uint8Array;
}

export interface AtomicWorkspaceCommitOptions {
  /** Optional fault-injection / instrumentation hook called right before backing up each live file. */
  onBeforeBackupFile?: (relPath: string, index: number) => void;
  /** Optional fault-injection / instrumentation hook called right before installing each staged file. */
  onBeforeInstallFile?: (relPath: string, index: number) => void;
}

export interface AtomicWorkspaceCommitResult {
  baseDir: string;
  written: string[];
  removedObsolete: string[];
  skippedManualFiles: string[];
  uncertainOwnershipFiles: string[];
}

export interface WorkspaceRecoveryResult {
  recovered: boolean;
  mode?: 'rolled_back' | 'completed_forward' | 'cleaned_orphans';
  restored: string[];
  removedPartial: string[];
}

function sha256BufferHex(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function normalizePosixRelPath(relPath: string): string | null {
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

function isSameOrInsideDir(candidate: string, allowedDir: string): boolean {
  const normC = path.resolve(candidate);
  const normD = path.resolve(allowedDir);
  if (normC === normD) return true;
  const prefix = normD.endsWith(path.sep) ? normD : `${normD}${path.sep}`;
  return normC.startsWith(prefix);
}

function isStrictlyInsideDir(candidate: string, allowedDir: string): boolean {
  return path.resolve(candidate) !== path.resolve(allowedDir) && isSameOrInsideDir(candidate, allowedDir);
}

function assertNoSymlinkAncestors(targetPath: string, rootDir: string): void {
  let cursor = path.dirname(targetPath);
  while (isSameOrInsideDir(cursor, rootDir) && path.resolve(cursor) !== path.resolve(rootDir)) {
    if (fs.existsSync(cursor)) {
      const st = fs.lstatSync(cursor);
      if (st.isSymbolicLink()) {
        throw new Error(`Forbidden: symlink escape rejected for ${path.relative(rootDir, targetPath)}`);
      }
      const realCursor = fs.realpathSync(cursor);
      if (!isSameOrInsideDir(realCursor, rootDir)) {
        throw new Error(`Forbidden: symlink escape rejected for ${path.relative(rootDir, targetPath)}`);
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
}

function writeFileAtomic(targetPath: string, bytes: Uint8Array): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, 'w');
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, targetPath);
    try {
      const dirFd = fs.openSync(dir, 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      // Directory fsync is best-effort on filesystems that do not support it
    }
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
    safeUnlink(tmpPath);
    throw err;
  }
}

function listFilesRecursive(rootDir: string): string[] {
  const out: string[] = [];
  const realRoot = path.resolve(rootDir);
  const walk = (dir: string): void => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const st = fs.lstatSync(fullPath);
      if (st.isSymbolicLink()) {
        throw new Error(`Unexpected symlink in workspace transaction directory: ${fullPath}`);
      }
      if (st.isDirectory()) {
        walk(fullPath);
      } else if (st.isFile()) {
        const rel = normalizePosixRelPath(path.relative(realRoot, fullPath));
        if (!rel) {
          throw new Error(`Invalid relative path inside workspace transaction directory: ${fullPath}`);
        }
        out.push(rel);
      } else {
        throw new Error(`Unexpected non-regular file in workspace transaction directory: ${fullPath}`);
      }
    }
  };
  walk(realRoot);
  out.sort();
  return out;
}

function verifyRegularFileMatches(absPath: string, expected: WorkspacePlannedFile): boolean {
  if (!fs.existsSync(absPath)) return false;
  const st = fs.lstatSync(absPath);
  if (!st.isFile() || st.isSymbolicLink()) return false;
  if (st.size !== expected.byteLength) return false;
  const buf = fs.readFileSync(absPath);
  return buf.byteLength === expected.byteLength && sha256BufferHex(buf) === expected.sha256.toLowerCase();
}

function isValidPlannedFile(entry: unknown): entry is WorkspacePlannedFile {
  if (!entry || typeof entry !== 'object') return false;
  const e = entry as Partial<WorkspacePlannedFile>;
  if (typeof e.relPath !== 'string' || normalizePosixRelPath(e.relPath) !== e.relPath) return false;
  if (typeof e.sha256 !== 'string' || !SHA256_RE.test(e.sha256)) return false;
  if (typeof e.byteLength !== 'number' || !Number.isInteger(e.byteLength) || e.byteLength < 0) return false;
  return true;
}

function parseAndValidateTxMarker(rawText: string, realBase: string): WorkspaceTxMarker {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(
      `Corrupted or truncated workspace transaction marker (${WORKSPACE_TX_MARKER_FILE}): ` +
        `${err instanceof Error ? err.message : String(err)}. Backup directories were preserved on disk.`
    );
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(
      `Invalid workspace transaction marker (${WORKSPACE_TX_MARKER_FILE}). Backup directories were preserved on disk.`
    );
  }
  const m = parsed as Partial<WorkspaceTxMarker>;
  if (
    m.schemaVersion !== 2 ||
    typeof m.txId !== 'string' ||
    !m.txId ||
    typeof m.stagingDir !== 'string' ||
    typeof m.backupDir !== 'string' ||
    typeof m.startedAt !== 'string' ||
    !Array.isArray(m.plannedBackup) ||
    !Array.isArray(m.plannedInstall)
  ) {
    throw new Error(
      `Unsupported or malformed workspace transaction marker (${WORKSPACE_TX_MARKER_FILE}). ` +
        `Backup directories were preserved on disk.`
    );
  }
  const normStaging = normalizePosixRelPath(m.stagingDir);
  const normBackup = normalizePosixRelPath(m.backupDir);
  if (!normStaging || !normBackup || normStaging.includes('/') || normBackup.includes('/')) {
    throw new Error(
      `Invalid transaction directory paths in ${WORKSPACE_TX_MARKER_FILE}. Backup directories were preserved on disk.`
    );
  }
  if (!normStaging.startsWith(STAGING_DIR_PREFIX) || !normBackup.startsWith(BACKUP_DIR_PREFIX)) {
    throw new Error(
      `Unexpected transaction directory names in ${WORKSPACE_TX_MARKER_FILE}. Backup directories were preserved on disk.`
    );
  }
  const stagingAbs = path.resolve(realBase, normStaging);
  const backupAbs = path.resolve(realBase, normBackup);
  if (!isStrictlyInsideDir(stagingAbs, realBase) || !isStrictlyInsideDir(backupAbs, realBase)) {
    throw new Error(
      `Transaction directories escape workspace root in ${WORKSPACE_TX_MARKER_FILE}. Backup directories were preserved on disk.`
    );
  }
  if (
    !m.plannedBackup.every(isValidPlannedFile) ||
    !m.plannedInstall.every(isValidPlannedFile)
  ) {
    throw new Error(
      `Invalid planned file records in ${WORKSPACE_TX_MARKER_FILE}. Backup directories were preserved on disk.`
    );
  }
  return {
    schemaVersion: 2,
    txId: m.txId,
    stagingDir: normStaging,
    backupDir: normBackup,
    startedAt: m.startedAt,
    plannedBackup: m.plannedBackup.map((f) => ({ ...f, sha256: f.sha256.toLowerCase() })),
    plannedInstall: m.plannedInstall.map((f) => ({ ...f, sha256: f.sha256.toLowerCase() })),
  };
}

function readPrevManifest(realBase: string): WorkspaceManifest | null {
  const manifestPath = path.join(realBase, WORKSPACE_MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) return null;
  try {
    const st = fs.lstatSync(manifestPath);
    if (!st.isFile() || st.isSymbolicLink()) return null;
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<WorkspaceManifest>;
    if (parsed.schemaVersion !== 1 || !parsed.files || typeof parsed.files !== 'object') {
      return null;
    }
    const cleanFiles: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.files)) {
      const norm = normalizePosixRelPath(k);
      if (norm && typeof v === 'string' && SHA256_RE.test(v)) {
        cleanFiles[norm] = v.toLowerCase();
      }
    }
    return {
      schemaVersion: 1,
      committedAt: typeof parsed.committedAt === 'string' ? parsed.committedAt : '',
      files: cleanFiles,
    };
  } catch {
    return null;
  }
}

function safeRmRecursive(target: string): void {
  try {
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  } catch {
    // best-effort cleanup
  }
}

function safeUnlink(target: string): void {
  try {
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  } catch {
    // best-effort cleanup
  }
}

function cleanupStaleMarkerTemps(realBase: string): boolean {
  let cleaned = false;
  for (const name of fs.readdirSync(realBase)) {
    if (name.startsWith(MARKER_TEMP_PREFIX)) {
      const abs = path.join(realBase, name);
      try {
        const st = fs.lstatSync(abs);
        if (st.isFile() && !st.isSymbolicLink()) {
          fs.unlinkSync(abs);
          cleaned = true;
        }
      } catch {
        // ignore
      }
    }
  }
  return cleaned;
}

/**
 * Recover an interrupted atomic workspace transaction left behind by a crash or power loss.
 * Reconciles actual files on disk against the immutable write-ahead plan in `.bwz_tx_in_progress.json`,
 * verifies SHA-256 digests before removing any backup, and fails closed (preserving backups) on
 * truncated markers, orphaned non-empty backups, or ambiguous/corrupted files.
 */
export function recoverInterruptedWorkspaceTx(baseDir: string): WorkspaceRecoveryResult {
  const resolved = path.resolve(baseDir);
  if (!fs.existsSync(resolved)) return { recovered: false, restored: [], removedPartial: [] };
  const realBase = fs.realpathSync(resolved);
  const markerPath = path.join(realBase, WORKSPACE_TX_MARKER_FILE);

  if (!fs.existsSync(markerPath)) {
    const cleanedTemps = cleanupStaleMarkerTemps(realBase);
    const entries = fs.readdirSync(realBase);
    const backupDirs = entries.filter((n) => n.startsWith(BACKUP_DIR_PREFIX));
    const stagingDirs = entries.filter((n) => n.startsWith(STAGING_DIR_PREFIX));

    const nonEmptyBackups: string[] = [];
    const emptyBackups: string[] = [];
    for (const name of backupDirs) {
      const abs = path.join(realBase, name);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        nonEmptyBackups.push(name);
        continue;
      }
      try {
        const files = listFilesRecursive(abs);
        if (files.length > 0) nonEmptyBackups.push(name);
        else emptyBackups.push(abs);
      } catch {
        nonEmptyBackups.push(name);
      }
    }

    if (nonEmptyBackups.length > 0) {
      throw new Error(
        `Orphaned workspace backup directory found without transaction marker (${nonEmptyBackups.join(', ')}). ` +
          `Backup files were preserved on disk for manual inspection.`
      );
    }

    let cleanedOrphans = cleanedTemps;
    for (const abs of emptyBackups) {
      safeRmRecursive(abs);
      cleanedOrphans = true;
    }
    for (const name of stagingDirs) {
      const abs = path.join(realBase, name);
      if (isStrictlyInsideDir(abs, realBase) && !fs.lstatSync(abs).isSymbolicLink()) {
        safeRmRecursive(abs);
        cleanedOrphans = true;
      }
    }

    if (cleanedOrphans) {
      return { recovered: true, mode: 'cleaned_orphans', restored: [], removedPartial: [] };
    }
    return { recovered: false, restored: [], removedPartial: [] };
  }

  const markerStat = fs.lstatSync(markerPath);
  if (!markerStat.isFile() || markerStat.isSymbolicLink()) {
    throw new Error(
      `Invalid workspace transaction marker (${WORKSPACE_TX_MARKER_FILE}): not a regular file. ` +
        `Backup directories were preserved on disk.`
    );
  }

  const marker = parseAndValidateTxMarker(fs.readFileSync(markerPath, 'utf8'), realBase);
  const backupAbs = path.resolve(realBase, marker.backupDir);
  const stagingAbs = path.resolve(realBase, marker.stagingDir);

  if (fs.existsSync(backupAbs)) {
    const bSt = fs.lstatSync(backupAbs);
    if (bSt.isSymbolicLink() || !bSt.isDirectory()) {
      throw new Error(
        `Invalid backup directory (${marker.backupDir}). Preserved on disk for manual recovery.`
      );
    }
  }

  const plannedBackupMap = new Map<string, WorkspacePlannedFile>();
  for (const f of marker.plannedBackup) plannedBackupMap.set(f.relPath, f);
  const plannedInstallMap = new Map<string, WorkspacePlannedFile>();
  for (const f of marker.plannedInstall) plannedInstallMap.set(f.relPath, f);

  // Check if commit already completed forward before marker cleanup
  const allInstalledValid = marker.plannedInstall.every((item) => {
    const dst = path.resolve(realBase, item.relPath);
    return isStrictlyInsideDir(dst, realBase) && verifyRegularFileMatches(dst, item);
  });
  const obsoleteOnlyGone = marker.plannedBackup
    .filter((item) => !plannedInstallMap.has(item.relPath))
    .every((item) => !fs.existsSync(path.resolve(realBase, item.relPath)));

  if (allInstalledValid && obsoleteOnlyGone) {
    safeRmRecursive(backupAbs);
    safeRmRecursive(stagingAbs);
    safeUnlink(markerPath);
    cleanupStaleMarkerTemps(realBase);
    return { recovered: true, mode: 'completed_forward', restored: [], removedPartial: [] };
  }

  // Otherwise perform verified, idempotent rollback using actual files present in backupDir
  const actualBackupFiles = fs.existsSync(backupAbs) ? listFilesRecursive(backupAbs) : [];
  for (const rel of actualBackupFiles) {
    const expected = plannedBackupMap.get(rel);
    if (!expected) {
      throw new Error(
        `Ambiguous backup file (${rel}) not listed in transaction plan. Backups were preserved on disk.`
      );
    }
    const src = path.resolve(backupAbs, rel);
    if (!verifyRegularFileMatches(src, expected)) {
      throw new Error(
        `Corrupted backup file (${rel}) failed SHA-256 verification. Backups were preserved on disk.`
      );
    }
  }

  // Validate any brand-new partial files before removing them
  const brandNewToRemove: string[] = [];
  for (const item of marker.plannedInstall) {
    if (plannedBackupMap.has(item.relPath)) continue;
    const dst = path.resolve(realBase, item.relPath);
    if (!isStrictlyInsideDir(dst, realBase)) {
      throw new Error(`Invalid planned install path (${item.relPath}). Backups were preserved on disk.`);
    }
    if (!fs.existsSync(dst)) continue;
    if (!verifyRegularFileMatches(dst, item)) {
      throw new Error(
        `Ambiguous live file (${item.relPath}) does not match staged digest. Backups were preserved on disk.`
      );
    }
    brandNewToRemove.push(item.relPath);
  }

  const removedPartial: string[] = [];
  for (const rel of brandNewToRemove) {
    const dst = path.resolve(realBase, rel);
    assertNoSymlinkAncestors(dst, realBase);
    fs.unlinkSync(dst);
    removedPartial.push(rel);
  }

  // Restore every actual file found in backupDir (atomic rename on POSIX; idempotent if rerun)
  const restored: string[] = [];
  for (const rel of actualBackupFiles) {
    const src = path.resolve(backupAbs, rel);
    const dst = path.resolve(realBase, rel);
    if (!isStrictlyInsideDir(src, backupAbs) || !isStrictlyInsideDir(dst, realBase)) {
      throw new Error(`Backup path escape detected for ${rel}. Backups were preserved on disk.`);
    }
    assertNoSymlinkAncestors(dst, realBase);
    if (fs.existsSync(dst) && fs.lstatSync(dst).isSymbolicLink()) {
      throw new Error(`Refusing to overwrite symlink during recovery: ${rel}`);
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);
    restored.push(rel);
  }

  // Mandatory post-restore verification BEFORE removing any backup, staging, or marker file
  for (const expected of marker.plannedBackup) {
    const dst = path.resolve(realBase, expected.relPath);
    if (!verifyRegularFileMatches(dst, expected)) {
      throw new Error(
        `Incomplete workspace recovery: ${expected.relPath} is missing or failed SHA-256 verification. ` +
          `Backup directory (${marker.backupDir}) and transaction marker were preserved on disk.`
      );
    }
  }
  for (const item of marker.plannedInstall) {
    if (plannedBackupMap.has(item.relPath)) continue;
    const dst = path.resolve(realBase, item.relPath);
    if (fs.existsSync(dst)) {
      throw new Error(
        `Incomplete workspace recovery: partial new file ${item.relPath} still exists. ` +
          `Backup directory (${marker.backupDir}) and transaction marker were preserved on disk.`
      );
    }
  }
  if (fs.existsSync(backupAbs)) {
    const remaining = listFilesRecursive(backupAbs);
    if (remaining.length > 0) {
      throw new Error(
        `Incomplete workspace recovery: backup directory (${marker.backupDir}) still contains files (${remaining.join(', ')}). ` +
          `Backup directory and transaction marker were preserved on disk.`
      );
    }
  }

  // All checks passed — remove backup/staging first, then remove marker
  safeRmRecursive(stagingAbs);
  safeRmRecursive(backupAbs);
  safeUnlink(markerPath);
  cleanupStaleMarkerTemps(realBase);

  return { recovered: true, mode: 'rolled_back', restored, removedPartial };
}

/**
 * Commit a complete BlotWizard workspace file set atomically:
 * - Validates all relative paths and rejects symlinks/escapes.
 * - Tracks SHA-256 ownership in `.bwz_manifest.json`.
 * - Stages and verifies every file before touching the live workspace.
 * - Persists an immutable write-ahead plan atomically BEFORE moving any live file.
 * - Moves replaced/obsolete unmodified app-owned files to backup, installs staged files
 *   with the manifest last, verifies every installed digest, and rolls back via
 *   `recoverInterruptedWorkspaceTx` on any failure.
 * - Never deletes unrelated or manually edited files (reporting them instead).
 */
export function commitWorkspaceFilesAtomic(
  baseDir: string,
  files: WorkspaceFileEntry[],
  options: AtomicWorkspaceCommitOptions = {}
): AtomicWorkspaceCommitResult {
  // 1. Validate all relative paths & disallow duplicates before touching disk
  const seen = new Set<string>();
  const normalizedEntries: { relPath: string; bytes: Uint8Array; sha256: string }[] = [];
  for (const f of files) {
    if (!f || typeof f.relPath !== 'string' || !f.bytes || !ArrayBuffer.isView(f.bytes)) {
      throw new Error('Invalid workspace file entry');
    }
    const buf = Buffer.from(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength);
    const cleanRel = normalizePosixRelPath(f.relPath);
    if (!cleanRel) {
      throw new Error(`Path traversal rejected: ${f.relPath}`);
    }
    if (
      cleanRel === WORKSPACE_MANIFEST_FILE ||
      cleanRel === WORKSPACE_TX_MARKER_FILE ||
      cleanRel.startsWith(MARKER_TEMP_PREFIX)
    ) {
      throw new Error(`Reserved workspace metadata path cannot be overwritten: ${cleanRel}`);
    }
    if (seen.has(cleanRel)) {
      throw new Error(`Duplicate workspace output path: ${cleanRel}`);
    }
    seen.add(cleanRel);
    normalizedEntries.push({
      relPath: cleanRel,
      bytes: buf,
      sha256: sha256BufferHex(buf),
    });
  }

  fs.mkdirSync(path.resolve(baseDir), { recursive: true });
  const realBase = fs.realpathSync(path.resolve(baseDir));

  // Automatically recover any crashed prior transaction before starting a new save
  recoverInterruptedWorkspaceTx(realBase);

  // Check for symlink escapes in destination paths
  for (const entry of normalizedEntries) {
    const target = path.resolve(realBase, entry.relPath);
    if (!isSameOrInsideDir(target, realBase)) {
      throw new Error(`Path traversal rejected: ${entry.relPath}`);
    }
    assertNoSymlinkAncestors(target, realBase);
    if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
      throw new Error(`Forbidden: refusing to overwrite symlink ${entry.relPath}`);
    }
  }

  // 2. Compute new manifest and classify obsolete app-owned vs manually edited vs uncertain files
  const newManifestFiles: Record<string, string> = {};
  for (const entry of normalizedEntries) {
    newManifestFiles[entry.relPath] = entry.sha256;
  }
  const newManifest: WorkspaceManifest = {
    schemaVersion: 1,
    committedAt: new Date().toISOString(),
    files: newManifestFiles,
  };
  const manifestBytes = Buffer.from(JSON.stringify(newManifest, null, 2), 'utf8');

  const prevManifest = readPrevManifest(realBase);
  const obsoleteToRemove: string[] = [];
  const skippedManualFiles: string[] = [];
  const uncertainOwnershipFiles: string[] = [];

  if (prevManifest) {
    for (const [oldRel, oldHash] of Object.entries(prevManifest.files)) {
      if (newManifestFiles[oldRel]) continue;
      const oldAbs = path.resolve(realBase, oldRel);
      if (!isSameOrInsideDir(oldAbs, realBase) || !fs.existsSync(oldAbs)) continue;
      const st = fs.lstatSync(oldAbs);
      if (!st.isFile() || st.isSymbolicLink()) continue;
      const currentHash = sha256BufferHex(fs.readFileSync(oldAbs));
      if (currentHash === oldHash) {
        obsoleteToRemove.push(oldRel);
      } else {
        skippedManualFiles.push(oldRel);
      }
    }
  }

  // Flag unmanifested app-pattern files (never delete them)
  for (const [sub, re] of [
    ['exports', /_linked\.svg$/i],
    ['strips', /_full\.tif$/i],
  ] as const) {
    const subAbs = path.join(realBase, sub);
    if (!fs.existsSync(subAbs) || !fs.lstatSync(subAbs).isDirectory()) continue;
    for (const name of fs.readdirSync(subAbs)) {
      if (!re.test(name)) continue;
      const rel = `${sub}/${name}`;
      if (newManifestFiles[rel]) continue;
      if (prevManifest?.files[rel]) continue;
      uncertainOwnershipFiles.push(rel);
    }
  }

  // 3. Stage and verify every new file + manifest
  const txId = `${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const stagingName = `${STAGING_DIR_PREFIX}${txId}`;
  const backupName = `${BACKUP_DIR_PREFIX}${txId}`;
  const stagingDir = path.join(realBase, stagingName);
  const backupDir = path.join(realBase, backupName);
  const markerPath = path.join(realBase, WORKSPACE_TX_MARKER_FILE);

  const plannedInstall: WorkspacePlannedFile[] = [
    ...normalizedEntries.map((e) => ({
      relPath: e.relPath,
      byteLength: e.bytes.byteLength,
      sha256: e.sha256,
    })),
    {
      relPath: WORKSPACE_MANIFEST_FILE,
      byteLength: manifestBytes.byteLength,
      sha256: sha256BufferHex(manifestBytes),
    },
  ];

  try {
    fs.mkdirSync(stagingDir, { recursive: true });
    for (const e of normalizedEntries) {
      const stagedPath = path.join(stagingDir, e.relPath);
      fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
      fs.writeFileSync(stagedPath, e.bytes);
    }
    fs.writeFileSync(path.join(stagingDir, WORKSPACE_MANIFEST_FILE), manifestBytes);

    // Verify staged files before touching live workspace
    for (const item of plannedInstall) {
      const stagedPath = path.join(stagingDir, item.relPath);
      if (!verifyRegularFileMatches(stagedPath, item)) {
        throw new Error(`Staging verification failed for ${item.relPath}`);
      }
    }
  } catch (err) {
    safeRmRecursive(stagingDir);
    throw err;
  }

  // 4. Build immutable write-ahead backup plan and persist marker ONCE atomically before any live moves
  const toBackupSet = new Set<string>([
    ...plannedInstall.map((s) => s.relPath),
    ...obsoleteToRemove,
  ]);
  const plannedBackup: WorkspacePlannedFile[] = [];
  for (const rel of toBackupSet) {
    const livePath = path.join(realBase, rel);
    if (!fs.existsSync(livePath)) continue;
    const st = fs.lstatSync(livePath);
    if (st.isSymbolicLink() || st.isDirectory()) continue;
    const liveBuf = fs.readFileSync(livePath);
    plannedBackup.push({
      relPath: rel,
      byteLength: liveBuf.byteLength,
      sha256: sha256BufferHex(liveBuf),
    });
  }

  const marker: WorkspaceTxMarker = {
    schemaVersion: 2,
    txId,
    stagingDir: stagingName,
    backupDir: backupName,
    startedAt: newManifest.committedAt,
    plannedBackup,
    plannedInstall,
  };

  try {
    fs.mkdirSync(backupDir, { recursive: true });
    writeFileAtomic(markerPath, Buffer.from(JSON.stringify(marker, null, 2), 'utf8'));

    for (let i = 0; i < plannedBackup.length; i++) {
      const item = plannedBackup[i];
      if (options.onBeforeBackupFile) {
        options.onBeforeBackupFile(item.relPath, i);
      }
      const livePath = path.join(realBase, item.relPath);
      const bkpPath = path.join(backupDir, item.relPath);
      fs.mkdirSync(path.dirname(bkpPath), { recursive: true });
      fs.renameSync(livePath, bkpPath);
    }

    for (let i = 0; i < plannedInstall.length; i++) {
      const item = plannedInstall[i];
      if (options.onBeforeInstallFile) {
        options.onBeforeInstallFile(item.relPath, i);
      }
      const stagedPath = path.join(stagingDir, item.relPath);
      const livePath = path.join(realBase, item.relPath);
      fs.mkdirSync(path.dirname(livePath), { recursive: true });
      fs.renameSync(stagedPath, livePath);
    }

    // Final verification of every committed file digest and size
    for (const item of plannedInstall) {
      const livePath = path.join(realBase, item.relPath);
      if (!verifyRegularFileMatches(livePath, item)) {
        throw new Error(`Committed file verification failed for ${item.relPath}`);
      }
    }
  } catch (err) {
    try {
      recoverInterruptedWorkspaceTx(realBase);
    } catch (recErr) {
      const origMsg = err instanceof Error ? err.message : String(err);
      const recMsg = recErr instanceof Error ? recErr.message : String(recErr);
      throw new Error(`${origMsg} (automatic rollback incomplete: ${recMsg})`);
    }
    throw err;
  }

  // Success — remove backup/staging first, then remove marker (so crash during cleanup completes forward)
  safeRmRecursive(backupDir);
  safeRmRecursive(stagingDir);
  safeUnlink(markerPath);
  cleanupStaleMarkerTemps(realBase);

  return {
    baseDir: realBase,
    written: normalizedEntries.map((e) => path.join(realBase, e.relPath)),
    removedObsolete: obsoleteToRemove.map((r) => path.join(realBase, r)),
    skippedManualFiles,
    uncertainOwnershipFiles,
  };
}
