export type ChannelColormap = 'grayscale' | 'red' | 'green' | 'cyan' | 'magenta';
export type ReferenceColor = 'red' | 'cyan' | 'magenta' | 'green';
export type StripDisplayMode = 'single' | 'dual';
export type DualColorScheme = 'red-green' | 'magenta-green' | 'cyan-magenta';
export type DisplayUnit = 'mm' | 'in' | 'pt';
export type TargetOutputDpi = 300 | 600;
export type MwUnitMode = 'header' | 'inline' | 'none';
export type FigureFontFamily =
  | 'liberation-sans'
  | 'arial'
  | 'helvetica'
  | 'calibri'
  | 'times'
  | 'georgia'
  | 'courier';

export interface FigureFontOption {
  id: FigureFontFamily;
  label: string;
  cssStack: string;
  category: 'sans' | 'serif' | 'mono';
}

export const FIGURE_FONT_OPTIONS: FigureFontOption[] = [
  {
    id: 'liberation-sans',
    label: 'Liberation Sans (Default)',
    cssStack: '"Liberation Sans", "Helvetica Neue", Arial, Helvetica, sans-serif',
    category: 'sans',
  },
  {
    id: 'arial',
    label: 'Arial',
    cssStack: 'Arial, "Liberation Sans", Helvetica, sans-serif',
    category: 'sans',
  },
  {
    id: 'helvetica',
    label: 'Helvetica Neue',
    cssStack: '"Helvetica Neue", Helvetica, "Liberation Sans", Arial, sans-serif',
    category: 'sans',
  },
  {
    id: 'calibri',
    label: 'Calibri',
    cssStack: 'Calibri, "Segoe UI", "Liberation Sans", Arial, sans-serif',
    category: 'sans',
  },
  {
    id: 'times',
    label: 'Times New Roman',
    cssStack: '"Times New Roman", Times, Georgia, serif',
    category: 'serif',
  },
  {
    id: 'georgia',
    label: 'Georgia',
    cssStack: 'Georgia, "Times New Roman", Times, serif',
    category: 'serif',
  },
  {
    id: 'courier',
    label: 'Courier New',
    cssStack: '"Courier New", Courier, monospace',
    category: 'mono',
  },
];

export function getFigureFontCssStack(family?: FigureFontFamily): string {
  const hit = FIGURE_FONT_OPTIONS.find((f) => f.id === family);
  return hit?.cssStack ?? FIGURE_FONT_OPTIONS[0].cssStack;
}

export interface DefaultLevels {
  min: number;
  max: number;
  gamma: number;
  invert: boolean;
  /** Verified provenance: `'imager'` when parsed directly from scanner metadata (vs. legacy computed defaults). */
  source?: 'imager';
  /** True when the parser intentionally enforces linear gamma = 1.0 instead of applying an embedded curve. */
  linearGammaEnforced?: boolean;
}

export interface RawChannelBuffer {
  channelName: string;
  width: number;
  height: number;
  data: Float32Array;
  min: number;
  max: number;
  p01: number;
  p15: number;
  p50: number;
  p99: number;
  p996: number;
  p999: number;
  bitDepth: number;
  sampleFormat: number;
  sha256: string;
  originalFileName: string;
  rawBytes: Uint8Array;
  /** Imager-embedded display levels parsed from scanner metadata (e.g. LI-COR _acq.txt or Bio-Rad .scn transform). Omitted when no levels are embedded. */
  defaultLevels?: DefaultLevels;
  rawEncoding?: { format: 'uint8' | 'uint16_le' | 'uint16_be' };
  tiffPageIndex?: number;
  /** Optional explicit instrument saturation ceiling for floating-point channels. */
  saturationCeiling?: number;
}

export interface AcquisitionMetadata {
  instrumentModel?: string;
  instrumentName?: string;
  resolution?: string;
  quality?: string;
  timestamp?: string;
  widthMm?: number;
  heightMm?: number;
  remarks?: string;
  rawAcqText?: string;
}

