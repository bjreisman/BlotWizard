import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BlotWizardMcpServer } from '../../agent/mcpServer';
import { buildSyntheticLicorZip } from '../../lib/__tests__/syntheticLicorFixture';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwz-mcp-cli-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('BlotWizardMcpServer', () => {
  it('runs a complete interactive agent session with inline PNG inspection & verification', async () => {
    const tmp = makeTmpDir();
    const zipPath = path.join(tmp, 'scan.zip');
    fs.writeFileSync(zipPath, await buildSyntheticLicorZip());

    const server = new BlotWizardMcpServer();

    const init = await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05' },
    });
    expect((init?.result as any).serverInfo.name).toBe('blotwizard');

    const toolsList = await server.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });
    const toolNames = ((toolsList?.result as any).tools as { name: string }[]).map((t) => t.name);
    expect(toolNames).toContain('blot_open_or_create');
    expect(toolNames).toContain('blot_inspect_scan');
    expect(toolNames).toContain('blot_export_workspace');

    const opened = await server.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'blot_open_or_create',
        arguments: { sessionId: 's1', inputPaths: [zipPath] },
      },
    });
    expect((opened?.result as any).isError).toBe(false);

    const inspected = await server.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'blot_inspect_scan',
        arguments: {
          sessionId: 's1',
          blotRef: 0,
          channel: '800',
          showLadderOverlay: true,
          showLadderPeaks: true,
        },
      },
    });
    const inspContent = (inspected?.result as any).content as any[];
    const inspImg = inspContent.find((c) => c.type === 'image');
    expect(inspImg).toBeDefined();
    expect(inspImg.mimeType).toBe('image/png');
    expect(Buffer.from(inspImg.data, 'base64')[0]).toBe(137);

    const ladderRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'blot_detect_ladder_peaks',
        arguments: { sessionId: 's1', blotRef: 0, channel: '700' },
      },
    });
    const ladderJson = JSON.parse((ladderRes?.result as any).content[0].text);
    expect(ladderJson.peaks.length).toBeGreaterThan(0);

    // Non-linear gamma is blocked by default
    const badStrip = await server.handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'blot_upsert_strip',
        arguments: {
          sessionId: 's1',
          blotRef: 0,
          channel: '800',
          name: 'Bad',
          crop: { x: 20, y: 18, width: 120, height: 30 },
          levels: { gamma: 2.0 },
        },
      },
    });
    expect((badStrip?.result as any).isError).toBe(true);

    // Valid linear strip returns verification PNG
    const added = await server.handleRequest({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'blot_upsert_strip',
        arguments: {
          sessionId: 's1',
          blotRef: 0,
          channel: '800',
          name: 'pAMPK',
          crop: { x: 20, y: 18, width: 120, height: 30 },
          autoLevelsRoi: true,
        },
      },
    });
    const addedContent = (added?.result as any).content as any[];
    const stripId = JSON.parse(addedContent[0].text).strip.id as string;
    expect(addedContent.some((c) => c.type === 'image' && c.mimeType === 'image/png')).toBe(true);

    // Place and snap MW markers
    const mwRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'blot_place_mw_markers',
        arguments: {
          sessionId: 's1',
          stripId,
          markers: [{ kDa: 75, yPx: ladderJson.peaks[0].yPx + 2 }],
          snapToPeaks: true,
          ladderXRange: ladderJson.ladderXRange,
        },
      },
    });
    expect((mwRes?.result as any).isError).toBe(false);

    // Configure lanes
    const lanesRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'blot_configure_lanes_and_annotations',
        arguments: {
          sessionId: 's1',
          lanes: [{ label: 'Ctrl' }, { label: 'Drug A' }, { label: 'Drug B' }],
        },
      },
    });
    expect((lanesRes?.result as any).isError).toBe(false);

    // Quantify returns inline ROI verification PNGs by default
    const qRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'blot_quantify',
        arguments: { sessionId: 's1', autoFitBands: true },
      },
    });
    expect((qRes?.result as any).isError).toBe(false);
    expect(
      ((qRes?.result as any).content as any[]).some(
        (c) => c.type === 'image' && c.mimeType === 'image/png'
      )
    ).toBe(true);

    // Preview composed figure
    const prevRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'blot_preview_figure',
        arguments: { sessionId: 's1', dpi: 120, includeBlotOverviews: true },
      },
    });
    const prevImages = ((prevRes?.result as any).content as any[]).filter((c) => c.type === 'image');
    expect(prevImages.length).toBeGreaterThanOrEqual(2);

    // Export full workspace
    const outDir = path.join(tmp, 'mcp_export');
    const expRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'blot_export_workspace',
        arguments: { sessionId: 's1', outDir },
      },
    });
    const expJson = JSON.parse((expRes?.result as any).content[0].text);
    expect(expJson.ok).toBe(true);
    expect(fs.existsSync(expJson.bundlePath)).toBe(true);
    expect(fs.existsSync(expJson.pdfPath)).toBe(true);
    expect(fs.existsSync(expJson.previewPath)).toBe(true);
  });
});

