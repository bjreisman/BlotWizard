import { create } from 'zustand';
import {
  type DisplayUnit,
  type AnnotationDock,
  type AnnotationRowType,
  type AntibodyRecord,
  type BandRoiOverride,
  type BlotAsset,
  type BlotStrip,
  type CropRect,
  type DualChannelSettings,
  type DualColorScheme,
  type ExperimentMetadata,
  type FigureSettings,
  type GroupBracket,
  type LaneAnnotationRow,
  type LaneItem,
  type LevelsSettings,
  type MetadataSuggestions,
  type MwMarker,
  type ProjectData,
  type QuantBandSpec,
  type QuantificationSettings,
  type StripDisplayMode,
  type StripLaneMark,
  type StripQuantSettings,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  createDefaultQuantificationSettings,
  formatChannelDisplayName,
  makeId,
  makeQuantBandTargetKey,
  normalizeFigureSettingsPatch,
  parseFilenameSuggestions,
  parseQuantTargetKey,
  pickPreferredLadderChannel,
  resolveDualChannelPair,
  seedStripChannelAntibodies,
  syncStripLegacyAntibodies,
} from '../types/project';
import {
  applyImportedExcelToProject,
  importExcelMetadataBytes,
} from '../lib/excelMetadata';
import {
  type LabelCollisionInfo,
  computeAlignmentCropChangeSignature,
  computeFigureLayout,
  computeLabelCollisionSignature,
  suggestReadableLaneTypography,
} from '../lib/figureLayout';
import { computeAutoLevels, getRotatedDimensions } from '../lib/imageRenderer';
import {
  type AnnotationPresetId,
  buildAnnotationPreset,
  createAnnotationRow,
  migrateLegacyLanesAndGroups,
  parseClipboardTableToAnnotationRows,
  removeLaneFromAnnotationRows,
  syncAnnotationRowsToLaneCount,
} from '../lib/laneAnnotations';
import {
  autoDetectLanesForStrip,
  createEvenLaneMarks,
  resolveStripLaneMarks,
  stripsShareHorizontalGel,
} from '../lib/laneDetection';
import { importBlotFiles } from '../lib/licorParser';
import { exportProjectBundle, importProjectBundle } from '../lib/projectBundle';
import {
  autoFitBandRois,
  fitBandRoisAtY,
  getDefaultStripQuantSettings,
  listQuantTargets,
} from '../lib/quantification';
import {
  checkLocalFsAvailable,
  clearCachedWorkspaceDirHandle,
  inspectWorkspaceDir,
  localFileToFile,
  pickLocalFilesWithPaths,
  pickWorkspaceFolder,
  readLocalProjectBundle,
  suggestWorkspaceDir,
} from '../lib/workspaceFs';
import { saveWorkspaceFolder } from '../lib/workspaceSaver';
import {
  type CustomLadderPreset,
  type DropdownOptionField,
  type LabWorkflowDefaults,
  type SavedFigureStyleDefaults,
  type UserPreferences,
  applyFigureStyleDefaults,
  clearUserPreferences,
  createFactoryUserPreferences,
  extractFigureStyleDefaults,
  loadUserPreferences,
  parseImportedUserPreferences,
  recordCustomDropdownOption,
  resolveLadderPreset,
  saveUserPreferences,
} from '../lib/userPreferences';

export type WorkspaceTab = 'import' | 'blots' | 'figure' | 'quantify' | 'export';
export type EditorTool = 'crop' | 'horizon' | 'mw' | 'lanes';
export type AppTheme = 'light' | 'dark';

export interface PendingOverwriteConfirm {
  baseDir: string;
  existingFiles: string[];
  existingTitle?: string;
  existingNotebookId?: string;
  isDifferentProject: boolean;
}

export interface PendingAlignmentReviewItem {
  stripId: string;
  stripName: string;
  requestedCrop: CropRect;
  visibleCrop: CropRect;
  revealsOutside: boolean;
  excludesRequested: boolean;
  incompleteCoverage: boolean;
}

export interface PendingAlignmentReview {
  signature: string;
  actionLabel: string;
  items: PendingAlignmentReviewItem[];
  checkLabelCollisions?: boolean;
  onConfirm: () => Promise<void> | void;
}

export interface PendingLabelCollisionReview {
  signature: string;
  actionLabel: string;
  collisions: LabelCollisionInfo[];
  stripWidthPt: number;
  unit: DisplayUnit;
  onConfirm: () => Promise<void> | void;
}

/**
 * Canonical source-blot resolver shared by the store and sidebar UI.
 * Hidden previews (`isPreview && !showPreviews`) can never become the active source for new strips.
 */
export function resolveActiveSourceBlotId(params: {
  blots: BlotAsset[];
  strips: BlotStrip[];
  selectedStripId: string | null;
  selectedBlotId: string | null;
  showPreviews: boolean;
  preferSelectedStrip?: boolean;
}): string | null {
  const eligible = params.showPreviews
    ? params.blots
    : params.blots.filter((b) => !b.isPreview);
  const isEligible = (id: string | null | undefined): id is string =>
    Boolean(id && eligible.some((b) => b.id === id));
  const stripBlotId = params.selectedStripId
    ? (params.strips.find((s) => s.id === params.selectedStripId)?.blotId ?? null)
    : null;

  if (params.preferSelectedStrip) {
    if (isEligible(stripBlotId)) return stripBlotId;
    if (isEligible(params.selectedBlotId)) return params.selectedBlotId;
    return eligible[0]?.id ?? null;
  }

  if (isEligible(params.selectedBlotId)) return params.selectedBlotId;
  if (isEligible(stripBlotId)) return stripBlotId;
  return eligible[0]?.id ?? null;
}

export function hasOpenModalDialog(
  state: Pick<
    ProjectStore,
    | 'preferencesModalOpen'
    | 'aboutModalOpen'
    | 'exportModalOpen'
    | 'pendingOverwriteConfirm'
    | 'pendingAlignmentReview'
    | 'pendingLabelCollisionReview'
  >
): boolean {
  return Boolean(
    state.preferencesModalOpen ||
      state.aboutModalOpen ||
      state.exportModalOpen ||
      state.pendingOverwriteConfirm ||
      state.pendingAlignmentReview ||
      state.pendingLabelCollisionReview
  );
}

