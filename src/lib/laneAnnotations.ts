import {
  type AnnotationDock,
  type AnnotationRowType,
  type BinarySymbolStyle,
  type FigureSettings,
  type GroupBracket,
  type LaneAnnotationRow,
  type LaneItem,
  makeId,
} from '../types/project';

export interface RowSpan {
  startIdx: number;
  endIdx: number;
  label: string;
}

export interface ComputedRowSpans {
  spans: RowSpan[];
  boundaries: Set<number>;
}

const DEFAULT_ROW_LABELS: Record<AnnotationRowType, string> = {
  group: 'Group',
  binary: 'Treatment',
  text: 'Label',
  wedge: 'Dose',
  divider: '',
};

/**
 * Create a new LaneAnnotationRow aligned to `laneCount`.
 * Binary rows default to `'-'` for all lanes; others default to `''`.
 */
export function createAnnotationRow(
  type: AnnotationRowType,
  laneCount: number,
  dock: AnnotationDock = 'top',
  overrides?: Partial<LaneAnnotationRow>
): LaneAnnotationRow {
  const n = Math.max(0, Math.round(laneCount));
  const defaultCell = type === 'binary' ? '-' : '';
  const base: LaneAnnotationRow = {
    id: makeId('arow'),
    type,
    dock,
    rowLabel: DEFAULT_ROW_LABELS[type],
    cells: Array.from({ length: n }, () => defaultCell),
    respectParentSpans: type === 'group' || type === 'wedge' ? true : undefined,
    lineStyle: type === 'group' ? 'line' : undefined,
    binaryStyle: type === 'binary' ? 'plus-minus' : undefined,
    wedgeDirection: type === 'wedge' ? 'asc' : undefined,
    wedgeHeightPt: type === 'wedge' ? 8 : undefined,
    wedgeFill: type === 'wedge' ? 'filled' : undefined,
    angleDeg: type === 'text' ? 0 : undefined,
    color: '#000000',
    bold: type === 'group',
    italic: false,
    visible: true,
  };
  if (!overrides) return base;
  return {
    ...base,
    ...overrides,
    cells: overrides.cells ? syncCellsLength(overrides.cells, n, defaultCell) : base.cells,
  };
}

function syncCellsLength(cells: string[], laneCount: number, fill = ''): string[] {
  const n = Math.max(0, Math.round(laneCount));
  if (cells.length === n) return [...cells];
  if (cells.length > n) return cells.slice(0, n);
  return [...cells, ...Array.from({ length: n - cells.length }, () => fill)];
}

/**
 * Normalize a binary cell value into crisp publication symbols.
 * Empty/whitespace stays `''`; negative tokens become `−` (U+2212) or `○` (U+25CB);
 * positive tokens become `+` or `●` (U+25CF); custom tokens like `++`, `+++`, `±` pass through verbatim.
 */
export function normalizeBinaryCell(raw: string, style: BinarySymbolStyle = 'plus-minus'): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (
    trimmed === '-' ||
    trimmed === '\u2212' ||
    trimmed === '\u2013' ||
    trimmed === '\u2014' ||
    lower === '0' ||
    lower === 'false' ||
    lower === 'no' ||
    trimmed === '\u25CB'
  ) {
    return style === 'dots' ? '\u25CB' : '\u2212';
  }
  if (
    trimmed === '+' ||
    lower === '1' ||
    lower === 'true' ||
    lower === 'yes' ||
    trimmed === '\u25CF'
  ) {
    return style === 'dots' ? '\u25CF' : '+';
  }
  return trimmed;
}

/**
 * Group contiguous identical non-empty non-spacer cells into spans,
 * respecting any outer/parent boundary indices.
 *
 * `boundaries` holds index `k` meaning there is a break BETWEEN lane `k` and lane `k + 1`.
 */
export function computeRowSpans(
  cells: string[],
  lanes: LaneItem[],
  parentBoundaries?: Set<number>
): ComputedRowSpans {
  const spans: RowSpan[] = [];
  const boundaries = new Set<number>();
  const n = lanes.length;

  let current: RowSpan | null = null;

  for (let i = 0; i < n; i++) {
    const lane = lanes[i];
    const label = (cells[i] ?? '').trim();
    const skipped = Boolean(lane?.isSpacer) || label.length === 0;

    if (skipped) {
      if (current) {
        spans.push(current);
        current = null;
      }
      continue;
    }

    const blockedByParent = current !== null && Boolean(parentBoundaries?.has(i - 1));
    if (!current || current.label !== label || blockedByParent) {
      if (current) {
        spans.push(current);
      }
      current = { startIdx: i, endIdx: i, label };
    } else {
      current.endIdx = i;
    }
  }

  if (current) {
    spans.push(current);
  }

  for (const sp of spans) {
    if (sp.startIdx > 0) boundaries.add(sp.startIdx - 1);
    if (sp.endIdx < n - 1) boundaries.add(sp.endIdx);
  }

  return { spans, boundaries };
}

