import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import {
  type ProjectData,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
} from '../../types/project';
import {
  exportAuditExcelBytes,
  generateExcelTemplateBytes,
  importExcelMetadataBytes,
} from '../excelMetadata';

describe('Plater-style Excel metadata template, import, and audit workbook', () => {
  it('generates a clean blank template with Experiment, Lanes, and Strips_Antibodies sheets', () => {
    const bytes = generateExcelTemplateBytes();
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Experiment', 'Lanes', 'Strips_Antibodies']);

    const expRows = XLSX.utils.sheet_to_json<{ Field: string; Value: string }>(wb.Sheets['Experiment']);
    expect(expRows.length).toBeGreaterThanOrEqual(10);
    // Ensure nothing is pre-filled with fake defaults
    expect(expRows.every((r) => String(r.Value ?? '').trim() === '')).toBe(true);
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
    expect(wb.SheetNames).toEqual(['Experiment', 'Lanes', 'Strips_Antibodies', 'Audit_Trail']);

    const auditRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Audit_Trail']);
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0].Display_Mode).toBe('dual');
    expect(auditRows[0].Linear_Compliant).toBe('YES');
    expect(auditRows[0].Linked_TIFF_Path).toBe('/tmp/out/strips/01_Demo_full.tif');
  });
});