function readInitialTheme(): AppTheme {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem('blotwizard_theme');
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function applyThemeToDom(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  el.dataset.theme = theme;
  el.classList.remove('light', 'dark');
  el.classList.add(theme);
  el.style.colorScheme = theme;
  try {
    window.localStorage.setItem('blotwizard_theme', theme);
  } catch {
    // ignore storage errors
  }
}

interface Snapshot {
  strips: BlotStrip[];
  lanes: LaneItem[];
  groups: GroupBracket[];
  annotationRows: LaneAnnotationRow[];
  figureSettings: FigureSettings;
  quantification: QuantificationSettings;
}

interface ProjectStore {
  blots: BlotAsset[];
  strips: BlotStrip[];
  lanes: LaneItem[];
  groups: GroupBracket[];
  annotationRows: LaneAnnotationRow[];
  figureSettings: FigureSettings;
  metadata: ExperimentMetadata;
  quantification: QuantificationSettings;
  metadataSuggestions: MetadataSuggestions | null;

  localFsAvailable: boolean;
  sourceParentDir: string | null;
  workspaceDirPath: string | null;
  lastSavedFiles: string[];
  linkedTiffPaths: Record<string, string>;
  isSavingWorkspace: boolean;
  pendingOverwriteConfirm: PendingOverwriteConfirm | null;
  reviewedAlignmentCropSignature: string | null;
  pendingAlignmentReview: PendingAlignmentReview | null;
  reviewedLabelCollisionSignature: string | null;
  pendingLabelCollisionReview: PendingLabelCollisionReview | null;

  activeTab: WorkspaceTab;
  theme: AppTheme;
  selectedBlotId: string | null;
  selectedStripId: string | null;
  editorTool: EditorTool;
  activeMwPreset: string;
  activeMwKda: number;
  showLaneGuides: boolean;
  showSaturation: boolean;
  showPreviews: boolean;
  showClipOverflow: boolean;
  exportModalOpen: boolean;
  aboutModalOpen: boolean;
  preferencesModalOpen: boolean;
  userPreferences: UserPreferences;

  isImporting: boolean;
  importError: string | null;
  toastMessage: string | null;

  past: Snapshot[];
  future: Snapshot[];

  // Actions
  initLocalEnv: () => Promise<void>;
  setTheme: (theme: AppTheme) => void;
  toggleTheme: () => void;
  setActiveTab: (tab: WorkspaceTab) => void;
  setSelectedBlotId: (id: string | null) => void;
  setSelectedStripId: (id: string | null) => void;
  setEditorTool: (tool: EditorTool) => void;
  setActiveMwPreset: (preset: string) => void;
  setActiveMwKda: (kDa: number) => void;
  setShowLaneGuides: (v: boolean) => void;
  setShowSaturation: (v: boolean) => void;
  setShowPreviews: (v: boolean) => void;
  setShowClipOverflow: (v: boolean) => void;
  setExportModalOpen: (v: boolean) => void;
  setAboutModalOpen: (v: boolean) => void;
  setPreferencesModalOpen: (v: boolean) => void;
  saveCurrentFigureAsDefault: () => void;
  updateFigureStyleDefaults: (
    patch: Partial<SavedFigureStyleDefaults>,
    applyToCurrent?: boolean
  ) => void;
  applySavedFigureStyleDefaults: () => void;
  updateWorkflowDefaults: (
    patch: Partial<Omit<LabWorkflowDefaults, 'customOptions' | 'customLadders'>>
  ) => void;
  addCustomLadder: (
    name: string,
    kDas: number[],
    setAsDefault?: boolean
  ) => CustomLadderPreset | null;
  removeCustomLadder: (id: string) => void;
  rememberDropdownOption: (field: DropdownOptionField, value: string) => void;
  removeCustomDropdownOption: (field: DropdownOptionField, value: string) => void;
  importUserPreferencesJson: (rawText: string) => { ok: boolean; error?: string };
  resetUserPreferences: () => void;
  clearError: () => void;
  showToast: (msg: string) => void;

  undo: () => void;
  redo: () => void;
  pushUndoSnapshot: () => void;

  importViaNativeOrFallback: () => Promise<boolean>;
  openSavedSessionViaNativeOrFallback: () => Promise<boolean>;
  importFiles: (files: FileList | File[], sourceHints?: Record<string, { fullPath: string; parentDir: string }>) => Promise<void>;
  importExcelFile: (file: File) => Promise<void>;
  mergeBlotsAsChannels: (blotIds: string[]) => string | null;
  removeBlot: (blotId: string) => void;

  chooseWorkspaceFolder: () => Promise<void>;
  saveAllToWorkspace: (options?: { forceOverwrite?: boolean }) => Promise<void>;
  confirmWorkspaceOverwrite: () => Promise<void>;
  cancelWorkspaceOverwrite: () => void;
  chooseDifferentFolderAndSave: () => Promise<void>;
  runWithAlignmentReview: (
    actionLabel: string,
    fn: () => Promise<void> | void,
    options?: { checkLabelCollisions?: boolean }
  ) => Promise<void>;
  approveAlignmentReview: () => Promise<void>;
  cancelAlignmentReview: () => void;
  disableAlignmentFromReview: () => void;
  approveLabelCollisionReview: () => Promise<void>;
  cancelLabelCollisionReview: () => void;
  autoFitLabelsFromReview: () => void;

  applyMetadataSuggestions: () => void;
  dismissMetadataSuggestions: () => void;

  createStripFromBlot: (
    blotId: string,
    channel: string,
    options?: { name?: string; displayMode?: StripDisplayMode; cropOverride?: CropRect }
  ) => string;
  duplicateStrip: (stripId: string, targetChannel?: string, offsetY?: number) => string | null;
  updateStrip: (stripId: string, patch: Partial<BlotStrip>, recordUndo?: boolean) => void;
  updateStripLevels: (stripId: string, patch: Partial<LevelsSettings>, recordUndo?: boolean) => void;
  updateStripAntibody: (stripId: string, patch: Partial<AntibodyRecord>, secondaryChannel?: boolean) => void;
  setStripDisplayMode: (stripId: string, mode: StripDisplayMode) => void;
  toggleStripDualChannel: (stripId: string, channelKey: string) => void;
  updateStripDualLevels: (
    stripId: string,
    which: '700' | '800',
    patch: Partial<LevelsSettings>,
    recordUndo?: boolean
  ) => void;
  setStripDualScheme: (stripId: string, scheme: DualColorScheme) => void;
  updateStripCrop: (stripId: string, crop: CropRect, recordUndo?: boolean) => void;
  removeStrip: (stripId: string) => void;
  moveStrip: (stripId: string, dir: -1 | 1) => void;

  addMwMarker: (stripId: string, kDa: number, yPx: number) => void;
  updateMwMarker: (stripId: string, markerId: string, patch: Partial<MwMarker>) => void;
  removeMwMarker: (stripId: string, markerId: string) => void;

  setStripLaneMarks: (
    stripId: string,
    marks: StripLaneMark[],
    options?: { syncSameBlot?: boolean; recordUndo?: boolean }
  ) => void;
  autoDetectStripLanes: (stripId: string, options?: { detectCount?: boolean }) => void;
  distributeStripLanesEvenly: (stripId: string) => void;
  copyStripLanesToSameBlot: (stripId: string) => void;

  updateQuantificationSettings: (patch: Partial<QuantificationSettings>, recordUndo?: boolean) => void;
  updateStripQuantSettings: (targetKey: string, patch: Partial<StripQuantSettings>, recordUndo?: boolean) => void;
  updateBandRoiOverride: (
    targetKey: string,
    laneId: string,
    override: Partial<BandRoiOverride>,
    recordUndo?: boolean
  ) => void;
  autoFitQuantBandRois: (targetKey: string) => void;
  autoFitAllQuantBandRois: () => void;
  resetQuantTargetRois: (targetKey: string) => void;
  pickQuantBandAtY: (targetKey: string, yPx: number) => void;
  setQuantBandHeight: (targetKey: string, heightPx: number) => void;
  addExtraQuantBand: (baseTargetKey: string, options?: { name?: string; clickYPx?: number }) => string | null;
  renameQuantBand: (targetKey: string, name: string) => void;
  removeExtraQuantBand: (targetKey: string) => void;

  setLaneCount: (count: number) => void;
  setLanesFromText: (text: string) => void;
  updateLane: (laneId: string, patch: Partial<LaneItem>) => void;
  addLane: (isSpacer?: boolean) => void;
  removeLane: (laneId: string) => void;

  addGroupBracket: (position: 'top' | 'bottom') => void;
  updateGroupBracket: (groupId: string, patch: Partial<GroupBracket>) => void;
  removeGroupBracket: (groupId: string) => void;

  setAnnotationRows: (rows: LaneAnnotationRow[], recordUndo?: boolean) => void;
  addAnnotationRow: (type: AnnotationRowType, dock?: AnnotationDock) => string;
  updateAnnotationRow: (rowId: string, patch: Partial<LaneAnnotationRow>) => void;
  updateAnnotationCell: (rowId: string, laneIdx: number, value: string, recordUndo?: boolean) => void;
  fillAnnotationRowRange: (rowId: string, startIdx: number, endIdx: number, value: string) => void;
  moveAnnotationRow: (rowId: string, dir: -1 | 1) => void;
  toggleAnnotationRowDock: (rowId: string) => void;
  duplicateAnnotationRow: (rowId: string) => void;
  removeAnnotationRow: (rowId: string) => void;
  convertLegacyLabelsToTable: () => void;
  clearAnnotationTable: () => void;
  applyAnnotationPreset: (presetId: AnnotationPresetId) => void;
  importAnnotationTableFromPaste: (
    rawText: string,
    options?: {
      transpose?: boolean;
      hasRowHeaders?: boolean | 'auto';
      dock?: AnnotationDock;
      mode?: 'replace' | 'append';
      resizeLanesToMatch?: boolean;
    }
  ) => number;

  updateFigureSettings: (patch: Partial<FigureSettings>) => void;
  updateMetadata: (patch: Partial<ExperimentMetadata>) => void;

  getProjectData: () => ProjectData;
  saveBundle: () => Promise<Uint8Array>;
  loadBundle: (file: File) => Promise<void>;
}

const MAX_UNDO = 40;

function takeSnapshot(state: ProjectStore): Snapshot {
  return {
    strips: structuredClone(state.strips),
    lanes: structuredClone(state.lanes),
    groups: structuredClone(state.groups),
    annotationRows: structuredClone(state.annotationRows),
    figureSettings: structuredClone(state.figureSettings),
    quantification: structuredClone(state.quantification),
  };
}

function rebindLaneMarksIfSameCount(
  strips: BlotStrip[],
  oldLanes: LaneItem[],
  newLanes: LaneItem[]
): BlotStrip[] {
  if (oldLanes.length !== newLanes.length) return strips;
  return strips.map((st) => {
    if (!st.laneMarks || st.laneMarks.length === 0) return st;
    const resolved = resolveStripLaneMarks(st, oldLanes);
    return {
      ...st,
      laneMarks: resolved.map((m, i) => ({
        ...m,
        laneId: newLanes[i].id,
      })),
    };
  });
}

function pruneQuantOverrides(
  quant: QuantificationSettings,
  validIds: Set<string>
): QuantificationSettings {
  const nextPer: Record<string, StripQuantSettings> = {};
  for (const [key, val] of Object.entries(quant.perTarget)) {
    const nextOverrides: Record<string, BandRoiOverride> = {};
    for (const [laneId, ov] of Object.entries(val.laneOverrides ?? {})) {
      if (validIds.has(laneId)) nextOverrides[laneId] = ov;
    }
    nextPer[key] = { ...val, laneOverrides: nextOverrides };
  }
  // Preserve referenceLaneIds intact whenever any selected reference lane is removed or made spacer
  // so computeProjectQuantification flags referenceWarning until the user reconfirms.
  return {
    ...quant,
    perTarget: nextPer,
  };
}

function makeDefaultLanes(count = 3): LaneItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: makeId('lane'),
    label: `Sample ${i + 1}`,
    isSpacer: false,
    color: '#000000',
    bold: false,
    italic: false,
  }));
}

function initDualChannels(blot: BlotAsset): DualChannelSettings | undefined {
  const pair = resolveDualChannelPair(blot);
  if (!pair) return undefined;
  const { ch700Key, ch800Key } = pair;
  const l700 = computeAutoLevels(blot.channels[ch700Key], false);
  const l800 = computeAutoLevels(blot.channels[ch800Key], false);
  return {
    ch700Key,
    ch800Key,
    show700: true,
    show800: true,
    levels700: { ...l700, invert: false, colormap: 'red' },
    levels800: { ...l800, invert: false, colormap: 'green' },
  };
}