/**
 * Resize every annotation row's `cells` array to match `laneCount`.
 */
export function syncAnnotationRowsToLaneCount(
  rows: LaneAnnotationRow[],
  laneCount: number
): LaneAnnotationRow[] {
  return rows.map((r) => ({
    ...r,
    cells: syncCellsLength(r.cells, laneCount, ''),
  }));
}

/**
 * Remove a specific lane index from every annotation row's `cells`.
 */
export function removeLaneFromAnnotationRows(
  rows: LaneAnnotationRow[],
  laneIdx: number
): LaneAnnotationRow[] {
  if (laneIdx < 0) return rows;
  return rows.map((r) => {
    if (laneIdx >= r.cells.length) return r;
    const next = [...r.cells];
    next.splice(laneIdx, 1);
    return { ...r, cells: next };
  });
}

/**
 * Convert legacy flat `lanes[].label` + `groups[]` brackets into stacked `LaneAnnotationRow[]`.
 * Top groups are ordered outer -> inner (tier descending).
 * Bottom groups are ordered inner -> outer (tier ascending).
 */
export function migrateLegacyLanesAndGroups(
  lanes: LaneItem[],
  groups: GroupBracket[],
  settings: FigureSettings
): LaneAnnotationRow[] {
  const n = lanes.length;
  const rows: LaneAnnotationRow[] = [];

  const buildTierRows = (pos: 'top' | 'bottom') => {
    const posGroups = groups.filter((g) => g.position === pos);
    if (posGroups.length === 0) return [];
    const tiers = Array.from(new Set(posGroups.map((g) => g.tier))).sort((a, b) =>
      pos === 'top' ? b - a : a - b
    );
    return tiers.map((tier) => {
      const cells = Array.from({ length: n }, () => '');
      let color = '#000000';
      let bold = false;
      let anyLine = false;
      for (const g of posGroups.filter((x) => x.tier === tier)) {
        const s = Math.max(0, Math.min(n - 1, g.startLaneIdx));
        const e = Math.max(s, Math.min(n - 1, g.endLaneIdx));
        for (let i = s; i <= e; i++) {
          cells[i] = g.label;
        }
        if (g.color) color = g.color;
        if (g.bold) bold = true;
        if (g.showLine) anyLine = true;
      }
      return createAnnotationRow('group', n, pos, {
        rowLabel: '',
        cells,
        color,
        bold,
        lineStyle: anyLine ? 'line' : 'none',
        respectParentSpans: true,
      });
    });
  };

  rows.push(...buildTierRows('top'));

  const hasLaneText = lanes.some((l) => !l.isSpacer && l.label.trim().length > 0);
  if (hasLaneText) {
    rows.push(
      createAnnotationRow('text', n, 'top', {
        rowLabel: '',
        cells: lanes.map((l) => (l.isSpacer ? '' : l.label)),
        angleDeg: settings.laneLabelAngleDeg ?? 0,
        bold: false,
      })
    );
  }

  rows.push(...buildTierRows('bottom'));

  return rows;
}

const BINARY_TOKENS = new Set([
  '+',
  '++',
  '+++',
  '-',
  '\u2212',
  '\u2013',
  '\u2014',
  '0',
  '1',
  'yes',
  'no',
  'true',
  'false',
  '±',
  '\u25CF',
  '\u25CB',
]);

function isBinaryToken(val: string): boolean {
  const t = val.trim().toLowerCase();
  if (!t) return true;
  return BINARY_TOKENS.has(t);
}

export function classifyAnnotationRowType(cells: string[]): AnnotationRowType {
  const nonEmpty = cells.map((c) => c.trim()).filter((c) => c.length > 0);
  if (nonEmpty.length === 0) return 'text';
  if (nonEmpty.every((c) => isBinaryToken(c))) return 'binary';
  for (let i = 1; i < cells.length; i++) {
    const cur = cells[i].trim();
    const prev = cells[i - 1].trim();
    if (cur.length > 0 && cur === prev) return 'group';
  }
  return 'text';
}

