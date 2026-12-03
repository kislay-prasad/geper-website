/**
 * Google Tag Manager, loaded ONLY after the visitor accepts analytics.
 *
 * Until then the site makes no request to Google and contains no Google script: this module is just a
 * function that the consent banner calls (on Accept, or on a later visit by someone who already accepted).
 * Nothing runs at page load, and no Google address appears in any page's HTML.
 *
 * When it does run, it sets every consent type to denied, then grants analytics storage only (never any
 * advertising signal), and loads the container once. GA4 is configured inside the container (a Google tag
 * with the GA4 measurement ID), and nothing in the site loads gtag.js directly, so a page view counts once.
 *
 * The container ID is public. PUBLIC_GTM_ID overrides it; an empty value switches Tag Manager, the banner
 * and the footer link off entirely.
 */

/** Same pattern Google uses for container IDs. */
export const GTM_ID_PATTERN = /^GTM-[A-Z0-9]{4,10}$/;

/** localStorage key holding the visitor's choice: "granted" or "denied". */
export const CONSENT_KEY = 'geper-consent';

/** The production container. */
export const DEFAULT_GTM_ID = 'GTM-NZRX7Z8H';

/** Where the container script comes from. The build looks for this exact string to find the loader. */
export const GTM_SCRIPT_URL = 'https://www.googletagmanager.com/gtm.js';

/** Returns a valid container ID, or '' when GTM is switched off or the value is not a real ID. */
export function normaliseGtmId(value: unknown): string {
  if (typeof value !== 'string') return '';
  const id = value.trim().toUpperCase();
  return GTM_ID_PATTERN.test(id) ? id : '';
}

/** The little of `window` and `document` the loader needs, so it can be tested without a browser. */
export interface LoaderWindow { dataLayer?: unknown[]; __geperGtm?: string }
export interface LoaderDocument {
  head: { appendChild(el: any): unknown };
  createElement(tag: string): any;
}

/**
 * Loads the container. Call this only after the visitor has accepted analytics. Safe to call more than
 * once: the second call does nothing, so there is never a second loader or a duplicate page view.
 * Returns true if it loaded the container now.
 */
export function loadTagManager(w: LoaderWindow, d: LoaderDocument, rawId: unknown): boolean {
  const id = normaliseGtmId(rawId);
  if (!id || w.__geperGtm) return false;
  w.__geperGtm = id;

  const dataLayer = (w.dataLayer = w.dataLayer || []);
  // Same call shape as Google's own snippet: Tag Manager reads `arguments` objects from the dataLayer.
  function gtag(..._args: unknown[]) { dataLayer.push(arguments); }
  gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied',
    functionality_storage: 'granted',
    security_storage: 'granted',
  });
  gtag('consent', 'update', { analytics_storage: 'granted' });
  gtag('set', 'ads_data_redaction', true);
  dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });

  const script = d.createElement('script');
  script.async = true;
  script.src = `${GTM_SCRIPT_URL}?id=${id}`;
  d.head.appendChild(script);
  return true;
}

/** Tells an already-loaded container that analytics is no longer allowed. */
export function denyAnalytics(w: LoaderWindow): void {
  const dataLayer = (w.dataLayer = w.dataLayer || []);
  function gtag(..._args: unknown[]) { dataLayer.push(arguments); }
  gtag('consent', 'update', { analytics_storage: 'denied' });
}
