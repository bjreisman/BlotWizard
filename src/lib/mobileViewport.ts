import { useCallback, useEffect, useState } from 'react';

/**
 * Media query for showing the mobile landing screen on entry:
 * - Touch/coarse-pointer devices narrower than 900px (phones, portrait tablets)
 * - Short landscape touch phones (height < 500px and width <= 960px)
 * Desktop mouse/trackpad windows never match even when resized narrow.
 */
export const MOBILE_VIEWPORT_MEDIA_QUERY =
  '(max-width: 899px) and (pointer: coarse), (max-height: 499px) and (max-width: 960px) and (pointer: coarse)';

export const MOBILE_BYPASS_STORAGE_KEY = 'blotwizard_mobile_workspace_bypass';
export const CANONICAL_APP_URL = 'https://benjaminreisman.com/BlotWizard/';

export function isMobileCompactViewport(
  width: number,
  height: number,
  hasCoarsePointer: boolean
): boolean {
  return hasCoarsePointer && (width < 900 || (height < 500 && width <= 960));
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

export function shouldForceMobileLanding(search: string): boolean {
  if (!search) return false;
  try {
    return new URLSearchParams(search).get('mobile') === '1';
  } catch {
    return false;
  }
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

function evaluateMobileViewport(): boolean {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY).matches;
  }
  return false;
}

export function resolveInitialShowMobileLanding(opts: {
  isMobileViewport: boolean;
  search: string;
  isElectronDesktop: boolean;
  hasSessionBypass: boolean;
}): boolean {
  if (shouldAutoBypassMobileGate(opts.search, opts.isElectronDesktop)) {
    return false;
  }
  if (shouldForceMobileLanding(opts.search)) {
    return true;
  }
  if (opts.hasSessionBypass) {
    return false;
  }
  return opts.isMobileViewport;
}

export function reduceShowMobileLandingOnViewportChange(
  currentlyShowingLanding: boolean,
  nextIsMobileViewport: boolean,
  forcedByQuery: boolean
): boolean {
  if (!currentlyShowingLanding) {
    return false;
  }
  if (forcedByQuery) {
    return true;
  }
  return nextIsMobileViewport;
}

export interface MobileGateState {
  showMobileLanding: boolean;
  continueToWorkspace: () => void;
}

export function useMobileGate(): MobileGateState {
  const [forcedByQuery] = useState<boolean>(() =>
    typeof window !== 'undefined' ? shouldForceMobileLanding(window.location.search) : false
  );
  const [showMobileLanding, setShowMobileLanding] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return resolveInitialShowMobileLanding({
      isMobileViewport: evaluateMobileViewport(),
      search: window.location.search,
      isElectronDesktop: detectElectronDesktop(),
      hasSessionBypass: readMobileBypassPreference(),
    });
  });

  useEffect(() => {
    if (!showMobileLanding || forcedByQuery) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

    const mql = window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY);
    const update = () => {
      setShowMobileLanding((prev) =>
        reduceShowMobileLandingOnViewportChange(prev, mql.matches, forcedByQuery)
      );
    };

    update();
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
  }, [showMobileLanding, forcedByQuery]);

  const continueToWorkspace = useCallback(() => {
    writeMobileBypassPreference(true);
    setShowMobileLanding(false);
  }, []);

  return {
    showMobileLanding,
    continueToWorkspace,
  };
}
