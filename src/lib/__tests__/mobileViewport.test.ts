import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { MobileLandingView } from '../../components/MobileLandingView';
import { useProjectStore } from '../../store/useProjectStore';
import {
  CANONICAL_APP_URL,
  MOBILE_BYPASS_STORAGE_KEY,
  MOBILE_VIEWPORT_MEDIA_QUERY,
  copyTextToClipboard,
  getShareableBlotWizardUrl,
  isMobileCompactViewport,
  readMobileBypassPreference,
  reduceShowMobileLandingOnViewportChange,
  resolveInitialShowMobileLanding,
  shouldAutoBypassMobileGate,
  shouldForceMobileLanding,
  writeMobileBypassPreference,
} from '../mobileViewport';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MockMediaQueryController {
  setMatches: (next: boolean) => void;
  restore: () => void;
}

function installMockMatchMedia(initialMatches: boolean): MockMediaQueryController {
  const originalMatchMedia = window.matchMedia;
  let currentMatches = initialMatches;
  const listeners = new Set<() => void>();

  const mql = {
    get matches() {
      return currentMatches;
    },
    media: MOBILE_VIEWPORT_MEDIA_QUERY,
    onchange: null,
    addEventListener: (_type: string, cb: () => void) => {
      listeners.add(cb);
    },
    removeEventListener: (_type: string, cb: () => void) => {
      listeners.delete(cb);
    },
    addListener: (cb: () => void) => {
      listeners.add(cb);
    },
    removeListener: (cb: () => void) => {
      listeners.delete(cb);
    },
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;

  window.matchMedia = vi.fn(() => mql);

  return {
    setMatches: (next: boolean) => {
      currentMatches = next;
      for (const listener of Array.from(listeners)) {
        listener();
      }
    },
    restore: () => {
      if (originalMatchMedia === undefined) {
        Reflect.deleteProperty(window, 'matchMedia');
      } else {
        window.matchMedia = originalMatchMedia;
      }
    },
  };
}

describe('mobileViewport helpers', () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalExecCommandDescriptor = Object.getOwnPropertyDescriptor(document, 'execCommand');
  let activeRoot: Root | null = null;
  let activeContainer: HTMLDivElement | null = null;
  let mockMedia: MockMediaQueryController | null = null;
  let initialActiveTab = useProjectStore.getState().activeTab;

  beforeEach(() => {
    window.sessionStorage.clear();
    initialActiveTab = useProjectStore.getState().activeTab;
  });

  afterEach(async () => {
    useProjectStore.setState({ activeTab: initialActiveTab });
    if (activeRoot) {
      await act(async () => {
        activeRoot?.unmount();
      });
      activeRoot = null;
    }
    if (activeContainer) {
      activeContainer.remove();
      activeContainer = null;
    }
    if (mockMedia) {
      mockMedia.restore();
      mockMedia = null;
    }
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
    if (originalExecCommandDescriptor) {
      Object.defineProperty(document, 'execCommand', originalExecCommandDescriptor);
    } else {
      Reflect.deleteProperty(document, 'execCommand');
    }
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  async function mountAsync(node: React.ReactElement): Promise<HTMLDivElement> {
    activeContainer = document.createElement('div');
    document.body.appendChild(activeContainer);
    activeRoot = createRoot(activeContainer);
    await act(async () => {
      activeRoot?.render(node);
    });
    return activeContainer;
  }

  it('requires a coarse pointer on every branch of MOBILE_VIEWPORT_MEDIA_QUERY', () => {
    const branches = MOBILE_VIEWPORT_MEDIA_QUERY.split(',').map((b) => b.trim());
    expect(branches.length).toBe(2);
    for (const branch of branches) {
      expect(branch).toContain('(pointer: coarse)');
    }
  });

  it('matches only touch/coarse-pointer compact viewports and ignores narrow desktop windows', () => {
    // Portrait phones (coarse pointer)
    expect(isMobileCompactViewport(375, 667, true)).toBe(true);
    expect(isMobileCompactViewport(390, 844, true)).toBe(true);
    expect(isMobileCompactViewport(430, 932, true)).toBe(true);

    // Landscape phones (coarse pointer)
    expect(isMobileCompactViewport(844, 390, true)).toBe(true);
    expect(isMobileCompactViewport(932, 430, true)).toBe(true);

    // Portrait tablet (coarse pointer)
    expect(isMobileCompactViewport(768, 1024, true)).toBe(true);

    // Landscape tablet / wide touch device
    expect(isMobileCompactViewport(1024, 768, true)).toBe(false);
    expect(isMobileCompactViewport(900, 700, true)).toBe(false);

    // Narrow desktop/mouse windows must NOT trigger mobile landing
    expect(isMobileCompactViewport(390, 844, false)).toBe(false);
    expect(isMobileCompactViewport(768, 900, false)).toBe(false);
    expect(isMobileCompactViewport(844, 390, false)).toBe(false);
    expect(isMobileCompactViewport(1280, 800, false)).toBe(false);
  });

  it('auto-bypasses mobile gate for Electron desktop, ?desktop=1, ?workspace=1, and ?open= handoff links', () => {
    expect(shouldAutoBypassMobileGate('', false)).toBe(false);
    expect(shouldAutoBypassMobileGate('?utm_source=twitter', false)).toBe(false);
    expect(shouldAutoBypassMobileGate('', true)).toBe(true);
    expect(shouldAutoBypassMobileGate('?desktop=1', false)).toBe(true);
    expect(shouldAutoBypassMobileGate('?workspace=1', false)).toBe(true);
    expect(shouldAutoBypassMobileGate('?open=%2Ftmp%2Fproject.bwz.zip', false)).toBe(true);
  });

  it('supports ?mobile=1 preview override and resolves initial gate state cleanly', () => {
    expect(shouldForceMobileLanding('')).toBe(false);
    expect(shouldForceMobileLanding('?mobile=0')).toBe(false);
    expect(shouldForceMobileLanding('?mobile=1')).toBe(true);

    // Desktop with ?mobile=1 shows landing (even if session bypass was set)
    expect(
      resolveInitialShowMobileLanding({
        isMobileViewport: false,
        search: '?mobile=1',
        isElectronDesktop: false,
        hasSessionBypass: true,
      })
    ).toBe(true);

    // Explicit desktop bypass wins over ?mobile=1
    expect(
      resolveInitialShowMobileLanding({
        isMobileViewport: true,
        search: '?mobile=1&desktop=1',
        isElectronDesktop: false,
        hasSessionBypass: false,
      })
    ).toBe(false);

    // Electron always goes to workspace
    expect(
      resolveInitialShowMobileLanding({
        isMobileViewport: true,
        search: '?mobile=1',
        isElectronDesktop: true,
        hasSessionBypass: false,
      })
    ).toBe(false);

    // Touch phone respects session bypass
    expect(
      resolveInitialShowMobileLanding({
        isMobileViewport: true,
        search: '',
        isElectronDesktop: false,
        hasSessionBypass: true,
      })
    ).toBe(false);

    // Touch phone without bypass shows landing
    expect(
      resolveInitialShowMobileLanding({
        isMobileViewport: true,
        search: '',
        isElectronDesktop: false,
        hasSessionBypass: false,
      })
    ).toBe(true);
  });

  it('treats mobile gate as one-way on viewport changes', () => {
    // Once in workspace, never switch back to landing
    expect(reduceShowMobileLandingOnViewportChange(false, true, false)).toBe(false);
    expect(reduceShowMobileLandingOnViewportChange(false, true, true)).toBe(false);

    // While on landing (unforced), rotating wide exits to workspace
    expect(reduceShowMobileLandingOnViewportChange(true, false, false)).toBe(false);
    expect(reduceShowMobileLandingOnViewportChange(true, true, false)).toBe(true);

    // Forced ?mobile=1 preview stays open on desktop until user continues
    expect(reduceShowMobileLandingOnViewportChange(true, false, true)).toBe(true);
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

  describe('copyTextToClipboard', () => {
    it('returns true when navigator.clipboard.writeText succeeds', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });

      const ok = await copyTextToClipboard(CANONICAL_APP_URL);
      expect(ok).toBe(true);
      expect(writeText).toHaveBeenCalledWith(CANONICAL_APP_URL);
    });

    it('falls back to execCommand when clipboard.writeText rejects and cleans up textarea', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('Permission denied'));
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      const execCommand = vi.fn().mockReturnValue(true);
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: execCommand,
      });

      const ok = await copyTextToClipboard(CANONICAL_APP_URL);
      expect(ok).toBe(true);
      expect(writeText).toHaveBeenCalledWith(CANONICAL_APP_URL);
      expect(execCommand).toHaveBeenCalledWith('copy');
      expect(document.querySelectorAll('textarea')).toHaveLength(0);
    });

    it('returns false and cleans up textarea when clipboard rejects and execCommand returns false', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('Permission denied'));
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      const execCommand = vi.fn().mockReturnValue(false);
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: execCommand,
      });

      const ok = await copyTextToClipboard(CANONICAL_APP_URL);
      expect(ok).toBe(false);
      expect(document.querySelectorAll('textarea')).toHaveLength(0);
    });

    it('returns false when clipboard is unavailable and execCommand returns false or throws', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      });
      const falseExec = vi.fn().mockReturnValue(false);
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: falseExec,
      });
      expect(await copyTextToClipboard(CANONICAL_APP_URL)).toBe(false);
      expect(document.querySelectorAll('textarea')).toHaveLength(0);

      const throwingExec = vi.fn(() => {
        throw new Error('Blocked');
      });
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: throwingExec,
      });
      expect(await copyTextToClipboard(CANONICAL_APP_URL)).toBe(false);
      expect(document.querySelectorAll('textarea')).toHaveLength(0);
    });
  });

  describe('React integration', () => {
    it('shows selectable manual-copy URL input instead of Copied message when clipboard copy fails', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) },
      });
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: vi.fn().mockReturnValue(false),
      });

      const container = await mountAsync(
        React.createElement(MobileLandingView, {
          onContinueToWorkspace: () => {},
        })
      );

      const copyBtn = container.querySelector('#mobile-copy-link-btn') as HTMLButtonElement;
      expect(copyBtn).not.toBeNull();

      await act(async () => {
        copyBtn.click();
      });

      expect(container.textContent).not.toContain('Link Copied to Clipboard');
      const fallbackInput = container.querySelector(
        '#mobile-manual-copy-url'
      ) as HTMLInputElement | null;
      expect(fallbackInput).not.toBeNull();
      expect(fallbackInput?.value).toBe(CANONICAL_APP_URL);
      expect(fallbackInput?.readOnly).toBe(true);
    });

    it('renders desktop workspace with no Overview/banner and preserves FigureComposer pasteBox draft on viewport change', async () => {
      mockMedia = installMockMatchMedia(false);
      useProjectStore.setState({ activeTab: 'figure' });

      const container = await mountAsync(React.createElement(App));
      expect(container.querySelector('[data-testid="workspace-shell"]')).not.toBeNull();
      expect(container.textContent).not.toContain('Overview');
      expect(container.textContent).not.toContain('Desktop layout active');

      const pasteTextarea = container.querySelector(
        'textarea[placeholder="WT, Oma1^-/-^, *Atg5*^-/-^"]'
      ) as HTMLTextAreaElement | null;
      expect(pasteTextarea).not.toBeNull();

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          'value'
        )?.set;
        setter?.call(pasteTextarea, 'WT, Drug A, Drug B');
        pasteTextarea!.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(pasteTextarea?.value).toBe('WT, Drug A, Drug B');

      await act(async () => {
        mockMedia?.setMatches(true);
      });
      const afterResize = container.querySelector(
        'textarea[placeholder="WT, Oma1^-/-^, *Atg5*^-/-^"]'
      ) as HTMLTextAreaElement | null;
      expect(afterResize).toBe(pasteTextarea);
      expect(afterResize?.value).toBe('WT, Drug A, Drug B');
      expect(container.querySelector('#mobile-continue-workspace-btn')).toBeNull();
    });

    it('shows mobile landing on touch entry without mounting workspace, then transitions one-way', async () => {
      mockMedia = installMockMatchMedia(true);

      const container = await mountAsync(React.createElement(App));
      expect(container.querySelector('[data-testid="workspace-shell"]')).toBeNull();

      const openBtn = container.querySelector(
        '#mobile-continue-workspace-btn'
      ) as HTMLButtonElement | null;
      expect(openBtn).not.toBeNull();
      expect(openBtn?.textContent).toContain('Open desktop workspace anyway');

      await act(async () => {
        openBtn!.click();
      });
      expect(container.querySelector('[data-testid="workspace-shell"]')).not.toBeNull();
      expect(container.querySelector('#mobile-continue-workspace-btn')).toBeNull();
      expect(container.textContent).not.toContain('Overview');
      expect(container.textContent).not.toContain('Desktop layout active');
    });

    it('auto-enters workspace when touch landing widens and stays in workspace if narrowed again', async () => {
      mockMedia = installMockMatchMedia(true);

      const container = await mountAsync(React.createElement(App));
      expect(container.querySelector('#mobile-continue-workspace-btn')).not.toBeNull();

      await act(async () => {
        mockMedia?.setMatches(false);
      });
      expect(container.querySelector('[data-testid="workspace-shell"]')).not.toBeNull();
      expect(container.querySelector('#mobile-continue-workspace-btn')).toBeNull();

      await act(async () => {
        mockMedia?.setMatches(true);
      });
      expect(container.querySelector('[data-testid="workspace-shell"]')).not.toBeNull();
      expect(container.querySelector('#mobile-continue-workspace-btn')).toBeNull();
    });
  });
});
