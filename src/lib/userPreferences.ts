import {
  type DisplayUnit,
  type FigureFontFamily,
  type FigureSettings,
  type MwUnitMode,
  type TargetOutputDpi,
  FIGURE_FONT_OPTIONS,
  LAB_WORKFLOW_SUGGESTIONS,
  LADDER_PRESETS,
  createDefaultFigureSettings,
  resolveMwUnitMode,
} from '../types/project';

export const USER_PREFERENCES_STORAGE_KEY = 'blotwizard_preferences_v1';
const MAX_CUSTOM_OPTIONS_PER_FIELD = 20;

export interface CustomLadderPreset {
  id: string;
  name: string;
  kDas: number[];
  note?: string;
}

export interface LadderPresetEntry {
  id: string;
  name: string;
  kDas: number[];
  note: string;
  isCustom?: boolean;
}

export interface SavedFigureStyleDefaults {
  fontFamily: FigureFontFamily;
  proteinLabelSizePt: number;
  mwLabelSizePt: number;
  laneLabelSizePt: number;
  groupLabelSizePt: number;
  fontSizePt: number;
  showStripBorders: boolean;
  borderWidthPt: number;
  laneLabelAngleDeg: number;
  proteinLabelSide: 'left' | 'right';
  mwSide: 'left' | 'right';
  showMwHeaderKda: boolean;
  mwUnitMode: MwUnitMode;
  displayUnit: DisplayUnit;
  targetDpi: TargetOutputDpi;
}

export type DropdownOptionField =
  | 'secondaryAb'
  | 'secondaryDilution'
  | 'transferConditions'
  | 'gelType'
  | 'membrane'
  | 'blockingBuffer'
  | 'lysisBuffer'
  | 'primaryIncubation'
  | 'primaryHost';

export const DROPDOWN_OPTION_FIELDS: DropdownOptionField[] = [
  'secondaryAb',
  'secondaryDilution',
  'transferConditions',
  'gelType',
  'membrane',
  'blockingBuffer',
  'lysisBuffer',
  'primaryIncubation',
  'primaryHost',
];

export interface LabWorkflowDefaults {
  defaultMwPreset: string;
  customLadders: CustomLadderPreset[];
  defaultSecondary800: string;
  defaultSecondary700: string;
  defaultSecondaryOther: string;
  defaultSecondaryDilution: string;
  defaultTransferConditions: string;
  defaultGelType: string;
  defaultMembrane: string;
  defaultBlockingBuffer: string;
  defaultLysisBuffer: string;
  defaultPrimaryIncubation: string;
  customOptions: Record<DropdownOptionField, string[]>;
}

export interface UserPreferences {
  version: 1;
  figureStyle: Partial<SavedFigureStyleDefaults>;
  workflow: LabWorkflowDefaults;
}

const VALID_FONT_FAMILIES = new Set<string>(FIGURE_FONT_OPTIONS.map((f) => f.id));
const VALID_UNITS = new Set<string>(['mm', 'in', 'pt']);
const VALID_SIDES = new Set<string>(['left', 'right']);
const VALID_MW_UNIT_MODES = new Set<string>(['header', 'inline', 'none']);

export function createEmptyCustomOptions(): Record<DropdownOptionField, string[]> {
  return {
    secondaryAb: [],
    secondaryDilution: [],
    transferConditions: [],
    gelType: [],
    membrane: [],
    blockingBuffer: [],
    lysisBuffer: [],
    primaryIncubation: [],
    primaryHost: [],
  };
}

export function createFactoryUserPreferences(): UserPreferences {
  return {
    version: 1,
    figureStyle: {},
    workflow: {
      defaultMwPreset: 'biorad_all_blue',
      customLadders: [],
      defaultSecondary800: '',
      defaultSecondary700: '',
      defaultSecondaryOther: '',
      defaultSecondaryDilution: '',
      defaultTransferConditions: '',
      defaultGelType: '',
      defaultMembrane: '',
      defaultBlockingBuffer: '',
      defaultLysisBuffer: '',
      defaultPrimaryIncubation: '',
      customOptions: createEmptyCustomOptions(),
    },
  };
}

