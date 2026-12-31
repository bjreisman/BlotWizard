import { create } from 'zustand';
import {
  type AntibodyRecord,
  type BlotAsset,
  type BlotStrip,
  type CropRect,
  type DualChannelSettings,
  type DualColorScheme,
  type ExperimentMetadata,
  type FigureSettings,
  type GroupBracket,
  type LaneItem,
  type LevelsSettings,
  type MetadataSuggestions,
  type MwMarker,
  type ProjectData,
  type StripDisplayMode,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  makeId,
  parseFilenameSuggestions,
} from '../types/project';
import { importExcelMetadataBytes } from '../lib/excelMetadata';
import { computeAutoLevels, getRotatedDimensions } from '../lib/imageRenderer';
import { importBlotFile } from '../lib/licorParser';
import { exportProjectBundle, importProjectBundle } from '../lib/projectBundle';
import {
  checkLocalFsAvailable,
  localFileToFile,
  pickLocalFilesWithPaths,
  pickWorkspaceFolder,
  suggestWorkspaceDir,
} from '../lib/workspaceFs';
import { saveWorkspaceFolder } from '../lib/workspaceSaver';

export type WorkspaceTab = 'import' | 'blots' | 'figure' | 'export';
export type EditorTool = 'crop' | 'horizon' | 'mw';
export type AppTheme = 'light' | 'dark';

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
  figureSettings: FigureSettings;
}

interface ProjectStore {
  blots: BlotAsset[];
  strips: BlotStrip[];
  lanes: LaneItem[];
  groups: GroupBracket[];
  figureSettings: FigureSettings;
  metadata: ExperimentMetadata;
  metadataSuggestions: MetadataSuggestions | null;

  localFsAvailable: boolean;
  sourceParentDir: string | null;
  workspaceDirPath: string | null;
  lastSavedFiles: string[];
  linkedTiffPaths: Record<string, string>;
  isSavingWorkspace: boolean;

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
  clearError: () => void;
  showToast: (msg: string) => void;

  undo: () => void;
  redo: () => void;
  pushUndoSnapshot: () => void;

  importViaNativeOrFallback: () => Promise<boolean>;
  importFiles: (files: FileList | File[], sourceHints?: Record<string, { fullPath: string; parentDir: string }>) => Promise<void>;
  importExcelFile: (file: File) => Promise<void>;
  removeBlot: (blotId: string) => void;

  chooseWorkspaceFolder: () => Promise<void>;
  saveAllToWorkspace: () => Promise<void>;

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

  setLaneCount: (count: number) => void;
  setLanesFromText: (text: string) => void;
  updateLane: (laneId: string, patch: Partial<LaneItem>) => void;
  addLane: (isSpacer?: boolean) => void;
  removeLane: (laneId: string) => void;

