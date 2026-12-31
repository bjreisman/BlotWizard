import * as XLSX from 'xlsx';
import {
  type AntibodyRecord,
  type ExperimentMetadata,
  type GroupBracket,
  type LaneItem,
  type ProjectData,
  formatStripChannelLabel,
  isStripLinear,
  makeId,
} from '../types/project';
import {
  QUANT_EXPORT_HEADERS,
  buildQuantificationExportRows,
  computeProjectQuantification,
} from './quantification';

export interface ImportedExcelMetadata {
  experiment: Partial<ExperimentMetadata>;
  lanes: LaneItem[] | null;
  groups: GroupBracket[] | null;
  strips: {
    stripOrder?: number;
    proteinTarget: string;
    channel?: string;
    antibody: Partial<AntibodyRecord>;
  }[];
}

const EXP_FIELD_MAP: { key: keyof ExperimentMetadata; label: string; hint: string }[] = [
  { key: 'title', label: 'title', hint: 'Experiment / figure title' },
  { key: 'notebookId', label: 'notebook_id', hint: 'e.g. NB-042' },
  { key: 'date', label: 'date', hint: 'YYYY-MM-DD' },
  { key: 'researcher', label: 'researcher', hint: 'Researcher name or initials' },
  { key: 'cellLines', label: 'cell_lines', hint: 'e.g. MOLM-14, MV-411' },
  { key: 'treatment', label: 'treatment', hint: 'Drug / perturbation' },
  { key: 'timepoint', label: 'timepoint', hint: 'e.g. 30 min, 24 h' },
  { key: 'lysisBuffer', label: 'lysis_buffer', hint: 'e.g. RIPA + protease/phosphatase inhibitors' },
  { key: 'proteinLoadUg', label: 'protein_load_ug', hint: 'Protein loaded per lane (ug)' },
  { key: 'gelType', label: 'gel_type', hint: 'e.g. 4-12% Bis-Tris' },
  { key: 'membrane', label: 'membrane', hint: 'e.g. Nitrocellulose 0.2 um' },
  { key: 'blockingBuffer', label: 'blocking_buffer', hint: 'e.g. Intercept TBS' },
  { key: 'transferConditions', label: 'transfer_conditions', hint: 'e.g. iBlot3 (BroadRange)' },
  { key: 'notesMarkdown', label: 'notes', hint: 'Protocol or bench observations' },
];

const LABEL_TO_KEY = new Map<string, keyof ExperimentMetadata>(
  EXP_FIELD_MAP.flatMap((f) => [
    [f.label.toLowerCase(), f.key],
    [f.key.toLowerCase(), f.key],
  ])
);

function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === 'y' || s === '1' || s === 'x';
}

function buildContiguousGroups(
  values: string[],
  position: 'top' | 'bottom'
): GroupBracket[] {
  const out: GroupBracket[] = [];
  let i = 0;
  while (i < values.length) {
    const label = values[i].trim();
    if (!label) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < values.length && values[j + 1].trim() === label) {
      j++;
    }
    out.push({
      id: makeId('grp'),
      label,
      position,
      tier: 0,
      startLaneIdx: i,
      endLaneIdx: j,
      color: '#000000',
      bold: false,
      showLine: true,
    });
    i = j + 1;
  }
  return out;
}

/**
 * Generates a tidy, machine-readable Excel template inspired by `plater`.
 * Leaves values blank unless populated from the current project.
 */