describe('Bundled CLI (dist-agent/blotwizard.mjs)', () => {
  const cliPath = path.resolve(process.cwd(), 'dist-agent/blotwizard.mjs');

  it.skipIf(!fs.existsSync(cliPath))(
    'runs inspect -> init -> strip add -> lanes set -> preview -> export',
    async () => {
      const tmp = makeTmpDir();
      const zipPath = path.join(tmp, 'scan.zip');
      fs.writeFileSync(zipPath, await buildSyntheticLicorZip());

      const run = (args: string[]) =>
        JSON.parse(execFileSync('node', [cliPath, ...args], { encoding: 'utf8' }));

      const insp = run(['inspect', zipPath, '--out', path.join(tmp, 'inspect')]);
      expect(insp.ok).toBe(true);
      expect(insp.blots[0].images.length).toBeGreaterThan(0);

      const bundlePath = path.join(tmp, 'project.bwz.zip');
      const init = run([
        'init',
        '--out',
        bundlePath,
        '--input',
        zipPath,
        '--title',
        'CLI Test',
        '--notebook-id',
        'NB-CLI',
      ]);
      expect(init.ok).toBe(true);

      const added = run([
        'strip',
        'add',
        bundlePath,
        '--blot',
        '0',
        '--channel',
        '800',
        '--name',
        'pAMPK',
        '--crop',
        '20,18,120,30',
        '--auto-levels',
      ]);
      expect(added.ok).toBe(true);
      expect(added.levelsQuality.linearCompliant).toBe(true);

      const lanes = run(['lanes', 'set', bundlePath, '--labels', 'Ctrl,DrugA,DrugB']);
      expect(lanes.ok).toBe(true);

      const quant = run(['quantify', bundlePath, '--auto-fit']);
      expect(quant.ok).toBe(true);

      const qPrev = run(['preview', bundlePath, '--out', path.join(tmp, 'qprev'), '--kind', 'quant']);
      expect(qPrev.ok).toBe(true);
      expect(qPrev.written.some((w: any) => w.kind === 'quant')).toBe(true);

      const prev = run(['preview', bundlePath, '--out', path.join(tmp, 'prev'), '--kind', 'all']);
      expect(prev.ok).toBe(true);
      expect(prev.written.length).toBeGreaterThanOrEqual(2);

      const outDir = path.join(tmp, 'out');
      const exp = run(['export', bundlePath, '--out', outDir]);
      expect(exp.ok).toBe(true);
      expect(fs.existsSync(exp.bundlePath)).toBe(true);
      expect(fs.existsSync(exp.pdfPath)).toBe(true);
      expect(fs.existsSync(exp.svgPath)).toBe(true);
    }
  );
});