function splitRowDelimiters(line: string, delimiter: '\t' | ','): string[] {
  if (delimiter === '\t') return line.split('\t').map((s) => s.trim());
  // Simple RFC-4180 aware CSV split
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export interface ClipboardTableParseOptions {
  transpose?: boolean;
  hasRowHeaders?: boolean | 'auto';
  expectedLaneCount?: number;
  dock?: AnnotationDock;
}

export interface ClipboardTableParseResult {
  rows: LaneAnnotationRow[];
  laneCount: number;
  usedRowHeaders: boolean;
}

/**
 * Parse a multi-row TSV (Excel / Google Sheets) or CSV paste into typed `LaneAnnotationRow[]`.
 * Auto-detects row labels and classifies each row as `binary`, `group`, or `text`.
 */
export function parseClipboardTableToAnnotationRows(
  rawText: string,
  options: ClipboardTableParseOptions = {}
): ClipboardTableParseResult {
  const dock = options.dock ?? 'top';
  const rawLines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  while (rawLines.length > 0 && rawLines[rawLines.length - 1].trim() === '') {
    rawLines.pop();
  }
  while (rawLines.length > 0 && rawLines[0].trim() === '') {
    rawLines.shift();
  }
  if (rawLines.length === 0) {
    return { rows: [], laneCount: 0, usedRowHeaders: false };
  }

  const delimiter: '\t' | ',' = rawLines.some((l) => l.includes('\t')) ? '\t' : ',';
  let matrix = rawLines.map((l) => splitRowDelimiters(l, delimiter));
  let maxCols = matrix.reduce((m, r) => Math.max(m, r.length), 0);
  matrix = matrix.map((r) =>
    r.length < maxCols ? [...r, ...Array.from({ length: maxCols - r.length }, () => '')] : r
  );

  if (options.transpose && maxCols > 0) {
    const transposed: string[][] = [];
    for (let c = 0; c < maxCols; c++) {
      transposed.push(matrix.map((r) => r[c] ?? ''));
    }
    matrix = transposed;
    maxCols = matrix[0]?.length ?? 0;
  }

  if (maxCols === 0) {
    return { rows: [], laneCount: 0, usedRowHeaders: false };
  }

  let usedRowHeaders = false;
  if (options.hasRowHeaders === true) {
    usedRowHeaders = maxCols > 1;
  } else if (options.hasRowHeaders === false) {
    usedRowHeaders = false;
  } else {
    // Auto-detect
    if (
      options.expectedLaneCount &&
      options.expectedLaneCount > 0 &&
      maxCols === options.expectedLaneCount + 1
    ) {
      usedRowHeaders = true;
    } else if (maxCols >= 2) {
      const col0 = matrix.map((r) => r[0].trim());
      const nonEmptyCol0 = col0.filter((v) => v.length > 0);
      const col0AllDistinct = new Set(nonEmptyCol0).size === nonEmptyCol0.length;
      const col0HasBinary = nonEmptyCol0.some((v) => v === '+' || v === '-' || v === '\u2212');
      const restHasRepeatedOrBinary = matrix.some((r) => {
        const rest = r.slice(1).map((v) => v.trim()).filter((v) => v.length > 0);
        if (rest.length === 0) return false;
        const allBin = rest.every((v) => isBinaryToken(v));
        if (allBin) return true;
        return new Set(rest).size < rest.length;
      });
      usedRowHeaders = col0AllDistinct && !col0HasBinary && restHasRepeatedOrBinary;
    }
  }

  const laneCount = usedRowHeaders ? Math.max(0, maxCols - 1) : maxCols;
  const rows: LaneAnnotationRow[] = matrix.map((rawRow) => {
    const rowLabel = usedRowHeaders ? (rawRow[0] ?? '').trim() : '';
    const rawCells = usedRowHeaders ? rawRow.slice(1) : rawRow;
    const type = classifyAnnotationRowType(rawCells);
    const cells =
      type === 'binary'
        ? rawCells.map((c) => {
            const norm = normalizeBinaryCell(c, 'plus-minus');
            return norm === '\u2212' ? '-' : norm;
          })
        : rawCells.map((c) => c.trim());
    return createAnnotationRow(type, laneCount, dock, {
      rowLabel,
      cells,
      bold: type === 'group',
      respectParentSpans: type === 'group' ? true : undefined,
      lineStyle: type === 'group' ? 'line' : undefined,
      binaryStyle: type === 'binary' ? 'plus-minus' : undefined,
      angleDeg: type === 'text' ? 0 : undefined,
    });
  });

  return { rows, laneCount, usedRowHeaders };
}

export type AnnotationPresetId =
  | 'cell_clone_drug'
  | 'treatment_matrix'
  | 'dose_titration'
  | 'subcellular_fractionation';

export interface AnnotationPresetMeta {
  id: AnnotationPresetId;
  label: string;
  description: string;
}

export const ANNOTATION_TABLE_PRESETS: AnnotationPresetMeta[] = [
  {
    id: 'cell_clone_drug',
    label: 'Cell Line × Clone × Drug',
    description: 'Nested cell line and clone headers with +/− drug row and time points',
  },
  {
    id: 'treatment_matrix',
    label: 'Treatment Matrix (+ / −)',
    description: 'Stacked binary Drug A, Drug B, and Stimulus condition rows',
  },
  {
    id: 'dose_titration',
    label: 'Dose Titration (Wedge)',
    description: 'Treatment group, ascending gradient triangle wedge, and concentrations',
  },
  {
    id: 'subcellular_fractionation',
    label: 'Subcellular Fractionation',
    description: 'Cell line & treatment on top; WCE / Cyt / Nuc fractions on bottom',
  },
];

function repeatOrSlice(pattern: string[], n: number): string[] {
  if (n <= 0) return [];
  return Array.from({ length: n }, (_, i) => pattern[i % pattern.length]);
}

function splitBlocks(labels: string[], n: number): string[] {
  if (n <= 0) return [];
  const k = labels.length;
  return Array.from({ length: n }, (_, i) => labels[Math.min(k - 1, Math.floor((i * k) / n))]);
}

/**
 * Build a starter multi-row annotation table adapted cleanly to any `laneCount >= 1`.
 */
export function buildAnnotationPreset(
  presetId: AnnotationPresetId,
  laneCount: number
): LaneAnnotationRow[] {
  const n = Math.max(1, Math.round(laneCount));

  switch (presetId) {
    case 'cell_clone_drug': {
      const cellCells = splitBlocks(['HeLa', 'HEK293'], n);
      const cloneCells: string[] = [];
      let blockStart = 0;
      while (blockStart < n) {
        let blockEnd = blockStart;
        while (blockEnd + 1 < n && cellCells[blockEnd + 1] === cellCells[blockStart]) {
          blockEnd++;
        }
        const blockLen = blockEnd - blockStart + 1;
        const blockClones = splitBlocks(['WT', 'KO'], blockLen);
        cloneCells.push(...blockClones);
        blockStart = blockEnd + 1;
      }
      const drugCells = repeatOrSlice(['-', '+'], n);
      const timeCells = repeatOrSlice(['0', '4', '24'], n);
      return [
        createAnnotationRow('group', n, 'top', {
          rowLabel: 'Cell Line',
          cells: cellCells,
          bold: true,
          lineStyle: 'line',
        }),
        createAnnotationRow('group', n, 'top', {
          rowLabel: 'Clone',
          cells: cloneCells,
          bold: false,
          lineStyle: 'line',
          respectParentSpans: true,
        }),
        createAnnotationRow('binary', n, 'top', {
          rowLabel: 'Drug A',
          cells: drugCells,
          bold: false,
          binaryStyle: 'plus-minus',
        }),
        createAnnotationRow('text', n, 'top', {
          rowLabel: 'Time (h)',
          cells: timeCells,
          angleDeg: 0,
        }),
      ];
    }

    case 'treatment_matrix': {
      return [
        createAnnotationRow('binary', n, 'top', {
          rowLabel: 'Drug A',
          cells: repeatOrSlice(['-', '+', '-', '+'], n),
          binaryStyle: 'plus-minus',
        }),
        createAnnotationRow('binary', n, 'top', {
          rowLabel: 'Drug B',
          cells: repeatOrSlice(['-', '-', '+', '+'], n),
          binaryStyle: 'plus-minus',
        }),
        createAnnotationRow('binary', n, 'top', {
          rowLabel: 'Stimulus',
          cells: splitBlocks(['-', '+'], n),
          binaryStyle: 'plus-minus',
        }),
      ];
    }

    case 'dose_titration': {
      const sampleConcentrations = ['0', '1', '5', '10', '25', '50', '100', '250'];
      const concCells = Array.from(
        { length: n },
        (_, i) => sampleConcentrations[i] ?? String((i + 1) * 50)
      );
      const wedgeCells =
        n >= 2 ? ['Vehicle', ...Array.from({ length: n - 1 }, () => 'Drug A')] : ['Drug A'];
      return [
        createAnnotationRow('group', n, 'top', {
          rowLabel: 'Condition',
          cells: wedgeCells,
          bold: true,
          lineStyle: 'line',
        }),
        createAnnotationRow('wedge', n, 'top', {
          rowLabel: 'Dose',
          cells: n >= 2 ? ['', ...Array.from({ length: n - 1 }, () => 'Drug A')] : ['Drug A'],
          wedgeDirection: 'asc',
          wedgeHeightPt: 8,
          wedgeFill: 'filled',
          respectParentSpans: true,
        }),
        createAnnotationRow('text', n, 'top', {
          rowLabel: 'Conc. (µM)',
          cells: concCells,
          angleDeg: 0,
        }),
      ];
    }

    case 'subcellular_fractionation': {
      const topLine = splitBlocks(['WT', 'Mutant'], n);
      const topDrug = repeatOrSlice(['-', '+'], n);
      const bottomFraction = repeatOrSlice(['WCE', 'Cyt', 'Nuc'], n);
      return [
        createAnnotationRow('group', n, 'top', {
          rowLabel: 'Genotype',
          cells: topLine,
          bold: true,
          lineStyle: 'line',
        }),
        createAnnotationRow('binary', n, 'top', {
          rowLabel: 'Drug A',
          cells: topDrug,
          binaryStyle: 'plus-minus',
        }),
        createAnnotationRow('group', n, 'bottom', {
          rowLabel: 'Fraction',
          cells: bottomFraction,
          bold: false,
          lineStyle: 'line',
          respectParentSpans: false,
        }),
      ];
    }
  }
}

/**
 * Compose a human-readable display label for a single lane across active annotation rows.
 * Falls back to `lanes[laneIdx].label` (or `Lane N`) when no active annotation rows exist.
 */
export function composeLaneDisplayLabel(
  laneIdx: number,
  lanes: LaneItem[],
  annotationRows?: LaneAnnotationRow[]
): string {
  const lane = lanes[laneIdx];
  if (!lane) return `Lane ${laneIdx + 1}`;
  if (lane.isSpacer) return '(spacer)';

  const visibleRows = (annotationRows ?? []).filter((r) => r.visible && r.type !== 'divider');
  if (visibleRows.length === 0) {
    return lane.label || `Lane ${laneIdx + 1}`;
  }

  // Order: top rows outer->inner, then bottom rows inner->outer
  const ordered = [
    ...visibleRows.filter((r) => r.dock === 'top'),
    ...visibleRows.filter((r) => r.dock === 'bottom'),
  ];

  const parts: string[] = [];
  for (const row of ordered) {
    const raw = (row.cells[laneIdx] ?? '').trim();
    if (!raw) continue;
    if (row.type === 'binary') {
      const sym = normalizeBinaryCell(raw, row.binaryStyle ?? 'plus-minus');
      if (!sym) continue;
      if (row.rowLabel.trim()) {
        if (sym === '+' || sym === '\u25CF') parts.push(`+${row.rowLabel.trim()}`);
        else if (sym === '\u2212' || sym === '\u25CB') parts.push(`\u2212${row.rowLabel.trim()}`);
        else parts.push(`${row.rowLabel.trim()}:${sym}`);
      } else {
        parts.push(sym);
      }
    } else if (row.type === 'wedge') {
      // Skip duplicate wedge label if already captured by another identical group row
      if (!parts.includes(raw)) parts.push(raw);
    } else {
      parts.push(raw);
    }
  }

  if (parts.length > 0) return parts.join(' · ');
  return lane.label || `Lane ${laneIdx + 1}`;
}

/**
 * Compose a group summary label for quantification from visible `'group'` rows (outer -> inner),
 * falling back to legacy `groups` brackets when no active annotation rows exist.
 */
export function composeLaneGroupLabel(
  laneIdx: number,
  groups: GroupBracket[],
  annotationRows?: LaneAnnotationRow[]
): string {
  const visibleRows = (annotationRows ?? []).filter((r) => r.visible && r.type === 'group');
  if (visibleRows.length === 0) {
    const top = groups
      .filter((g) => g.position === 'top' && laneIdx >= g.startLaneIdx && laneIdx <= g.endLaneIdx)
      .sort((a, b) => b.tier - a.tier)[0];
    if (top) return top.label;
    const bot = groups
      .filter((g) => g.position === 'bottom' && laneIdx >= g.startLaneIdx && laneIdx <= g.endLaneIdx)
      .sort((a, b) => b.tier - a.tier)[0];
    return bot ? bot.label : '';
  }

  const ordered = [
    ...visibleRows.filter((r) => r.dock === 'top'),
    ...[...visibleRows.filter((r) => r.dock === 'bottom')].reverse(),
  ];

  const vals: string[] = [];
  for (const row of ordered) {
    const v = (row.cells[laneIdx] ?? '').trim();
    if (v) vals.push(v);
  }
  return vals.join(' / ');
}
