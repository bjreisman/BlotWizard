import * as XLSX from 'xlsx';
import {
  type AnnotationDock,
  type AnnotationRowType,
  type AntibodyRecord,
  type BinarySymbolStyle,
  type ExperimentMetadata,
  type GroupBracket,
  type GroupLineStyle,
  type LaneAnnotationRow,
  type LaneItem,
  type ProjectData,
  type WedgeDirection,
  type WedgeFillStyle,
  formatStripChannelLabel,
  isStripLinear,
  makeId,
} from '../types/project';
import { classifyAnnotationRowType, createAnnotationRow, normalizeBinaryCell } from './laneAnnotations';
import {
  QUANT_EXPORT_HEADERS,
  buildQuantificationExportRows,
  computeProjectQuantification,
} from './quantification';

export interface ImportedExcelMetadata {
  experiment: Partial<ExperimentMetadata>;
  lanes: LaneItem[] | null;
  groups: GroupBracket[] | null;
  annotationRows: LaneAnnotationRow[] | null;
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
  { key: 'gelType', label: 'gel_type', hint: 'e.g. 4-20% Bio-Rad TGX' },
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

const STANDARD_LANE_SHEET_COLS = new Set([
  'lane_index',
  'sample_label',
  'label',
  'is_spacer',
  'top_group',
  'bottom_group',
  'color',
  'bold',
  'italic',
]);

const SPACER_CELL_TOKENS = new Set(['spacer', '(spacer)', 'ladder', '(ladder)']);

export function formatRowStyleTokens(row: LaneAnnotationRow): string {
  const tokens: string[] = [];
  if (row.type === 'group') {
    if (row.lineStyle === 'bracket' || row.lineStyle === 'none') tokens.push(row.lineStyle);
    if (row.respectParentSpans === false) tokens.push('unlinked');
    if (!row.bold) tokens.push('regular');
  } else {
    if (row.bold) tokens.push('bold');
  }
  if (row.type === 'binary' && row.binaryStyle === 'dots') {
    tokens.push('dots');
  }
  if (row.type === 'wedge') {
    if (row.wedgeDirection === 'desc') tokens.push('desc');
    if (row.wedgeFill === 'outline') tokens.push('outline');
    if (row.respectParentSpans === false) tokens.push('unlinked');
    if (row.wedgeHeightPt !== undefined && Number.isFinite(row.wedgeHeightPt) && row.wedgeHeightPt !== 8) {
      tokens.push(`height=${row.wedgeHeightPt}`);
    }
  }
  if (row.type === 'text' && row.angleDeg !== undefined && Math.abs(row.angleDeg) > 0.01) {
    tokens.push(`angle=${row.angleDeg}`);
  }
  if (row.italic) tokens.push('italic');
  if (row.rowLabelSide === 'left' || row.rowLabelSide === 'right') tokens.push(row.rowLabelSide);
  if (row.fontSizePt !== undefined && Number.isFinite(row.fontSizePt)) tokens.push(`size=${row.fontSizePt}`);
  if (row.color && row.color.trim().toLowerCase() !== '#000000') tokens.push(`color=${row.color.trim()}`);
  if (!row.visible) tokens.push('hidden');
  return tokens.join(', ');
}

interface ParsedStyleTokens {
  lineStyle?: GroupLineStyle;
  binaryStyle?: BinarySymbolStyle;
  wedgeDirection?: WedgeDirection;
  wedgeFill?: WedgeFillStyle;
  wedgeHeightPt?: number;
  angleDeg?: number;
  rowLabelSide?: 'left' | 'right';
  fontSizePt?: number;
  respectParentSpans?: boolean;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  visible?: boolean;
}

export function parseRowStyleTokens(styleStr: string, _type: AnnotationRowType): ParsedStyleTokens {
  const out: ParsedStyleTokens = {};
  const parts = styleStr
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const raw of parts) {
    const low = raw.toLowerCase();
    if (low === 'bracket' || low === 'brackets') out.lineStyle = 'bracket';
    else if (low === 'none' || low === 'noline') out.lineStyle = 'none';
    else if (low === 'line') out.lineStyle = 'line';
    else if (low === 'dots' || low === 'dot' || low === 'circles') out.binaryStyle = 'dots';
    else if (low === 'plus-minus' || low === '+/-' || low === '+/−') out.binaryStyle = 'plus-minus';
    else if (low === 'desc' || low === 'descending' || low === 'down') out.wedgeDirection = 'desc';
    else if (low === 'asc' || low === 'ascending' || low === 'up') out.wedgeDirection = 'asc';
    else if (low === 'outline' || low === 'hollow') out.wedgeFill = 'outline';
    else if (low === 'filled' || low === 'fill') out.wedgeFill = 'filled';
    else if (low === 'unlinked' || low === 'unlink' || low === 'free') out.respectParentSpans = false;
    else if (low === 'linked' || low === 'link') out.respectParentSpans = true;
    else if (low === 'bold' || low === 'b') out.bold = true;
    else if (low === 'regular' || low === 'normal' || low === 'nobold') out.bold = false;
    else if (low === 'italic' || low === 'i') out.italic = true;
    else if (low === 'left') out.rowLabelSide = 'left';
    else if (low === 'right') out.rowLabelSide = 'right';
    else if (low === 'hidden' || low === 'hide') out.visible = false;
    else if (low === 'visible' || low === 'show') out.visible = true;
    else if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) out.color = raw;
    else {
      const kv = raw.match(/^([a-z_]+)\s*[:=]\s*(.+)$/i);
      if (kv) {
        const k = kv[1].toLowerCase();
        const v = kv[2].trim();
        if (k === 'angle') {
          const n = Number.parseFloat(v);
          if (Number.isFinite(n)) out.angleDeg = n;
        } else if (k === 'size' || k === 'fontsize') {
          const n = Number.parseFloat(v);
          if (Number.isFinite(n) && n >= 3 && n <= 36) out.fontSizePt = n;
        } else if (k === 'height' || k === 'h') {
          const n = Number.parseFloat(v);
          if (Number.isFinite(n) && n >= 2 && n <= 40) out.wedgeHeightPt = n;
        } else if (k === 'color' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) {
          out.color = v;
        }
      } else {
        const degMatch = raw.match(/^(-?\d+(?:\.\d+)?)\s*deg$/i);
        if (degMatch) {
          out.angleDeg = Number.parseFloat(degMatch[1]);
        } else {
          const ptMatch = raw.match(/^(\d+(?:\.\d+)?)\s*pt$/i);
          if (ptMatch) {
            const n = Number.parseFloat(ptMatch[1]);
            if (n >= 3 && n <= 36) out.fontSizePt = n;
          }
        }
      }
    }
  }

  return out;
}

