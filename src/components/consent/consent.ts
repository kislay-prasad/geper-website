/**
 * Pure helpers for the analytics consent banner. No DOM access here, so they can be tested in Node;
 * ConsentBanner.astro wires them to the page.
 */
import { CONSENT_KEY } from '../../data/gtm.ts';

export type Choice = 'granted' | 'denied';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The saved choice, or null when the visitor has not chosen (or storage is unavailable). */
export function readChoice(store: Store | undefined): Choice | null {
  try {
    const v = store?.getItem(CONSENT_KEY);
    return v === 'granted' || v === 'denied' ? v : null;
  } catch {
    return null;
  }
}

/** Saves the choice. Private mode or blocked storage is not an error: the choice then lasts for the page only. */
export function writeChoice(store: Store | undefined, choice: Choice): boolean {
  try {
    store?.setItem(CONSENT_KEY, choice);
    return store?.getItem(CONSENT_KEY) === choice;
  } catch {
    return false;
  }
}

/** The Consent Mode update for a choice. Advertising signals are never granted: GEPER runs no ads. */
export function consentUpdate(choice: Choice) {
  return { analytics_storage: choice === 'granted' ? 'granted' : 'denied' } as const;
}

/** Names of Google Analytics cookies in a `document.cookie` string: _ga, _gid, _gat and _ga_<container>. */
export function gaCookieNames(cookieString: string): string[] {
  return cookieString
    .split(';')
    .map((part) => part.split('=')[0].trim())
    .filter((name) => /^(_ga(_[A-Za-z0-9]+)?|_gid|_gat(_[A-Za-z0-9_]+)?)$/.test(name));
}

/** Domains a cookie could have been set on for a host: "www.geper.in" -> www.geper.in, .www.geper.in, geper.in, .geper.in */
export function cookieDomains(hostname: string): string[] {
  const labels = hostname.split('.').filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) {
    const d = labels.slice(i).join('.');
    out.push(d, `.${d}`);
  }
  return out;
}

/** `Set-Cookie`-style strings that expire every Google Analytics cookie currently present. */
export function expireGaCookies(cookieString: string, hostname: string): string[] {
  const out: string[] = [];
  for (const name of gaCookieNames(cookieString)) {
    out.push(`${name}=; Max-Age=0; Path=/; SameSite=Lax`);
    for (const domain of cookieDomains(hostname)) out.push(`${name}=; Max-Age=0; Path=/; Domain=${domain}; SameSite=Lax`);
  }
  return out;
}

export type FocusTarget = 'opener' | 'settings' | 'none';

/**
 * Where focus goes when the banner is dismissed, so it never falls back to <body>.
 * - Reopened from the footer's "Analytics settings": back to that button.
 * - First visit, dismissed from the keyboard: to "Analytics settings", the control that changes the choice.
 * - Dismissed with a pointer: nowhere. Moving focus would scroll the page for someone who did not ask for it.
 */
export function focusAfterChoice(state: { hasOpener: boolean; focusInside: boolean; viaKeyboard: boolean }): FocusTarget {
  if (state.hasOpener) return 'opener';
  if (state.focusInside && state.viaKeyboard) return 'settings';
  return 'none';
}