function clampFinite(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  return Math.max(min, Math.min(max, v));
}

function cleanString(v: unknown, maxLen = 200): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen);
}

function dedupeStrings(items: string[], maxItems = 50): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Parse a comma- or whitespace-separated list of kDa values into sorted unique descending numbers.
 */
export function parseLadderKdaList(raw: string): number[] {
  const nums = raw
    .split(/[\s,;]+/)
    .map((tok) => Number.parseFloat(tok.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 10000);
  const unique = Array.from(new Set(nums.map((n) => Math.round(n * 100) / 100)));
  unique.sort((a, b) => b - a);
  return unique;
}

const BUILTIN_LADDER_PRESET_IDS = new Set<string>(Object.keys(LADDER_PRESETS));

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function isBuiltInLadderPresetId(id: string): boolean {
  return BUILTIN_LADDER_PRESET_IDS.has(id) && hasOwn(LADDER_PRESETS, id);
}

export function isValidLadderPresetId(
  id: string,
  customLadders: CustomLadderPreset[]
): boolean {
  return isBuiltInLadderPresetId(id) || customLadders.some((l) => l.id === id);
}

function sanitizeCustomLadders(raw: unknown): CustomLadderPreset[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: CustomLadderPreset[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = cleanString(rec.id, 64);
    const name = cleanString(rec.name, 80);
    const kDasRaw = Array.isArray(rec.kDas) ? rec.kDas : [];
    const kDas = Array.from(
      new Set(
        kDasRaw
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 10000)
          .map((n) => Math.round(n * 100) / 100)
      )
    ).sort((a, b) => b - a);
    if (
      !id ||
      !name ||
      kDas.length === 0 ||
      seenIds.has(id) ||
      isBuiltInLadderPresetId(id) ||
      id === '__proto__' ||
      hasOwn(Object.prototype, id)
    ) {
      continue;
    }
    seenIds.add(id);
    const note = cleanString(rec.note, 160) || `${kDas.join(', ')} kDa`;
    out.push({ id, name, kDas, note });
  }
  return out;
}