function normalizeImportedStrip(strip: BlotStrip): BlotStrip {
  return {
    ...strip,
    displayMode: strip.displayMode ?? 'single',
    dualColorScheme: strip.dualColorScheme ?? 'red-green',
    dualInvertBg: strip.dualInvertBg ?? false,
  };
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
const initialUserPreferences = loadUserPreferences();

export const useProjectStore = create<ProjectStore>((set, get) => ({
  blots: [],
  strips: [],
  lanes: makeDefaultLanes(3),
  groups: [],
  annotationRows: [],
  figureSettings: applyFigureStyleDefaults(
    createDefaultFigureSettings(),
    initialUserPreferences.figureStyle
  ),
  metadata: createDefaultMetadata(),
  quantification: createDefaultQuantificationSettings(),
  metadataSuggestions: null,

  localFsAvailable: false,
  sourceParentDir: null,
  workspaceDirPath: null,
  lastSavedFiles: [],
  linkedTiffPaths: {},
  isSavingWorkspace: false,
  pendingOverwriteConfirm: null,
  reviewedAlignmentCropSignature: null,
  pendingAlignmentReview: null,
  reviewedLabelCollisionSignature: null,
  pendingLabelCollisionReview: null,

  activeTab: 'import',
  theme: readInitialTheme(),
  selectedBlotId: null,
  selectedStripId: null,
  editorTool: 'crop',
  activeMwPreset: initialUserPreferences.workflow.defaultMwPreset,
  activeMwKda: 37,
  showLaneGuides: true,
  showSaturation: false,
  showPreviews: false,
  showClipOverflow: false,
  exportModalOpen: false,
  aboutModalOpen: false,
  preferencesModalOpen: false,
  userPreferences: initialUserPreferences,

  isImporting: false,
  importError: null,
  toastMessage: null,

  past: [],
  future: [],

  initLocalEnv: async () => {
    const status = await checkLocalFsAvailable();
    set({ localFsAvailable: status.available });
    if (typeof window !== 'undefined' && status.available) {
      const openPath = new URLSearchParams(window.location.search).get('open');
      if (openPath && openPath.trim()) {
        set({ isImporting: true, importError: null });
        try {
          const picked = await readLocalProjectBundle(openPath.trim());
          await get().loadBundle(localFileToFile(picked));
          set({
            sourceParentDir: picked.parentDir,
            workspaceDirPath: null,
            isImporting: false,
          });
        } catch (err) {
          set({
            isImporting: false,
            importError: `Could not open project bundle from URL: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }
  },

  setTheme: (theme) => {
    applyThemeToDom(theme);
    set({ theme });
  },

  toggleTheme: () => {
    const next: AppTheme = get().theme === 'light' ? 'dark' : 'light';
    applyThemeToDom(next);
    set({ theme: next });
  },

  setActiveTab: (activeTab) => set({ activeTab }),
  setSelectedBlotId: (selectedBlotId) => set({ selectedBlotId }),
  setSelectedStripId: (selectedStripId) => {
    const s = get();
    const nextBlotId = resolveActiveSourceBlotId({
      blots: s.blots,
      strips: s.strips,
      selectedStripId,
      selectedBlotId: s.selectedBlotId,
      showPreviews: s.showPreviews,
      preferSelectedStrip: true,
    });
    set({
      selectedStripId,
      selectedBlotId: nextBlotId,
    });
  },
  setEditorTool: (editorTool) => set({ editorTool }),
  setActiveMwPreset: (activeMwPreset) => {
    const cur = get().userPreferences;
    const validId = resolveLadderPreset(activeMwPreset, cur.workflow.customLadders).id;
    const nextPrefs: UserPreferences = {
      ...cur,
      workflow: {
        ...cur.workflow,
        defaultMwPreset: validId,
      },
    };
    saveUserPreferences(nextPrefs);
    set({ activeMwPreset: validId, userPreferences: nextPrefs });
  },
  setActiveMwKda: (activeMwKda) => set({ activeMwKda }),
  setShowLaneGuides: (showLaneGuides) => set({ showLaneGuides }),
  setShowSaturation: (showSaturation) => set({ showSaturation }),
  setShowPreviews: (showPreviews) => {
    const s = get();
    const nextBlotId = resolveActiveSourceBlotId({
      blots: s.blots,
      strips: s.strips,
      selectedStripId: s.selectedStripId,
      selectedBlotId: s.selectedBlotId,
      showPreviews,
      preferSelectedStrip: false,
    });
    set({ showPreviews, selectedBlotId: nextBlotId });
  },
  setShowClipOverflow: (showClipOverflow) => set({ showClipOverflow }),
  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
  setAboutModalOpen: (aboutModalOpen) => set({ aboutModalOpen }),
  setPreferencesModalOpen: (preferencesModalOpen) => set({ preferencesModalOpen }),

  saveCurrentFigureAsDefault: () => {
    const style = extractFigureStyleDefaults(get().figureSettings);
    const nextPrefs: UserPreferences = {
      ...get().userPreferences,
      figureStyle: style,
    };
    saveUserPreferences(nextPrefs);
    set({ userPreferences: nextPrefs });
    get().showToast('Saved current figure style as default for future sessions');
  },

  updateFigureStyleDefaults: (patch, applyToCurrent = false) => {
    const normalizedPatch = normalizeFigureSettingsPatch(patch);
    const nextPrefs: UserPreferences = {
      ...get().userPreferences,
      figureStyle: {
        ...get().userPreferences.figureStyle,
        ...normalizedPatch,
      },
    };
    saveUserPreferences(nextPrefs);
    if (applyToCurrent) {
      set((s) => ({
        userPreferences: nextPrefs,
        figureSettings: { ...s.figureSettings, ...normalizedPatch },
      }));
    } else {
      set({ userPreferences: nextPrefs });
    }
  },

  applySavedFigureStyleDefaults: () => {
    const saved = get().userPreferences.figureStyle;
    const base = createDefaultFigureSettings();
    const style = extractFigureStyleDefaults(applyFigureStyleDefaults(base, saved));
    set((s) => ({
      figureSettings: {
        ...s.figureSettings,
        ...style,
      },
    }));
    get().showToast('Applied saved default figure style');
  },

  updateWorkflowDefaults: (patch) => {
    const cur = get().userPreferences;
    const resolvedPreset =
      patch.defaultMwPreset !== undefined
        ? resolveLadderPreset(patch.defaultMwPreset, cur.workflow.customLadders).id
        : undefined;
    const nextWorkflow: LabWorkflowDefaults = {
      ...cur.workflow,
      ...patch,
      ...(resolvedPreset !== undefined ? { defaultMwPreset: resolvedPreset } : {}),
    };
    const nextPrefs: UserPreferences = {
      ...cur,
      workflow: nextWorkflow,
    };
    saveUserPreferences(nextPrefs);
    if (resolvedPreset !== undefined) {
      set({ userPreferences: nextPrefs, activeMwPreset: resolvedPreset });
    } else {
      set({ userPreferences: nextPrefs });
    }
  },

  addCustomLadder: (name, kDas, setAsDefault = true) => {
    const cleanName = name.trim().slice(0, 80);
    const cleanKdas = Array.from(
      new Set(
        kDas
          .filter((n) => Number.isFinite(n) && n > 0 && n <= 10000)
          .map((n) => Math.round(n * 100) / 100)
      )
    ).sort((a, b) => b - a);
    if (!cleanName || cleanKdas.length === 0) return null;

    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24);
    const id = `custom_${slug || 'ladder'}_${Date.now().toString(36).slice(-4)}`;
    const ladder: CustomLadderPreset = {
      id,
      name: cleanName,
      kDas: cleanKdas,
      note: `${cleanKdas.join(', ')} kDa`,
    };
    const cur = get().userPreferences;
    const nextPrefs: UserPreferences = {
      ...cur,
      workflow: {
        ...cur.workflow,
        customLadders: [...cur.workflow.customLadders, ladder],
        defaultMwPreset: setAsDefault ? id : cur.workflow.defaultMwPreset,
      },
    };
    saveUserPreferences(nextPrefs);
    set({
      userPreferences: nextPrefs,
      ...(setAsDefault ? { activeMwPreset: id } : {}),
    });
    get().showToast(`Saved custom ladder "${cleanName}"`);
    return ladder;
  },

  removeCustomLadder: (id) => {
    const cur = get().userPreferences;
    const remaining = cur.workflow.customLadders.filter((l) => l.id !== id);
    const resetPreset = cur.workflow.defaultMwPreset === id;
    const nextDefault = resetPreset ? 'biorad_all_blue' : cur.workflow.defaultMwPreset;
    const nextPrefs: UserPreferences = {
      ...cur,
      workflow: {
        ...cur.workflow,
        customLadders: remaining,
        defaultMwPreset: nextDefault,
      },
    };
    saveUserPreferences(nextPrefs);
    set((s) => ({
      userPreferences: nextPrefs,
      activeMwPreset: s.activeMwPreset === id ? 'biorad_all_blue' : s.activeMwPreset,
    }));
  },

  rememberDropdownOption: (field, value) => {
    const cur = get().userPreferences;
    const next = recordCustomDropdownOption(cur, field, value);
    if (next === cur) return;
    saveUserPreferences(next);
    set({ userPreferences: next });
  },

  removeCustomDropdownOption: (field, value) => {
    const cur = get().userPreferences;
    const filtered = cur.workflow.customOptions[field].filter(
      (item) => item.toLowerCase() !== value.trim().toLowerCase()
    );
    const nextPrefs: UserPreferences = {
      ...cur,
      workflow: {
        ...cur.workflow,
        customOptions: {
          ...cur.workflow.customOptions,
          [field]: filtered,
        },
      },
    };
    saveUserPreferences(nextPrefs);
    set({ userPreferences: nextPrefs });
  },

  importUserPreferencesJson: (rawText) => {
    const res = parseImportedUserPreferences(rawText, get().userPreferences);
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    saveUserPreferences(res.preferences);
    set({
      userPreferences: res.preferences,
      activeMwPreset: res.preferences.workflow.defaultMwPreset,
    });
    const { figureStyle, workflow } = res.importedSections;
    const msg =
      figureStyle && workflow
        ? 'Imported saved preferences'
        : figureStyle
          ? 'Imported figure style preferences (workflow defaults preserved)'
          : 'Imported workflow preferences (figure style preserved)';
    get().showToast(msg);
    return { ok: true };
  },

  resetUserPreferences: () => {
    clearUserPreferences();
    const factory = createFactoryUserPreferences();
    set({
      userPreferences: factory,
      activeMwPreset: factory.workflow.defaultMwPreset,
    });
    get().showToast('Preferences reset to factory defaults');
  },

  clearError: () => set({ importError: null }),
  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toastMessage: msg });
    toastTimer = setTimeout(() => set({ toastMessage: null }), 3500);
  },

  pushUndoSnapshot: () => {
    const snap = takeSnapshot(get());
    set((s) => ({
      past: [...s.past.slice(-(MAX_UNDO - 1)), snap],
      future: [],
    }));
  },

  undo: () => {
    const { past, future, blots, selectedStripId, selectedBlotId, showPreviews } = get();
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    const current = takeSnapshot(get());
    const nextSelectedStripId =
      selectedStripId && prev.strips.some((st) => st.id === selectedStripId)
        ? selectedStripId
        : (prev.strips[0]?.id ?? null);
    const nextSelectedBlotId = resolveActiveSourceBlotId({
      blots,
      strips: prev.strips,
      selectedStripId: nextSelectedStripId,
      selectedBlotId,
      showPreviews,
      preferSelectedStrip: false,
    });
    set({
      ...prev,
      selectedStripId: nextSelectedStripId,
      selectedBlotId: nextSelectedBlotId,
      past: past.slice(0, -1),
      future: [current, ...future.slice(0, MAX_UNDO - 1)],
    });
  },

  redo: () => {
    const { past, future, blots, selectedStripId, selectedBlotId, showPreviews } = get();
    if (future.length === 0) return;
    const next = future[0];
    const current = takeSnapshot(get());
    const nextSelectedStripId =
      selectedStripId && next.strips.some((st) => st.id === selectedStripId)
        ? selectedStripId
        : (next.strips[0]?.id ?? null);
    const nextSelectedBlotId = resolveActiveSourceBlotId({
      blots,
      strips: next.strips,
      selectedStripId: nextSelectedStripId,
      selectedBlotId,
      showPreviews,
      preferSelectedStrip: false,
    });
    set({
      ...next,
      selectedStripId: nextSelectedStripId,
      selectedBlotId: nextSelectedBlotId,
      past: [...past.slice(-(MAX_UNDO - 1)), current],
      future: future.slice(1),
    });
  },

  importViaNativeOrFallback: async () => {
    const status = await checkLocalFsAvailable();
    if (!status.available) return false;
    try {
      const picked = await pickLocalFilesWithPaths();
      if (!picked || picked.length === 0) return true;
      const files = picked.map(localFileToFile);
      const hints: Record<string, { fullPath: string; parentDir: string }> = {};
      for (const p of picked) {
        hints[p.name] = { fullPath: p.fullPath, parentDir: p.parentDir };
      }
      await get().importFiles(files, hints);
      return true;
    } catch (err) {
      set({ importError: err instanceof Error ? err.message : String(err) });
      return true;
    }
  },

  openSavedSessionViaNativeOrFallback: async () => {
    const status = await checkLocalFsAvailable();
    if (!status.available) return false;
    try {
      const picked = await pickLocalFilesWithPaths({ mode: 'bundle' });
      if (!picked || picked.length === 0) return true;
      const files = picked.map(localFileToFile);
      const hints: Record<string, { fullPath: string; parentDir: string }> = {};
      for (const p of picked) {
        hints[p.name] = { fullPath: p.fullPath, parentDir: p.parentDir };
      }
      await get().importFiles(files, hints);
      return true;
    } catch (err) {
      set({ importError: err instanceof Error ? err.message : String(err) });
      return true;
    }
  },

  importFiles: async (fileList, sourceHints) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    set({ isImporting: true, importError: null });
    try {
      const bundleFile = files.find(
        (f) =>
          f.name.toLowerCase().endsWith('.bwz.zip') ||
          f.name.toLowerCase().endsWith('.wbs.zip')
      );
      if (bundleFile) {
        await get().loadBundle(bundleFile);
        const hint = sourceHints?.[bundleFile.name];
        set({
          ...(hint?.parentDir
            ? { workspaceDirPath: hint.parentDir, sourceParentDir: hint.parentDir }
            : { workspaceDirPath: null, sourceParentDir: null }),
          isImporting: false,
        });
        return;
      }

      const excelFile = files.find((f) => /\.(xlsx|csv)$/i.test(f.name));
      if (excelFile && files.length === 1) {
        await get().importExcelFile(excelFile);
        set({ isImporting: false });
        return;
      }

      const blotFiles: File[] = [];
      let detectedParentDir: string | null = get().sourceParentDir;
      let suggestionSourceFile = '';

      for (const file of files) {
        if (/\.(xlsx|csv)$/i.test(file.name)) {
          await get().importExcelFile(file);
          continue;
        }
        const hint = sourceHints?.[file.name];
        if (hint && !detectedParentDir) {
          detectedParentDir = hint.parentDir;
        }
        if (!suggestionSourceFile) suggestionSourceFile = file.name;
        blotFiles.push(file);
      }

      const added: BlotAsset[] =
        blotFiles.length > 0 ? await importBlotFiles(blotFiles, sourceHints) : [];

      if (added.length === 0) {
        set({ isImporting: false });
        return;
      }

      const state = get();
      const firstFull = added.find((b) => !b.isPreview) ?? added[0];
      const nextBlots = [...state.blots, ...added];

      // Build NON-BINDING filename suggestions (never silently overwrite blank metadata!)
      const suggestions = parseFilenameSuggestions(
        suggestionSourceFile || firstFull.sourceFileName,
        firstFull.acquisition.remarks,
        firstFull.acquisition.timestamp
      );

      // In local desktop mode, do not fabricate an unapproved write path — let Save All open the picker
      // positioned at detectedParentDir so the server authorizes the user-chosen folder.
      const nextWorkspaceDir = state.localFsAvailable
        ? state.workspaceDirPath
        : state.workspaceDirPath ??
          suggestWorkspaceDir(detectedParentDir, suggestions.notebookId || suggestions.title);

      const nextSelectedBlotId = resolveActiveSourceBlotId({
        blots: nextBlots,
        strips: state.strips,
        selectedStripId: state.selectedStripId,
        selectedBlotId: state.selectedBlotId,
        showPreviews: state.showPreviews,
        preferSelectedStrip: false,
      });

      set({
        blots: nextBlots,
        selectedBlotId: nextSelectedBlotId,
        sourceParentDir: detectedParentDir,
        workspaceDirPath: nextWorkspaceDir,
        metadataSuggestions: suggestions,
        isImporting: false,
      });

      const previewCount = added.filter((b) => b.isPreview).length;
      const fullCount = added.length - previewCount;
      get().showToast(
        `Loaded ${fullCount} scan${fullCount === 1 ? '' : 's'}${previewCount ? ` (+${previewCount} preview${previewCount === 1 ? '' : 's'})` : ''}`
      );
    } catch (err) {
      set({
        isImporting: false,
        importError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  importExcelFile: async (file) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = importExcelMetadataBytes(bytes);
      const applied = applyImportedExcelToProject(get().getProjectData(), parsed);
      get().pushUndoSnapshot();

      set((s) => ({
        metadata: applied.metadata,
        lanes: applied.lanes,
        groups: applied.groups,
        annotationRows: applied.annotationRows,
        strips: applied.strips,
        quantification: applied.quantification ?? s.quantification,
      }));

      const details: string[] = [];
      if (parsed.lanes && parsed.lanes.length > 0) details.push(`${parsed.lanes.length} lanes`);
      if (parsed.annotationRows && parsed.annotationRows.length > 0) {
        details.push(
          `${parsed.annotationRows.length} nested table row${parsed.annotationRows.length === 1 ? '' : 's'}`
        );
      }
      if (applied.warnings.length > 0) {
        details.push(`${applied.warnings.length} warning${applied.warnings.length === 1 ? '' : 's'}`);
      }
      get().showToast(
        details.length > 0
          ? `Imported Excel metadata from ${file.name} (${details.join(', ')})`
          : `Imported Excel layout & metadata from ${file.name}`
      );
    } catch (err) {
      set({ importError: err instanceof Error ? err.message : String(err) });
    }
  },

  mergeBlotsAsChannels: (blotIds) => {
    const state = get();
    const uniqueIds = Array.from(new Set(blotIds));
    const targets = uniqueIds
      .map((id) => state.blots.find((b) => b.id === id))
      .filter((b): b is BlotAsset => Boolean(b));
    if (targets.length < 2) {
      set({ importError: 'Select at least 2 blots with matching dimensions to combine as channels.' });
      return null;
    }
    const { width, height } = targets[0];
    const mismatch = targets.find((b) => b.width !== width || b.height !== height);
    if (mismatch) {
      set({
        importError: `Cannot combine blots with different dimensions: "${targets[0].name}" is ${width}×${height}, "${mismatch.name}" is ${mismatch.width}×${mismatch.height}.`,
      });
      return null;
    }

    get().pushUndoSnapshot();
    const usedKeys = new Set<string>();
    const mergedChannels: BlotAsset['channels'] = {};
    const channelKeyRemap = new Map<string, string>(); // `${blotId}::${oldCh}` -> newCh

    for (const blot of targets) {
      for (const [oldCh, buf] of Object.entries(blot.channels)) {
        let key = oldCh;
        if (key === 'gray' || usedKeys.has(key)) {
          const cleanName = blot.name
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '_')
            .replace(/^_+|_+$/g, '');
          const candidate = key === 'gray' && cleanName ? cleanName : `${key}_${cleanName || 'ch'}`;
          key = usedKeys.has(candidate) ? `ch${usedKeys.size + 1}` : candidate;
          let suffix = 2;
          const base = key;
          while (usedKeys.has(key)) key = `${base}_${suffix++}`;
        }
        usedKeys.add(key);
        channelKeyRemap.set(`${blot.id}::${oldCh}`, key);
        mergedChannels[key] = { ...buf, channelName: key };
      }
    }

    const newBlotId = makeId('blot');
    const mergedName =
      targets.length === 2
        ? `${targets[0].name} + ${targets[1].name}`
        : `${targets[0].name} (${Object.keys(mergedChannels).length} ch)`;
    const mergedBlot: BlotAsset = {
      id: newBlotId,
      name: mergedName,
      sourceFileName: targets.map((b) => b.sourceFileName).join(' + '),
      sourceFullPath: targets[0].sourceFullPath,
      isPreview: targets.every((b) => b.isPreview),
      width,
      height,
      channels: mergedChannels,
      acquisition: { ...targets[0].acquisition },
    };

    const mergedIdSet = new Set(targets.map((b) => b.id));
    set((s) => {
      const nextBlots = [...s.blots.filter((b) => !mergedIdSet.has(b.id)), mergedBlot];
      const nextStrips = s.strips.map((st) => {
        if (!mergedIdSet.has(st.blotId)) return st;
        const mappedPrimary = channelKeyRemap.get(`${st.blotId}::${st.channel}`) ?? st.channel;
        const mappedRef = st.referenceChannel
          ? channelKeyRemap.get(`${st.blotId}::${st.referenceChannel}`) ?? st.referenceChannel
          : undefined;
        let nextDual = st.dualChannels;
        if (nextDual) {
          nextDual = {
            ...nextDual,
            ch700Key: channelKeyRemap.get(`${st.blotId}::${nextDual.ch700Key}`) ?? nextDual.ch700Key,
            ch800Key: channelKeyRemap.get(`${st.blotId}::${nextDual.ch800Key}`) ?? nextDual.ch800Key,
          };
        }
        return {
          ...st,
          blotId: newBlotId,
          channel: mappedPrimary,
          referenceChannel: mappedRef,
          dualChannels: nextDual,
        };
      });
      return {
        blots: nextBlots,
        strips: nextStrips,
        selectedBlotId: newBlotId,
      };
    });
    get().showToast(
      `Combined ${targets.length} blots into "${mergedName}" (${Object.keys(mergedChannels).map(formatChannelDisplayName).join(' / ')})`
    );
    return newBlotId;
  },

  removeBlot: (blotId) => {
    get().pushUndoSnapshot();
    set((s) => {
      const blots = s.blots.filter((b) => b.id !== blotId);
      const strips = s.strips.filter((st) => st.blotId !== blotId);
      const nextSelectedStripId = strips.some((st) => st.id === s.selectedStripId)
        ? s.selectedStripId
        : (strips[0]?.id ?? null);
      const nextSelectedBlotId = resolveActiveSourceBlotId({
        blots,
        strips,
        selectedStripId: nextSelectedStripId,
        selectedBlotId: s.selectedBlotId === blotId ? null : s.selectedBlotId,
        showPreviews: s.showPreviews,
        preferSelectedStrip: true,
      });
      return {
        blots,
        strips,
        selectedBlotId: nextSelectedBlotId,
        selectedStripId: nextSelectedStripId,
      };
    });
  },

  chooseWorkspaceFolder: async () => {
    try {
      const chosen = await pickWorkspaceFolder(get().sourceParentDir || get().workspaceDirPath || undefined);
      if (chosen) {
        set({ workspaceDirPath: chosen });
        get().showToast(`Output folder set to ${chosen}`);
      }
    } catch (err) {
      set({ importError: err instanceof Error ? err.message : String(err) });
    }
  },

  saveAllToWorkspace: async (options) => {
    const state = get();
    if (state.strips.length === 0) {
      set({ importError: 'Add at least one protein strip before saving outputs.' });
      return;
    }

    // Gate on alignment crop-change and lane-label collision reviews before touching disk or prompting overwrite
    if (!options?.forceOverwrite) {
      const layout = computeFigureLayout(
        state.blots,
        state.strips,
        state.lanes,
        state.groups,
        state.figureSettings,
        state.annotationRows,
        state.quantification
      );
      const sig = computeAlignmentCropChangeSignature(layout);
      if (sig && sig !== state.reviewedAlignmentCropSignature) {
        const items: PendingAlignmentReviewItem[] = layout.placedStrips
          .filter((ps) => ps.cropWindowChanged)
          .map((ps) => ({
            stripId: ps.strip.id,
            stripName: ps.strip.name,
            requestedCrop: ps.strip.crop,
            visibleCrop: ps.visibleCropPx,
            revealsOutside: ps.revealsOutsideRequestedCrop,
            excludesRequested: ps.excludesRequestedCrop,
            incompleteCoverage: ps.hasIncompleteImageCoverage,
          }));
        set({
          pendingAlignmentReview: {
            signature: sig,
            actionLabel: 'saving workspace',
            items,
            checkLabelCollisions: true,
            onConfirm: () => get().saveAllToWorkspace(),
          },
        });
        return;
      }
      const collisionSig = computeLabelCollisionSignature(layout);
      if (collisionSig && collisionSig !== state.reviewedLabelCollisionSignature) {
        set({
          pendingLabelCollisionReview: {
            signature: collisionSig,
            actionLabel: 'saving workspace',
            collisions: layout.labelCollisions,
            stripWidthPt: state.figureSettings.stripWidthPt,
            unit: state.figureSettings.displayUnit ?? 'mm',
            onConfirm: () => get().saveAllToWorkspace(),
          },
        });
        return;
      }
    }

    let dir = state.workspaceDirPath;
    if (!dir) {
      dir = await pickWorkspaceFolder(state.sourceParentDir || undefined);
      if (!dir) return;
      set({ workspaceDirPath: dir });
    }

    if (!options?.forceOverwrite) {
      try {
        const check = await inspectWorkspaceDir(dir);
        if (check.hasExistingOutputs) {
          const nbDiff = Boolean(
            check.existingNotebookId?.trim() &&
              state.metadata.notebookId.trim() &&
              check.existingNotebookId.trim() !== state.metadata.notebookId.trim()
          );
          const titleDiff = Boolean(
            check.existingTitle?.trim() &&
              state.metadata.title.trim() &&
              check.existingTitle.trim() !== state.metadata.title.trim()
          );
          set({
            pendingOverwriteConfirm: {
              baseDir: dir,
              existingFiles: check.existingFiles,
              existingTitle: check.existingTitle,
              existingNotebookId: check.existingNotebookId,
              isDifferentProject: nbDiff || titleDiff,
            },
          });
          return;
        }
      } catch (err) {
        set({
          importError: err instanceof Error ? err.message : String(err),
        });
        return;
      }
    }

    set({ isSavingWorkspace: true, pendingOverwriteConfirm: null, importError: null });
    try {
      const result = await saveWorkspaceFolder(dir, state.getProjectData());
      set({
        workspaceDirPath: result.baseDir,
        lastSavedFiles: result.written,
        linkedTiffPaths: result.linkedTiffPaths,
        isSavingWorkspace: false,
      });
      const notes: string[] = [];
      if (result.removedObsolete?.length) {
        notes.push(`cleaned ${result.removedObsolete.length} obsolete`);
      }
      if (result.skippedManualFiles?.length) {
        notes.push(`kept ${result.skippedManualFiles.length} modified file(s)`);
      }
      if (result.uncertainOwnershipFiles?.length) {
        notes.push(`${result.uncertainOwnershipFiles.length} unowned file(s) untouched`);
      }
      get().showToast(
        `Saved ${result.written.length} files to workspace folder${notes.length ? ` (${notes.join(', ')})` : ''}`
      );
    } catch (err) {
      set({
        isSavingWorkspace: false,
        importError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  confirmWorkspaceOverwrite: async () => {
    set({ pendingOverwriteConfirm: null });
    await get().saveAllToWorkspace({ forceOverwrite: true });
  },

  cancelWorkspaceOverwrite: () => {
    set({ pendingOverwriteConfirm: null });
  },

  chooseDifferentFolderAndSave: async () => {
    const cur = get();
    set({ pendingOverwriteConfirm: null });
    try {
      const chosen = await pickWorkspaceFolder(cur.sourceParentDir || cur.workspaceDirPath || undefined);
      if (!chosen) return;
      set({ workspaceDirPath: chosen });
      await get().saveAllToWorkspace();
    } catch (err) {
      set({ importError: err instanceof Error ? err.message : String(err) });
    }
  },

  runWithAlignmentReview: async (actionLabel, fn, options) => {
    const state = get();
    const shouldCheckCollisions =
      options?.checkLabelCollisions ?? !/audit pdf|excel/i.test(actionLabel);
    const layout = computeFigureLayout(
      state.blots,
      state.strips,
      state.lanes,
      state.groups,
      state.figureSettings,
      state.annotationRows,
      state.quantification
    );
    const sig = computeAlignmentCropChangeSignature(layout);
    if (sig && sig !== state.reviewedAlignmentCropSignature) {
      const items: PendingAlignmentReviewItem[] = layout.placedStrips
        .filter((ps) => ps.cropWindowChanged)
        .map((ps) => ({
          stripId: ps.strip.id,
          stripName: ps.strip.name,
          requestedCrop: ps.strip.crop,
          visibleCrop: ps.visibleCropPx,
          revealsOutside: ps.revealsOutsideRequestedCrop,
          excludesRequested: ps.excludesRequestedCrop,
          incompleteCoverage: ps.hasIncompleteImageCoverage,
        }));
      set({
        pendingAlignmentReview: {
          signature: sig,
          actionLabel,
          items,
          checkLabelCollisions: shouldCheckCollisions,
          onConfirm: fn,
        },
      });
      return;
    }
    if (shouldCheckCollisions) {
      const collisionSig = computeLabelCollisionSignature(layout);
      if (collisionSig && collisionSig !== state.reviewedLabelCollisionSignature) {
        set({
          pendingLabelCollisionReview: {
            signature: collisionSig,
            actionLabel,
            collisions: layout.labelCollisions,
            stripWidthPt: state.figureSettings.stripWidthPt,
            unit: state.figureSettings.displayUnit ?? 'mm',
            onConfirm: fn,
          },
        });
        return;
      }
    }
    await fn();
  },

  approveAlignmentReview: async () => {
    const pending = get().pendingAlignmentReview;
    if (!pending) return;
    set({
      reviewedAlignmentCropSignature: pending.signature,
      pendingAlignmentReview: null,
    });
    if (pending.checkLabelCollisions) {
      const state = get();
      const layout = computeFigureLayout(
        state.blots,
        state.strips,
        state.lanes,
        state.groups,
        state.figureSettings,
        state.annotationRows,
        state.quantification
      );
      const collisionSig = computeLabelCollisionSignature(layout);
      if (collisionSig && collisionSig !== state.reviewedLabelCollisionSignature) {
        set({
          pendingLabelCollisionReview: {
            signature: collisionSig,
            actionLabel: pending.actionLabel,
            collisions: layout.labelCollisions,
            stripWidthPt: state.figureSettings.stripWidthPt,
            unit: state.figureSettings.displayUnit ?? 'mm',
            onConfirm: pending.onConfirm,
          },
        });
        return;
      }
    }
    await pending.onConfirm();
  },

  cancelAlignmentReview: () => {
    set({ pendingAlignmentReview: null });
  },

  disableAlignmentFromReview: () => {
    set((s) => ({
      figureSettings: { ...s.figureSettings, alignStripsToLanes: false },
      pendingAlignmentReview: null,
      reviewedAlignmentCropSignature: null,
    }));
  },

  approveLabelCollisionReview: async () => {
    const pending = get().pendingLabelCollisionReview;
    if (!pending) return;
    set({
      reviewedLabelCollisionSignature: pending.signature,
      pendingLabelCollisionReview: null,
    });
    await pending.onConfirm();
  },

  cancelLabelCollisionReview: () => {
    set({ pendingLabelCollisionReview: null });
  },

  autoFitLabelsFromReview: () => {
    const s = get();
    const fix = suggestReadableLaneTypography(
      s.blots,
      s.strips,
      s.lanes,
      s.groups,
      s.figureSettings,
      s.annotationRows,
      s.quantification
    );
    if (!fix) {
      set({ pendingLabelCollisionReview: null, reviewedLabelCollisionSignature: null });
      return;
    }
    set({
      figureSettings: { ...s.figureSettings, ...fix.patch },
      pendingLabelCollisionReview: null,
      reviewedLabelCollisionSignature: null,
    });
    const desc: string[] = [];
    if (fix.patch.laneLabelAngleDeg !== undefined) desc.push(`${fix.patch.laneLabelAngleDeg}°`);
    if (fix.patch.laneLabelSizePt !== undefined) desc.push(`${fix.patch.laneLabelSizePt}pt`);
    if (fix.widenedStrip && fix.patch.stripWidthPt !== undefined) {
      desc.push(`widened strip`);
    }
    get().showToast(
      fix.resolvedAll
        ? `Adjusted lane labels (${desc.join(', ')}) to prevent overlap`
        : `Adjusted lane labels (${desc.join(', ')}) — some labels may still be tight`
    );
  },

  applyMetadataSuggestions: () => {
    const sug = get().metadataSuggestions;
    if (!sug) return;
    set((s) => ({
      metadata: {
        ...s.metadata,
        date: s.metadata.date || sug.date || '',
        notebookId: s.metadata.notebookId || sug.notebookId || '',
        title: s.metadata.title || sug.title || '',
      },
      metadataSuggestions: null,
    }));
    get().showToast('Applied filename suggestions to metadata');
  },

  dismissMetadataSuggestions: () => set({ metadataSuggestions: null }),

  createStripFromBlot: (blotId, channel, options) => {
    const blot = get().blots.find((b) => b.id === blotId);
    if (!blot) return '';
    const availableChannels = Object.keys(blot.channels).sort();
    if (availableChannels.length === 0) return '';
    if (channel && !blot.channels[channel]) {
      set({
        importError: `Channel "${channel}" not found on blot "${blot.name}". Available channels: ${availableChannels.join(', ')}`,
      });
      return '';
    }
    const chKey = channel || (availableChannels.includes('800') ? '800' : availableChannels[0]);
    get().pushUndoSnapshot();

    const ch = blot.channels[chKey];
    const auto = computeAutoLevels(ch);
    const refChannel = pickPreferredLadderChannel(blot, chKey);

    const defaultCrop: CropRect = options?.cropOverride ?? {
      x: Math.round(ch.width * 0.05),
      y: Math.round(ch.height * 0.25),
      width: Math.round(ch.width * 0.9),
      height: Math.max(24, Math.round(ch.height * 0.28)),
    };

    // Inherit orientation, horizontal crop span, and lane marks from an existing strip on the same blot
    const siblingWithLanes = get().strips.find(
      (s) => s.blotId === blotId && s.laneMarks && s.laneMarks.length > 0
    );
    const shouldInherit =
      Boolean(siblingWithLanes) &&
      (siblingWithLanes!.syncLanesAcrossBlot !== false);
    const cropToUse: CropRect = shouldInherit
      ? {
          ...defaultCrop,
          x: siblingWithLanes!.crop.x,
          width: siblingWithLanes!.crop.width,
        }
      : defaultCrop;
    const inheritedMarks =
      shouldInherit && siblingWithLanes?.laneMarks
        ? structuredClone(siblingWithLanes.laneMarks)
        : undefined;

    const dualChannels = initDualChannels(blot);
    const displayMode: StripDisplayMode =
      options?.displayMode === 'dual' && dualChannels ? 'dual' : 'single';

    const refAuto = refChannel ? computeAutoLevels(blot.channels[refChannel]) : undefined;
    const stripId = makeId('strip');
    const defaultName =
      options?.name ??
      (displayMode === 'dual' && dualChannels
        ? `Strip ${get().strips.length + 1}`
        : chKey === 'gray'
          ? `Strip ${get().strips.length + 1}`
          : formatChannelDisplayName(chKey));

    const strip: BlotStrip = {
      id: stripId,
      name: defaultName,
      blotId,
      channel: chKey,
      displayMode,
      dualColorScheme: 'magenta-green',
      dualInvertBg: false,
      dualChannels,
      referenceChannel: refChannel,
      showReferenceOverlay: false,
      referenceOpacity: 0.45,
      referenceLevels: refAuto ? { ...refAuto, invert: false } : undefined,
      referenceColor: 'red',
      levels: auto,
      rotationDeg: shouldInherit ? siblingWithLanes!.rotationDeg : 0,
      flipH: shouldInherit ? siblingWithLanes!.flipH : false,
      flipV: shouldInherit ? siblingWithLanes!.flipV : false,
      crop: cropToUse,
      mwMarkers: [],
      laneMarks: inheritedMarks,
      syncLanesAcrossBlot: true,
      visibleInFigure: true,
      xOffsetPt: 0,
      antibody: createDefaultAntibody(''),
      antibodySecondaryChannel: dualChannels ? createDefaultAntibody('') : undefined,
      channelAntibodies: dualChannels
        ? {
            [dualChannels.ch700Key]: createDefaultAntibody(''),
            [dualChannels.ch800Key]: createDefaultAntibody(''),
          }
        : { [chKey]: createDefaultAntibody('') },
    };

    set((s) => ({
      strips: [...s.strips, strip],
      selectedStripId: stripId,
      selectedBlotId: blotId,
    }));
    return stripId;
  },

  duplicateStrip: (stripId, targetChannel, offsetY = 0) => {
    const src = get().strips.find((s) => s.id === stripId);
    if (!src) return null;
    const blot = get().blots.find((b) => b.id === src.blotId);
    if (!blot) return null;

    get().pushUndoSnapshot();
    const chKey = targetChannel && blot.channels[targetChannel] ? targetChannel : src.channel;
    const ch = blot.channels[chKey];
    const dims = getRotatedDimensions(ch.width, ch.height, src.rotationDeg);
    const levels = chKey === src.channel ? structuredClone(src.levels) : computeAutoLevels(ch);
    const refChannel = pickPreferredLadderChannel(blot, chKey);

    const newY = Math.max(0, Math.min(dims.height - src.crop.height, src.crop.y + offsetY));
    const newId = makeId('strip');
    const newName = chKey !== src.channel ? formatChannelDisplayName(chKey) : `${src.name} copy`;

    const copy: BlotStrip = {
      ...structuredClone(src),
      id: newId,
      name: newName,
      channel: chKey,
      displayMode: chKey !== src.channel ? 'single' : src.displayMode,
      referenceChannel: refChannel,
      showReferenceOverlay: false,
      levels,
      crop: { ...src.crop, y: newY },
      antibody: createDefaultAntibody(''),
      antibodySecondaryChannel: src.dualChannels ? createDefaultAntibody('') : undefined,
      channelAntibodies: src.dualChannels
        ? {
            [src.dualChannels.ch700Key]: createDefaultAntibody(''),
            [src.dualChannels.ch800Key]: createDefaultAntibody(''),
          }
        : { [chKey]: createDefaultAntibody('') },
    };

    set((s) => {
      const idx = s.strips.findIndex((x) => x.id === stripId);
      const next = [...s.strips];
      next.splice(idx + 1, 0, copy);
      return { strips: next, selectedStripId: newId };
    });
    get().showToast(
      chKey !== src.channel
        ? `Duplicated crop & markers to ${formatChannelDisplayName(chKey)}`
        : `Duplicated strip "${src.name}"`
    );
    return newId;
  },

  updateStrip: (stripId, patch, recordUndo = false) => {
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => ({
      strips: s.strips.map((st) => (st.id === stripId ? { ...st, ...patch } : st)),
    }));
  },

  updateStripLevels: (stripId, patch, recordUndo = false) => {
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => ({
      strips: s.strips.map((st) =>
        st.id === stripId ? { ...st, levels: { ...st.levels, ...patch } } : st
      ),
    }));
  },

  updateStripAntibody: (stripId, patch, secondaryChannel = false) => {
    set((s) => ({
      strips: s.strips.map((st) => {
        if (st.id !== stripId) return st;
        const chMap = seedStripChannelAntibodies(st);
        const targetCh =
          st.displayMode === 'dual' && st.dualChannels
            ? secondaryChannel
              ? st.dualChannels.ch800Key
              : st.dualChannels.ch700Key
            : st.channel;
        chMap[targetCh] = {
          ...createDefaultAntibody(''),
          ...chMap[targetCh],
          ...patch,
        };
        return syncStripLegacyAntibodies({ ...st, channelAntibodies: chMap });
      }),
    }));
  },

  setStripDisplayMode: (stripId, mode) => {
    const strip = get().strips.find((s) => s.id === stripId);
    const blot = strip ? get().blots.find((b) => b.id === strip.blotId) : null;
    if (!strip || !blot) return;
    get().pushUndoSnapshot();

    if (mode === 'dual') {
      const dc = strip.dualChannels ?? initDualChannels(blot);
      if (!dc) return;
      set((s) => ({
        strips: s.strips.map((st) => {
          if (st.id !== stripId) return st;
          const chMap = seedStripChannelAntibodies(st);
          if (!chMap[dc.ch700Key]) chMap[dc.ch700Key] = createDefaultAntibody('');
          if (!chMap[dc.ch800Key]) chMap[dc.ch800Key] = createDefaultAntibody('');
          return syncStripLegacyAntibodies({
            ...st,
            displayMode: 'dual',
            dualChannels: { ...dc, show700: true, show800: true },
            channelAntibodies: chMap,
          });
        }),
      }));
    } else {
      set((s) => ({
        strips: s.strips.map((st) => {
          if (st.id !== stripId) return st;
          const chMap = seedStripChannelAntibodies(st);
          return syncStripLegacyAntibodies({
            ...st,
            displayMode: 'single',
            channelAntibodies: chMap,
          });
        }),
      }));
    }
  },

  toggleStripDualChannel: (stripId, channelKey) => {
    const strip = get().strips.find((s) => s.id === stripId);
    const blot = strip ? get().blots.find((b) => b.id === strip.blotId) : null;
    if (!strip || !blot) return;
    const dc = strip.dualChannels ?? initDualChannels(blot);
    if (!dc) {
      // Single-channel blot — just ensure that channel is selected
      return;
    }

    get().pushUndoSnapshot();
    const is700 = channelKey === dc.ch700Key;
    const curShow700 = strip.displayMode === 'dual' ? dc.show700 : strip.channel === dc.ch700Key;
    const curShow800 = strip.displayMode === 'dual' ? dc.show800 : strip.channel === dc.ch800Key;

    let next700 = is700 ? !curShow700 : curShow700;
    let next800 = !is700 ? !curShow800 : curShow800;

    // Never leave both channels OFF
    if (!next700 && !next800) {
      if (is700) next700 = true;
      else next800 = true;
    }

    if (next700 && next800) {
      set((s) => ({
        strips: s.strips.map((st) => {
          if (st.id !== stripId) return st;
          const chMap = seedStripChannelAntibodies(st);
          if (!chMap[dc.ch700Key]) chMap[dc.ch700Key] = createDefaultAntibody('');
          if (!chMap[dc.ch800Key]) chMap[dc.ch800Key] = createDefaultAntibody('');
          return syncStripLegacyAntibodies({
            ...st,
            displayMode: 'dual',
            dualChannels: { ...dc, show700: true, show800: true },
            channelAntibodies: chMap,
          });
        }),
      }));
    } else {
      const activeKey = next700 ? dc.ch700Key : dc.ch800Key;
      const auto = computeAutoLevels(blot.channels[activeKey]);
      set((s) => ({
        strips: s.strips.map((st) => {
          if (st.id !== stripId) return st;
          const chMap = seedStripChannelAntibodies(st);
          return syncStripLegacyAntibodies({
            ...st,
            displayMode: 'single',
            channel: activeKey,
            levels: st.channel === activeKey ? st.levels : auto,
            referenceChannel: next700 ? dc.ch800Key : dc.ch700Key,
            dualChannels: { ...dc, show700: next700, show800: next800 },
            channelAntibodies: chMap,
          });
        }),
      }));
    }
  },

  updateStripDualLevels: (stripId, which, patch, recordUndo = false) => {
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => ({
      strips: s.strips.map((st) => {
        if (st.id !== stripId || !st.dualChannels) return st;
        const field = which === '700' ? 'levels700' : 'levels800';
        return {
          ...st,
          dualChannels: {
            ...st.dualChannels,
            [field]: { ...st.dualChannels[field], ...patch },
          },
        };
      }),
    }));
  },

  setStripDualScheme: (stripId, scheme) => {
    set((s) => ({
      strips: s.strips.map((st) => (st.id === stripId ? { ...st, dualColorScheme: scheme } : st)),
    }));
  },

  updateStripCrop: (stripId, crop, recordUndo = false) => {
    const existing = get().strips.find((st) => st.id === stripId);
    if (
      !existing ||
      (existing.crop.x === crop.x &&
        existing.crop.y === crop.y &&
        existing.crop.width === crop.width &&
        existing.crop.height === crop.height)
    ) {
      return;
    }
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => ({
      strips: s.strips.map((st) => (st.id === stripId ? { ...st, crop } : st)),
    }));
  },

  removeStrip: (stripId) => {
    get().pushUndoSnapshot();
    set((s) => {
      const strips = s.strips.filter((st) => st.id !== stripId);
      return {
        strips,
        selectedStripId: s.selectedStripId === stripId ? (strips[0]?.id ?? null) : s.selectedStripId,
      };
    });
  },

  moveStrip: (stripId, dir) => {
    const idx = get().strips.findIndex((s) => s.id === stripId);
    if (idx === -1) return;
    const target = idx + dir;
    if (target < 0 || target >= get().strips.length) return;
    get().pushUndoSnapshot();
    set((s) => {
      const next = [...s.strips];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return { strips: next };
    });
  },

  addMwMarker: (stripId, kDa, yPx) => {
    get().pushUndoSnapshot();
    set((s) => ({
      strips: s.strips.map((st) => {
        if (st.id !== stripId) return st;
        const marker: MwMarker = {
          id: makeId('mw'),
          kDa,
          yPx: Math.round(yPx * 10) / 10,
          visible: true,
          sourceChannel: st.showReferenceOverlay && st.referenceChannel ? st.referenceChannel : st.channel,
        };
        return { ...st, mwMarkers: [...st.mwMarkers, marker].sort((a, b) => b.kDa - a.kDa) };
      }),
    }));
  },

  updateMwMarker: (stripId, markerId, patch) => {
    set((s) => ({
      strips: s.strips.map((st) =>
        st.id === stripId
          ? {
              ...st,
              mwMarkers: st.mwMarkers.map((m) => (m.id === markerId ? { ...m, ...patch } : m)),
            }
          : st
      ),
    }));
  },

  removeMwMarker: (stripId, markerId) => {
    get().pushUndoSnapshot();
    set((s) => ({
      strips: s.strips.map((st) =>
        st.id === stripId
          ? { ...st, mwMarkers: st.mwMarkers.filter((m) => m.id !== markerId) }
          : st
      ),
    }));
  },

  setStripLaneMarks: (stripId, marks, options) => {
    const syncSameBlot = options?.syncSameBlot ?? true;
    if (options?.recordUndo) get().pushUndoSnapshot();
    set((s) => {
      const src = s.strips.find((st) => st.id === stripId);
      if (!src) return s;
      const shouldSync = syncSameBlot && src.syncLanesAcrossBlot !== false;
      return {
        strips: s.strips.map((st) => {
          if (st.id === stripId) {
            return { ...st, laneMarks: structuredClone(marks) };
          }
          if (
            shouldSync &&
            st.syncLanesAcrossBlot !== false &&
            stripsShareHorizontalGel(src, st)
          ) {
            return { ...st, laneMarks: structuredClone(marks) };
          }
          return st;
        }),
      };
    });
  },

  autoDetectStripLanes: (stripId, options) => {
    const state = get();
    const strip = state.strips.find((st) => st.id === stripId);
    const blot = strip ? state.blots.find((b) => b.id === strip.blotId) : undefined;
    if (!strip || !blot) return;

    const result = autoDetectLanesForStrip(strip, blot, state.lanes, options);
    get().pushUndoSnapshot();

    let nextLanes = state.lanes;
    if (options?.detectCount && result.detectedCount !== state.lanes.length) {
      if (result.detectedCount < state.lanes.length) {
        nextLanes = state.lanes.slice(0, result.detectedCount);
      } else {
        const extra: LaneItem[] = Array.from(
          { length: result.detectedCount - state.lanes.length },
          (_, i) => ({
            id: makeId('lane'),
            label: `L${state.lanes.length + i + 1}`,
            isSpacer: false,
            color: '#000000',
            bold: false,
            italic: false,
          })
        );
        nextLanes = [...state.lanes, ...extra];
      }
      result.marks = result.marks.map((m, i) => ({
        ...m,
        laneId: nextLanes[i]?.id ?? m.laneId,
      }));
      set({ lanes: nextLanes });
    }

    get().setStripLaneMarks(stripId, result.marks, { syncSameBlot: true, recordUndo: false });
    get().showToast(
      `Auto-detected ${result.marks.length} lane${result.marks.length === 1 ? '' : 's'} (confidence ${Math.round(result.confidence * 100)}%)`
    );
  },

  distributeStripLanesEvenly: (stripId) => {
    const state = get();
    const strip = state.strips.find((st) => st.id === stripId);
    if (!strip) return;
    const marks = createEvenLaneMarks(strip.crop, state.lanes);
    get().setStripLaneMarks(stripId, marks, { syncSameBlot: true, recordUndo: true });
    get().showToast('Distributed lanes evenly across crop');
  },

  copyStripLanesToSameBlot: (stripId) => {
    const state = get();
    const src = state.strips.find((st) => st.id === stripId);
    if (!src) return;
    const marks = resolveStripLaneMarks(src, state.lanes);
    get().pushUndoSnapshot();
    let count = 0;
    set((s) => ({
      strips: s.strips.map((st) => {
        if (st.id === stripId) {
          return { ...st, laneMarks: structuredClone(marks) };
        }
        if (st.blotId === src.blotId) {
          count++;
          return {
            ...st,
            laneMarks: structuredClone(marks),
            crop: { ...st.crop, x: src.crop.x, width: src.crop.width },
          };
        }
        return st;
      }),
    }));
    get().showToast(
      count > 0
        ? `Copied lane marks to ${count} other strip${count === 1 ? '' : 's'} on this scan`
        : 'No other strips share this scan'
    );
  },

  updateQuantificationSettings: (patch, recordUndo = false) => {
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => ({
      quantification: { ...s.quantification, ...patch },
    }));
  },

  updateStripQuantSettings: (targetKey, patch, recordUndo = false) => {
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => {
      const { stripId, channelKey } = parseQuantTargetKey(targetKey);
      const strip = s.strips.find((st) => st.id === stripId);
      const blot = strip ? s.blots.find((b) => b.id === strip.blotId) : undefined;
      const existing =
        s.quantification.perTarget[targetKey] ??
        (strip ? getDefaultStripQuantSettings(strip, blot, channelKey) : {
          enabled: true,
          bandYPx: 0,
          bandHeightPx: 16,
          laneOverrides: {},
        });
      return {
        quantification: {
          ...s.quantification,
          perTarget: {
            ...s.quantification.perTarget,
            [targetKey]: { ...existing, ...patch },
          },
        },
      };
    });
  },

  updateBandRoiOverride: (targetKey, laneId, override, recordUndo = false) => {
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => {
      const { stripId, channelKey } = parseQuantTargetKey(targetKey);
      const strip = s.strips.find((st) => st.id === stripId);
      const blot = strip ? s.blots.find((b) => b.id === strip.blotId) : undefined;
      const existing =
        s.quantification.perTarget[targetKey] ??
        (strip ? getDefaultStripQuantSettings(strip, blot, channelKey) : {
          enabled: true,
          bandYPx: 0,
          bandHeightPx: 16,
          laneOverrides: {},
        });
      const prevLane = existing.laneOverrides[laneId] ?? {
        yPx: existing.bandYPx,
        heightPx: existing.bandHeightPx,
      };
      return {
        quantification: {
          ...s.quantification,
          perTarget: {
            ...s.quantification.perTarget,
            [targetKey]: {
              ...existing,
              laneOverrides: {
                ...existing.laneOverrides,
                [laneId]: { ...prevLane, ...override },
              },
            },
          },
        },
      };
    });
  },

  autoFitQuantBandRois: (targetKey) => {
    const s = get();
    const { stripId, channelKey } = parseQuantTargetKey(targetKey);
    const strip = s.strips.find((st) => st.id === stripId);
    const blot = strip ? s.blots.find((b) => b.id === strip.blotId) : undefined;
    if (!strip || !blot) return;
    const prev =
      s.quantification.perTarget[targetKey] ??
      getDefaultStripQuantSettings(strip, blot, channelKey);
    const fit = autoFitBandRois(strip, blot, channelKey, s.lanes, prev.invertSignal);
    get().updateStripQuantSettings(
      targetKey,
      {
        bandYPx: fit.bandYPx,
        bandHeightPx: fit.bandHeightPx,
        laneOverrides: fit.laneOverrides,
      },
      true
    );
    get().showToast(`Auto-fitted band boxes for ${strip.name}`);
  },

  autoFitAllQuantBandRois: () => {
    const s = get();
    const targets = listQuantTargets(s.strips, s.blots, s.quantification);
    if (targets.length === 0) return;
    get().pushUndoSnapshot();
    const nextPerTarget = { ...s.quantification.perTarget };
    for (const t of targets) {
      const strip = s.strips.find((st) => st.id === t.stripId);
      const blot = strip ? s.blots.find((b) => b.id === strip.blotId) : undefined;
      if (!strip || !blot) continue;
      const prev =
        nextPerTarget[t.key] ?? getDefaultStripQuantSettings(strip, blot, t.channelKey);
      const fit = autoFitBandRois(strip, blot, t.channelKey, s.lanes, prev.invertSignal);
      nextPerTarget[t.key] = {
        ...prev,
        bandYPx: fit.bandYPx,
        bandHeightPx: fit.bandHeightPx,
        laneOverrides: fit.laneOverrides,
      };
    }
    set((cur) => ({
      quantification: { ...cur.quantification, perTarget: nextPerTarget },
    }));
    get().showToast(`Auto-fitted band boxes for ${targets.length} target${targets.length === 1 ? '' : 's'}`);
  },

  resetQuantTargetRois: (targetKey) => {
    const s = get();
    const { stripId, channelKey } = parseQuantTargetKey(targetKey);
    const strip = s.strips.find((st) => st.id === stripId);
    const blot = strip ? s.blots.find((b) => b.id === strip.blotId) : undefined;
    if (!strip || !blot) return;
    const def = getDefaultStripQuantSettings(strip, blot, channelKey);
    const prev = s.quantification.perTarget[targetKey];
    get().updateStripQuantSettings(
      targetKey,
      {
        ...def,
        enabled: prev?.enabled ?? true,
        invertSignal: prev?.invertSignal,
        customLabel: prev?.customLabel,
      },
      true
    );
    get().showToast('Reset band boxes to crop center');
  },

  pickQuantBandAtY: (targetKey, yPx) => {
    const s = get();
    const { stripId, channelKey } = parseQuantTargetKey(targetKey);
    const strip = s.strips.find((st) => st.id === stripId);
    const blot = strip ? s.blots.find((b) => b.id === strip.blotId) : undefined;
    if (!strip || !blot) return;
    const prev =
      s.quantification.perTarget[targetKey] ??
      getDefaultStripQuantSettings(strip, blot, channelKey);
    const fit = fitBandRoisAtY(strip, blot, channelKey, s.lanes, yPx, {
      invertSignal: prev.invertSignal,
      lockBandRowY: s.quantification.lockBandRowY,
    });
    get().updateStripQuantSettings(
      targetKey,
      {
        bandYPx: fit.bandYPx,
        bandHeightPx: fit.bandHeightPx,
        laneOverrides: fit.laneOverrides,
      },
      true
    );
    get().showToast(`Snapped band at y=${Math.round(fit.bandYPx + fit.bandHeightPx / 2)} px (h=${fit.bandHeightPx} px)`);
  },

  setQuantBandHeight: (targetKey, heightPx) => {
    const s = get();
    const { stripId, channelKey } = parseQuantTargetKey(targetKey);
    const strip = s.strips.find((st) => st.id === stripId);
    const blot = strip ? s.blots.find((b) => b.id === strip.blotId) : undefined;
    if (!strip || !blot) return;
    const ch = blot.channels[channelKey];
    const rotH = ch ? getRotatedDimensions(ch.width, ch.height, strip.rotationDeg).height : 9999;
    const h = Math.max(6, Math.min(rotH, Math.round(heightPx)));
    const prev =
      s.quantification.perTarget[targetKey] ??
      getDefaultStripQuantSettings(strip, blot, channelKey);
    const prevCenter = prev.bandYPx + prev.bandHeightPx / 2;
    const newY = Math.max(0, Math.min(rotH - h, Math.round(prevCenter - h / 2)));

    const nextOverrides: Record<string, BandRoiOverride> = {};
    for (const [laneId, ov] of Object.entries(prev.laneOverrides ?? {})) {
      const ovCenter = ov.yPx + ov.heightPx / 2;
      nextOverrides[laneId] = {
        ...ov,
        heightPx: h,
        yPx: Math.max(0, Math.min(rotH - h, Math.round(ovCenter - h / 2))),
      };
    }

    get().updateStripQuantSettings(
      targetKey,
      {
        bandYPx: newY,
        bandHeightPx: h,
        laneOverrides: nextOverrides,
      },
      false
    );
  },

  addExtraQuantBand: (baseTargetKey, options) => {
    const s = get();
    const { stripId, channelKey } = parseQuantTargetKey(baseTargetKey);
    const cleanBase = makeQuantBandTargetKey(stripId, channelKey);
    const strip = s.strips.find((st) => st.id === stripId);
    const blot = strip ? s.blots.find((b) => b.id === strip.blotId) : undefined;
    if (!strip || !blot) return null;

    const existingExtras = (s.quantification.extraBands ?? []).filter(
      (eb) => eb.baseTargetKey === cleanBase
    );
    const bandId = makeId('band');
    const bandName = options?.name?.trim() || `Band ${existingExtras.length + 2}`;
    const spec: QuantBandSpec = {
      id: bandId,
      baseTargetKey: cleanBase,
      name: bandName,
    };
    const newKey = makeQuantBandTargetKey(stripId, channelKey, bandId);
    const baseSettings =
      s.quantification.perTarget[cleanBase] ??
      getDefaultStripQuantSettings(strip, blot, channelKey);

    let newSettings: StripQuantSettings;
    if (options?.clickYPx !== undefined && Number.isFinite(options.clickYPx)) {
      const fit = fitBandRoisAtY(strip, blot, channelKey, s.lanes, options.clickYPx, {
        invertSignal: baseSettings.invertSignal,
        lockBandRowY: s.quantification.lockBandRowY,
      });
      newSettings = {
        enabled: true,
        bandYPx: fit.bandYPx,
        bandHeightPx: fit.bandHeightPx,
        laneOverrides: fit.laneOverrides,
        userBgRoi: baseSettings.userBgRoi ? { ...baseSettings.userBgRoi } : undefined,
        invertSignal: baseSettings.invertSignal,
      };
    } else {
      newSettings = {
        ...getDefaultStripQuantSettings(strip, blot, channelKey),
        userBgRoi: baseSettings.userBgRoi ? { ...baseSettings.userBgRoi } : undefined,
        invertSignal: baseSettings.invertSignal,
      };
    }

    get().pushUndoSnapshot();
    set((cur) => ({
      quantification: {
        ...cur.quantification,
        extraBands: [...(cur.quantification.extraBands ?? []), spec],
        perTarget: {
          ...cur.quantification.perTarget,
          [newKey]: newSettings,
        },
      },
    }));
    get().showToast(`Added "${bandName}" on ${strip.name}`);
    return newKey;
  },

  renameQuantBand: (targetKey, name) => {
    const clean = name.trim();
    const { stripId, channelKey, bandId } = parseQuantTargetKey(targetKey);
    if (bandId) {
      set((cur) => ({
        quantification: {
          ...cur.quantification,
          extraBands: (cur.quantification.extraBands ?? []).map((eb) =>
            eb.id === bandId ? { ...eb, name: clean || eb.name } : eb
          ),
          perTarget: {
            ...cur.quantification.perTarget,
            ...(cur.quantification.perTarget[targetKey]
              ? {
                  [targetKey]: {
                    ...cur.quantification.perTarget[targetKey],
                    customLabel: undefined,
                  },
                }
              : {}),
          },
        },
      }));
    } else {
      const strip = get().strips.find((st) => st.id === stripId);
      const blot = strip ? get().blots.find((b) => b.id === strip.blotId) : undefined;
      const existing =
        get().quantification.perTarget[targetKey] ??
        (strip ? getDefaultStripQuantSettings(strip, blot, channelKey) : undefined);
      if (!existing) return;
      get().updateStripQuantSettings(
        targetKey,
        { customLabel: clean || undefined },
        false
      );
    }
  },

  removeExtraQuantBand: (targetKey) => {
    const { bandId } = parseQuantTargetKey(targetKey);
    if (!bandId) return;
    get().pushUndoSnapshot();
    set((cur) => {
      const nextPer = { ...cur.quantification.perTarget };
      delete nextPer[targetKey];
      return {
        quantification: {
          ...cur.quantification,
          extraBands: (cur.quantification.extraBands ?? []).filter((eb) => eb.id !== bandId),
          perTarget: nextPer,
        },
      };
    });
    get().showToast('Removed extra band');
  },

  setLaneCount: (count) => {
    const n = Math.max(1, Math.min(40, Math.round(count)));
    get().pushUndoSnapshot();
    set((s) => {
      const oldLen = s.lanes.length;
      if (n === oldLen) return s;

      let nextLanes: LaneItem[];
      if (n < oldLen) {
        nextLanes = s.lanes.slice(0, n);
      } else {
        const extra = Array.from({ length: n - oldLen }, (_, i) => ({
          id: makeId('lane'),
          label: `Sample ${oldLen + i + 1}`,
          isSpacer: false,
          color: '#000000',
          bold: false,
          italic: false,
        }));
        nextLanes = [...s.lanes, ...extra];
      }

      const validIds = new Set(nextLanes.map((l) => l.id));
      const nextStrips = s.strips.map((st) => {
        if (!st.laneMarks || st.laneMarks.length === 0) return st;
        if (n < oldLen) {
          return {
            ...st,
            laneMarks: st.laneMarks.filter((m) => validIds.has(m.laneId)),
          };
        }
        return {
          ...st,
          laneMarks: createEvenLaneMarks(st.crop, nextLanes),
        };
      });

      const nextGroups = s.groups
        .map((g) => ({
          ...g,
          startLaneIdx: Math.max(0, Math.min(n - 1, g.startLaneIdx)),
          endLaneIdx: Math.max(0, Math.min(n - 1, g.endLaneIdx)),
        }))
        .filter((g) => g.startLaneIdx <= g.endLaneIdx);

      return {
        lanes: nextLanes,
        strips: nextStrips,
        groups: nextGroups,
        annotationRows: syncAnnotationRowsToLaneCount(s.annotationRows, n),
        quantification: pruneQuantOverrides(s.quantification, validIds),
      };
    });
  },

  setLanesFromText: (text) => {
    const parts = text
      .split(/[\t,\r\n]+/)
      .map((s) => s.trim())
      .filter((s, idx, arr) => s.length > 0 || (idx > 0 && idx < arr.length - 1));
    if (parts.length === 0) return;
    get().pushUndoSnapshot();
    set((s) => {
      const lanes: LaneItem[] = parts.map((label, i) => {
        const isSpacer =
          label === '-' || label.toLowerCase() === 'spacer' || label.toLowerCase() === 'ladder';
        const existing = s.lanes[i];
        return {
          id: existing?.id ?? makeId('lane'),
          label: isSpacer ? '' : label,
          isSpacer,
          color: existing?.color ?? '#000000',
          bold: existing?.bold ?? false,
          italic: existing?.italic ?? false,
        };
      });
      const validIds = new Set(lanes.map((l) => l.id));
      const nextStrips =
        lanes.length === s.lanes.length
          ? rebindLaneMarksIfSameCount(s.strips, s.lanes, lanes)
          : s.strips.map((st) => {
              if (!st.laneMarks || st.laneMarks.length === 0) return st;
              return lanes.length < s.lanes.length
                ? { ...st, laneMarks: st.laneMarks.filter((m) => validIds.has(m.laneId)) }
                : { ...st, laneMarks: createEvenLaneMarks(st.crop, lanes) };
            });
      const nextGroups = s.groups
        .map((g) => ({
          ...g,
          startLaneIdx: Math.max(0, Math.min(lanes.length - 1, g.startLaneIdx)),
          endLaneIdx: Math.max(0, Math.min(lanes.length - 1, g.endLaneIdx)),
        }))
        .filter((g) => g.startLaneIdx <= g.endLaneIdx);

      const pruned = pruneQuantOverrides(s.quantification, validIds);
      return {
        lanes,
        strips: nextStrips,
        groups: nextGroups,
        annotationRows: syncAnnotationRowsToLaneCount(s.annotationRows, lanes.length),
        quantification: pruned,
      };
    });
    get().showToast(`Loaded ${parts.length} lane labels`);
  },

  updateLane: (laneId, patch) => {
    set((s) => ({
      lanes: s.lanes.map((l) => (l.id === laneId ? { ...l, ...patch } : l)),
    }));
  },

  addLane: (isSpacer = false) => {
    get().pushUndoSnapshot();
    set((s) => {
      const newLane: LaneItem = {
        id: makeId('lane'),
        label: isSpacer ? '' : `L${s.lanes.length + 1}`,
        isSpacer,
        color: '#000000',
        bold: false,
        italic: false,
      };
      const nextLanes = [...s.lanes, newLane];
      const nextStrips = s.strips.map((st) => {
        if (!st.laneMarks || st.laneMarks.length === 0) return st;
        const resolved = resolveStripLaneMarks(st, nextLanes);
        return { ...st, laneMarks: resolved };
      });
      return {
        lanes: nextLanes,
        strips: nextStrips,
        annotationRows: syncAnnotationRowsToLaneCount(s.annotationRows, nextLanes.length),
      };
    });
  },

  removeLane: (laneId) => {
    if (get().lanes.length <= 1) return;
    get().pushUndoSnapshot();
    set((s) => {
      const removedIdx = s.lanes.findIndex((l) => l.id === laneId);
      const nextLanes = s.lanes.filter((l) => l.id !== laneId);
      const validIds = new Set(nextLanes.map((l) => l.id));
      const nextGroups =
        removedIdx < 0
          ? s.groups
          : s.groups
              .map((g) => {
                if (removedIdx < g.startLaneIdx) {
                  return {
                    ...g,
                    startLaneIdx: g.startLaneIdx - 1,
                    endLaneIdx: g.endLaneIdx - 1,
                  };
                }
                if (removedIdx <= g.endLaneIdx) {
                  return {
                    ...g,
                    endLaneIdx: g.endLaneIdx - 1,
                  };
                }
                return g;
              })
              .filter((g) => g.startLaneIdx <= g.endLaneIdx);
      return {
        lanes: nextLanes,
        groups: nextGroups,
        annotationRows:
          removedIdx >= 0
            ? removeLaneFromAnnotationRows(s.annotationRows, removedIdx)
            : s.annotationRows,
        strips: s.strips.map((st) =>
          st.laneMarks && st.laneMarks.length > 0
            ? { ...st, laneMarks: st.laneMarks.filter((m) => m.laneId !== laneId) }
            : st
        ),
        quantification: pruneQuantOverrides(s.quantification, validIds),
      };
    });
  },

  addGroupBracket: (position) => {
    get().pushUndoSnapshot();
    const lastIdx = Math.max(0, get().lanes.length - 1);
    const group: GroupBracket = {
      id: makeId('grp'),
      label: 'Group',
      position,
      tier: 0,
      startLaneIdx: 0,
      endLaneIdx: lastIdx,
      color: '#000000',
      bold: false,
      showLine: true,
    };
    set((s) => ({ groups: [...s.groups, group] }));
  },

  updateGroupBracket: (groupId, patch) => {
    set((s) => ({
      groups: s.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
    }));
  },

  removeGroupBracket: (groupId) => {
    get().pushUndoSnapshot();
    set((s) => ({ groups: s.groups.filter((g) => g.id !== groupId) }));
  },

  setAnnotationRows: (rows, recordUndo = true) => {
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => ({
      annotationRows: syncAnnotationRowsToLaneCount(rows, s.lanes.length),
    }));
  },

  addAnnotationRow: (type, dock = 'top') => {
    get().pushUndoSnapshot();
    const row = createAnnotationRow(type, get().lanes.length, dock);
    set((s) => ({
      annotationRows:
        dock === 'top' ? [...s.annotationRows, row] : [...s.annotationRows, row],
    }));
    return row.id;
  },

  updateAnnotationRow: (rowId, patch) => {
    set((s) => ({
      annotationRows: s.annotationRows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)),
    }));
  },

  updateAnnotationCell: (rowId, laneIdx, value, recordUndo = false) => {
    if (recordUndo) get().pushUndoSnapshot();
    set((s) => ({
      annotationRows: s.annotationRows.map((r) => {
        if (r.id !== rowId) return r;
        const cells = [...r.cells];
        while (cells.length < s.lanes.length) cells.push('');
        if (laneIdx >= 0 && laneIdx < cells.length) {
          cells[laneIdx] = value;
        }
        return { ...r, cells };
      }),
    }));
  },

  fillAnnotationRowRange: (rowId, startIdx, endIdx, value) => {
    get().pushUndoSnapshot();
    set((s) => ({
      annotationRows: s.annotationRows.map((r) => {
        if (r.id !== rowId) return r;
        const cells = [...r.cells];
        while (cells.length < s.lanes.length) cells.push('');
        const lo = Math.max(0, Math.min(startIdx, endIdx));
        const hi = Math.min(s.lanes.length - 1, Math.max(startIdx, endIdx));
        for (let i = lo; i <= hi; i++) {
          if (!s.lanes[i]?.isSpacer) cells[i] = value;
        }
        return { ...r, cells };
      }),
    }));
  },

  moveAnnotationRow: (rowId, dir) => {
    const rows = get().annotationRows;
    const target = rows.find((r) => r.id === rowId);
    if (!target) return;
    const sameDockIndices = rows
      .map((r, i) => (r.dock === target.dock ? i : -1))
      .filter((i) => i >= 0);
    const posInDock = sameDockIndices.indexOf(rows.findIndex((r) => r.id === rowId));
    const swapPos = posInDock + dir;
    if (posInDock < 0 || swapPos < 0 || swapPos >= sameDockIndices.length) return;
    get().pushUndoSnapshot();
    const next = [...rows];
    const a = sameDockIndices[posInDock];
    const b = sameDockIndices[swapPos];
    [next[a], next[b]] = [next[b], next[a]];
    set({ annotationRows: next });
  },

  toggleAnnotationRowDock: (rowId) => {
    get().pushUndoSnapshot();
    set((s) => ({
      annotationRows: s.annotationRows.map((r) =>
        r.id === rowId ? { ...r, dock: r.dock === 'top' ? 'bottom' : 'top' } : r
      ),
    }));
  },

  duplicateAnnotationRow: (rowId) => {
    const rows = get().annotationRows;
    const idx = rows.findIndex((r) => r.id === rowId);
    if (idx < 0) return;
    get().pushUndoSnapshot();
    const copy: LaneAnnotationRow = {
      ...structuredClone(rows[idx]),
      id: makeId('arow'),
    };
    const next = [...rows];
    next.splice(idx + 1, 0, copy);
    set({ annotationRows: next });
  },

  removeAnnotationRow: (rowId) => {
    get().pushUndoSnapshot();
    set((s) => ({
      annotationRows: s.annotationRows.filter((r) => r.id !== rowId),
    }));
  },

  convertLegacyLabelsToTable: () => {
    const s = get();
    const migrated = migrateLegacyLanesAndGroups(s.lanes, s.groups, s.figureSettings);
    if (migrated.length === 0) {
      get().showToast('No existing labels or groups to convert');
      return;
    }
    get().pushUndoSnapshot();
    set({ annotationRows: migrated });
    get().showToast(`Converted ${migrated.length} row${migrated.length === 1 ? '' : 's'} into nested table`);
  },

  clearAnnotationTable: () => {
    if (get().annotationRows.length === 0) return;
    get().pushUndoSnapshot();
    set({ annotationRows: [] });
    get().showToast('Switched back to simple lane labels');
  },

  applyAnnotationPreset: (presetId) => {
    get().pushUndoSnapshot();
    const rows = buildAnnotationPreset(presetId, get().lanes.length);
    set({ annotationRows: rows });
    get().showToast(`Applied ${rows.length}-row annotation preset`);
  },

  importAnnotationTableFromPaste: (rawText, options = {}) => {
    const curLanes = get().lanes;
    const parsed = parseClipboardTableToAnnotationRows(rawText, {
      transpose: options.transpose,
      hasRowHeaders: options.hasRowHeaders ?? 'auto',
      expectedLaneCount: curLanes.length,
      dock: options.dock ?? 'top',
    });
    if (parsed.rows.length === 0) return 0;

    if (options.resizeLanesToMatch && parsed.laneCount > 0 && parsed.laneCount !== curLanes.length) {
      get().setLaneCount(parsed.laneCount);
    } else {
      get().pushUndoSnapshot();
    }

    set((s) => {
      const synced = syncAnnotationRowsToLaneCount(parsed.rows, s.lanes.length);
      return {
        annotationRows:
          options.mode === 'append' ? [...s.annotationRows, ...synced] : synced,
      };
    });
    get().showToast(
      `Imported ${parsed.rows.length} row${parsed.rows.length === 1 ? '' : 's'} from pasted table`
    );
    return parsed.rows.length;
  },

  updateFigureSettings: (patch) => {
    const normalizedPatch = normalizeFigureSettingsPatch(patch);
    set((s) => ({ figureSettings: { ...s.figureSettings, ...normalizedPatch } }));
  },

  updateMetadata: (patch) => {
    set((s) => ({ metadata: { ...s.metadata, ...patch } }));
  },

  getProjectData: () => {
    const s = get();
    return {
      schemaVersion: 1,
      blots: s.blots,
      strips: s.strips,
      lanes: s.lanes,
      groups: s.groups,
      annotationRows: s.annotationRows,
      figureSettings: s.figureSettings,
      metadata: s.metadata,
      quantification: s.quantification,
    };
  },

  saveBundle: async () => {
    return exportProjectBundle(get().getProjectData());
  },

  loadBundle: async (file) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const data = await importProjectBundle(bytes);
    const strips = data.strips.map(normalizeImportedStrip);
    const selectedStripId = strips[0]?.id ?? null;
    const selectedBlotId = resolveActiveSourceBlotId({
      blots: data.blots,
      strips,
      selectedStripId,
      selectedBlotId: null,
      showPreviews: get().showPreviews,
      preferSelectedStrip: true,
    });
    clearCachedWorkspaceDirHandle();
    set({
      blots: data.blots,
      strips,
      lanes: data.lanes,
      groups: data.groups,
      annotationRows: data.annotationRows
        ? syncAnnotationRowsToLaneCount(data.annotationRows, data.lanes.length)
        : [],
      figureSettings: data.figureSettings,
      metadata: data.metadata,
      quantification: data.quantification ?? createDefaultQuantificationSettings(),
      metadataSuggestions: null,
      sourceParentDir: null,
      workspaceDirPath: null,
      lastSavedFiles: [],
      linkedTiffPaths: {},
      pendingOverwriteConfirm: null,
      reviewedAlignmentCropSignature: null,
      pendingAlignmentReview: null,
      reviewedLabelCollisionSignature: null,
      pendingLabelCollisionReview: null,
      selectedBlotId,
      selectedStripId,
      activeTab: strips.length > 0 ? 'blots' : 'import',
      past: [],
      future: [],
    });
    get().showToast(`Loaded project "${data.metadata.title || file.name}"`);
  },
}));