export interface BlotAsset {
  id: string;
  name: string;
  sourceFileName: string;
  sourceFullPath?: string;
  isPreview: boolean;
  width: number;
  height: number;
  channels: Record<string, RawChannelBuffer>;
  acquisition: AcquisitionMetadata;
}

export interface LevelsSettings {
  min: number;
  max: number;
  gamma: number;
  invert: boolean;
  colormap: ChannelColormap;
}

export interface DualChannelSettings {
  ch700Key: string;
  ch800Key: string;
  show700: boolean;
  show800: boolean;
  levels700: LevelsSettings;
  levels800: LevelsSettings;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MwMarker {
  id: string;
  kDa: number;
  yPx: number;
  visible: boolean;
  sourceChannel?: string;
}

export interface StripLaneMark {
  laneId: string;
  centerXPx: number;
  widthPx: number;
}

export type BackgroundMethod =
  | 'local_median'
  | 'local_average'
  | 'lane_profile'
  | 'user_roi'
  | 'none';
export type BorderSides = 'top_bottom' | 'all' | 'left_right';
export type NormalizationMode = 'none' | 'loading_control';
export type ReferenceBaselineMode = 'control_lane' | 'max_lane' | 'mean_all';

export interface BandRoiOverride {
  yPx: number;
  heightPx: number;
  xPx?: number;
  widthPx?: number;
}

export interface QuantBandSpec {
  id: string;
  baseTargetKey: string; // `${stripId}::${channelKey}`
  name: string;
}

export interface StripQuantSettings {
  enabled: boolean;
  bandYPx: number;
  bandHeightPx: number;
  laneOverrides: Record<string, BandRoiOverride>;
  userBgRoi?: CropRect;
  invertSignal?: boolean;
  customLabel?: string;
}

export interface QuantificationSettings {
  backgroundMethod: BackgroundMethod;
  borderSides: BorderSides;
  borderWidthPx: number;
  normalizationMode: NormalizationMode;
  loadingControlTargetKey: string | null;
  referenceMode: ReferenceBaselineMode;
  referenceLaneIds: string[];
  lockBandRowY: boolean;
  showBackgroundOverlay: boolean;
  perTarget: Record<string, StripQuantSettings>;
  extraBands?: QuantBandSpec[];
}

export function makeQuantTargetKey(stripId: string, channelKey: string): string {
  return `${stripId}::${channelKey}`;
}

export function makeQuantBandTargetKey(
  stripId: string,
  channelKey: string,
  bandId?: string
): string {
  return bandId ? `${stripId}::${channelKey}::${bandId}` : `${stripId}::${channelKey}`;
}

export function parseQuantTargetKey(targetKey: string): {
  stripId: string;
  channelKey: string;
  bandId?: string;
} {
  const parts = targetKey.split('::');
  return {
    stripId: parts[0] ?? '',
    channelKey: parts[1] ?? '',
    bandId: parts[2] || undefined,
  };
}

export function createDefaultQuantificationSettings(): QuantificationSettings {
  return {
    backgroundMethod: 'local_median',
    borderSides: 'top_bottom',
    borderWidthPx: 3,
    normalizationMode: 'loading_control',
    loadingControlTargetKey: null,
    referenceMode: 'control_lane',
    referenceLaneIds: [],
    lockBandRowY: true,
    showBackgroundOverlay: true,
    perTarget: {},
    extraBands: [],
  };
}

export interface AntibodyRecord {
  target: string;
  primaryVendor: string;
  primaryCatalog: string;
  primaryHost: string;
  primaryDilution: string;
  primaryIncubation: string;
  secondaryAb: string;
  secondaryDilution: string;
  notes: string;
}

export interface BlotStrip {
  id: string;
  name: string;
  subLabel?: string;
  blotId: string;
  channel: string;
  displayMode: StripDisplayMode;
  dualColorScheme: DualColorScheme;
  dualInvertBg: boolean;
  dualChannels?: DualChannelSettings;
  mergeChannel?: string;
  referenceChannel?: string;
  showReferenceOverlay: boolean;
  referenceOpacity: number;
  referenceLevels?: LevelsSettings;
  referenceColor: ReferenceColor;
  levels: LevelsSettings;
  rotationDeg: number;
  flipH: boolean;
  flipV: boolean;
  crop: CropRect;
  mwMarkers: MwMarker[];
  laneMarks?: StripLaneMark[];
  syncLanesAcrossBlot?: boolean;
  visibleInFigure: boolean;
  customHeightPt?: number;
  xOffsetPt: number;
  antibody: AntibodyRecord;
  antibodySecondaryChannel?: AntibodyRecord;
  channelAntibodies?: Record<string, AntibodyRecord>;
}

export interface LaneItem {
  id: string;
  label: string;
  isSpacer: boolean;
  color: string;
  bold: boolean;
  italic: boolean;
  xNormalized?: number;
}

export interface GroupBracket {
  id: string;
  label: string;
  position: 'top' | 'bottom';
  tier: number;
  startLaneIdx: number;
  endLaneIdx: number;
  color: string;
  bold: boolean;
  showLine: boolean;
}

export type AnnotationRowType = 'group' | 'binary' | 'text' | 'wedge' | 'divider';
export type AnnotationDock = 'top' | 'bottom' | 'after_strip';
export type GroupLineStyle = 'line' | 'bracket' | 'none';
export type BinarySymbolStyle = 'plus-minus' | 'dots';
export type WedgeDirection = 'asc' | 'desc';
export type WedgeFillStyle = 'filled' | 'outline';

export interface QuantRowBinding {
  targetKey: string;
  metric?: 'foldChange' | 'ratioToControl' | 'normalizedSignal' | 'signal';
  decimals?: number;
}

export interface LaneAnnotationRow {
  id: string;
  type: AnnotationRowType;
  dock: AnnotationDock;
  afterStripId?: string;
  quantBinding?: QuantRowBinding;
  rowLabel: string;
  rowLabelSide?: 'left' | 'right';
  cells: string[];
  respectParentSpans?: boolean;
  lineStyle?: GroupLineStyle;
  binaryStyle?: BinarySymbolStyle;
  wedgeDirection?: WedgeDirection;
  wedgeHeightPt?: number;
  wedgeFill?: WedgeFillStyle;
  angleDeg?: number;
  fontSizePt?: number;
  color: string;
  bold: boolean;
  italic: boolean;
  visible: boolean;
}

export interface FigureSettings {
  stripWidthPt: number;
  stripGapPt: number;
  borderWidthPt: number;
  borderColor: string;
  fontSizePt: number;
  proteinLabelSizePt: number;
  mwLabelSizePt: number;
  laneLabelSizePt: number;
  groupLabelSizePt: number;
  laneLabelAngleDeg: number;
  proteinLabelSide: 'right' | 'left';
  mwSide: 'left' | 'right';
  showMwHeaderKda: boolean;
  /** Controls how 'kDa' units are displayed on MW markers: 'header' (default top label), 'inline' ('50 kDa'), or 'none'. */
  mwUnitMode?: MwUnitMode;
  mwTickLengthPt: number;
  showStripBorders: boolean;
  alignStripsToLanes?: boolean;
  displayUnit?: DisplayUnit;
  targetDpi?: TargetOutputDpi;
  fontFamily?: FigureFontFamily;
  annotationRowGapPt?: number;
  annotationRowLabelSide?: 'left' | 'right';
  paddingPt: number;
  footerText: string;
  footerAlign: 'left' | 'center';
  backgroundColor: string;
}

/**
 * Resolve effective MW unit display mode while preserving older saved projects:
 * - New projects set `mwUnitMode: 'header'` explicitly.
 * - Legacy saved projects (where `mwUnitMode` is omitted) map `showMwHeaderKda: true -> 'inline'`
 *   and `showMwHeaderKda: false -> 'none'` so reopening an older figure never shifts its layout.
 */
export function resolveMwUnitMode(
  settings: Pick<FigureSettings, 'mwUnitMode' | 'showMwHeaderKda'>
): MwUnitMode {
  if (settings.mwUnitMode) {
    // Guard against callers that clone createDefaultFigureSettings() and only flip legacy showMwHeaderKda: true
    if (settings.mwUnitMode === 'header' && settings.showMwHeaderKda) return 'inline';
    return settings.mwUnitMode;
  }
  return settings.showMwHeaderKda ? 'inline' : 'none';
}

/**
 * Keep `mwUnitMode` and legacy `showMwHeaderKda` synchronized on partial FigureSettings patches.
 */
export function normalizeFigureSettingsPatch<
  T extends Partial<Pick<FigureSettings, 'mwUnitMode' | 'showMwHeaderKda'>>,
>(patch: T): T {
  if (patch.mwUnitMode !== undefined) {
    return {
      ...patch,
      showMwHeaderKda: patch.mwUnitMode === 'inline',
    };
  }
  if (patch.showMwHeaderKda !== undefined) {
    return {
      ...patch,
      mwUnitMode: patch.showMwHeaderKda ? 'inline' : 'none',
    };
  }
  return patch;
}

export interface ExperimentMetadata {
  title: string;
  figurePanel?: string;
  notebookId: string;
  date: string;
  researcher: string;
  cellLines: string;
  treatment: string;
  timepoint: string;
  lysisBuffer: string;
  proteinLoadUg: string;
  gelType: string;
  membrane: string;
  blockingBuffer: string;
  transferConditions: string;
  notesMarkdown: string;
}

export interface MetadataSuggestions {
  date?: string;
  notebookId?: string;
  title?: string;
  sourceHint?: string;
}

export interface ProjectData {
  schemaVersion: 1;
  blots: BlotAsset[];
  strips: BlotStrip[];
  lanes: LaneItem[];
  groups: GroupBracket[];
  annotationRows?: LaneAnnotationRow[];
  figureSettings: FigureSettings;
  metadata: ExperimentMetadata;
  quantification?: QuantificationSettings;
}

export const LADDER_PRESETS: Record<string, { name: string; kDas: number[]; note: string }> = {
  biorad_all_blue: {
    name: 'Bio-Rad Precision Plus All Blue',
    kDas: [250, 150, 100, 75, 50, 37, 25, 20, 15, 10],
    note: '250, 150, 100, 75*, 50*, 37, 25*, 20, 15, 10 kDa (*reference bands)',
  },
  biorad_dual: {
    name: 'Bio-Rad Precision Plus Dual Color',
    kDas: [250, 150, 100, 75, 50, 37, 25, 20, 15, 10],
    note: '250, 150, 100, 75 (pink), 50, 37, 25 (pink), 20, 15, 10 kDa',
  },
  licor_chameleon: {
    name: 'LI-COR Chameleon Duo',
    kDas: [260, 160, 125, 90, 70, 50, 38, 30, 25, 15, 8],
    note: 'Dual 700/800 nm pre-stained ladder',
  },
  pageruler_plus: {
    name: 'Thermo PageRuler Plus',
    kDas: [250, 130, 100, 70, 55, 35, 25, 15, 10],
    note: 'Prestained protein ladder',
  },
  custom: {
    name: 'Custom kDa',
    kDas: [250, 150, 100, 75, 50, 37, 25, 20, 15],
    note: 'Enter any custom molecular weight',
  },
};

/**
 * Non-binding workflow auto-suggestions for common lab protocols and secondaries.
 * Saved metadata and antibody records remain empty until chosen or typed.
 */
export const LAB_WORKFLOW_SUGGESTIONS = {
  transferConditions: ['iBlot3 (BroadRange)', 'iBlot3', 'BroadRange', 'Wet transfer 100V 1h'],
  gelType: [
    '4–20% Bio-Rad TGX',
    '4–15% Bio-Rad TGX',
    'Any kD Bio-Rad TGX',
    '10% Bio-Rad TGX',
    '12% Bio-Rad TGX',
    '4–12% Bis-Tris',
  ],
  membrane: ['iBlot3 Nitrocellulose', 'iBlot3 PVDF', 'Nitrocellulose 0.2 μm', 'PVDF 0.45 μm'],
  blockingBuffer: ['Intercept TBS', 'Intercept PBS', '5% BSA in TBST', '5% Milk in TBST'],
  lysisBuffer: ['RIPA + protease/phosphatase inhibitors', 'NP-40 lysis buffer', 'Laemmli 2×'],
  secondaryAb: ['LiCor 800 CW', 'Invitrogen AlexaFluor 680+'],
  secondaryDilution: ['1:20000', '1:15000', '1:10000'],
  primaryIncubation: ['Overnight at 4°C', '1 h at RT', '2 h at RT'],
  primaryHost: ['Rabbit', 'Mouse', 'Goat', 'Rat'],
  standardSecondaries: {
    ch800: { ab: 'LiCor 800 CW', dilution: '1:20000' },
    ch700: { ab: 'Invitrogen AlexaFluor 680+', dilution: '1:20000' },
  },
  standardProtocolMetadata: {
    gelType: '4–20% Bio-Rad TGX',
    transferConditions: 'iBlot3 (BroadRange)',
    blockingBuffer: 'Intercept TBS',
  },
} as const;

/**
 * Returns a clean, intentionally blank antibody record.
 * Example hints live strictly in UI placeholders, never in saved data.
 */
export function createDefaultAntibody(target = ''): AntibodyRecord {
  return {
    target,
    primaryVendor: '',
    primaryCatalog: '',
    primaryHost: '',
    primaryDilution: '',
    primaryIncubation: '',
    secondaryAb: '',
    secondaryDilution: '',
    notes: '',
  };
}

export function createDefaultFigureSettings(): FigureSettings {
  return {
    stripWidthPt: 340,
    stripGapPt: 8,
    borderWidthPt: 1.0,
    borderColor: '#000000',
    fontSizePt: 10,
    proteinLabelSizePt: 11,
    mwLabelSizePt: 9.5,
    laneLabelSizePt: 9.5,
    groupLabelSizePt: 10,
    laneLabelAngleDeg: -45,
    proteinLabelSide: 'right',
    mwSide: 'left',
    showMwHeaderKda: false,
    mwUnitMode: 'header',
    mwTickLengthPt: 3.5,
    showStripBorders: true,
    alignStripsToLanes: true,
    displayUnit: 'mm',
    targetDpi: 300,
    fontFamily: 'liberation-sans',
    annotationRowGapPt: 3.5,
    annotationRowLabelSide: 'left',
    paddingPt: 10,
    footerText: '',
    footerAlign: 'left',
    backgroundColor: '#FFFFFF',
  };
}

/**
 * Returns a clean, intentionally blank experiment metadata record.
 * Users fill fields themselves, apply optional filename suggestions, or import from Excel.
 */
export function createDefaultMetadata(): ExperimentMetadata {
  return {
    title: '',
    figurePanel: '',
    notebookId: '',
    date: '',
    researcher: '',
    cellLines: '',
    treatment: '',
    timepoint: '',
    lysisBuffer: '',
    proteinLoadUg: '',
    gelType: '',
    membrane: '',
    blockingBuffer: '',
    transferConditions: '',
    notesMarkdown: '',
  };
}

/**
 * Extracts non-binding suggestions from filenames and LI-COR metadata.
 * E.g. `20261020_NB00123_Blots.zip` -> date `2026-10-20`, notebookId `NB00123`.
 */
export function parseFilenameSuggestions(
  fileName: string,
  remarks?: string,
  timestamp?: string
): MetadataSuggestions {
  const suggestions: MetadataSuggestions = { sourceHint: fileName };

  // Date: YYYYMMDD or YYYY-MM-DD in filename, else iBright MMDDYYYY, else timestamp
  const dateCompact = fileName.match(/\b(20\d{2})(\d{2})(\d{2})\b/);
  const dateDash = fileName.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  const dateUs = fileName.match(/(?:^|[_\-\s])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(20\d{2})(?:[_\-\s.]|$)/);
  if (dateCompact) {
    suggestions.date = `${dateCompact[1]}-${dateCompact[2]}-${dateCompact[3]}`;
  } else if (dateDash) {
    suggestions.date = `${dateDash[1]}-${dateDash[2]}-${dateDash[3]}`;
  } else if (dateUs) {
    suggestions.date = `${dateUs[3]}-${dateUs[1]}-${dateUs[2]}`;
  } else if (timestamp && /^\d{4}-\d{2}-\d{2}/.test(timestamp)) {
    suggestions.date = timestamp.slice(0, 10);
  }

  // Notebook ID: e.g. NB00123, ELN-03-042, NB123, ELN-042
  const nbMatch = (remarks || fileName).match(/\b([A-Z]{2,5}[-_]?\d{2,4}[-_]?\d{2,4})\b/);
  if (nbMatch) {
    suggestions.notebookId = nbMatch[1];
  } else {
    const nbInFile = fileName.match(/\b([A-Z]{2,5}\d{3,6})\b/);
    if (nbInFile) suggestions.notebookId = nbInFile[1];
  }

  if (remarks && remarks.trim()) {
    suggestions.title = remarks.trim();
  } else {
    const cleaned = fileName
      .replace(/\.(zip|mscn|scn|tiff?|png|jpe?g|webp)$/i, '')
      .replace(/^\d{8}[_-]?/, '')
      .replace(/[_-]?blots?$/i, '')
      .replace(/^[_-]+|[_-]+$/g, '')
      .trim();
    if (cleaned) suggestions.title = cleaned;
  }

  return suggestions;
}

export function makeId(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}

const COLORIMETRIC_OR_LADDER_CHANNELS = new Set([
  'colorimetric',
  'white',
  'visible',
  'brightfield',
  'marker',
  'ladder',
]);

const NAMED_CHANNEL_LABELS: Record<string, string> = {
  gray: 'Gray',
  chemi: 'Chemi',
  chemiluminescence: 'Chemi',
  colorimetric: 'Colorimetric',
  white: 'White',
  visible: 'Visible',
  brightfield: 'Brightfield',
  marker: 'Marker',
  ladder: 'Ladder',
  'stain-free': 'Stain-Free',
  stainfree: 'Stain-Free',
  'nucleic-acid': 'Nucleic Acid',
  'protein-gel': 'Protein Gel',
  cy2: 'Cy2',
  cy3: 'Cy3',
  cy5: 'Cy5',
  cy7: 'Cy7',
  dapi: 'DAPI',
  fitc: 'FITC',
  tritc: 'TRITC',
  gfp: 'GFP',
  rfp: 'RFP',
  red: 'Red',
  green: 'Green',
  blue: 'Blue',
  txr: 'TxR',
  'far-red': 'Far-Red',
  'near-ir': 'Near-IR',
};

/**
 * Format a channel key for display in UI labels, tables, and exports.
 * Pure numeric keys (e.g. '700', '800', '488') render as '<key> nm'.
 */
export function formatChannelDisplayName(channelKey: string): string {
  const trimmed = channelKey.trim();
  if (/^\d+$/.test(trimmed)) return `${trimmed} nm`;
  const lower = trimmed.toLowerCase();
  if (NAMED_CHANNEL_LABELS[lower]) return NAMED_CHANNEL_LABELS[lower];
  return trimmed
    .replace(/[_-]+/g, ' ')
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/**
 * Returns true for visible/brightfield/colorimetric/marker channels typically used as MW ladders.
 */
export function isColorimetricOrLadderChannel(channelKey: string): boolean {
  return COLORIMETRIC_OR_LADDER_CHANNELS.has(channelKey.trim().toLowerCase());
}

/**
 * Pick the preferred molecular-weight ladder / reference channel on a blot.
 * Prefers LI-COR '700', then colorimetric/marker/visible channels, then the first other channel.
 */
export function pickPreferredLadderChannel(
  blot: BlotAsset,
  excludeKey?: string
): string | undefined {
  const keys = Object.keys(blot.channels).filter((k) => k !== excludeKey);
  if (keys.length === 0) return undefined;
  if (keys.includes('700')) return '700';
  const ladder = keys.find((k) => isColorimetricOrLadderChannel(k));
  if (ladder) return ladder;
  return keys[0];
}

/**
 * Pick the preferred primary target/signal channel on a blot.
 * Prefers LI-COR '800', then 'chemi', then any non-ladder / non-'700' channel, then first available.
 */
export function pickPreferredSignalChannel(blot: BlotAsset): string {
  const keys = Object.keys(blot.channels);
  if (keys.length === 0) return 'gray';
  if (keys.includes('800')) return '800';
  const chemi = keys.find((k) => {
    const l = k.toLowerCase();
    return l === 'chemi' || l.startsWith('chemi');
  });
  if (chemi) return chemi;
  const nonLadder = keys.find((k) => k !== '700' && !isColorimetricOrLadderChannel(k));
  if (nonLadder) return nonLadder;
  return keys[0];
}

/**
 * Pick two distinct channel keys for dual-channel display.
 * Guarantees ch700Key !== ch800Key even for non-standard pairs like ['800', 'white'].
 * Places colorimetric/ladder reference channels in slot 1 (ch700Key) and signal in slot 2 (ch800Key).
 */
export function resolveDualChannelPair(
  blot: BlotAsset
): { ch700Key: string; ch800Key: string } | null {
  const keys = Object.keys(blot.channels).sort();
  if (keys.length < 2) return null;
  if (keys.includes('700') && keys.includes('800')) {
    return { ch700Key: '700', ch800Key: '800' };
  }
  const ladderKey = keys.find((k) => isColorimetricOrLadderChannel(k));
  const signalKey = keys.find((k) => !isColorimetricOrLadderChannel(k));
  if (ladderKey && signalKey) {
    return { ch700Key: ladderKey, ch800Key: signalKey };
  }
  if (keys.includes('800')) {
    const other = keys.find((k) => k !== '800')!;
    return { ch700Key: other, ch800Key: '800' };
  }
  if (keys.includes('700')) {
    const other = keys.find((k) => k !== '700')!;
    return { ch700Key: '700', ch800Key: other };
  }
  return { ch700Key: keys[0], ch800Key: keys[1] };
}

/**
 * Return the ordered list of physical channel keys contributing to a strip's rendered pixels.
 */
export function getStripContributingChannels(strip: BlotStrip, blot?: BlotAsset): string[] {
  const raw: string[] = [];
  if (strip.displayMode === 'dual' && strip.dualChannels) {
    if (strip.dualChannels.show700) raw.push(strip.dualChannels.ch700Key);
    if (strip.dualChannels.show800) raw.push(strip.dualChannels.ch800Key);
  } else {
    raw.push(strip.channel);
  }
  const unique: string[] = [];
  for (const ch of raw) {
    if (!ch || unique.includes(ch)) continue;
    if (blot && !blot.channels[ch]) continue;
    unique.push(ch);
  }
  return unique;
}

/**
 * Map every contributing channel of a strip to its raw source SHA-256 digest.
 */
export function getStripChannelHashes(
  strip: BlotStrip,
  blot?: BlotAsset
): Record<string, string> {
  const hashes: Record<string, string> = {};
  if (!blot) return hashes;
  for (const chKey of getStripContributingChannels(strip, blot)) {
    const ch = blot.channels[chKey];
    if (ch?.sha256) hashes[chKey] = ch.sha256;
  }
  return hashes;
}

/**
 * Format a channel-to-SHA-256 map for tabular audit exports.
 */
export function formatStripChannelHashes(
  hashes: Record<string, string>,
  shortLen?: number
): string {
  const entries = Object.entries(hashes);
  if (entries.length === 0) return '';
  const fmt = (h: string) => (shortLen ? h.slice(0, shortLen) : h);
  if (entries.length === 1) return fmt(entries[0][1]);
  return entries.map(([k, h]) => `${k}:${fmt(h)}`).join('; ');
}

/**
 * Read the antibody record associated with a physical channel on a strip.
 * Prefers `strip.channelAntibodies[channelKey]` and falls back to legacy fields when absent.
 */
export function getStripAntibodyForChannel(
  strip: BlotStrip,
  channelKey: string
): AntibodyRecord {
  if (strip.channelAntibodies && strip.channelAntibodies[channelKey]) {
    return strip.channelAntibodies[channelKey];
  }
  if (strip.displayMode === 'dual' && strip.dualChannels) {
    if (channelKey === strip.dualChannels.ch800Key) {
      return strip.antibodySecondaryChannel ?? createDefaultAntibody('');
    }
    if (channelKey === strip.dualChannels.ch700Key) {
      return strip.antibody;
    }
    return createDefaultAntibody('');
  }
  if (channelKey === strip.channel) {
    return strip.antibody;
  }
  return createDefaultAntibody('');
}

/**
 * Clone `strip.channelAntibodies`, seeding any currently bound slot from legacy fields if missing.
 */
export function seedStripChannelAntibodies(strip: BlotStrip): Record<string, AntibodyRecord> {
  const map: Record<string, AntibodyRecord> = {};
  if (strip.channelAntibodies) {
    for (const [k, v] of Object.entries(strip.channelAntibodies)) {
      map[k] = { ...v };
    }
  }
  if (strip.displayMode === 'dual' && strip.dualChannels) {
    if (!map[strip.dualChannels.ch700Key]) {
      map[strip.dualChannels.ch700Key] = { ...strip.antibody };
    }
    if (
      strip.antibodySecondaryChannel &&
      !map[strip.dualChannels.ch800Key]
    ) {
      map[strip.dualChannels.ch800Key] = { ...strip.antibodySecondaryChannel };
    }
  } else if (strip.channel && !map[strip.channel]) {
    map[strip.channel] = { ...strip.antibody };
  }
  return map;
}

/**
 * Keep `channelAntibodies` authoritative and mirror currently active slots back onto legacy fields.
 */
export function syncStripLegacyAntibodies(strip: BlotStrip): BlotStrip {
  const map = seedStripChannelAntibodies(strip);
  if (strip.displayMode === 'dual' && strip.dualChannels) {
    const ab700 = map[strip.dualChannels.ch700Key] ?? createDefaultAntibody('');
    const ab800 = map[strip.dualChannels.ch800Key] ?? createDefaultAntibody('');
    map[strip.dualChannels.ch700Key] = ab700;
    map[strip.dualChannels.ch800Key] = ab800;
    return {
      ...strip,
      channelAntibodies: map,
      antibody: ab700,
      antibodySecondaryChannel: ab800,
    };
  }
  const abPrimary = map[strip.channel] ?? createDefaultAntibody('');
  map[strip.channel] = abPrimary;
  return {
    ...strip,
    channelAntibodies: map,
    antibody: abPrimary,
  };
}

/**
 * Helper to format strip channel description for tables, audit logs, and badges.
 */
export function formatStripChannelLabel(strip: BlotStrip): string {
  if (strip.displayMode === 'dual' && strip.dualChannels) {
    const active: string[] = [];
    if (strip.dualChannels.show700) active.push(strip.dualChannels.ch700Key);
    if (strip.dualChannels.show800) active.push(strip.dualChannels.ch800Key);
    if (active.length === 2) {
      if (active.every((k) => /^\d+$/.test(k.trim()))) {
        return `${active[0]}+${active[1]} nm (${strip.dualColorScheme})`;
      }
      return `${formatChannelDisplayName(active[0])}+${formatChannelDisplayName(active[1])} (${strip.dualColorScheme})`;
    }
    if (active.length === 1) return formatChannelDisplayName(active[0]);
  }
  return formatChannelDisplayName(strip.channel);
}

export function isStripLinear(strip: BlotStrip): boolean {
  if (strip.displayMode === 'dual' && strip.dualChannels) {
    const ok700 = !strip.dualChannels.show700 || Math.abs(strip.dualChannels.levels700.gamma - 1) < 0.01;
    const ok800 = !strip.dualChannels.show800 || Math.abs(strip.dualChannels.levels800.gamma - 1) < 0.01;
    return ok700 && ok800;
  }
  return Math.abs(strip.levels.gamma - 1) < 0.01;
}