function sanitizeFigureStyle(raw: unknown): Partial<SavedFigureStyleDefaults> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const rec = raw as Record<string, unknown>;
  const out: Partial<SavedFigureStyleDefaults> = {};

  if (
    hasOwn(rec, 'fontFamily') &&
    typeof rec.fontFamily === 'string' &&
    VALID_FONT_FAMILIES.has(rec.fontFamily)
  ) {
    out.fontFamily = rec.fontFamily as FigureFontFamily;
  }
  const proteinSize = hasOwn(rec, 'proteinLabelSizePt')
    ? clampFinite(rec.proteinLabelSizePt, 3, 36)
    : undefined;
  if (proteinSize !== undefined) out.proteinLabelSizePt = proteinSize;

  const mwSize = hasOwn(rec, 'mwLabelSizePt') ? clampFinite(rec.mwLabelSizePt, 3, 36) : undefined;
  if (mwSize !== undefined) out.mwLabelSizePt = mwSize;

  const laneSize = hasOwn(rec, 'laneLabelSizePt')
    ? clampFinite(rec.laneLabelSizePt, 3, 36)
    : undefined;
  if (laneSize !== undefined) out.laneLabelSizePt = laneSize;

  const groupSize = hasOwn(rec, 'groupLabelSizePt')
    ? clampFinite(rec.groupLabelSizePt, 3, 36)
    : undefined;
  if (groupSize !== undefined) out.groupLabelSizePt = groupSize;

  const footerSize = hasOwn(rec, 'fontSizePt') ? clampFinite(rec.fontSizePt, 3, 36) : undefined;
  if (footerSize !== undefined) out.fontSizePt = footerSize;

  if (hasOwn(rec, 'showStripBorders') && typeof rec.showStripBorders === 'boolean') {
    out.showStripBorders = rec.showStripBorders;
  }
  const borderWidth = hasOwn(rec, 'borderWidthPt')
    ? clampFinite(rec.borderWidthPt, 0, 6)
    : undefined;
  if (borderWidth !== undefined) out.borderWidthPt = borderWidth;

  const angle = hasOwn(rec, 'laneLabelAngleDeg')
    ? clampFinite(rec.laneLabelAngleDeg, -90, 90)
    : undefined;
  if (angle !== undefined) out.laneLabelAngleDeg = angle;

  if (
    hasOwn(rec, 'proteinLabelSide') &&
    typeof rec.proteinLabelSide === 'string' &&
    VALID_SIDES.has(rec.proteinLabelSide)
  ) {
    out.proteinLabelSide = rec.proteinLabelSide as 'left' | 'right';
  }
  if (hasOwn(rec, 'mwSide') && typeof rec.mwSide === 'string' && VALID_SIDES.has(rec.mwSide)) {
    out.mwSide = rec.mwSide as 'left' | 'right';
  }
  if (
    hasOwn(rec, 'mwUnitMode') &&
    typeof rec.mwUnitMode === 'string' &&
    VALID_MW_UNIT_MODES.has(rec.mwUnitMode)
  ) {
    out.mwUnitMode = rec.mwUnitMode as MwUnitMode;
    out.showMwHeaderKda = out.mwUnitMode === 'inline';
  } else if (hasOwn(rec, 'showMwHeaderKda') && typeof rec.showMwHeaderKda === 'boolean') {
    out.showMwHeaderKda = rec.showMwHeaderKda;
    out.mwUnitMode = rec.showMwHeaderKda ? 'inline' : 'none';
  }
  if (
    hasOwn(rec, 'displayUnit') &&
    typeof rec.displayUnit === 'string' &&
    VALID_UNITS.has(rec.displayUnit)
  ) {
    out.displayUnit = rec.displayUnit as DisplayUnit;
  }
  if (hasOwn(rec, 'targetDpi') && (rec.targetDpi === 300 || rec.targetDpi === 600)) {
    out.targetDpi = rec.targetDpi;
  }

  return out;
}

export function sanitizeUserPreferences(raw: unknown): UserPreferences {
  const base = createFactoryUserPreferences();
  if (!raw || typeof raw !== 'object') return base;
  const rec = raw as Record<string, unknown>;
  const wf = (rec.workflow && typeof rec.workflow === 'object' ? rec.workflow : {}) as Record<
    string,
    unknown
  >;

  const customLadders = sanitizeCustomLadders(wf.customLadders);
  const requestedPreset = cleanString(wf.defaultMwPreset, 64);
  const validPreset = isValidLadderPresetId(requestedPreset, customLadders)
    ? requestedPreset
    : base.workflow.defaultMwPreset;

  const customOptions = createEmptyCustomOptions();
  const rawOptions =
    wf.customOptions && typeof wf.customOptions === 'object' && !Array.isArray(wf.customOptions)
      ? (wf.customOptions as Record<string, unknown>)
      : {};
  for (const field of DROPDOWN_OPTION_FIELDS) {
    const arr = hasOwn(rawOptions, field) ? rawOptions[field] : undefined;
    if (Array.isArray(arr)) {
      customOptions[field] = dedupeStrings(
        arr.filter((x): x is string => typeof x === 'string'),
        MAX_CUSTOM_OPTIONS_PER_FIELD
      );
    }
  }

  return {
    version: 1,
    figureStyle: sanitizeFigureStyle(rec.figureStyle),
    workflow: {
      defaultMwPreset: validPreset,
      customLadders,
      defaultSecondary800: cleanString(wf.defaultSecondary800),
      defaultSecondary700: cleanString(wf.defaultSecondary700),
      defaultSecondaryOther: cleanString(wf.defaultSecondaryOther),
      defaultSecondaryDilution: cleanString(wf.defaultSecondaryDilution, 64),
      defaultTransferConditions: cleanString(wf.defaultTransferConditions),
      defaultGelType: cleanString(wf.defaultGelType),
      defaultMembrane: cleanString(wf.defaultMembrane),
      defaultBlockingBuffer: cleanString(wf.defaultBlockingBuffer),
      defaultLysisBuffer: cleanString(wf.defaultLysisBuffer),
      defaultPrimaryIncubation: cleanString(wf.defaultPrimaryIncubation),
      customOptions,
    },
  };
}

