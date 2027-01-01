// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  USER_PREFERENCES_EXPORT_FORMAT,
  USER_PREFERENCES_STORAGE_KEY,
  applyFigureStyleDefaults,
  clearUserPreferences,
  createFactoryUserPreferences,
  extractFigureStyleDefaults,
  getDropdownOptions,
  getEffectiveStandardProtocol,
  getPreferredSecondaryForChannel,
  listAllLadderPresets,
  loadUserPreferences,
  parseImportedUserPreferences,
  parseLadderKdaList,
  recordCustomDropdownOption,
  resolveLadderPreset,
  sanitizeUserPreferences,
  saveUserPreferences,
  serializeUserPreferences,
} from '../userPreferences';
import { createDefaultFigureSettings } from '../../types/project';
import { useProjectStore } from '../../store/useProjectStore';

describe('userPreferences persistence, defaults, custom ladders, and dropdown ordering', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useProjectStore.getState().resetUserPreferences();
    useProjectStore.setState({
      figureSettings: createDefaultFigureSettings(),
    });
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('returns clean factory defaults when localStorage is empty or corrupt', () => {
    const empty = loadUserPreferences();
    expect(empty.figureStyle).toEqual({});
    expect(empty.workflow.defaultMwPreset).toBe('biorad_all_blue');
    expect(empty.workflow.customLadders).toEqual([]);

    window.localStorage.setItem(USER_PREFERENCES_STORAGE_KEY, '{not valid json!!!');
    const recovered = loadUserPreferences();
    expect(recovered).toEqual(createFactoryUserPreferences());
  });

  it('extracts and applies figure style defaults without leaking project-specific geometry or footer', () => {
    const customized = {
      ...createDefaultFigureSettings(),
      fontFamily: 'arial' as const,
      proteinLabelSizePt: 8.5,
      mwLabelSizePt: 7.5,
      laneLabelSizePt: 7.5,
      groupLabelSizePt: 8,
      fontSizePt: 7.5,
      showStripBorders: false,
      borderWidthPt: 0.75,
      displayUnit: 'in' as const,
      targetDpi: 600 as const,
      showMwHeaderKda: true,
      laneLabelAngleDeg: -60,
      proteinLabelSide: 'left' as const,
      mwSide: 'right' as const,
      stripWidthPt: 180,
      footerText: 'Project-specific caption',
    };

    const extracted = extractFigureStyleDefaults(customized);
    const seeded = applyFigureStyleDefaults(createDefaultFigureSettings(), extracted);

    expect(seeded.fontFamily).toBe('arial');
    expect(seeded.proteinLabelSizePt).toBe(8.5);
    expect(seeded.showStripBorders).toBe(false);
    expect(seeded.borderWidthPt).toBe(0.75);
    expect(seeded.displayUnit).toBe('in');
    expect(seeded.targetDpi).toBe(600);
    expect(seeded.showMwHeaderKda).toBe(true);
    expect(seeded.laneLabelAngleDeg).toBe(-60);
    expect(seeded.proteinLabelSide).toBe('left');
    expect(seeded.mwSide).toBe('right');
    // Project-specific fields stay at fresh defaults
    expect(seeded.stripWidthPt).toBe(createDefaultFigureSettings().stripWidthPt);
    expect(seeded.footerText).toBe('');
  });

  it('places user defaults first in dropdowns, followed by remembered custom options and built-ins', () => {
    let prefs = createFactoryUserPreferences();
    prefs.workflow.defaultSecondary800 = 'IRDye 800CW Goat anti-Rabbit';
    prefs.workflow.defaultSecondary700 = 'StarBright Blue 700';
    prefs.workflow.defaultSecondaryOther = 'Goat anti-Rabbit HRP';
    prefs.workflow.defaultSecondaryDilution = '1:15000';
    prefs.workflow.defaultTransferConditions = 'Trans-Blot Turbo (Mixed MW)';
    prefs = recordCustomDropdownOption(prefs, 'transferConditions', 'Wet transfer 30V O/N');
    prefs = recordCustomDropdownOption(prefs, 'secondaryAb', 'Donkey anti-Mouse 680RD');

    const opts800 = getDropdownOptions(prefs, 'secondaryAb', '800');
    expect(opts800[0]).toBe('IRDye 800CW Goat anti-Rabbit');
    expect(opts800[1]).toBe('StarBright Blue 700');
    expect(opts800).toContain('Donkey anti-Mouse 680RD');
    expect(opts800).toContain('LiCor 800 CW');

    const opts700 = getDropdownOptions(prefs, 'secondaryAb', '700');
    expect(opts700[0]).toBe('StarBright Blue 700');
    expect(opts700[1]).toBe('IRDye 800CW Goat anti-Rabbit');

    const optsChemi = getDropdownOptions(prefs, 'secondaryAb', 'chemi');
    expect(optsChemi[0]).toBe('Goat anti-Rabbit HRP');
    expect(getPreferredSecondaryForChannel(prefs.workflow, 'chemi')).toBe('Goat anti-Rabbit HRP');

    const dilOpts = getDropdownOptions(prefs, 'secondaryDilution');
    expect(dilOpts[0]).toBe('1:15000');
    // Deduplicated against built-in 1:15000
    expect(dilOpts.filter((v) => v === '1:15000').length).toBe(1);

    const transferOpts = getDropdownOptions(prefs, 'transferConditions');
    expect(transferOpts[0]).toBe('Trans-Blot Turbo (Mixed MW)');
    expect(transferOpts[1]).toBe('Wet transfer 30V O/N');
    expect(transferOpts).toContain('iBlot3 (BroadRange)');

    const std = getEffectiveStandardProtocol(prefs.workflow);
    expect(std.transferConditions).toBe('Trans-Blot Turbo (Mixed MW)');
  });

  it('parses, sanitizes, and resolves custom MW ladders cleanly', () => {
    expect(parseLadderKdaList('14, 198, 62, 198, -5, abc, 98, 38')).toEqual([198, 98, 62, 38, 14]);

    const prefs = sanitizeUserPreferences({
      version: 1,
      figureStyle: { fontFamily: 'helvetica', showStripBorders: false, borderWidthPt: 0.5 },
      workflow: {
        defaultMwPreset: 'custom_seeblue',
        customLadders: [
          { id: 'custom_seeblue', name: 'SeeBlue Plus2', kDas: [14, 198, 98, 62] },
          { id: 'biorad_all_blue', name: 'Should Not Override Built-in', kDas: [100] },
        ],
      },
    });

    expect(prefs.workflow.customLadders).toHaveLength(1);
    expect(prefs.workflow.customLadders[0].kDas).toEqual([198, 98, 62, 14]);
    expect(prefs.workflow.defaultMwPreset).toBe('custom_seeblue');

    const all = listAllLadderPresets(prefs.workflow.customLadders);
    expect(all.some((l) => l.id === 'custom_seeblue' && l.isCustom)).toBe(true);
    expect(all[all.length - 1].id).toBe('custom');

    const resolved = resolveLadderPreset('custom_seeblue', prefs.workflow.customLadders);
    expect(resolved.name).toBe('SeeBlue Plus2');
    expect(resolveLadderPreset('deleted_ladder', []).id).toBe('biorad_all_blue');

    saveUserPreferences(prefs);
    const reloaded = loadUserPreferences();
    expect(reloaded.figureStyle.fontFamily).toBe('helvetica');
    expect(reloaded.figureStyle.showStripBorders).toBe(false);
    expect(reloaded.workflow.defaultMwPreset).toBe('custom_seeblue');
  });

  it('persists store actions: Save as Default, ladder preset, custom ladders, remembered options, and reset', () => {
    const store = useProjectStore.getState();

    // Update figure style and explicitly click "Save as Default"
    store.updateFigureSettings({
      fontFamily: 'helvetica',
      proteinLabelSizePt: 8.5,
      showStripBorders: false,
      borderWidthPt: 0.5,
      displayUnit: 'in',
    });
    useProjectStore.getState().saveCurrentFigureAsDefault();

    // Switching ladder persists defaultMwPreset
    useProjectStore.getState().setActiveMwPreset('licor_chameleon');

    // Adding a custom ladder sets it active & persists
    const added = useProjectStore.getState().addCustomLadder('SeeBlue Plus2', [198, 98, 62, 49], true);
    expect(added).not.toBeNull();
    expect(useProjectStore.getState().activeMwPreset).toBe(added!.id);

    // Remembering custom dropdown options persists across reload
    useProjectStore.getState().rememberDropdownOption('transferConditions', 'Semi-dry 15V 45m');
    useProjectStore.getState().rememberDropdownOption('secondaryAb', 'StarBright Blue 700');

    const persisted = loadUserPreferences();
    expect(persisted.figureStyle.fontFamily).toBe('helvetica');
    expect(persisted.figureStyle.proteinLabelSizePt).toBe(8.5);
    expect(persisted.figureStyle.showStripBorders).toBe(false);
    expect(persisted.figureStyle.displayUnit).toBe('in');
    expect(persisted.workflow.defaultMwPreset).toBe(added!.id);
    expect(persisted.workflow.customLadders).toHaveLength(1);
    expect(persisted.workflow.customOptions.transferConditions).toContain('Semi-dry 15V 45m');
    expect(persisted.workflow.customOptions.secondaryAb).toContain('StarBright Blue 700');

    // Removing the active custom ladder safely falls back to biorad_all_blue
    useProjectStore.getState().removeCustomLadder(added!.id);
    expect(useProjectStore.getState().activeMwPreset).toBe('biorad_all_blue');
    expect(loadUserPreferences().workflow.customLadders).toHaveLength(0);

    // Removing a remembered option updates storage
    useProjectStore.getState().removeCustomDropdownOption('secondaryAb', 'StarBright Blue 700');
    expect(loadUserPreferences().workflow.customOptions.secondaryAb).toEqual([]);

    // Reset clears localStorage completely
    useProjectStore.getState().resetUserPreferences();
    expect(window.localStorage.getItem(USER_PREFERENCES_STORAGE_KEY)).toBeNull();
    expect(useProjectStore.getState().userPreferences.figureStyle).toEqual({});

    clearUserPreferences();
  });

  it('exports and imports portable preferences JSON with validation', () => {
    const prefs = createFactoryUserPreferences();
    prefs.figureStyle = {
      fontFamily: 'arial',
      proteinLabelSizePt: 9,
      showStripBorders: false,
      borderWidthPt: 0.75,
      displayUnit: 'in',
    };
    prefs.workflow.defaultTransferConditions = 'Trans-Blot Turbo (Mixed MW)';
    prefs.workflow.defaultSecondary800 = 'IRDye 800CW Goat anti-Rabbit';
    prefs.workflow.customLadders = [
      { id: 'custom_magicmark', name: 'MagicMark XP', kDas: [220, 120, 100, 80, 60, 50, 40, 30, 20] },
    ];
    prefs.workflow.defaultMwPreset = 'custom_magicmark';

    const json = serializeUserPreferences(prefs);
    const parsedRaw = JSON.parse(json) as Record<string, unknown>;
    expect(parsedRaw.format).toBe(USER_PREFERENCES_EXPORT_FORMAT);
    expect(parsedRaw.version).toBe(1);

    // Rejects invalid / unrelated JSON
    expect(parseImportedUserPreferences('{bad json').ok).toBe(false);
    expect(parseImportedUserPreferences('[]').ok).toBe(false);
    expect(parseImportedUserPreferences('{"name":"unrelated"}').ok).toBe(false);
    expect(parseImportedUserPreferences('{"format":"other-app","figureStyle":{}}').ok).toBe(false);

    // Valid import via store persists to localStorage and activates default ladder
    const res = useProjectStore.getState().importUserPreferencesJson(json);
    expect(res.ok).toBe(true);
    expect(useProjectStore.getState().activeMwPreset).toBe('custom_magicmark');
    const reloaded = loadUserPreferences();
    expect(reloaded.figureStyle.fontFamily).toBe('arial');
    expect(reloaded.figureStyle.showStripBorders).toBe(false);
    expect(reloaded.workflow.defaultTransferConditions).toBe('Trans-Blot Turbo (Mixed MW)');
    expect(reloaded.workflow.defaultSecondary800).toBe('IRDye 800CW Goat anti-Rabbit');
    expect(reloaded.workflow.customLadders[0].name).toBe('MagicMark XP');
  });
});
