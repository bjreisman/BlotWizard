import { beforeEach, describe, expect, it } from 'vitest';
import {
  CANONICAL_APP_URL,
  MOBILE_BYPASS_STORAGE_KEY,
  getShareableBlotWizardUrl,
  isCompactViewportSize,
  readMobileBypassPreference,
  shouldAutoBypassMobileGate,
  writeMobileBypassPreference,
} from '../mobileViewport';

describe('mobileViewport helpers', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('classifies compact phone/tablet vs desktop viewport dimensions accurately', () => {
    // Portrait phones
    expect(isCompactViewportSize(375, 667)).toBe(true);
    expect(isCompactViewportSize(390, 844)).toBe(true);
    expect(isCompactViewportSize(430, 932)).toBe(true);

    // Landscape phones (including tall modern phones > 900px wide)
    expect(isCompactViewportSize(844, 390)).toBe(true);
    expect(isCompactViewportSize(932, 430)).toBe(true);

    // Portrait tablet / narrow desktop split
    expect(isCompactViewportSize(768, 1024)).toBe(true);
    expect(isCompactViewportSize(899, 900)).toBe(true);

    // Landscape tablet & desktop displays
    expect(isCompactViewportSize(900, 700)).toBe(false);
    expect(isCompactViewportSize(1024, 768)).toBe(false);
    expect(isCompactViewportSize(1280, 800)).toBe(false);
    expect(isCompactViewportSize(1440, 900)).toBe(false);
  });

  it('auto-bypasses mobile gate for Electron desktop, ?desktop=1, ?workspace=1, and ?open= handoff links', () => {
    expect(shouldAutoBypassMobileGate('', false)).toBe(false);
    expect(shouldAutoBypassMobileGate('?utm_source=twitter', false)).toBe(false);
    expect(shouldAutoBypassMobileGate('', true)).toBe(true);
    expect(shouldAutoBypassMobileGate('?desktop=1', false)).toBe(true);
    expect(shouldAutoBypassMobileGate('?workspace=1', false)).toBe(true);
    expect(shouldAutoBypassMobileGate('?open=%2Ftmp%2Fproject.bwz.zip', false)).toBe(true);
  });

  it('persists and clears the session bypass preference safely', () => {
    expect(readMobileBypassPreference()).toBe(false);
    writeMobileBypassPreference(true);
    expect(window.sessionStorage.getItem(MOBILE_BYPASS_STORAGE_KEY)).toBe('1');
    expect(readMobileBypassPreference()).toBe(true);

    writeMobileBypassPreference(false);
    expect(window.sessionStorage.getItem(MOBILE_BYPASS_STORAGE_KEY)).toBeNull();
    expect(readMobileBypassPreference()).toBe(false);
  });

  it('normalizes shareable URLs and falls back to canonical URL on localhost/file origins', () => {
    expect(
      getShareableBlotWizardUrl('https://benjaminreisman.com/BlotWizard/?utm_source=x#top')
    ).toBe('https://benjaminreisman.com/BlotWizard/');
    expect(getShareableBlotWizardUrl('https://example.org/custom/path/?foo=bar')).toBe(
      'https://example.org/custom/path/'
    );
    expect(getShareableBlotWizardUrl('http://localhost:5173/?open=demo')).toBe(CANONICAL_APP_URL);
    expect(getShareableBlotWizardUrl('http://127.0.0.1:4173/')).toBe(CANONICAL_APP_URL);
    expect(getShareableBlotWizardUrl('file:///Users/test/index.html')).toBe(CANONICAL_APP_URL);
    expect(getShareableBlotWizardUrl('')).toBe(CANONICAL_APP_URL);
  });
});
