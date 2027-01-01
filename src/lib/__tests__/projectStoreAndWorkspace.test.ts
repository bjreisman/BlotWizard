import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalWorkspaceMiddleware, LOCAL_TOKEN_HEADER } from '../../../vite-plugin-local-workspace';
import { useProjectStore } from '../../store/useProjectStore';
import * as workspaceFs from '../workspaceFs';
import * as workspaceSaver from '../workspaceSaver';
import {
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  createDefaultQuantificationSettings,
  makeQuantBandTargetKey,
  makeQuantTargetKey,
  type BlotAsset,
  type BlotStrip,
  type ProjectData,
  type RawChannelBuffer,
} from '../../types/project';
import { exportProjectBundle } from '../projectBundle';
import { sha256Hex } from '../sha256';
import { encodeTiffFromRgba } from '../tiffEncoder';

async function makeBundleProject(title: string): Promise<ProjectData> {
  const w = 16;
  const h = 16;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(120);
  const rawBytes = encodeTiffFromRgba(rgba, w, h, 300);
  const ch: RawChannelBuffer = {
    channelName: '800',
    width: w,
    height: h,
    data: new Float32Array(w * h).fill(120),
    min: 120,
    max: 120,
    p01: 120,
    p15: 120,
    p50: 120,
    p99: 120,
    p996: 120,
    p999: 120,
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
  const lanes = [
    { id: 'lane_a', label: 'Veh', isSpacer: false, color: '#000000', bold: false, italic: false },
    { id: 'lane_b', label: 'Trt', isSpacer: false, color: '#000000', bold: false, italic: false },
  ];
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
    laneMarks: [
      { laneId: 'lane_a', centerXPx: 4, widthPx: 4 },
      { laneId: 'lane_b', centerXPx: 12, widthPx: 4 },
    ],
    visibleInFigure: true,
    xOffsetPt: 0,
    antibody: createDefaultAntibody(title),
  };
  return {
    schemaVersion: 1,
    blots: [blot],
    strips: [strip],
    lanes,
    groups: [],
    figureSettings: createDefaultFigureSettings(),
    metadata: { ...createDefaultMetadata(), title },
    quantification: {
      ...createDefaultQuantificationSettings(),
      referenceLaneIds: ['lane_a'],
      perTarget: {
        [makeQuantTargetKey(strip.id, '800')]: {
          enabled: true,
          bandYPx: 4,
          bandHeightPx: 6,
          laneOverrides: { lane_a: { yPx: 5, heightPx: 6 } },
        },
      },
    },
  };
}

async function invokeMiddleware(
  handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => Promise<void>,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: string;
    remoteAddress?: string;
  }
): Promise<{ status: number; body: Record<string, unknown>; nextCalled: boolean }> {
  const stream = Readable.from(opts.body ? [Buffer.from(opts.body, 'utf8')] : []) as unknown as IncomingMessage;
  stream.method = opts.method;
  stream.url = opts.url;
  stream.headers = opts.headers ?? {};
  Object.defineProperty(stream, 'socket', {
    value: { remoteAddress: opts.remoteAddress ?? '127.0.0.1' },
  });

  let status = 200;
  let responseBody = '';
  const headers = new Map<string, string>();
  const res = {
    get statusCode() {
      return status;
    },
    set statusCode(code: number) {
      status = code;
    },
    setHeader(k: string, v: string) {
      headers.set(k.toLowerCase(), v);
    },
    end(chunk?: string | Buffer) {
      if (chunk) responseBody += chunk.toString();
    },
  } as unknown as ServerResponse;

  let nextCalled = false;
  await handler(stream, res, () => {
    nextCalled = true;
  });
  return {
    status,
    body: responseBody ? (JSON.parse(responseBody) as Record<string, unknown>) : {},
    nextCalled,
  };
}