/**
 * Generates a structured, human-readable Excel metadata template with 4 sheets:
 * `Experiment`, `Lanes`, `Strips_Antibodies`, and `Lane_Table`.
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

  // Sheet 2: Lanes (structured lane layout with automatic group brackets)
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

  // Sheet 4: Lane_Table (always included so users can prefill nested designs directly in Excel)
  const hasPopulatedTable = Boolean(project?.annotationRows && project.annotationRows.length > 0);
  const laneCount = hasPopulatedTable
    ? Math.max(
        project!.lanes.length,
        ...project!.annotationRows!.map((r) => r.cells.length)
      )
    : project && project.lanes.length > 0
      ? project.lanes.length
      : 6;

  const metaHeaders = ['Dock', 'Type', 'Row_Label', 'Style'];
  const laneHeaders = Array.from({ length: laneCount }, (_, i) => `Lane_${i + 1}`);
  const tableRows: (string | number)[][] = [[...metaHeaders, ...laneHeaders]];

  if (hasPopulatedTable) {
    for (const r of project!.annotationRows!) {
      tableRows.push([
        r.dock === 'after_strip' ? `after:${r.afterStripId ?? ''}` : r.dock,
        r.type,
        r.rowLabel,
        formatRowStyleTokens(r),
        ...Array.from({ length: laneCount }, (_, i) => r.cells[i] ?? ''),
      ]);
    }
  } else {
    const emptyCells = Array.from({ length: laneCount }, () => '');
    const starterSpecs: [AnnotationDock, AnnotationRowType][] = [
      ['top', 'group'],
      ['top', 'group'],
      ['top', 'binary'],
      ['top', 'text'],
      ['bottom', 'group'],
    ];
    for (const [dock, type] of starterSpecs) {
      tableRows.push([dock, type, '', '', ...emptyCells]);
    }
  }

  // Blank separator + human-readable comment guide row (skipped on import)
  tableRows.push([]);
  tableRows.push([
    '# Guide: Dock = top | bottom; Type = group | binary | text | wedge | divider (blank = auto-detect); Style tags (comma-separated): bracket, none, dots, desc, outline, angle=-45, right, bold, regular, italic, unlinked, hidden, color=#dc2626, size=9, height=10. Add Lane_7, Lane_8... columns as needed.',
  ]);

  const wsTable = XLSX.utils.aoa_to_sheet(tableRows);
  wsTable['!cols'] = [
    { wch: 10 },
    { wch: 11 },
    { wch: 18 },
    { wch: 24 },
    ...laneHeaders.map(() => ({ wch: 12 })),
  ];
  XLSX.utils.book_append_sheet(wb, wsTable, 'Lane_Table');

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
 * Parses a structured `.xlsx` or `.csv` metadata workbook back into structured BlotWizard metadata,
 * lanes, auto-derived contiguous group brackets, and strip antibody records.
 */