  addGroupBracket: (position: 'top' | 'bottom') => void;
  updateGroupBracket: (groupId: string, patch: Partial<GroupBracket>) => void;
  removeGroupBracket: (groupId: string) => void;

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
    figureSettings: structuredClone(state.figureSettings),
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
  const keys = Object.keys(blot.channels).sort();
  if (keys.length < 2) return undefined;
  const ch700Key = keys.includes('700') ? '700' : keys[0];
  const ch800Key = keys.includes('800') ? '800' : keys.find((k) => k !== ch700Key) ?? keys[1];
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

export const useProjectStore = create<ProjectStore>((set, get) => ({
  blots: [],
  strips: [],
  lanes: makeDefaultLanes(3),
  groups: [],
  figureSettings: createDefaultFigureSettings(),
  metadata: createDefaultMetadata(),
  metadataSuggestions: null,

  localFsAvailable: false,
  sourceParentDir: null,
  workspaceDirPath: null,
  lastSavedFiles: [],
  linkedTiffPaths: {},
  isSavingWorkspace: false,

  activeTab: 'import',
  theme: readInitialTheme(),
  selectedBlotId: null,
  selectedStripId: null,
  editorTool: 'crop',
  activeMwPreset: 'biorad_dual',
  activeMwKda: 37,
  showLaneGuides: true,
  showSaturation: false,
  showPreviews: false,
  showClipOverflow: false,
  exportModalOpen: false,
  aboutModalOpen: false,

  isImporting: false,
  importError: null,
  toastMessage: null,

  past: [],
  future: [],

  initLocalEnv: async () => {
    const status = await checkLocalFsAvailable();
    set({ localFsAvailable: status.available });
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
    const strip = get().strips.find((s) => s.id === selectedStripId);
    set({
      selectedStripId,
      selectedBlotId: strip ? strip.blotId : get().selectedBlotId,
    });
  },
  setEditorTool: (editorTool) => set({ editorTool }),
  setActiveMwPreset: (activeMwPreset) => set({ activeMwPreset }),
  setActiveMwKda: (activeMwKda) => set({ activeMwKda }),
  setShowLaneGuides: (showLaneGuides) => set({ showLaneGuides }),
  setShowSaturation: (showSaturation) => set({ showSaturation }),
  setShowPreviews: (showPreviews) => set({ showPreviews }),
  setShowClipOverflow: (showClipOverflow) => set({ showClipOverflow }),
  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
  setAboutModalOpen: (aboutModalOpen) => set({ aboutModalOpen }),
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
    const { past, future } = get();
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    const current = takeSnapshot(get());
    set({
      ...prev,
      past: past.slice(0, -1),
      future: [current, ...future.slice(0, MAX_UNDO - 1)],
    });
  },

  redo: () => {
    const { past, future } = get();
    if (future.length === 0) return;
    const next = future[0];
    const current = takeSnapshot(get());
    set({
      ...next,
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
        set({ isImporting: false });
        return;
      }

      const excelFile = files.find((f) => /\.(xlsx|csv)$/i.test(f.name));
      if (excelFile && files.length === 1) {
        await get().importExcelFile(excelFile);
        set({ isImporting: false });
        return;
      }

      const added: BlotAsset[] = [];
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

        const res = await importBlotFile(file);
        for (const asset of res) {
          if (hint) asset.sourceFullPath = hint.fullPath;
          added.push(asset);
        }
      }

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

      // Default workspace save folder alongside the original data folder when known
      const nextWorkspaceDir =
        state.workspaceDirPath ??
        suggestWorkspaceDir(detectedParentDir, suggestions.notebookId || suggestions.title);

      set({
        blots: nextBlots,
        selectedBlotId: state.selectedBlotId ?? firstFull.id,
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
      get().pushUndoSnapshot();

      set((s) => {
        const nextMeta = { ...s.metadata };
        for (const [k, v] of Object.entries(parsed.experiment)) {
          if (v && v.trim()) {
            nextMeta[k as keyof ExperimentMetadata] = v;
          }
        }

        let nextStrips = s.strips;
        if (parsed.strips.length > 0 && s.strips.length > 0) {
          nextStrips = s.strips.map((st, idx) => {
            const matches = parsed.strips.filter(
              (row) =>
                (row.stripOrder !== undefined && row.stripOrder === idx + 1) ||
                (row.proteinTarget && row.proteinTarget.toLowerCase() === st.name.toLowerCase())
            );
            if (matches.length === 0) return st;

            let updated = { ...st };
            for (const m of matches) {
              if (
                st.displayMode === 'dual' &&
                st.dualChannels &&
                m.channel &&
                m.channel === st.dualChannels.ch800Key
              ) {
                updated.antibodySecondaryChannel = {
                  ...createDefaultAntibody(m.proteinTarget),
                  ...updated.antibodySecondaryChannel,
                  ...m.antibody,
                };
              } else {
                updated.antibody = {
                  ...createDefaultAntibody(m.proteinTarget || st.name),
                  ...updated.antibody,
                  ...m.antibody,
                };
                if (m.proteinTarget && (!updated.name || /^Strip \d+$/.test(updated.name) || /^\d+ nm$/.test(updated.name))) {
                  updated.name = m.proteinTarget;
                }
              }
            }
            return updated;
          });
        }

        return {
          metadata: nextMeta,
          lanes: parsed.lanes && parsed.lanes.length > 0 ? parsed.lanes : s.lanes,
          groups: parsed.groups && parsed.groups.length > 0 ? parsed.groups : s.groups,
          strips: nextStrips,
        };
      });

      get().showToast(`Imported Excel layout & metadata from ${file.name}`);
    } catch (err) {
      set({ importError: err instanceof Error ? err.message : String(err) });
    }
  },

  removeBlot: (blotId) => {
    get().pushUndoSnapshot();
    set((s) => {
      const blots = s.blots.filter((b) => b.id !== blotId);
      const strips = s.strips.filter((st) => st.blotId !== blotId);
      return {
        blots,
        strips,
        selectedBlotId: s.selectedBlotId === blotId ? (blots[0]?.id ?? null) : s.selectedBlotId,
        selectedStripId: strips.some((st) => st.id === s.selectedStripId) ? s.selectedStripId : (strips[0]?.id ?? null),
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

  saveAllToWorkspace: async () => {
    const state = get();
    if (state.strips.length === 0) {
      set({ importError: 'Add at least one protein strip before saving outputs.' });
      return;
    }
    let dir = state.workspaceDirPath;
    if (!dir) {
      dir = await pickWorkspaceFolder(state.sourceParentDir || undefined);
      if (!dir) return;
      set({ workspaceDirPath: dir });
    }

    set({ isSavingWorkspace: true, importError: null });
    try {
      const result = await saveWorkspaceFolder(dir, state.getProjectData());
      set({
        workspaceDirPath: result.baseDir,
        lastSavedFiles: result.written,
        linkedTiffPaths: result.linkedTiffPaths,
        isSavingWorkspace: false,
      });
      get().showToast(`Saved ${result.written.length} files to workspace folder`);
    } catch (err) {
      set({
        isSavingWorkspace: false,
        importError: err instanceof Error ? err.message : String(err),
      });
    }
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
    const chKey = blot.channels[channel] ? channel : Object.keys(blot.channels)[0];
    if (!chKey) return '';
    get().pushUndoSnapshot();

    const ch = blot.channels[chKey];
    const auto = computeAutoLevels(ch);
    const otherChannels = Object.keys(blot.channels).filter((k) => k !== chKey);
    const refChannel =
      chKey === '800' && otherChannels.includes('700')
        ? '700'
        : otherChannels[0];

    const defaultCrop: CropRect = options?.cropOverride ?? {
      x: Math.round(ch.width * 0.05),
      y: Math.round(ch.height * 0.25),
      width: Math.round(ch.width * 0.9),
      height: Math.max(24, Math.round(ch.height * 0.28)),
    };

    const dualChannels = initDualChannels(blot);
    const displayMode: StripDisplayMode =
      options?.displayMode === 'dual' && dualChannels ? 'dual' : 'single';

    const refAuto = refChannel ? computeAutoLevels(blot.channels[refChannel]) : undefined;
    const stripId = makeId('strip');
    const defaultName =
      options?.name ??
      (displayMode === 'dual' && dualChannels
        ? `Strip ${get().strips.length + 1}`
        : `${chKey === 'gray' ? `Strip ${get().strips.length + 1}` : `${chKey} nm`}`);

    const strip: BlotStrip = {
      id: stripId,
      name: defaultName,
      blotId,
      channel: chKey,
      displayMode,
      dualColorScheme: 'red-green',
      dualInvertBg: false,
      dualChannels,
      referenceChannel: refChannel,
      showReferenceOverlay: false,
      referenceOpacity: 0.45,
      referenceLevels: refAuto ? { ...refAuto, invert: false } : undefined,
      referenceColor: 'red',
      levels: auto,
      rotationDeg: 0,
      flipH: false,
      flipV: false,
      crop: defaultCrop,
      mwMarkers: [],
      visibleInFigure: true,
      xOffsetPt: 0,
      antibody: createDefaultAntibody(''),
      antibodySecondaryChannel: dualChannels ? createDefaultAntibody('') : undefined,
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
    const otherChannels = Object.keys(blot.channels).filter((k) => k !== chKey);
    const refChannel =
      chKey === '800' && otherChannels.includes('700')
        ? '700'
        : otherChannels[0];

    const newY = Math.max(0, Math.min(dims.height - src.crop.height, src.crop.y + offsetY));
    const newId = makeId('strip');
    const newName = chKey !== src.channel ? `${chKey} nm` : `${src.name} copy`;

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
    };

    set((s) => {
      const idx = s.strips.findIndex((x) => x.id === stripId);
      const next = [...s.strips];
      next.splice(idx + 1, 0, copy);
      return { strips: next, selectedStripId: newId };
    });
    get().showToast(
      chKey !== src.channel
        ? `Duplicated crop & markers to ${chKey} nm`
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
        if (secondaryChannel) {
          return {
            ...st,
            antibodySecondaryChannel: {
              ...createDefaultAntibody(''),
              ...st.antibodySecondaryChannel,
              ...patch,
            },
          };
        }
        return {
          ...st,
          antibody: { ...st.antibody, ...patch },
        };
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
        strips: s.strips.map((st) =>
          st.id === stripId
            ? {
                ...st,
                displayMode: 'dual',
                dualChannels: { ...dc, show700: true, show800: true },
                antibodySecondaryChannel: st.antibodySecondaryChannel ?? createDefaultAntibody(''),
              }
            : st
        ),
      }));
    } else {
      set((s) => ({
        strips: s.strips.map((st) => (st.id === stripId ? { ...st, displayMode: 'single' } : st)),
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
        strips: s.strips.map((st) =>
          st.id === stripId
            ? {
                ...st,
                displayMode: 'dual',
                dualChannels: { ...dc, show700: true, show800: true },
                antibodySecondaryChannel: st.antibodySecondaryChannel ?? createDefaultAntibody(''),
              }
            : st
        ),
      }));
    } else {
      const activeKey = next700 ? dc.ch700Key : dc.ch800Key;
      const auto = computeAutoLevels(blot.channels[activeKey]);
      set((s) => ({
        strips: s.strips.map((st) =>
          st.id === stripId
            ? {
                ...st,
                displayMode: 'single',
                channel: activeKey,
                levels: st.channel === activeKey ? st.levels : auto,
                referenceChannel: next700 ? dc.ch800Key : dc.ch700Key,
                dualChannels: { ...dc, show700: next700, show800: next800 },
              }
            : st
        ),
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

  setLaneCount: (count) => {
    const n = Math.max(1, Math.min(40, count));
    get().pushUndoSnapshot();
    set((s) => {
      if (n === s.lanes.length) return s;
      if (n < s.lanes.length) return { lanes: s.lanes.slice(0, n) };
      const extra = Array.from({ length: n - s.lanes.length }, (_, i) => ({
        id: makeId('lane'),
        label: `L${s.lanes.length + i + 1}`,
        isSpacer: false,
        color: '#000000',
        bold: false,
        italic: false,
      }));
      return { lanes: [...s.lanes, ...extra] };
    });
  },

  setLanesFromText: (text) => {
    const parts = text
      .split(/[\t,\r\n]+/)
      .map((s) => s.trim())
      .filter((s, idx, arr) => s.length > 0 || (idx > 0 && idx < arr.length - 1));
    if (parts.length === 0) return;
    get().pushUndoSnapshot();
    const lanes: LaneItem[] = parts.map((label) => ({
      id: makeId('lane'),
      label: label === '-' || label.toLowerCase() === 'spacer' || label.toLowerCase() === 'ladder' ? '' : label,
      isSpacer: label === '-' || label.toLowerCase() === 'spacer' || label.toLowerCase() === 'ladder',
      color: '#000000',
      bold: false,
      italic: false,
    }));
    set({ lanes });
    get().showToast(`Loaded ${lanes.length} lane labels`);
  },

  updateLane: (laneId, patch) => {
    set((s) => ({
      lanes: s.lanes.map((l) => (l.id === laneId ? { ...l, ...patch } : l)),
    }));
  },

  addLane: (isSpacer = false) => {
    get().pushUndoSnapshot();
    set((s) => ({
      lanes: [
        ...s.lanes,
        {
          id: makeId('lane'),
          label: isSpacer ? '' : `L${s.lanes.length + 1}`,
          isSpacer,
          color: '#000000',
          bold: false,
          italic: false,
        },
      ],
    }));
  },

  removeLane: (laneId) => {
    if (get().lanes.length <= 1) return;
    get().pushUndoSnapshot();
    set((s) => ({ lanes: s.lanes.filter((l) => l.id !== laneId) }));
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

  updateFigureSettings: (patch) => {
    set((s) => ({ figureSettings: { ...s.figureSettings, ...patch } }));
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
      figureSettings: s.figureSettings,
      metadata: s.metadata,
    };
  },

  saveBundle: async () => {
    return exportProjectBundle(get().getProjectData());
  },

  loadBundle: async (file) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const data = await importProjectBundle(bytes);
    const strips = data.strips.map(normalizeImportedStrip);
    set({
      blots: data.blots,
      strips,
      lanes: data.lanes,
      groups: data.groups,
      figureSettings: data.figureSettings,
      metadata: data.metadata,
      selectedBlotId: data.blots[0]?.id ?? null,
      selectedStripId: strips[0]?.id ?? null,
      activeTab: strips.length > 0 ? 'blots' : 'import',
      past: [],
      future: [],
    });
    get().showToast(`Loaded project "${data.metadata.title || file.name}"`);
  },
}));
