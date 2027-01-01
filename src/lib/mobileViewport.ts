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

export interface MobileGateState {
  isCompactViewport: boolean;
  bypassed: boolean;
  showMobileLanding: boolean;
  continueToWorkspace: () => void;
  returnToMobileOverview: () => void;
}

export function useMobileGate(): MobileGateState {
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    evaluateCompactViewport()
  );
  const [bypassed, setBypassed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      shouldAutoBypassMobileGate(window.location.search, detectElectronDesktop()) ||
      readMobileBypassPreference()
    );
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const update = () => {
      setIsCompactViewport(evaluateCompactViewport());
    };

    if (typeof window.matchMedia === 'function') {
      const mql = window.matchMedia(COMPACT_VIEWPORT_MEDIA_QUERY);
      setIsCompactViewport(mql.matches);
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
    setBypassed(true);
  }, []);

  const returnToMobileOverview = useCallback(() => {
    writeMobileBypassPreference(false);
    setBypassed(false);
  }, []);

  return {
    isCompactViewport,
    bypassed,
    showMobileLanding: isCompactViewport && !bypassed,
    continueToWorkspace,
    returnToMobileOverview,
  };
}