describe('useProjectStore lane ID preservation & reopen save-folder isolation', () => {
  beforeEach(() => {
    useProjectStore.setState({
      workspaceDirPath: '/tmp/expA',
      sourceParentDir: '/tmp/expA',
      lastSavedFiles: ['/tmp/expA/project.bwz.zip'],
      linkedTiffPaths: { s1: '/tmp/expA/strips/1.tif' },
      localFsAvailable: false,
    });
  });

  it('preserves lane IDs, referenceLaneIds, and laneOverrides when relabeling via setLanesFromText', () => {
    const store = useProjectStore.getState();
    const targetKey = makeQuantTargetKey('strip_A', '800');
    useProjectStore.setState({
      lanes: [
        { id: 'lane_keep_0', label: 'Old0', isSpacer: false, color: '#000000', bold: false, italic: false },
        { id: 'lane_keep_1', label: 'Old1', isSpacer: false, color: '#000000', bold: false, italic: false },
      ],
      quantification: {
        ...createDefaultQuantificationSettings(),
        referenceLaneIds: ['lane_keep_0'],
        perTarget: {
          [targetKey]: {
            enabled: true,
            bandYPx: 4,
            bandHeightPx: 6,
            laneOverrides: { lane_keep_0: { yPx: 5, heightPx: 7 } },
          },
        },
      },
    });

    store.setLanesFromText('Vehicle\tTreatment');
    const after = useProjectStore.getState();
    expect(after.lanes.map((l) => l.id)).toEqual(['lane_keep_0', 'lane_keep_1']);
    expect(after.lanes.map((l) => l.label)).toEqual(['Vehicle', 'Treatment']);
    expect(after.quantification.referenceLaneIds).toEqual(['lane_keep_0']);
    expect(after.quantification.perTarget[targetKey].laneOverrides.lane_keep_0).toEqual({
      yPx: 5,
      heightPx: 7,
    });
  });

  it('keeps removed extra-band loadingControlTargetKey so user must pick a new loading control', () => {
    const extraKey = makeQuantBandTargetKey('strip_A', '800', 'extra_1');
    useProjectStore.setState({
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'loading_control',
        loadingControlTargetKey: extraKey,
        extraBands: [{ id: 'extra_1', baseTargetKey: makeQuantTargetKey('strip_A', '800'), name: 'HKP' }],
        perTarget: {
          [extraKey]: { enabled: true, bandYPx: 2, bandHeightPx: 5, laneOverrides: {} },
        },
      },
    });

    useProjectStore.getState().removeExtraQuantBand(extraKey);
    expect(useProjectStore.getState().quantification.loadingControlTargetKey).toBe(extraKey);
  });

  it('clears previous save folder when reopening without native path hint, and keeps own folder when hint is provided', async () => {
    const expBBytes = await exportProjectBundle(await makeBundleProject('ExpB'));
    const expBArrayBuffer = expBBytes.buffer.slice(
      expBBytes.byteOffset,
      expBBytes.byteOffset + expBBytes.byteLength
    ) as ArrayBuffer;
    const expBFile = new File([expBArrayBuffer], 'project.bwz.zip');
    if (typeof expBFile.arrayBuffer !== 'function') {
      Object.defineProperty(expBFile, 'arrayBuffer', {
        value: async () => expBArrayBuffer,
      });
    }

    // Open without native path hint -> must clear ExpA's save folder
    await useProjectStore.getState().importFiles([expBFile]);
    let state = useProjectStore.getState();
    expect(state.importError).toBeNull();
    expect(state.metadata.title).toBe('ExpB');
    expect(state.workspaceDirPath).toBeNull();
    expect(state.sourceParentDir).toBeNull();
    expect(state.lastSavedFiles).toEqual([]);
    expect(state.linkedTiffPaths).toEqual({});

    // Reopen with native path hint -> saves back to ExpB's own folder
    await useProjectStore.getState().importFiles([expBFile], {
      'project.bwz.zip': {
        fullPath: '/Users/scientist/ExpB/project.bwz.zip',
        parentDir: '/Users/scientist/ExpB',
      },
    });
    state = useProjectStore.getState();
    expect(state.workspaceDirPath).toBe('/Users/scientist/ExpB');
    expect(state.sourceParentDir).toBe('/Users/scientist/ExpB');
  });

  it('preserves antibody identity across 800 -> dual -> single, pairs 800+white distinctly, rejects missing explicit channel, and shifts groups on lane deletion (#03a, #12, #14, #15)', () => {
    const w = 16;
    const h = 16;
    const makeCh = (name: string) => ({
      channelName: name,
      width: w,
      height: h,
      data: new Float32Array(w * h).fill(10),
      min: 10,
      max: 10,
      p01: 10,
      p15: 10,
      p50: 10,
      p99: 10,
      p996: 10,
      p999: 10,
      bitDepth: 16,
      sampleFormat: 1,
      sha256: `sha_${name}`,
      originalFileName: `${name}.tif`,
      rawBytes: new Uint8Array(),
    });
    const blot700_800: BlotAsset = {
      id: 'b_78',
      name: 'Blot78',
      sourceFileName: 'b78.tif',
      isPreview: false,
      width: w,
      height: h,
      channels: { '700': makeCh('700'), '800': makeCh('800') },
      acquisition: {},
    };
    const blot800_white: BlotAsset = {
      id: 'b_8w',
      name: 'Blot8W',
      sourceFileName: 'b8w.tif',
      isPreview: false,
      width: w,
      height: h,
      channels: { '800': makeCh('800'), white: makeCh('white') },
      acquisition: {},
    };

    useProjectStore.setState({
      blots: [blot700_800, blot800_white],
      strips: [],
      importError: null,
    });

    // #03a: explicit missing channel rejected
    const badId = useProjectStore.getState().createStripFromBlot('b_8w', '700');
    expect(badId).toBe('');
    expect(useProjectStore.getState().importError).toMatch(/not found/i);

    // #12: 800 -> enter Target800 -> enable 700 (dual) -> 800 keeps Target800, 700 stays blank
    const sId = useProjectStore.getState().createStripFromBlot('b_78', '800', { name: 'Target800' });
    useProjectStore.getState().updateStripAntibody(sId, { target: 'Target800' }, false);
    useProjectStore.getState().setStripDisplayMode(sId, 'dual');
    let strip = useProjectStore.getState().strips.find((s) => s.id === sId)!;
    expect(strip.channelAntibodies?.['800']?.target).toBe('Target800');
    expect(strip.channelAntibodies?.['700']?.target).toBe('');
    expect(strip.antibody.target).toBe('');
    expect(strip.antibodySecondaryChannel?.target).toBe('Target800');

    // Toggle back to single 800 -> still Target800
    useProjectStore.getState().toggleStripDualChannel(sId, '700');
    strip = useProjectStore.getState().strips.find((s) => s.id === sId)!;
    expect(strip.displayMode).toBe('single');
    expect(strip.channel).toBe('800');
    expect(strip.antibody.target).toBe('Target800');

    // #14: dual mode on ['800', 'white'] chooses two DISTINCT channels
    const wId = useProjectStore.getState().createStripFromBlot('b_8w', '800', { displayMode: 'dual' });
    const wStrip = useProjectStore.getState().strips.find((s) => s.id === wId)!;
    expect(wStrip.dualChannels?.ch700Key).toBe('white');
    expect(wStrip.dualChannels?.ch800Key).toBe('800');
    expect(wStrip.dualChannels?.ch700Key).not.toBe(wStrip.dualChannels?.ch800Key);

    // #15: deleting lane A shifts group bracket [1, 2] (B, C) to [0, 1] (still B, C)
    useProjectStore.setState({
      lanes: [
        { id: 'la', label: 'A', isSpacer: false, color: '#000', bold: false, italic: false },
        { id: 'lb', label: 'B', isSpacer: false, color: '#000', bold: false, italic: false },
        { id: 'lc', label: 'C', isSpacer: false, color: '#000', bold: false, italic: false },
        { id: 'ld', label: 'D', isSpacer: false, color: '#000', bold: false, italic: false },
      ],
      groups: [
        { id: 'g1', label: 'BC', position: 'top', tier: 0, startLaneIdx: 1, endLaneIdx: 2, color: '#000', bold: false, showLine: true },
      ],
    });
    useProjectStore.getState().removeLane('la');
    const afterDelA = useProjectStore.getState();
    expect(afterDelA.groups[0].startLaneIdx).toBe(0);
    expect(afterDelA.groups[0].endLaneIdx).toBe(1);
    expect(afterDelA.lanes[afterDelA.groups[0].startLaneIdx].label).toBe('B');
    expect(afterDelA.lanes[afterDelA.groups[0].endLaneIdx].label).toBe('C');
  });
});

