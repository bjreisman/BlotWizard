import { create } from 'zustand';
import {
  type BlotAsset,
  type BlotStrip,
  type CropRect,
  type ExperimentMetadata,
  type FigureSettings,
  type GroupBracket,
  type LaneItem,
  type LevelsSettings,
  type MwMarker,
  type ProjectData,
  createDefaultAntibody,
  createDefaultFigureSettings,
  createDefaultMetadata,
  makeId,
} from '../types/project';
import { computeAutoLevels, getRotatedDimensions } from '../lib/imageRenderer';
import { importBlotFile } from '../lib/licorParser';
import { exportProjectBundle, importProjectBundle } from '../lib/projectBundle';

export type WorkspaceTab = 'blots' | 'figure' | 'notebook';
export type EditorTool = 'crop' | 'horizon' | 'mw';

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

  activeTab: WorkspaceTab;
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

  isImporting: boolean;
  importError: string | null;
  toastMessage: string | null;

  past: Snapshot[];
  future: Snapshot[];

  // Actions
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
  clearError: () => void;
  showToast: (msg: string) => void;

  undo: () => void;
  redo: () => void;
  pushUndoSnapshot: () => void;

  importFiles: (files: FileList | File[]) => Promise<void>;
  removeBlot: (blotId: string) => void;

  createStripFromBlot: (blotId: string, channel: string, name?: string, cropOverride?: CropRect) => string;
  duplicateStrip: (stripId: string, targetChannel?: string, offsetY?: number) => string | null;
  updateStrip: (stripId: string, patch: Partial<BlotStrip>, recordUndo?: boolean) => void;
  updateStripLevels: (stripId: string, patch: Partial<LevelsSettings>, recordUndo?: boolean) => void;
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

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useProjectStore = create<ProjectStore>((set, get) => ({
  blots: [],
  strips: [],
  lanes: makeDefaultLanes(3),
  groups: [],
  figureSettings: createDefaultFigureSettings(),
  metadata: createDefaultMetadata(),

  activeTab: 'blots',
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

  isImporting: false,
  importError: null,
  toastMessage: null,

  past: [],
  future: [],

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
  clearError: () => set({ importError: null }),
  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toastMessage: msg });
    toastTimer = setTimeout(() => set({ toastMessage: null }), 3200);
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

  importFiles: async (fileList) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    set({ isImporting: true, importError: null });
    try {
      // Check if user opened a .wbs.zip project bundle
      const bundleFile = files.find((f) => f.name.toLowerCase().endsWith('.wbs.zip'));
      if (bundleFile) {
        await get().loadBundle(bundleFile);
        set({ isImporting: false });
        return;
      }

      const added: BlotAsset[] = [];
      for (const file of files) {
        const res = await importBlotFile(file);
        added.push(...res);
      }
      if (added.length === 0) {
        throw new Error('No supported blot scans (700/800 nm TIFF or raster images) found.');
      }

      const state = get();
      const firstFull = added.find((b) => !b.isPreview) ?? added[0];
      const nextBlots = [...state.blots, ...added];

      // Auto-populate experiment metadata if empty
      const nextMeta = { ...state.metadata };
      if (!nextMeta.date && firstFull.acquisition.timestamp) {
        nextMeta.date = firstFull.acquisition.timestamp.slice(0, 10);
      }
      if (nextMeta.title === 'Untitled Western Blot' && firstFull.acquisition.remarks) {
        nextMeta.title = firstFull.acquisition.remarks;
      }

      set({
        blots: nextBlots,
        selectedBlotId: state.selectedBlotId ?? firstFull.id,
        metadata: nextMeta,
        isImporting: false,
      });

      // If no strips exist yet, auto-create one for the primary channel of the first non-preview scan
      if (state.strips.length === 0) {
        const chKeys = Object.keys(firstFull.channels);
        const preferred = chKeys.includes('800') ? '800' : chKeys[0];
        if (preferred) {
          get().createStripFromBlot(firstFull.id, preferred, firstFull.acquisition.remarks || 'Band 1');
        }
      }

      const previewCount = added.filter((b) => b.isPreview).length;
      const fullCount = added.length - previewCount;
      get().showToast(
        `Imported ${fullCount} scan${fullCount === 1 ? '' : 's'}${previewCount ? ` (+${previewCount} preview${previewCount === 1 ? '' : 's'})` : ''}`
      );
    } catch (err) {
      set({
        isImporting: false,
        importError: err instanceof Error ? err.message : String(err),
      });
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

  createStripFromBlot: (blotId, channel, name, cropOverride) => {
    const blot = get().blots.find((b) => b.id === blotId);
    if (!blot || !blot.channels[channel]) return '';
    get().pushUndoSnapshot();

    const ch = blot.channels[channel];
    const auto = computeAutoLevels(ch);
    const otherChannels = Object.keys(blot.channels).filter((k) => k !== channel);
    const refChannel =
      channel === '800' && otherChannels.includes('700')
        ? '700'
        : otherChannels[0];

    const defaultCrop: CropRect = cropOverride ?? {
      x: Math.round(ch.width * 0.05),
      y: Math.round(ch.height * 0.25),
      width: Math.round(ch.width * 0.9),
      height: Math.max(24, Math.round(ch.height * 0.28)),
    };

    const refAuto = refChannel ? computeAutoLevels(blot.channels[refChannel]) : undefined;
    const stripId = makeId('strip');
    const defaultName = name ?? `${channel === 'gray' ? 'Target' : `${channel} nm`} ${get().strips.length + 1}`;

    const strip: BlotStrip = {
      id: stripId,
      name: defaultName,
      blotId,
      channel,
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
      antibody: createDefaultAntibody(defaultName),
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
      referenceChannel: refChannel,
      showReferenceOverlay: false,
      levels,
      crop: { ...src.crop, y: newY },
      antibody: createDefaultAntibody(newName),
    };

    set((s) => {
      const idx = s.strips.findIndex((x) => x.id === stripId);
      const next = [...s.strips];
      next.splice(idx + 1, 0, copy);
      return { strips: next, selectedStripId: newId };
    });
    get().showToast(
      chKey !== src.channel
        ? `Duplicated geometry & markers to ${chKey} nm`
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
    set({
      blots: data.blots,
      strips: data.strips,
      lanes: data.lanes,
      groups: data.groups,
      figureSettings: data.figureSettings,
      metadata: data.metadata,
      selectedBlotId: data.blots[0]?.id ?? null,
      selectedStripId: data.strips[0]?.id ?? null,
      past: [],
      future: [],
    });
    get().showToast(`Loaded project "${data.metadata.title || file.name}"`);
  },
}));
