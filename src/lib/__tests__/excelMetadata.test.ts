import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  type ProjectData,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  createDefaultQuantificationSettings,
  makeQuantTargetKey,
} from '../../types/project';
import {
  applyImportedExcelToProject,
  exportAuditExcelBytes,
  formatRowStyleTokens,
  generateExcelTemplateBytes,
  importExcelMetadataBytes,
} from '../excelMetadata';
import { computeFigureLayout } from '../figureLayout';
import { createAnnotationRow } from '../laneAnnotations';

describe('Excel metadata template, import, and audit workbook', () => {
  it('generates a clean blank template with Experiment, Lanes, Strips_Antibodies, and editable Lane_Table sheets', () => {
    const bytes = generateExcelTemplateBytes();
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Experiment', 'Lanes', 'Strips_Antibodies', 'Lane_Table']);

    const expRows = XLSX.utils.sheet_to_json<{ Field: string; Value: string }>(wb.Sheets['Experiment']);
    expect(expRows.length).toBeGreaterThanOrEqual(10);
    // Ensure nothing is pre-filled with fake defaults
    expect(expRows.every((r) => String(r.Value ?? '').trim() === '')).toBe(true);

    // Untouched Lane_Table includes starter Dock/Type rows + # Guide comment, with zero pre-filled cells
    const ltRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Lane_Table'], { defval: '' });
    expect(ltRows.some((r) => String(r.Dock ?? '').startsWith('# Guide'))).toBe(true);

    // Re-importing the untouched blank template produces null lanes and null annotationRows
    const reimported = importExcelMetadataBytes(bytes);
    expect(reimported.lanes).toBeNull();
    expect(reimported.annotationRows).toBeNull();
  });

  it('imports Experiment metadata, tidy Lanes, and auto-derives contiguous group brackets', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Field', 'Value'],
        ['title', 'Kinase Screen'],
        ['notebook_id', 'NB-102'],
        ['date', '2026-10-20'],
        ['lysis_buffer', 'RIPA'],
      ]),
      'Experiment'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Lane_Index', 'Sample_Label', 'Is_Spacer', 'Top_Group', 'Bottom_Group', 'Color', 'Bold', 'Italic'],
        [1, 'Veh', 'FALSE', 'Ctrl', 'LineA', '#000000', 'FALSE', 'FALSE'],
        [2, 'Drug1', 'FALSE', 'Treated', 'LineA', '#dc2626', 'TRUE', 'FALSE'],
        [3, 'Drug2', 'FALSE', 'Treated', 'LineA', '#000000', 'FALSE', 'TRUE'],
        [4, '', 'TRUE', '', '', '#000000', 'FALSE', 'FALSE'],
        [5, 'Veh', 'FALSE', 'Ctrl', 'LineB', '#000000', 'FALSE', 'FALSE'],
      ]),
      'Lanes'
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Strip_Order', 'Channel', 'Protein_Target', 'Primary_Vendor', 'Primary_Catalog', 'Primary_Dilution'],
        [1, '800', 'TargetA', 'CST', '#1234', '1:1000'],
      ]),
      'Strips_Antibodies'
    );

    const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);
    const parsed = importExcelMetadataBytes(bytes);

    expect(parsed.experiment.title).toBe('Kinase Screen');
    expect(parsed.experiment.notebookId).toBe('NB-102');
    expect(parsed.experiment.lysisBuffer).toBe('RIPA');

    expect(parsed.lanes).toHaveLength(5);
    expect(parsed.lanes![1].bold).toBe(true);
    expect(parsed.lanes![1].color).toBe('#dc2626');
    expect(parsed.lanes![2].italic).toBe(true);
    expect(parsed.lanes![3].isSpacer).toBe(true);

    expect(parsed.groups).toHaveLength(5);
    const topTreated = parsed.groups!.find((g) => g.position === 'top' && g.label === 'Treated')!;
    expect(topTreated.startLaneIdx).toBe(1);
    expect(topTreated.endLaneIdx).toBe(2);
    const botA = parsed.groups!.find((g) => g.position === 'bottom' && g.label === 'LineA')!;
    expect(botA.startLaneIdx).toBe(0);
    expect(botA.endLaneIdx).toBe(2);

    expect(parsed.strips).toHaveLength(1);
    expect(parsed.strips[0].proteinTarget).toBe('TargetA');
    expect(parsed.strips[0].antibody.primaryCatalog).toBe('#1234');
  });

  it('exports a 4-sheet Audit Workbook including linked TIFF path', () => {
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [],
      strips: [
        {
          id: 's1',
          name: 'Demo',
          blotId: 'b1',
          channel: '800',
          displayMode: 'dual',
          dualColorScheme: 'red-green',
          dualInvertBg: false,
          dualChannels: {
            ch700Key: '700',
            ch800Key: '800',
            show700: true,
            show800: true,
            levels700: { min: 10, max: 100, gamma: 1, invert: false, colormap: 'red' },
            levels800: { min: 1, max: 5, gamma: 1, invert: false, colormap: 'green' },
          },
          showReferenceOverlay: false,
          referenceOpacity: 0.45,
          referenceColor: 'red',
          levels: { min: 1, max: 5, gamma: 1, invert: true, colormap: 'grayscale' },
          rotationDeg: 0,
          flipH: false,
          flipV: false,
          crop: { x: 0, y: 0, width: 100, height: 40 },
          mwMarkers: [{ id: 'm1', kDa: 50, yPx: 20, visible: true }],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: { ...createDefaultAntibody('Actin'), primaryVendor: 'CST' },
          antibodySecondaryChannel: { ...createDefaultAntibody('Target'), primaryVendor: 'SCBT' },
        },
      ],
      lanes: [],
      groups: [],
      figureSettings: createDefaultFigureSettings(),
      metadata: { ...createDefaultMetadata(), notebookId: 'NB-777' },
    };

    const bytes = exportAuditExcelBytes(project, { s1: '/tmp/out/strips/01_Demo_full.tif' });
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Experiment', 'Lanes', 'Strips_Antibodies', 'Lane_Table', 'Audit_Trail']);

    const auditRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Audit_Trail']);
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0].Display_Mode).toBe('dual');
    expect(auditRows[0].Linear_Compliant).toBe('YES');
    expect(auditRows[0].Linked_TIFF_Path).toBe('/tmp/out/strips/01_Demo_full.tif');
  });

  it('parses prefilled compact Lane_Table alone (auto-detecting types, Style tags, and synthesizing lanes)', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Dock', 'Type', 'Row_Label', 'Style', 'Lane_1', 'Lane_2', 'Lane_3', 'Lane_4', 'Lane_5', 'Lane_6', 'Lane_7', 'Lane_8'],
        ['top', '', 'Cell Line', 'bracket, bold', 'HeLa', 'HeLa', 'HeLa', 'HeLa', 'HEK293', 'HEK293', 'HEK293', 'HEK293'],
        ['top', '', 'Drug A', 'dots', '-', '+', '-', '+', '-', '+', '-', '+'],
        ['top', 'wedge', 'Dose', 'desc, outline, height=11', '', 'D', 'D', 'D', '', 'D', 'D', 'D'],
        ['bottom', 'text', 'Fraction', 'angle=-45, right', 'WCE', 'Cyt', 'Nuc', 'Mem', 'WCE', 'Cyt', 'Nuc', 'Mem'],
        [],
        ['# Guide: comment row must be ignored'],
      ]),
      'Lane_Table'
    );

    const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);
    const parsed = importExcelMetadataBytes(bytes);

    expect(parsed.lanes).toHaveLength(8);
    expect(parsed.annotationRows).toHaveLength(4);

    const [cell, drug, wedge, frac] = parsed.annotationRows!;
    expect(cell.type).toBe('group');
    expect(cell.dock).toBe('top');
    expect(cell.lineStyle).toBe('bracket');
    expect(cell.bold).toBe(true);

    expect(drug.type).toBe('binary');
    expect(drug.binaryStyle).toBe('dots');
    expect(drug.cells).toEqual(['-', '+', '-', '+', '-', '+', '-', '+']);

    expect(wedge.type).toBe('wedge');
    expect(wedge.wedgeDirection).toBe('desc');
    expect(wedge.wedgeFill).toBe('outline');
    expect(wedge.wedgeHeightPt).toBe(11);

    expect(frac.type).toBe('text');
    expect(frac.dock).toBe('bottom');
    expect(frac.angleDeg).toBe(-45);
    expect(frac.rowLabelSide).toBe('right');
  });

  it('losslessly round-trips all LaneAnnotationRow properties via compact Style tokens', () => {
    const rows = [
      createAnnotationRow('group', 4, 'top', {
        rowLabel: 'Cell Line',
        cells: ['HeLa', 'HeLa', 'HEK', 'HEK'],
        lineStyle: 'bracket',
        bold: false,
        italic: true,
        respectParentSpans: false,
        rowLabelSide: 'right',
        fontSizePt: 11,
        color: '#dc2626',
        visible: false,
      }),
      createAnnotationRow('binary', 4, 'top', {
        rowLabel: 'Stimulus',
        cells: ['-', '+', '-', '+'],
        binaryStyle: 'dots',
        bold: true,
      }),
      createAnnotationRow('wedge', 4, 'top', {
        rowLabel: 'Dose',
        cells: ['', 'A', 'A', 'A'],
        wedgeDirection: 'desc',
        wedgeFill: 'outline',
        wedgeHeightPt: 12,
        respectParentSpans: false,
      }),
      createAnnotationRow('text', 4, 'bottom', {
        rowLabel: 'Time',
        cells: ['0', '1', '4', '24'],
        angleDeg: -45,
        italic: true,
        rowLabelSide: 'left',
      }),
      createAnnotationRow('divider', 4, 'bottom'),
    ];

    expect(formatRowStyleTokens(rows[0])).toContain('bracket');
    expect(formatRowStyleTokens(rows[0])).toContain('regular');
    expect(formatRowStyleTokens(rows[0])).toContain('hidden');

    const project: ProjectData = {
      schemaVersion: 1,
      blots: [],
      strips: [],
      lanes: Array.from({ length: 4 }, (_, i) => ({
        id: `l${i + 1}`,
        label: `L${i + 1}`,
        isSpacer: false,
        color: '#000000',
        bold: false,
        italic: false,
      })),
      groups: [],
      annotationRows: rows,
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
    };

    const bytes = generateExcelTemplateBytes(project);
    const re = importExcelMetadataBytes(bytes);
    expect(re.annotationRows).toHaveLength(5);

    const [r0, r1, r2, r3, r4] = re.annotationRows!;
    expect(r0.lineStyle).toBe('bracket');
    expect(r0.bold).toBe(false);
    expect(r0.italic).toBe(true);
    expect(r0.respectParentSpans).toBe(false);
    expect(r0.rowLabelSide).toBe('right');
    expect(r0.fontSizePt).toBe(11);
    expect(r0.color).toBe('#dc2626');
    expect(r0.visible).toBe(false);

    expect(r1.binaryStyle).toBe('dots');
    expect(r1.bold).toBe(true);

    expect(r2.wedgeDirection).toBe('desc');
    expect(r2.wedgeFill).toBe('outline');
    expect(r2.wedgeHeightPt).toBe(12);
    expect(r2.respectParentSpans).toBe(false);

    expect(r3.dock).toBe('bottom');
    expect(r3.angleDeg).toBe(-45);
    expect(r3.italic).toBe(true);
    expect(r3.rowLabelSide).toBe('left');

    expect(r4.type).toBe('divider');
    expect(r4.dock).toBe('bottom');
  });

  it('remains backward-compatible with legacy 14-column Lane_Table format', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        [
          'Dock', 'Type', 'Row_Label', 'Row_Label_Side', 'Line_Style', 'Binary_Style',
          'Wedge_Direction', 'Wedge_Fill', 'Angle_Deg', 'Respect_Parent', 'Bold',
          'Italic', 'Color', 'Visible', 'Lane_1', 'Lane_2', 'Lane_3', 'Lane_4',
        ],
        [
          'top', 'group', 'Line', 'left', 'bracket', '', '', '', '', 'FALSE', 'TRUE',
          'FALSE', '#2563eb', 'TRUE', 'A', 'A', 'B', 'B',
        ],
      ]),
      'Lane_Table'
    );
    const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);
    const parsed = importExcelMetadataBytes(bytes);
    expect(parsed.annotationRows).toHaveLength(1);
    expect(parsed.annotationRows![0].lineStyle).toBe('bracket');
    expect(parsed.annotationRows![0].respectParentSpans).toBe(false);
    expect(parsed.annotationRows![0].color).toBe('#2563eb');
    expect(parsed.annotationRows![0].bold).toBe(true);
  });

  it('auto-parses custom vertical columns on the Lanes sheet into annotationRows', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Lane_Index', 'Sample_Label', 'Is_Spacer', 'Top_Group', 'Bottom_Group', 'Color', 'Bold', 'Italic', 'Cell_Line', 'Drug_A', 'Bottom:Fraction'],
        [1, 'S1', 'FALSE', '', '', '#000000', 'FALSE', 'FALSE', 'HeLa', '-', 'Cyt'],
        [2, 'S2', 'FALSE', '', '', '#000000', 'FALSE', 'FALSE', 'HeLa', '+', 'Cyt'],
        [3, 'S3', 'FALSE', '', '', '#000000', 'FALSE', 'FALSE', 'HEK', '-', 'Nuc'],
        [4, 'S4', 'FALSE', '', '', '#000000', 'FALSE', 'FALSE', 'HEK', '+', 'Nuc'],
      ]),
      'Lanes'
    );
    const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer);
    const parsed = importExcelMetadataBytes(bytes);
    expect(parsed.lanes).toHaveLength(4);
    expect(parsed.annotationRows).toHaveLength(3);
    expect(parsed.annotationRows!.map((r) => [r.dock, r.type, r.rowLabel])).toEqual([
      ['top', 'group', 'Cell Line'],
      ['top', 'binary', 'Drug A'],
      ['bottom', 'group', 'Fraction'],
    ]);
  });

  it('preserves distinct catalogs for duplicate-named strips, rejects ambiguous legacy rows, and preserves live quantBinding (P0 #2)', () => {
    const chData = new Float32Array(20 * 20).fill(50);
    const makeCh = (name: string) => ({
      channelName: name,
      width: 20,
      height: 20,
      data: chData,
      min: 50,
      max: 50,
      p01: 50,
      p15: 50,
      p50: 50,
      p99: 50,
      p996: 50,
      p999: 50,
      bitDepth: 16,
      sampleFormat: 1,
      sha256: `sha_${name}`,
      originalFileName: `${name}.tif`,
      rawBytes: new Uint8Array(),
    });
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [
        {
          id: 'b1',
          name: 'Blot1',
          sourceFileName: 'b1.tif',
          isPreview: false,
          width: 20,
          height: 20,
          channels: { '700': makeCh('700'), '800': makeCh('800') },
          acquisition: {},
        },
      ],
      strips: [
        {
          id: 'strip_800',
          name: 'Target',
          blotId: 'b1',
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
          crop: { x: 0, y: 0, width: 20, height: 20 },
          mwMarkers: [],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: { ...createDefaultAntibody('Target'), primaryCatalog: 'CAT800' },
          channelAntibodies: { '800': { ...createDefaultAntibody('Target'), primaryCatalog: 'CAT800' } },
        },
        {
          id: 'strip_700',
          name: 'Target',
          blotId: 'b1',
          channel: '700',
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
          crop: { x: 0, y: 0, width: 20, height: 20 },
          mwMarkers: [],
          visibleInFigure: true,
          xOffsetPt: 0,
          antibody: { ...createDefaultAntibody('Target'), primaryCatalog: 'CAT700' },
          channelAntibodies: { '700': { ...createDefaultAntibody('Target'), primaryCatalog: 'CAT700' } },
        },
      ],
      lanes: [
        { id: 'l1', label: 'A', isSpacer: false, color: '#000', bold: false, italic: false },
        { id: 'l2', label: 'B', isSpacer: false, color: '#000', bold: false, italic: false },
      ],
      groups: [],
      annotationRows: [
        createAnnotationRow('text', 2, 'bottom', {
          id: 'ar_bound',
          rowLabel: 'Fold',
          cells: ['9.91', '8.81'],
          quantBinding: {
            targetKey: makeQuantTargetKey('strip_800', '800'),
            metric: 'foldChange',
            decimals: 2,
          },
        }),
      ],
      figureSettings: createDefaultFigureSettings(),
      metadata: createDefaultMetadata(),
      quantification: {
        ...createDefaultQuantificationSettings(),
        normalizationMode: 'loading_control',
        loadingControlTargetKey: makeQuantTargetKey('missing_ctrl', '700'),
      },
    };

    // Export audit workbook -> reimport unchanged -> CAT800 & CAT700 stay distinct, bound row stays '—'
    const xlsxBytes = exportAuditExcelBytes(project);
    const parsed = importExcelMetadataBytes(xlsxBytes);
    const applied = applyImportedExcelToProject(project, parsed);
    expect(applied.strips[0].channelAntibodies?.['800'].primaryCatalog).toBe('CAT800');
    expect(applied.strips[1].channelAntibodies?.['700'].primaryCatalog).toBe('CAT700');
    expect(applied.annotationRows[0].quantBinding?.targetKey).toBe(
      makeQuantTargetKey('strip_800', '800')
    );

    const layout = computeFigureLayout(
      project.blots,
      applied.strips,
      applied.lanes,
      applied.groups,
      project.figureSettings,
      applied.annotationRows,
      applied.quantification
    );
    const boundTexts = layout.placedAnnotations
      .filter((p) => p.kind === 'text' && p.rowId === 'ar_bound' && p.id !== 'ar_bound_hdr')
      .map((p) => (p.kind === 'text' ? p.text : ''));
    expect(boundTexts).toEqual(['—', '—']);
    expect(boundTexts).not.toContain('9.91');
    expect(boundTexts).not.toContain('8.81');

    // Ambiguous legacy workbook (no Strip_ID, no Channel, duplicate name 'Target') MUST reject
    const legWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      legWb,
      XLSX.utils.aoa_to_sheet([
        ['Protein_Target', 'Primary_Catalog'],
        ['Target', 'WRONG'],
      ]),
      'Strips_Antibodies'
    );
    const legParsed = importExcelMetadataBytes(
      new Uint8Array(XLSX.write(legWb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer)
    );
    expect(() => applyImportedExcelToProject(project, legParsed)).toThrow(/ambiguous/i);
  });
});
