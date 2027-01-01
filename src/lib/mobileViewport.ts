import { useCallback, useEffect, useState } from 'react';

/**
 * Breakpoint for showing the mobile/compact landing screen instead of the
 * multi-pane desktop workspace:
 * - Any viewport narrower than 900px (phones, narrow split-screen windows)
 * - Short landscape phone viewports (height < 500px and width <= 960px)
 */
export const COMPACT_VIEWPORT_MEDIA_QUERY =
  '(max-width: 899px), (max-height: 499px) and (max-width: 960px)';

export const MOBILE_BYPASS_STORAGE_KEY = 'blotwizard_mobile_workspace_bypass';
export const CANONICAL_APP_URL = 'https://benjaminreisman.com/BlotWizard/';

export function isCompactViewportSize(width: number, height: number): boolean {
  return width < 900 || (height < 500 && width <= 960);
}

export function shouldAutoBypassMobileGate(
  search: string,
  isElectronDesktop = false
): boolean {
  if (isElectronDesktop) return true;
  if (!search) return false;
  try {
    const params = new URLSearchParams(search);
    if (params.get('desktop') === '1' || params.get('workspace') === '1') {
      return true;
    }
    if (params.has('open')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function readMobileBypassPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(MOBILE_BYPASS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeMobileBypassPreference(bypass: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (bypass) {
      window.sessionStorage.setItem(MOBILE_BYPASS_STORAGE_KEY, '1');
    } else {
      window.sessionStorage.removeItem(MOBILE_BYPASS_STORAGE_KEY);
    }
  } catch {
    // Ignore restricted storage environments (e.g. strict private mode)
  }
}

export function getShareableBlotWizardUrl(currentHref?: string): string {
  const raw =
    currentHref ?? (typeof window !== 'undefined' ? window.location.href : '');
  if (!raw) return CANONICAL_APP_URL;
  try {
    const parsed = new URL(raw);
    const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    const isLocalHost =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname.endsWith('.local');
    if (!isHttp || isLocalHost) {
      return CANONICAL_APP_URL;
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return CANONICAL_APP_URL;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy execCommand fallback
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange?.(0, text.length);
    return (
      typeof document.execCommand === 'function' &&
      document.execCommand('copy') === true
    );
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

function detectElectronDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { blotwizardDesktop?: unknown }).blotwizardDesktop
  );
}

function evaluateCompactViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia(COMPACT_VIEWPORT_MEDIA_QUERY).matches;
  }
  return isCompactViewportSize(window.innerWidth, window.innerHeight);
}

export interface MobileGateDecisionState {
  isCompactViewport: boolean;
  showMobileLanding: boolean;
}

export function createInitialMobileGateState(
  isCompactViewport: boolean,
  autoOrSessionBypass: boolean
): MobileGateDecisionState {
  return {
    isCompactViewport,
    showMobileLanding: isCompactViewport && !autoOrSessionBypass,
  };
}

export function reduceMobileGateOnViewportChange(
  state: MobileGateDecisionState,
  nextIsCompact: boolean
): MobileGateDecisionState {
  if (!nextIsCompact) {
    return {
      isCompactViewport: false,
      showMobileLanding: false,
    };
  }
  return {
    isCompactViewport: true,
    showMobileLanding: state.showMobileLanding,
  };
}

export function reduceMobileGateShowOverview(
  state: MobileGateDecisionState
): MobileGateDecisionState {
  return {
    isCompactViewport: state.isCompactViewport,
    showMobileLanding: state.isCompactViewport,
  };
}

export interface MobileGateState {
  isCompactViewport: boolean;
  bypassed: boolean;
  showMobileLanding: boolean;
  continueToWorkspace: () => void;
  returnToMobileOverview: () => void;
}

export function useMobileGate(): MobileGateState {
  const [gate, setGate] = useState<MobileGateDecisionState>(() => {
    const initialCompact = evaluateCompactViewport();
    const bypass =
      typeof window !== 'undefined' &&
      (shouldAutoBypassMobileGate(window.location.search, detectElectronDesktop()) ||
        readMobileBypassPreference());
    return createInitialMobileGateState(initialCompact, bypass);
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      const nextIsCompact = evaluateCompactViewport();
      setGate((prev) => reduceMobileGateOnViewportChange(prev, nextIsCompact));
    };

    if (typeof window.matchMedia === 'function') {
      const mql = window.matchMedia(COMPACT_VIEWPORT_MEDIA_QUERY);
      setGate((prev) => reduceMobileGateOnViewportChange(prev, mql.matches));
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', update);
        return () => mql.removeEventListener('change', update);
      }
      // Legacy Safari fallback
      const legacyMql = mql as MediaQueryList & {
        addListener?: (cb: () => void) => void;
        removeListener?: (cb: () => void) => void;
      };
      legacyMql.addListener?.(update);
      return () => legacyMql.removeListener?.(update);
    }

    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const continueToWorkspace = useCallback(() => {
    writeMobileBypassPreference(true);
    setGate((prev) => ({ ...prev, showMobileLanding: false }));
  }, []);

  const returnToMobileOverview = useCallback(() => {
    writeMobileBypassPreference(false);
    setGate((prev) => reduceMobileGateShowOverview(prev));
  }, []);

  return {
    isCompactViewport: gate.isCompactViewport,
    bypassed: gate.isCompactViewport && !gate.showMobileLanding,
    showMobileLanding: gate.showMobileLanding,
    continueToWorkspace,
    returnToMobileOverview,
  };
}
