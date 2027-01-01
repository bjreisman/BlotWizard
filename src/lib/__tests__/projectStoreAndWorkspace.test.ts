import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalWorkspaceMiddleware, LOCAL_TOKEN_HEADER } from '../../../vite-plugin-local-workspace';
import { useProjectStore } from '../../store/useProjectStore';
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
import { encodeTiffFromRgba } from '../tiffEncoder';

function makeBundleProject(title: string): ProjectData {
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
    sha256: `sha_${title}`,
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
    const expBBytes = await exportProjectBundle(makeBundleProject('ExpB'));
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
});