export function loadUserPreferences(): UserPreferences {
  if (typeof window === 'undefined') return createFactoryUserPreferences();
  try {
    const raw = window.localStorage.getItem(USER_PREFERENCES_STORAGE_KEY);
    if (!raw) return createFactoryUserPreferences();
    return sanitizeUserPreferences(JSON.parse(raw));
  } catch {
    return createFactoryUserPreferences();
  }
}

export function saveUserPreferences(prefs: UserPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(USER_PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota / privacy mode storage errors
  }
}

export function clearUserPreferences(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(USER_PREFERENCES_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Extract the reusable house-style subset of FigureSettings (excluding project-specific geometry/footer).
 */
export function extractFigureStyleDefaults(settings: FigureSettings): SavedFigureStyleDefaults {
  const factory = createDefaultFigureSettings();
  const mwUnitMode = resolveMwUnitMode(settings);
  return {
    fontFamily: settings.fontFamily ?? factory.fontFamily ?? 'liberation-sans',
    proteinLabelSizePt: settings.proteinLabelSizePt,
    mwLabelSizePt: settings.mwLabelSizePt,
    laneLabelSizePt: settings.laneLabelSizePt,
    groupLabelSizePt: settings.groupLabelSizePt,
    fontSizePt: settings.fontSizePt,
    showStripBorders: settings.showStripBorders,
    borderWidthPt: settings.borderWidthPt,
    laneLabelAngleDeg: settings.laneLabelAngleDeg,
    proteinLabelSide: settings.proteinLabelSide,
    mwSide: settings.mwSide,
    showMwHeaderKda: mwUnitMode === 'inline',
    mwUnitMode,
    displayUnit: settings.displayUnit ?? factory.displayUnit ?? 'mm',
    targetDpi: settings.targetDpi ?? factory.targetDpi ?? 300,
  };
}

/**
 * Merge saved figure style defaults on top of base FigureSettings (for new sessions).
 */
export function applyFigureStyleDefaults(
  base: FigureSettings,
  saved: Partial<SavedFigureStyleDefaults>
): FigureSettings {
  const merged: FigureSettings = {
    ...base,
    ...saved,
  };
  if (saved.mwUnitMode !== undefined) {
    merged.mwUnitMode = saved.mwUnitMode;
    merged.showMwHeaderKda = saved.mwUnitMode === 'inline';
  } else if (saved.showMwHeaderKda !== undefined) {
    merged.showMwHeaderKda = saved.showMwHeaderKda;
    merged.mwUnitMode = saved.showMwHeaderKda ? 'inline' : 'none';
  }
  return merged;
}

/**
 * List all available ladder presets: built-ins, then user custom ladders, with "Custom kDa" last.
 */
export function listAllLadderPresets(customLadders: CustomLadderPreset[]): LadderPresetEntry[] {
  const entries: LadderPresetEntry[] = [];
  for (const [id, preset] of Object.entries(LADDER_PRESETS)) {
    if (id === 'custom') continue;
    entries.push({ id, name: preset.name, kDas: preset.kDas, note: preset.note });
  }
  for (const custom of customLadders) {
    entries.push({
      id: custom.id,
      name: custom.name,
      kDas: custom.kDas,
      note: custom.note ?? `${custom.kDas.join(', ')} kDa`,
      isCustom: true,
    });
  }
  entries.push({
    id: 'custom',
    name: LADDER_PRESETS.custom.name,
    kDas: LADDER_PRESETS.custom.kDas,
    note: LADDER_PRESETS.custom.note,
  });
  return entries;
}

export function resolveLadderPreset(
  presetId: string,
  customLadders: CustomLadderPreset[]
): LadderPresetEntry {
  const custom = customLadders.find((l) => l.id === presetId);
  if (custom) {
    return {
      id: custom.id,
      name: custom.name,
      kDas: custom.kDas,
      note: custom.note ?? `${custom.kDas.join(', ')} kDa`,
      isCustom: true,
    };
  }
  const isBuiltIn = isBuiltInLadderPresetId(presetId);
  const resolvedId = isBuiltIn ? presetId : 'biorad_all_blue';
  const builtIn = isBuiltIn ? LADDER_PRESETS[presetId] : LADDER_PRESETS.biorad_all_blue;
  return {
    id: resolvedId,
    name: builtIn.name,
    kDas: builtIn.kDas,
    note: builtIn.note,
  };
}

export function getPreferredSecondaryForChannel(
  workflow: LabWorkflowDefaults,
  channelKey?: string
): string {
  const ch = (channelKey ?? '').trim().toLowerCase();
  if (ch === '700' || ch.startsWith('700')) {
    return workflow.defaultSecondary700 || LAB_WORKFLOW_SUGGESTIONS.standardSecondaries.ch700.ab;
  }
  if (ch === '800' || ch.startsWith('800')) {
    return workflow.defaultSecondary800 || LAB_WORKFLOW_SUGGESTIONS.standardSecondaries.ch800.ab;
  }
  return (
    workflow.defaultSecondaryOther ||
    workflow.defaultSecondary800 ||
    workflow.defaultSecondary700 ||
    LAB_WORKFLOW_SUGGESTIONS.standardSecondaries.ch800.ab
  );
}

/**
 * Build ordered, deduplicated dropdown options for a metadata or antibody field.
 * Saved user default(s) always appear FIRST, followed by remembered custom options,
 * followed by built-in LAB_WORKFLOW_SUGGESTIONS.
 */
export function getDropdownOptions(
  prefs: UserPreferences,
  field: DropdownOptionField,
  channelKey?: string
): string[] {
  const wf = prefs.workflow;
  const prioritized: string[] = [];

  switch (field) {
    case 'secondaryAb': {
      const ch = (channelKey ?? '').trim().toLowerCase();
      if (ch === '700' || ch.startsWith('700')) {
        prioritized.push(wf.defaultSecondary700, wf.defaultSecondary800, wf.defaultSecondaryOther);
      } else if (ch === '800' || ch.startsWith('800')) {
        prioritized.push(wf.defaultSecondary800, wf.defaultSecondary700, wf.defaultSecondaryOther);
      } else {
        prioritized.push(wf.defaultSecondaryOther, wf.defaultSecondary800, wf.defaultSecondary700);
      }
      break;
    }
    case 'secondaryDilution':
      prioritized.push(wf.defaultSecondaryDilution);
      break;
    case 'transferConditions':
      prioritized.push(wf.defaultTransferConditions);
      break;
    case 'gelType':
      prioritized.push(wf.defaultGelType);
      break;
    case 'membrane':
      prioritized.push(wf.defaultMembrane);
      break;
    case 'blockingBuffer':
      prioritized.push(wf.defaultBlockingBuffer);
      break;
    case 'lysisBuffer':
      prioritized.push(wf.defaultLysisBuffer);
      break;
    case 'primaryIncubation':
      prioritized.push(wf.defaultPrimaryIncubation);
      break;
    case 'primaryHost':
      break;
  }

  const builtIns: readonly string[] = LAB_WORKFLOW_SUGGESTIONS[field];
  return dedupeStrings([...prioritized, ...wf.customOptions[field], ...builtIns], 40);
}

/**
 * Record a newly typed value in a field's remembered custom options list (MRU first).
 * Built-in suggestions are not duplicated into customOptions.
 */
export function recordCustomDropdownOption(
  prefs: UserPreferences,
  field: DropdownOptionField,
  rawValue: string
): UserPreferences {
  const value = cleanString(rawValue);
  if (!value) return prefs;

  const builtIns = LAB_WORKFLOW_SUGGESTIONS[field] as readonly string[];
  const isBuiltIn = builtIns.some((b) => b.toLowerCase() === value.toLowerCase());
  if (isBuiltIn) return prefs;

  const existing = prefs.workflow.customOptions[field];
  if (existing[0]?.toLowerCase() === value.toLowerCase()) return prefs;

  const nextList = dedupeStrings([value, ...existing], MAX_CUSTOM_OPTIONS_PER_FIELD);
  return {
    ...prefs,
    workflow: {
      ...prefs.workflow,
      customOptions: {
        ...prefs.workflow.customOptions,
        [field]: nextList,
      },
    },
  };
}

export function getEffectiveStandardProtocol(workflow: LabWorkflowDefaults): {
  transferConditions: string;
  gelType: string;
  blockingBuffer: string;
  membrane: string;
  lysisBuffer: string;
} {
  return {
    transferConditions:
      workflow.defaultTransferConditions ||
      LAB_WORKFLOW_SUGGESTIONS.standardProtocolMetadata.transferConditions,
    gelType: workflow.defaultGelType || LAB_WORKFLOW_SUGGESTIONS.standardProtocolMetadata.gelType,
    blockingBuffer:
      workflow.defaultBlockingBuffer ||
      LAB_WORKFLOW_SUGGESTIONS.standardProtocolMetadata.blockingBuffer,
    membrane: workflow.defaultMembrane || '',
    lysisBuffer: workflow.defaultLysisBuffer || '',
  };
}

export const USER_PREFERENCES_EXPORT_FORMAT = 'blotwizard-preferences';

/**
 * Serialize user preferences as a human-readable, portable JSON file.
 * Emits all effective figure-style fields so a full export restores exact settings on import,
 * while hand-edited partial files only override the fields they include.
 */
export function serializeUserPreferences(prefs: UserPreferences): string {
  const sanitized = sanitizeUserPreferences(prefs);
  const fullFigureStyle = extractFigureStyleDefaults(
    applyFigureStyleDefaults(createDefaultFigureSettings(), sanitized.figureStyle)
  );
  return JSON.stringify(
    {
      format: USER_PREFERENCES_EXPORT_FORMAT,
      version: sanitized.version,
      exportedAt: new Date().toISOString(),
      figureStyle: fullFigureStyle,
      workflow: sanitized.workflow,
    },
    null,
    2
  );
}

/**
 * Parse and validate an imported BlotWizard preferences JSON string.
 * When `existing` is supplied, sections and individual fields omitted from a partial
 * import file are preserved instead of being silently reset to factory defaults.
 */
export function parseImportedUserPreferences(
  rawText: string,
  existing?: UserPreferences
):
  | {
      ok: true;
      preferences: UserPreferences;
      importedSections: { figureStyle: boolean; workflow: boolean };
    }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'File is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Preferences file must contain a JSON object.' };
  }

  const rec = parsed as Record<string, unknown>;
  if (hasOwn(rec, 'format') && rec.format !== undefined && rec.format !== USER_PREFERENCES_EXPORT_FORMAT) {
    return { ok: false, error: 'This JSON file is not a BlotWizard preferences export.' };
  }

  const hasFigureStyle =
    hasOwn(rec, 'figureStyle') &&
    rec.figureStyle !== undefined &&
    typeof rec.figureStyle === 'object' &&
    rec.figureStyle !== null &&
    !Array.isArray(rec.figureStyle);
  const hasWorkflow =
    hasOwn(rec, 'workflow') &&
    rec.workflow !== undefined &&
    typeof rec.workflow === 'object' &&
    rec.workflow !== null &&
    !Array.isArray(rec.workflow);

  if (!hasFigureStyle && !hasWorkflow) {
    return {
      ok: false,
      error: 'Preferences file does not contain figureStyle or workflow settings.',
    };
  }

  const base = existing ? sanitizeUserPreferences(existing) : createFactoryUserPreferences();
  const nextFigureStyle = hasFigureStyle
    ? { ...base.figureStyle, ...sanitizeFigureStyle(rec.figureStyle) }
    : { ...base.figureStyle };

  let nextWorkflow: LabWorkflowDefaults = {
    ...base.workflow,
    customLadders: base.workflow.customLadders.map((l) => ({ ...l, kDas: [...l.kDas] })),
    customOptions: {
      ...base.workflow.customOptions,
    },
  };

  if (hasWorkflow) {
    const rawWf = rec.workflow as Record<string, unknown>;
    const nextCustomLadders = hasOwn(rawWf, 'customLadders')
      ? sanitizeCustomLadders(rawWf.customLadders)
      : nextWorkflow.customLadders;

    const requestedPreset = hasOwn(rawWf, 'defaultMwPreset')
      ? cleanString(rawWf.defaultMwPreset, 64)
      : nextWorkflow.defaultMwPreset;
    const nextPreset = isValidLadderPresetId(requestedPreset, nextCustomLadders)
      ? requestedPreset
      : 'biorad_all_blue';

    const nextCustomOptions = { ...nextWorkflow.customOptions };
    if (
      hasOwn(rawWf, 'customOptions') &&
      rawWf.customOptions &&
      typeof rawWf.customOptions === 'object' &&
      !Array.isArray(rawWf.customOptions)
    ) {
      const rawOpts = rawWf.customOptions as Record<string, unknown>;
      for (const field of DROPDOWN_OPTION_FIELDS) {
        if (!hasOwn(rawOpts, field)) continue;
        const arr = rawOpts[field];
        nextCustomOptions[field] = Array.isArray(arr)
          ? dedupeStrings(
              arr.filter((x): x is string => typeof x === 'string'),
              MAX_CUSTOM_OPTIONS_PER_FIELD
            )
          : [];
      }
    }

    nextWorkflow = {
      defaultMwPreset: nextPreset,
      customLadders: nextCustomLadders,
      defaultSecondary800: hasOwn(rawWf, 'defaultSecondary800')
        ? cleanString(rawWf.defaultSecondary800)
        : nextWorkflow.defaultSecondary800,
      defaultSecondary700: hasOwn(rawWf, 'defaultSecondary700')
        ? cleanString(rawWf.defaultSecondary700)
        : nextWorkflow.defaultSecondary700,
      defaultSecondaryOther: hasOwn(rawWf, 'defaultSecondaryOther')
        ? cleanString(rawWf.defaultSecondaryOther)
        : nextWorkflow.defaultSecondaryOther,
      defaultSecondaryDilution: hasOwn(rawWf, 'defaultSecondaryDilution')
        ? cleanString(rawWf.defaultSecondaryDilution, 64)
        : nextWorkflow.defaultSecondaryDilution,
      defaultTransferConditions: hasOwn(rawWf, 'defaultTransferConditions')
        ? cleanString(rawWf.defaultTransferConditions)
        : nextWorkflow.defaultTransferConditions,
      defaultGelType: hasOwn(rawWf, 'defaultGelType')
        ? cleanString(rawWf.defaultGelType)
        : nextWorkflow.defaultGelType,
      defaultMembrane: hasOwn(rawWf, 'defaultMembrane')
        ? cleanString(rawWf.defaultMembrane)
        : nextWorkflow.defaultMembrane,
      defaultBlockingBuffer: hasOwn(rawWf, 'defaultBlockingBuffer')
        ? cleanString(rawWf.defaultBlockingBuffer)
        : nextWorkflow.defaultBlockingBuffer,
      defaultLysisBuffer: hasOwn(rawWf, 'defaultLysisBuffer')
        ? cleanString(rawWf.defaultLysisBuffer)
        : nextWorkflow.defaultLysisBuffer,
      defaultPrimaryIncubation: hasOwn(rawWf, 'defaultPrimaryIncubation')
        ? cleanString(rawWf.defaultPrimaryIncubation)
        : nextWorkflow.defaultPrimaryIncubation,
      customOptions: nextCustomOptions,
    };
  }

  return {
    ok: true,
    preferences: {
      version: 1,
      figureStyle: nextFigureStyle,
      workflow: nextWorkflow,
    },
    importedSections: {
      figureStyle: hasFigureStyle,
      workflow: hasWorkflow,
    },
  };
}