describe('local workspace bridge security middleware', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwz-sec-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces loopback, token, origin, content-type, approved write directories, traversal, and symlink checks', async () => {
    const allowedDir = path.join(tmpDir, 'approved');
    const otherDir = path.join(tmpDir, 'unapproved');
    fs.mkdirSync(allowedDir, { recursive: true });
    fs.mkdirSync(otherDir, { recursive: true });

    const bridge = createLocalWorkspaceMiddleware({
      platform: 'darwin',
      pickFolderRunner: async () => allowedDir,
    });

    const authHeaders = {
      host: 'localhost:5178',
      'content-type': 'application/json',
      [LOCAL_TOKEN_HEADER]: bridge.sessionToken,
    };

    // Missing token -> 403
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'GET',
          url: '/api/local/status',
          headers: { host: 'localhost:5178' },
        })
      ).status
    ).toBe(403);

    // Cross-origin request with valid token -> 403
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'GET',
          url: '/api/local/status',
          headers: { ...authHeaders, origin: 'https://evil.example' },
        })
      ).status
    ).toBe(403);

    // Cross-site Sec-Fetch-Site -> 403
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'GET',
          url: '/api/local/status',
          headers: { ...authHeaders, 'sec-fetch-site': 'cross-site' },
        })
      ).status
    ).toBe(403);

    // Non-loopback socket -> 403
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'GET',
          url: '/api/local/status',
          headers: authHeaders,
          remoteAddress: '192.168.1.50',
        })
      ).status
    ).toBe(403);

    // text/plain CSRF-style POST -> 415
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'POST',
          url: '/api/local/write-files',
          headers: {
            host: 'localhost:5178',
            'content-type': 'text/plain',
            [LOCAL_TOKEN_HEADER]: bridge.sessionToken,
          },
          body: JSON.stringify({ baseDir: allowedDir, files: [] }),
        })
      ).status
    ).toBe(415);

    // Write to unapproved folder BEFORE pick-folder -> 403
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'POST',
          url: '/api/local/write-files',
          headers: authHeaders,
          body: JSON.stringify({
            baseDir: otherDir,
            files: [{ relPath: 'x.txt', base64: Buffer.from('nope').toString('base64') }],
          }),
        })
      ).status
    ).toBe(403);

    // Authorize allowedDir via pick-folder
    const picked = await invokeMiddleware(bridge.handler, {
      method: 'POST',
      url: '/api/local/pick-folder',
      headers: authHeaders,
      body: '{}',
    });
    expect(picked.status).toBe(200);

    // Write inside approved folder succeeds
    const okWrite = await invokeMiddleware(bridge.handler, {
      method: 'POST',
      url: '/api/local/write-files',
      headers: authHeaders,
      body: JSON.stringify({
        baseDir: allowedDir,
        files: [{ relPath: 'exports/test.txt', base64: Buffer.from('hello').toString('base64') }],
      }),
    });
    expect(okWrite.status).toBe(200);
    expect(fs.readFileSync(path.join(allowedDir, 'exports/test.txt'), 'utf8')).toBe('hello');

    // Path traversal rejected -> 400
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'POST',
          url: '/api/local/write-files',
          headers: authHeaders,
          body: JSON.stringify({
            baseDir: allowedDir,
            files: [{ relPath: '../escape.txt', base64: Buffer.from('bad').toString('base64') }],
          }),
        })
      ).status
    ).toBe(400);

    // Symlink escape rejected -> 403
    const linkDir = path.join(allowedDir, 'link_out');
    fs.symlinkSync(otherDir, linkDir);
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'POST',
          url: '/api/local/write-files',
          headers: authHeaders,
          body: JSON.stringify({
            baseDir: allowedDir,
            files: [{ relPath: 'link_out/evil.txt', base64: Buffer.from('bad').toString('base64') }],
          }),
        })
      ).status
    ).toBe(403);
  });

  it('checks existing BlotWizard outputs via /api/local/check-dir and enforces approvedWriteDirs', async () => {
    const allowedDir = path.join(tmpDir, 'check_ok');
    const unapprovedDir = path.join(tmpDir, 'check_no');
    fs.mkdirSync(allowedDir, { recursive: true });
    fs.mkdirSync(unapprovedDir, { recursive: true });

    const bridge = createLocalWorkspaceMiddleware({
      platform: 'darwin',
      pickFolderRunner: async () => allowedDir,
    });
    const authHeaders = {
      host: 'localhost:5178',
      'content-type': 'application/json',
      [LOCAL_TOKEN_HEADER]: bridge.sessionToken,
    };

    // Unapproved dir -> 403
    expect(
      (
        await invokeMiddleware(bridge.handler, {
          method: 'POST',
          url: '/api/local/check-dir',
          headers: authHeaders,
          body: JSON.stringify({ baseDir: unapprovedDir }),
        })
      ).status
    ).toBe(403);

    // Authorize allowedDir
    await invokeMiddleware(bridge.handler, {
      method: 'POST',
      url: '/api/local/pick-folder',
      headers: authHeaders,
      body: '{}',
    });

    // Empty dir -> hasExistingOutputs: false
    const emptyRes = await invokeMiddleware(bridge.handler, {
      method: 'POST',
      url: '/api/local/check-dir',
      headers: authHeaders,
      body: JSON.stringify({ baseDir: allowedDir }),
    });
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.hasExistingOutputs).toBe(false);
    expect(emptyRes.body.existingFiles).toEqual([]);

    // Populate with project.bwz.zip, project.bwz.json, and non-empty exports/
    fs.writeFileSync(path.join(allowedDir, 'project.bwz.zip'), Buffer.from('zip'));
    fs.writeFileSync(
      path.join(allowedDir, 'project.bwz.json'),
      JSON.stringify({ metadata: { title: 'Old Experiment', notebookId: 'NB-100' } })
    );
    fs.mkdirSync(path.join(allowedDir, 'exports'));
    fs.writeFileSync(path.join(allowedDir, 'exports', 'fig.pdf'), Buffer.from('pdf'));

    const occupiedRes = await invokeMiddleware(bridge.handler, {
      method: 'POST',
      url: '/api/local/check-dir',
      headers: authHeaders,
      body: JSON.stringify({ baseDir: allowedDir }),
    });
    expect(occupiedRes.status).toBe(200);
    expect(occupiedRes.body.hasExistingOutputs).toBe(true);
    expect(occupiedRes.body.existingFiles).toContain('project.bwz.zip');
    expect(occupiedRes.body.existingFiles).toContain('project.bwz.json');
    expect(occupiedRes.body.existingFiles).toContain('exports/');
    expect(occupiedRes.body.existingTitle).toBe('Old Experiment');
    expect(occupiedRes.body.existingNotebookId).toBe('NB-100');
  });

  it('prompts before overwriting existing workspace files and proceeds when user confirms OK', async () => {
    const inspectSpy = vi.spyOn(workspaceFs, 'inspectWorkspaceDir').mockResolvedValue({
      hasExistingOutputs: true,
      existingFiles: ['project.bwz.zip', 'audit_trail.json', 'strips/'],
      existingTitle: 'Exp A',
      existingNotebookId: 'NB-001',
    });
    const saveSpy = vi.spyOn(workspaceSaver, 'saveWorkspaceFolder').mockResolvedValue({
      mode: 'local',
      baseDir: '/tmp/shared_out',
      written: ['/tmp/shared_out/project.bwz.zip'],
      linkedTiffPaths: {},
    });

    try {
      const dummyStrip: BlotStrip = {
        id: 's1',
        name: 'Target',
        blotId: 'b1',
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
        crop: { x: 0, y: 0, width: 10, height: 10 },
        mwMarkers: [],
        visibleInFigure: true,
        xOffsetPt: 0,
        antibody: createDefaultAntibody('Target'),
      };
      useProjectStore.setState({
        strips: [dummyStrip],
        workspaceDirPath: '/tmp/shared_out',
        pendingOverwriteConfirm: null,
        metadata: { ...createDefaultMetadata(), title: 'Exp B', notebookId: 'NB-002' },
      });

      // First save pauses and populates pendingOverwriteConfirm
      await useProjectStore.getState().saveAllToWorkspace();
      expect(saveSpy).not.toHaveBeenCalled();
      const pending = useProjectStore.getState().pendingOverwriteConfirm;
      expect(pending).not.toBeNull();
      expect(pending?.isDifferentProject).toBe(true);
      expect(pending?.existingFiles).toEqual(['project.bwz.zip', 'audit_trail.json', 'strips/']);

      // Cancel clears the modal without saving
      useProjectStore.getState().cancelWorkspaceOverwrite();
      expect(useProjectStore.getState().pendingOverwriteConfirm).toBeNull();
      expect(saveSpy).not.toHaveBeenCalled();

      // Trigger again and confirm OK -> proceeds to overwrite
      await useProjectStore.getState().saveAllToWorkspace();
      await useProjectStore.getState().confirmWorkspaceOverwrite();
      expect(useProjectStore.getState().pendingOverwriteConfirm).toBeNull();
      expect(saveSpy).toHaveBeenCalledTimes(1);
      expect(saveSpy.mock.calls[0][0]).toBe('/tmp/shared_out');
    } finally {
      inspectSpy.mockRestore();
      saveSpy.mockRestore();
    }
  });

  it('gates exports when alignment changes the visible crop until reviewed or disabled (P0 #1)', async () => {
    const w = 80;
    const h = 40;
    const ch = {
      channelName: '800',
      width: w,
      height: h,
      data: new Float32Array(w * h).fill(20),
      min: 20,
      max: 20,
      p01: 20,
      p15: 20,
      p50: 20,
      p99: 20,
      p996: 20,
      p999: 20,
      bitDepth: 16,
      sampleFormat: 1,
      sha256: 'sha_rev',
      originalFileName: 'r.tif',
      rawBytes: new Uint8Array(),
    };
    const blot: BlotAsset = {
      id: 'b_rev',
      name: 'BRev',
      sourceFileName: 'r.tif',
      isPreview: false,
      width: w,
      height: h,
      channels: { '800': ch },
      acquisition: {},
    };
    const lanes = [
      { id: 'la', label: 'A', isSpacer: false, color: '#000', bold: false, italic: false },
      { id: 'lb', label: 'B', isSpacer: false, color: '#000', bold: false, italic: false },
    ];
    const mkStrip = (id: string, c0: number, c1: number): BlotStrip => ({
      id,
      name: id,
      blotId: blot.id,
      channel: '800',
      displayMode: 'single',
      dualColorScheme: 'red-green',
      dualInvertBg: false,
      showReferenceOverlay: false,
      referenceOpacity: 0.45,
      referenceColor: 'red',
      levels: { min: 0, max: 100, gamma: 1, invert: true, colormap: 'grayscale' },
      rotationDeg: 0,
      flipH: false,
      flipV: false,
      crop: { x: 10, y: 10, width: 60, height: 20 },
      mwMarkers: [],
      laneMarks: [
        { laneId: 'la', centerXPx: c0, widthPx: 10 },
        { laneId: 'lb', centerXPx: c1, widthPx: 10 },
      ],
      visibleInFigure: true,
      xOffsetPt: 0,
      antibody: createDefaultAntibody(id),
    });

    useProjectStore.setState({
      blots: [blot],
      strips: [mkStrip('s1', 25, 55), mkStrip('s2', 15, 25)],
      lanes,
      figureSettings: { ...createDefaultFigureSettings(), stripWidthPt: 120, alignStripsToLanes: true },
      reviewedAlignmentCropSignature: null,
      pendingAlignmentReview: null,
    });

    const exported = vi.fn();
    await useProjectStore.getState().runWithAlignmentReview('PDF export', exported);
    expect(exported).not.toHaveBeenCalled();
    expect(useProjectStore.getState().pendingAlignmentReview?.items).toHaveLength(1);
    expect(useProjectStore.getState().pendingAlignmentReview?.items[0].excludesRequested).toBe(true);

    // Approve -> proceeds
    await useProjectStore.getState().approveAlignmentReview();
    expect(exported).toHaveBeenCalledTimes(1);
    expect(useProjectStore.getState().pendingAlignmentReview).toBeNull();

    // Reset review & disable alignment -> proceeds immediately without popup
    useProjectStore.setState({ reviewedAlignmentCropSignature: null });
    await useProjectStore.getState().runWithAlignmentReview('PDF export', exported);
    expect(useProjectStore.getState().pendingAlignmentReview).not.toBeNull();
    useProjectStore.getState().disableAlignmentFromReview();
    expect(useProjectStore.getState().figureSettings.alignStripsToLanes).toBe(false);
    await useProjectStore.getState().runWithAlignmentReview('PDF export', exported);
    expect(exported).toHaveBeenCalledTimes(2);
  });
});
