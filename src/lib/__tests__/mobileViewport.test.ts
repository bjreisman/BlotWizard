import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileLandingView } from '../../components/MobileLandingView';
import {
  CANONICAL_APP_URL,
  MOBILE_BYPASS_STORAGE_KEY,
  copyTextToClipboard,
  createInitialMobileGateState,
  getShareableBlotWizardUrl,
  isCompactViewportSize,
  readMobileBypassPreference,
  reduceMobileGateOnViewportChange,
  reduceMobileGateShowOverview,
  shouldAutoBypassMobileGate,
  useMobileGate,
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
    media: '',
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

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(async () => {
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

  function mount(node: React.ReactElement): HTMLDivElement {
    activeContainer = document.createElement('div');
    document.body.appendChild(activeContainer);
    activeRoot = createRoot(activeContainer);
    act(() => {
      activeRoot?.render(node);
    });
    return activeContainer;
  }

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

  describe('mobile gate state reducers', () => {
    it('keeps workspace mounted when resizing from desktop to compact', () => {
      const initial = createInitialMobileGateState(false, false);
      expect(initial).toEqual({ isCompactViewport: false, showMobileLanding: false });

      const narrowed = reduceMobileGateOnViewportChange(initial, true);
      expect(narrowed).toEqual({ isCompactViewport: true, showMobileLanding: false });

      const overview = reduceMobileGateShowOverview(narrowed);
      expect(overview).toEqual({ isCompactViewport: true, showMobileLanding: true });
    });

    it('exits landing when resized wide and stays in workspace when narrowed again', () => {
      const initial = createInitialMobileGateState(true, false);
      expect(initial).toEqual({ isCompactViewport: true, showMobileLanding: true });

      const widened = reduceMobileGateOnViewportChange(initial, false);
      expect(widened).toEqual({ isCompactViewport: false, showMobileLanding: false });

      const narrowedAgain = reduceMobileGateOnViewportChange(widened, true);
      expect(narrowedAgain).toEqual({ isCompactViewport: true, showMobileLanding: false });
    });

    it('respects bypass on compact entry and ignores showOverview on desktop width', () => {
      const bypassedCompact = createInitialMobileGateState(true, true);
      expect(bypassedCompact).toEqual({ isCompactViewport: true, showMobileLanding: false });

      const desktop = createInitialMobileGateState(false, false);
      expect(reduceMobileGateShowOverview(desktop)).toEqual({
        isCompactViewport: false,
        showMobileLanding: false,
      });
    });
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
    it('preserves local draft state when resizing from desktop to compact until Overview is clicked', () => {
      mockMedia = installMockMatchMedia(false);

      const DraftWorkspace: React.FC = () => {
        const [draft, setDraft] = useState('WT, KO');
        return React.createElement('textarea', {
          id: 'draft-box',
          value: draft,
          onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setDraft(e.target.value),
        });
      };

      const Harness: React.FC = () => {
        const { isCompactViewport, showMobileLanding, returnToMobileOverview } = useMobileGate();
        if (showMobileLanding) {
          return React.createElement('div', { id: 'overview-screen' }, 'Overview');
        }
        return React.createElement(
          'div',
          null,
          isCompactViewport
            ? React.createElement(
                'button',
                { id: 'overview-btn', type: 'button', onClick: returnToMobileOverview },
                'Overview'
              )
            : null,
          React.createElement(DraftWorkspace)
        );
      };

      const container = mount(React.createElement(Harness));
      const textarea = container.querySelector('#draft-box') as HTMLTextAreaElement;
      expect(textarea).not.toBeNull();
      expect(textarea.value).toBe('WT, KO');

      // Update local draft via React's native setter + input event
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          'value'
        )?.set;
        setter?.call(textarea, 'WT, Drug 1uM, Drug 10uM');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(textarea.value).toBe('WT, Drug 1uM, Drug 10uM');

      // Shrink viewport to compact — workspace must stay mounted with draft preserved
      act(() => {
        mockMedia?.setMatches(true);
      });
      const afterResize = container.querySelector('#draft-box') as HTMLTextAreaElement;
      expect(afterResize).toBe(textarea);
      expect(afterResize.value).toBe('WT, Drug 1uM, Drug 10uM');
      expect(container.querySelector('#overview-screen')).toBeNull();

      // Explicitly clicking Overview switches to the mobile overview screen
      const overviewBtn = container.querySelector('#overview-btn') as HTMLButtonElement;
      expect(overviewBtn).not.toBeNull();
      act(() => {
        overviewBtn.click();
      });
      expect(container.querySelector('#overview-screen')).not.toBeNull();
      expect(container.querySelector('#draft-box')).toBeNull();
    });

    it('shows selectable manual-copy URL input instead of Copied message when clipboard copy fails', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) },
      });
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: vi.fn().mockReturnValue(false),
      });

      const container = mount(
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
  });
});