export function importExcelMetadataBytes(bytes: Uint8Array): ImportedExcelMetadata {
  const wb = XLSX.read(bytes, { type: 'array' });
  const result: ImportedExcelMetadata = {
    experiment: {},
    lanes: null,
    groups: null,
    annotationRows: null,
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

  let lanesExtraAnnotationRows: LaneAnnotationRow[] | null = null;
  if (lanesSheet) {
    const rawLaneSheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(lanesSheet, { defval: '' });
    const parsedRows = rawLaneSheetRows
      .map((r, i) => ({
        raw: r,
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

      // Detect custom vertical factor columns on `Lanes` sheet (beyond the 8 standard columns)
      const extraColHeaders: string[] = [];
      const seenExtra = new Set<string>();
      for (const r of parsedRows) {
        for (const k of Object.keys(r.raw)) {
          if (k.startsWith('__EMPTY')) continue;
          const normK = k.trim().toLowerCase();
          if (STANDARD_LANE_SHEET_COLS.has(normK) || seenExtra.has(k)) continue;
          seenExtra.add(k);
          extraColHeaders.push(k);
        }
      }
      if (extraColHeaders.length > 0) {
        const derived: LaneAnnotationRow[] = [];
        for (const colKey of extraColHeaders) {
          const vals = parsedRows.map((r) => (r.isSpacer ? '' : String(r.raw[colKey] ?? '').trim()));
          if (!vals.some((v) => v.length > 0)) continue;
          const botMatch = colKey.trim().match(/^bottom\s*[:_]\s*(.+)$/i);
          const dock: AnnotationDock = botMatch ? 'bottom' : 'top';
          const rowLabel = (botMatch ? botMatch[1] : colKey).replace(/_/g, ' ').trim();
          const type = classifyAnnotationRowType(vals);
          const cells =
            type === 'binary'
              ? vals.map((c) => {
                  const norm = normalizeBinaryCell(c, 'plus-minus');
                  return norm === '\u2212' ? '-' : norm;
                })
              : vals;
          derived.push(
            createAnnotationRow(type, parsedRows.length, dock, {
              rowLabel,
              cells,
              bold: type === 'group',
              respectParentSpans: type === 'group' ? true : undefined,
              lineStyle: type === 'group' ? 'line' : undefined,
              binaryStyle: type === 'binary' ? 'plus-minus' : undefined,
              angleDeg: type === 'text' ? 0 : undefined,
            })
          );
        }
        if (derived.length > 0) {
          lanesExtraAnnotationRows = derived;
        }
      }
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

  // 4. Optional Lane_Table sheet (supports compact 4-col+Lane_N format AND legacy 14-col format)
  const tableSheet = wb.Sheets['Lane_Table'];
  if (tableSheet) {
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(tableSheet, { defval: '' });
    if (rawRows.length > 0) {
      const allKeys = new Set<string>();
      for (const r of rawRows) {
        for (const k of Object.keys(r)) allKeys.add(k);
      }
      const laneCols = Array.from(allKeys)
        .map((k) => {
          const m = k.trim().match(/^(?:lane[_\s-]*|l)?(\d+)$/i);
          return m ? { key: k, idx: Number.parseInt(m[1], 10) } : null;
        })
        .filter((x): x is { key: string; idx: number } => x !== null)
        .sort((a, b) => a.idx - b.idx);

      const parsedRows: LaneAnnotationRow[] = [];
      let maxPopulatedLaneIdx = -1;

      for (const r of rawRows) {
        const dockRaw = String(r.Dock ?? r.dock ?? '').trim();
        // Skip comment / guide rows starting with '#'
        if (dockRaw.startsWith('#')) continue;
        const firstNonEmpty = Object.values(r)
          .map((v) => String(v ?? '').trim())
          .find((v) => v.length > 0);
        if (!firstNonEmpty || firstNonEmpty.startsWith('#')) continue;

        const rowLabel = String(r.Row_Label ?? r.row_label ?? '').trim();
        const typeRaw = String(r.Type ?? r.type ?? '').trim().toLowerCase();
        const cellsRaw = laneCols.map((lc) => String(r[lc.key] ?? '').trim());
        const hasAnyCell = cellsRaw.some((c) => c.length > 0);

        // Skip blank starter template rows (no label and no cell values, unless explicit divider)
        if (!rowLabel && !hasAnyCell && typeRaw !== 'divider') continue;

        cellsRaw.forEach((c, ci) => {
          if (c.length > 0 && ci > maxPopulatedLaneIdx) maxPopulatedLaneIdx = ci;
        });

        const dockLower = dockRaw.toLowerCase();
        const isAfterStrip = dockLower.startsWith('after:');
        const afterStripId = isAfterStrip ? dockRaw.slice(6).trim() : undefined;
        const dock: AnnotationDock = isAfterStrip
          ? 'after_strip'
          : dockLower === 'bottom'
            ? 'bottom'
            : 'top';
        const type: AnnotationRowType =
          typeRaw === 'group' ||
          typeRaw === 'binary' ||
          typeRaw === 'wedge' ||
          typeRaw === 'divider' ||
          typeRaw === 'text'
            ? typeRaw
            : classifyAnnotationRowType(cellsRaw);

        const styleStr = String(r.Style ?? r.style ?? '').trim();
        const styleTokens = styleStr ? parseRowStyleTokens(styleStr, type) : {};

        // Legacy explicit columns override Style tokens when non-empty
        const sideRaw = String(r.Row_Label_Side ?? r.row_label_side ?? '').trim().toLowerCase();
        const rowLabelSide =
          sideRaw === 'left' || sideRaw === 'right' ? sideRaw : styleTokens.rowLabelSide;

        const lineRaw = String(r.Line_Style ?? r.line_style ?? '').trim().toLowerCase();
        const lineStyle: GroupLineStyle | undefined =
          lineRaw === 'line' || lineRaw === 'bracket' || lineRaw === 'none'
            ? lineRaw
            : styleTokens.lineStyle ?? (type === 'group' ? 'line' : undefined);

        const binRaw = String(r.Binary_Style ?? r.binary_style ?? '').trim().toLowerCase();
        const binaryStyle: BinarySymbolStyle | undefined =
          binRaw === 'plus-minus' || binRaw === 'dots'
            ? binRaw
            : styleTokens.binaryStyle ?? (type === 'binary' ? 'plus-minus' : undefined);

        const wDirRaw = String(r.Wedge_Direction ?? r.wedge_direction ?? '').trim().toLowerCase();
        const wedgeDirection: WedgeDirection | undefined =
          wDirRaw === 'asc' || wDirRaw === 'desc'
            ? wDirRaw
            : styleTokens.wedgeDirection ?? (type === 'wedge' ? 'asc' : undefined);

        const wFillRaw = String(r.Wedge_Fill ?? r.wedge_fill ?? '').trim().toLowerCase();
        const wedgeFill: WedgeFillStyle | undefined =
          wFillRaw === 'filled' || wFillRaw === 'outline'
            ? wFillRaw
            : styleTokens.wedgeFill ?? (type === 'wedge' ? 'filled' : undefined);

        const angleRaw = String(r.Angle_Deg ?? r.angle_deg ?? '').trim();
        const angleParsed = Number.parseFloat(angleRaw);
        const angleDeg = Number.isFinite(angleParsed)
          ? angleParsed
          : styleTokens.angleDeg ?? (type === 'text' ? 0 : undefined);

        const respectRaw = String(r.Respect_Parent ?? r.respect_parent ?? '').trim();
        const respectParentSpans =
          respectRaw !== ''
            ? toBool(respectRaw)
            : styleTokens.respectParentSpans ??
              (type === 'group' || type === 'wedge' ? true : undefined);

        const boldRaw = String(r.Bold ?? r.bold ?? '').trim();
        const bold =
          boldRaw !== '' ? toBool(boldRaw) : styleTokens.bold ?? type === 'group';

        const italicRaw = String(r.Italic ?? r.italic ?? '').trim();
        const italic = italicRaw !== '' ? toBool(italicRaw) : styleTokens.italic ?? false;

        const colorRaw = String(r.Color ?? r.color ?? '').trim();
        const color = colorRaw || styleTokens.color || '#000000';

        const visRaw = String(r.Visible ?? r.visible ?? '').trim();
        const visible = visRaw !== '' ? toBool(visRaw) : styleTokens.visible ?? true;

        const cells =
          type === 'binary'
            ? cellsRaw.map((c) => {
                const norm = normalizeBinaryCell(c, 'plus-minus');
                return norm === '\u2212' ? '-' : norm;
              })
            : cellsRaw;

        parsedRows.push(
          createAnnotationRow(type, cells.length, dock, {
            ...(afterStripId ? { afterStripId } : {}),
            rowLabel,
            rowLabelSide,
            lineStyle,
            binaryStyle,
            wedgeDirection,
            wedgeFill,
            wedgeHeightPt: styleTokens.wedgeHeightPt ?? (type === 'wedge' ? 8 : undefined),
            fontSizePt: styleTokens.fontSizePt,
            angleDeg,
            respectParentSpans,
            bold,
            italic,
            color,
            visible,
            cells,
          })
        );
      }

      if (parsedRows.length > 0) {
        const effectiveLaneCount =
          maxPopulatedLaneIdx >= 0 ? maxPopulatedLaneIdx + 1 : laneCols.length;
        const finalLaneCount = result.lanes
          ? Math.max(result.lanes.length, effectiveLaneCount)
          : effectiveLaneCount;

        if (!result.lanes && finalLaneCount > 0) {
          result.lanes = Array.from({ length: finalLaneCount }, (_, li) => {
            const nonEmptyInCol = parsedRows
              .filter((pr) => pr.type !== 'divider')
              .map((pr) => (pr.cells[li] ?? '').trim())
              .filter((v) => v.length > 0);
            const isSpacer =
              nonEmptyInCol.length > 0 &&
              nonEmptyInCol.every((v) => SPACER_CELL_TOKENS.has(v.toLowerCase()));
            return {
              id: makeId('lane'),
              label: isSpacer ? '' : `Lane ${li + 1}`,
              isSpacer,
              color: '#000000',
              bold: false,
              italic: false,
            };
          });
        } else if (result.lanes && result.lanes.length < finalLaneCount) {
          for (let li = result.lanes.length; li < finalLaneCount; li++) {
            result.lanes.push({
              id: makeId('lane'),
              label: `Lane ${li + 1}`,
              isSpacer: false,
              color: '#000000',
              bold: false,
              italic: false,
            });
          }
        }

        result.annotationRows = parsedRows.map((pr) => ({
          ...pr,
          cells: Array.from({ length: finalLaneCount }, (_, li) => pr.cells[li] ?? ''),
        }));
      }
    }
  }

  // Fallback: vertical custom factor columns on `Lanes` sheet if `Lane_Table` had no populated rows
  if (!result.annotationRows && lanesExtraAnnotationRows) {
    result.annotationRows = lanesExtraAnnotationRows;
  }

  return result;
}