export function generateExcelTemplateBytes(project?: ProjectData): Uint8Array {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Experiment
  const expRows: (string | number)[][] = [['Field', 'Value', 'Description']];
  for (const f of EXP_FIELD_MAP) {
    expRows.push([f.label, project?.metadata[f.key] ?? '', f.hint]);
  }
  const wsExp = XLSX.utils.aoa_to_sheet(expRows);
  wsExp['!cols'] = [{ wch: 22 }, { wch: 36 }, { wch: 42 }];
  XLSX.utils.book_append_sheet(wb, wsExp, 'Experiment');

  // Sheet 2: Lanes (plater-style tidy lane layout with automatic group brackets!)
  const laneRows: (string | number | boolean)[][] = [
    ['Lane_Index', 'Sample_Label', 'Is_Spacer', 'Top_Group', 'Bottom_Group', 'Color', 'Bold', 'Italic'],
  ];
  const findGroupLabel = (laneIdx: number, pos: 'top' | 'bottom') =>
    project?.groups.find((g) => g.position === pos && laneIdx >= g.startLaneIdx && laneIdx <= g.endLaneIdx)?.label ?? '';

  if (project && project.lanes.length > 0) {
    project.lanes.forEach((l, i) => {
      laneRows.push([
        i + 1,
        l.label,
        l.isSpacer ? 'TRUE' : 'FALSE',
        findGroupLabel(i, 'top'),
        findGroupLabel(i, 'bottom'),
        l.color || '#000000',
        l.bold ? 'TRUE' : 'FALSE',
        l.italic ? 'TRUE' : 'FALSE',
      ]);
    });
  } else {
    for (let i = 1; i <= 6; i++) {
      laneRows.push([i, '', 'FALSE', '', '', '#000000', 'FALSE', 'FALSE']);
    }
  }
  const wsLanes = XLSX.utils.aoa_to_sheet(laneRows);
  wsLanes['!cols'] = [
    { wch: 11 },
    { wch: 22 },
    { wch: 10 },
    { wch: 18 },
    { wch: 18 },
    { wch: 11 },
    { wch: 8 },
    { wch: 8 },
  ];
  XLSX.utils.book_append_sheet(wb, wsLanes, 'Lanes');

  // Sheet 3: Strips_Antibodies
  const stripRows: (string | number)[][] = [
    [
      'Strip_Order',
      'Channel',
      'Protein_Target',
      'Primary_Vendor',
      'Primary_Catalog',
      'Primary_Host',
      'Primary_Dilution',
      'Primary_Incubation',
      'Secondary_Ab',
      'Secondary_Dilution',
      'Notes',
    ],
  ];

  const pushAbRow = (order: number, channel: string, ab: AntibodyRecord, fallbackName: string) => {
    stripRows.push([
      order,
      channel,
      ab.target || fallbackName,
      ab.primaryVendor,
      ab.primaryCatalog,
      ab.primaryHost,
      ab.primaryDilution,
      ab.primaryIncubation,
      ab.secondaryAb,
      ab.secondaryDilution,
      ab.notes,
    ]);
  };

  if (project && project.strips.length > 0) {
    project.strips.forEach((st, idx) => {
      if (st.displayMode === 'dual' && st.dualChannels) {
        pushAbRow(idx + 1, st.dualChannels.ch700Key, st.antibody, st.name);
        if (st.antibodySecondaryChannel) {
          pushAbRow(idx + 1, st.dualChannels.ch800Key, st.antibodySecondaryChannel, st.name);
        }
      } else {
        pushAbRow(idx + 1, st.channel, st.antibody, st.name);
      }
    });
  } else {
    stripRows.push([1, '800', '', '', '', '', '', '', '', '', '']);
    stripRows.push([2, '700', '', '', '', '', '', '', '', '', '']);
  }
  const wsStrips = XLSX.utils.aoa_to_sheet(stripRows);
  wsStrips['!cols'] = [
    { wch: 11 },
    { wch: 10 },
    { wch: 18 },
    { wch: 16 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 20 },
    { wch: 22 },
    { wch: 15 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsStrips, 'Strips_Antibodies');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

/**
 * Exports a complete 4-sheet Excel workbook (`Experiment`, `Lanes`, `Strips_Antibodies`, `Audit_Trail`)
 * documenting every setting, linked TIFF path, SHA-256 hash, and linear compliance flag.
 */
export function exportAuditExcelBytes(
  project: ProjectData,
  linkedTiffPaths?: Record<string, string>
): Uint8Array {
  const baseBytes = generateExcelTemplateBytes(project);
  const wb = XLSX.read(baseBytes, { type: 'array' });

  const blotMap = new Map(project.blots.map((b) => [b.id, b]));
  const auditRows: (string | number)[] [] = [
    [
      'Strip_Order',
      'Strip_Name',
      'Source_Blot',
      'Instrument',
      'Scan_Resolution',
      'Scan_Timestamp',
      'Display_Mode',
      'Channel',
      'Rotation_Deg',
      'Flip_H',
      'Flip_V',
      'Crop_X',
      'Crop_Y',
      'Crop_W',
      'Crop_H',
      'Min_700_or_Single',
      'Max_700_or_Single',
      'K_Gamma',
      'Min_800',
      'Max_800',
      'K_800',
      'Linear_Compliant',
      'MW_Markers_kDa',
      'Raw_SHA256',
      'Linked_TIFF_Path',
    ],
  ];

  project.strips.forEach((st, idx) => {
    const blot = blotMap.get(st.blotId);
    const ch = blot?.channels[st.channel];
    const isDual = st.displayMode === 'dual' && Boolean(st.dualChannels);
    auditRows.push([
      idx + 1,
      st.name,
      blot?.sourceFileName ?? '',
      [blot?.acquisition.instrumentModel, blot?.acquisition.instrumentName].filter(Boolean).join(' '),
      blot?.acquisition.resolution ?? '',
      blot?.acquisition.timestamp ?? '',
      st.displayMode,
      formatStripChannelLabel(st),
      st.rotationDeg,
      st.flipH ? 'TRUE' : 'FALSE',
      st.flipV ? 'TRUE' : 'FALSE',
      Math.round(st.crop.x),
      Math.round(st.crop.y),
      Math.round(st.crop.width),
      Math.round(st.crop.height),
      isDual ? st.dualChannels!.levels700.min : st.levels.min,
      isDual ? st.dualChannels!.levels700.max : st.levels.max,
      isDual ? st.dualChannels!.levels700.gamma : st.levels.gamma,
      isDual ? st.dualChannels!.levels800.min : '',
      isDual ? st.dualChannels!.levels800.max : '',
      isDual ? st.dualChannels!.levels800.gamma : '',
      isStripLinear(st) ? 'YES' : 'NO',
      st.mwMarkers.map((m) => m.kDa).join(', '),
      ch?.sha256 ?? '',
      linkedTiffPaths?.[st.id] ?? '',
    ]);
  });

  const wsAudit = XLSX.utils.aoa_to_sheet(auditRows);
  wsAudit['!cols'] = auditRows[0].map((h) => ({ wch: Math.max(12, String(h).length + 3) }));
  XLSX.utils.book_append_sheet(wb, wsAudit, 'Audit_Trail');

  // Optional 5th sheet: Quantification (when configured on the project)
  if (project.quantification && project.strips.length > 0) {
    const qResult = computeProjectQuantification(project);
    const qDataRows = buildQuantificationExportRows(qResult);
    if (qDataRows.length > 0) {
      const qSheetRows: (string | number)[][] = [
        [...QUANT_EXPORT_HEADERS],
        ...qDataRows,
      ];
      const wsQuant = XLSX.utils.aoa_to_sheet(qSheetRows);
      wsQuant['!cols'] = QUANT_EXPORT_HEADERS.map((h) => ({
        wch: Math.max(12, h.length + 3),
      }));
      XLSX.utils.book_append_sheet(wb, wsQuant, 'Quantification');
    }
  }

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Uint8Array(out);
}

/**
 * Parses a plater-style `.xlsx` or `.csv` workbook back into structured BlotWizard metadata,
 * lanes, auto-derived contiguous group brackets, and strip antibody records.
 */
export function importExcelMetadataBytes(bytes: Uint8Array): ImportedExcelMetadata {
  const wb = XLSX.read(bytes, { type: 'array' });
  const result: ImportedExcelMetadata = {
    experiment: {},
    lanes: null,
    groups: null,
    strips: [],
  };

  // 1. Experiment sheet
  const expSheet = wb.Sheets['Experiment'];
  if (expSheet) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(expSheet, { defval: '' });
    for (const row of rows) {
      const rawField = String(row.Field ?? row.field ?? '').trim().toLowerCase();
      const val = String(row.Value ?? row.value ?? '').trim();
      if (!rawField || !val) continue;
      const mapped = LABEL_TO_KEY.get(rawField);
      if (mapped) {
        result.experiment[mapped] = val;
      }
    }
  }

  // 2. Lanes sheet (also fallback to first sheet if CSV / single-sheet workbook)
  const lanesSheet =
    wb.Sheets['Lanes'] ??
    (!wb.Sheets['Experiment'] && !wb.Sheets['Strips_Antibodies'] ? wb.Sheets[wb.SheetNames[0]] : undefined);

  if (lanesSheet) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(lanesSheet, { defval: '' });
    const parsedRows = rows
      .map((r, i) => ({
        order: Number.parseInt(String(r.Lane_Index ?? r.lane_index ?? i + 1), 10) || i + 1,
        label: String(r.Sample_Label ?? r.sample_label ?? r.Label ?? r.label ?? '').trim(),
        isSpacer: toBool(r.Is_Spacer ?? r.is_spacer ?? false),
        topGroup: String(r.Top_Group ?? r.top_group ?? '').trim(),
        bottomGroup: String(r.Bottom_Group ?? r.bottom_group ?? '').trim(),
        color: String(r.Color ?? r.color ?? '#000000').trim() || '#000000',
        bold: toBool(r.Bold ?? r.bold ?? false),
        italic: toBool(r.Italic ?? r.italic ?? false),
      }))
      .filter((r) => r.label.length > 0 || r.isSpacer || r.topGroup.length > 0 || r.bottomGroup.length > 0)
      .sort((a, b) => a.order - b.order);

    if (parsedRows.length > 0) {
      result.lanes = parsedRows.map((r) => ({
        id: makeId('lane'),
        label: r.isSpacer ? '' : r.label,
        isSpacer: r.isSpacer,
        color: r.color,
        bold: r.bold,
        italic: r.italic,
      }));
      const topGroups = buildContiguousGroups(
        parsedRows.map((r) => r.topGroup),
        'top'
      );
      const bottomGroups = buildContiguousGroups(
        parsedRows.map((r) => r.bottomGroup),
        'bottom'
      );
      result.groups = [...topGroups, ...bottomGroups];
    }
  }

  // 3. Strips_Antibodies sheet
  const stripSheet = wb.Sheets['Strips_Antibodies'];
  if (stripSheet) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(stripSheet, { defval: '' });
    for (const r of rows) {
      const target = String(r.Protein_Target ?? r.protein_target ?? '').trim();
      const vendor = String(r.Primary_Vendor ?? r.primary_vendor ?? '').trim();
      const cat = String(r.Primary_Catalog ?? r.primary_catalog ?? '').trim();
      const host = String(r.Primary_Host ?? r.primary_host ?? '').trim();
      const dil = String(r.Primary_Dilution ?? r.primary_dilution ?? '').trim();
      const inc = String(r.Primary_Incubation ?? r.primary_incubation ?? '').trim();
      const sec = String(r.Secondary_Ab ?? r.secondary_ab ?? '').trim();
      const secDil = String(r.Secondary_Dilution ?? r.secondary_dilution ?? '').trim();
      const notes = String(r.Notes ?? r.notes ?? '').trim();
      const ch = String(r.Channel ?? r.channel ?? '').trim();
      const orderNum = Number.parseInt(String(r.Strip_Order ?? r.strip_order ?? ''), 10);

      if (!target && !vendor && !cat && !sec) continue;
      result.strips.push({
        stripOrder: Number.isFinite(orderNum) ? orderNum : undefined,
        proteinTarget: target,
        channel: ch || undefined,
        antibody: {
          target,
          primaryVendor: vendor,
          primaryCatalog: cat,
          primaryHost: host,
          primaryDilution: dil,
          primaryIncubation: inc,
          secondaryAb: sec,
          secondaryDilution: secDil,
          notes,
        },
      });
    }
  }

  return result;
}
