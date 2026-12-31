export type ChannelColormap = 'grayscale' | 'red' | 'green' | 'cyan' | 'magenta';
export type ReferenceColor = 'red' | 'cyan' | 'magenta' | 'green';

export interface DefaultLevels {
  min: number;
  max: number;
  gamma: number;
  invert: boolean;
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
  defaultLevels?: DefaultLevels;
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
  visibleInFigure: boolean;
  customHeightPt?: number;
  xOffsetPt: number;
  antibody: AntibodyRecord;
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
  mwTickLengthPt: number;
  showStripBorders: boolean;
  paddingPt: number;
  footerText: string;
  footerAlign: 'left' | 'center';
  backgroundColor: string;
}

export interface ExperimentMetadata {
  title: string;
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

export interface ProjectData {
  schemaVersion: 1;
  blots: BlotAsset[];
  strips: BlotStrip[];
  lanes: LaneItem[];
  groups: GroupBracket[];
  figureSettings: FigureSettings;
  metadata: ExperimentMetadata;
}

export const LADDER_PRESETS: Record<string, { name: string; kDas: number[]; note: string }> = {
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

export function createDefaultAntibody(target = ''): AntibodyRecord {
  return {
    target,
    primaryVendor: '',
    primaryCatalog: '',
    primaryHost: '',
    primaryDilution: '1:1000',
    primaryIncubation: 'Overnight at 4°C',
    secondaryAb: '',
    secondaryDilution: '1:10000',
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
    mwTickLengthPt: 3.5,
    showStripBorders: true,
    paddingPt: 18,
    footerText: '',
    footerAlign: 'left',
    backgroundColor: '#FFFFFF',
  };
}

export function createDefaultMetadata(): ExperimentMetadata {
  return {
    title: 'Untitled Western Blot',
    notebookId: '',
    date: new Date().toISOString().slice(0, 10),
    researcher: '',
    cellLines: '',
    treatment: '',
    timepoint: '',
    lysisBuffer: 'RIPA + protease/phosphatase inhibitors',
    proteinLoadUg: '20',
    gelType: '4–12% Bis-Tris',
    membrane: 'Nitrocellulose (0.2 μm)',
    blockingBuffer: 'LI-COR Intercept (TBS)',
    transferConditions: 'Semi-dry / wet transfer',
    notesMarkdown: '',
  };
}

export function makeId(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}
