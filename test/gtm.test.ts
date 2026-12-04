/**
 * Google Tag Manager is loaded only after the visitor accepts analytics. These tests call the loader with a
 * fake window/document, so what runs is the exact code that ships. No network, no browser.
 * (What the real page does before a choice is covered by the browser test run alongside these.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTagManager, denyAnalytics, normaliseGtmId, DEFAULT_GTM_ID, CONSENT_KEY, GTM_SCRIPT_URL, type LoaderWindow } from '../src/data/gtm.ts';
import { readChoice, writeChoice, consentUpdate, gaCookieNames, cookieDomains, expireGaCookies } from '../src/components/consent/consent.ts';

const ID = DEFAULT_GTM_ID;

function fakeDocument() {
  const appended: { src: string; async: boolean }[] = [];
  return {
    appended,
    doc: {
      head: { appendChild: (el: any) => { appended.push({ src: el.src, async: el.async }); } },
      createElement: () => ({ src: '', async: false }),
    },
  };
}
const asArrays = (w: LoaderWindow) => (w.dataLayer ?? []).map((e: any) => (e && typeof e.length === 'number' && typeof e !== 'string' ? Array.from(e) : e));

test('container ID: only real GTM-XXXX values are accepted', () => {
  assert.equal(normaliseGtmId('GTM-NZRX7Z8H'), 'GTM-NZRX7Z8H');
  assert.equal(normaliseGtmId(' gtm-nzrx7z8h '), 'GTM-NZRX7Z8H');
  for (const bad of ['', 'G-ABC1234', 'GTM-', "GTM-ABCD'};alert(1);//", 'GTM-AB', 'GTM-ABCDEFGHIJK', undefined, null, 5]) {
    assert.equal(normaliseGtmId(bad), '', String(bad));
  }
  assert.equal(normaliseGtmId(DEFAULT_GTM_ID), DEFAULT_GTM_ID);
});

test('importing the module loads nothing and touches no globals', () => {
  // Reaching this line means the import above produced no network call and no script element: the module
  // exports functions only. The loader has to be called explicitly, and only the banner's Accept does that.
  assert.equal(typeof loadTagManager, 'function');
  assert.equal((globalThis as any).dataLayer, undefined);
  assert.equal((globalThis as any).__geperGtm, undefined);
});

test('loader: every consent type is denied first, then analytics only is granted, then the container loads', () => {
  const w: LoaderWindow = {};
  const { doc, appended } = fakeDocument();
  assert.equal(loadTagManager(w, doc, ID), true);
  const dl = asArrays(w);
  const def = dl.findIndex((e) => Array.isArray(e) && e[0] === 'consent' && e[1] === 'default');
  const upd = dl.findIndex((e) => Array.isArray(e) && e[0] === 'consent' && e[1] === 'update');
  const start = dl.findIndex((e: any) => e && e.event === 'gtm.js');
  assert.ok(def >= 0 && upd > def && start > upd, 'order: default, update, then gtm.js starts');
  assert.deepEqual(dl[def][2], { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied', functionality_storage: 'granted', security_storage: 'granted' });
  assert.deepEqual(dl[upd][2], { analytics_storage: 'granted' });
  assert.deepEqual(appended, [{ src: `${GTM_SCRIPT_URL}?id=${ID}`, async: true }]);
});

test('loader: advertising signals are never granted, at any point', () => {
  const w: LoaderWindow = {};
  loadTagManager(w, fakeDocument().doc, ID);
  for (const e of asArrays(w)) {
    if (Array.isArray(e) && e[0] === 'consent') {
      for (const k of ['ad_storage', 'ad_user_data', 'ad_personalization']) assert.notEqual((e[2] as any)[k], 'granted', `${k} in ${e[1]}`);
    }
  }
});

test('loader: calling it again does nothing (no second script, no duplicate page view)', () => {
  const w: LoaderWindow = {};
  const { doc, appended } = fakeDocument();
  assert.equal(loadTagManager(w, doc, ID), true);
  const before = JSON.stringify(asArrays(w));
  assert.equal(loadTagManager(w, doc, ID), false);
  assert.equal(loadTagManager(w, doc, ID), false);
  assert.equal(appended.length, 1);
  assert.equal(JSON.stringify(asArrays(w)), before, 'the dataLayer is untouched by later calls');
});

test('loader: an invalid or empty ID loads nothing at all', () => {
  for (const bad of ['', undefined, 'G-ABC1234', "GTM-X');alert(1);//"]) {
    const w: LoaderWindow = {};
    const { doc, appended } = fakeDocument();
    assert.equal(loadTagManager(w, doc, bad), false);
    assert.equal(appended.length, 0);
    assert.equal(w.dataLayer, undefined);
    assert.equal(w.__geperGtm, undefined);
  }
});

test('loader: keeps anything already in the dataLayer', () => {
  const w: LoaderWindow = { dataLayer: [{ event: 'earlier' }] };
  loadTagManager(w, fakeDocument().doc, ID);
  assert.deepEqual((w.dataLayer as any[])[0], { event: 'earlier' });
});

test('withdrawing: denyAnalytics tells the container analytics is off', () => {
  const w: LoaderWindow = {};
  denyAnalytics(w);
  const dl = asArrays(w);
  assert.equal(dl.length, 1);
  assert.deepEqual(dl[0], ['consent', 'update', { analytics_storage: 'denied' }]);
  loadTagManager(w, fakeDocument().doc, ID);
  denyAnalytics(w);
  const last = asArrays(w).filter((e) => Array.isArray(e) && e[1] === 'update').pop() as any[];
  assert.deepEqual(last[2], { analytics_storage: 'denied' });
});

test('the loader contains no eval, document.write or direct gtag.js load', () => {
  const src = (loadTagManager as unknown as () => void).toString();
  assert.ok(!/eval\(|document\.write|new Function|innerHTML/.test(src));
  assert.ok(!src.includes('gtag/js'));
  assert.equal(CONSENT_KEY, 'geper-consent');
});

/* ----------------------------------------------------------- consent helpers */

const fakeStore = (initial: Record<string, string> = {}, broken = false) => {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => { if (broken) throw new Error('x'); return m.get(k) ?? null; },
    setItem: (k: string, v: string) => { if (broken) throw new Error('x'); m.set(k, v); },
  };
};

test('consent: choice round-trips and unknown values count as no choice', () => {
  const s = fakeStore();
  assert.equal(readChoice(s), null);
  assert.equal(writeChoice(s, 'granted'), true);
  assert.equal(readChoice(s), 'granted');
  assert.equal(writeChoice(s, 'denied'), true);
  assert.equal(readChoice(s), 'denied');
  assert.equal(readChoice(fakeStore({ [CONSENT_KEY]: 'yes' })), null);
  assert.equal(readChoice(undefined), null);
});

test('consent: unavailable storage never throws', () => {
  const broken = fakeStore({}, true);
  assert.equal(readChoice(broken), null);
  assert.equal(writeChoice(broken, 'granted'), false);
});

test('consent: updates touch analytics only; advertising stays denied', () => {
  assert.deepEqual(consentUpdate('granted'), { analytics_storage: 'granted' });
  assert.deepEqual(consentUpdate('denied'), { analytics_storage: 'denied' });
});

test('consent: refusing removes Google Analytics cookies and nothing else', () => {
  const cookies = '_ga=GA1.1.1; _ga_ABC123XYZ=GS1; _gid=x; _gat_gtag_UA_1=1; theme=dark; session=abc; my_ga=1';
  assert.deepEqual(gaCookieNames(cookies), ['_ga', '_ga_ABC123XYZ', '_gid', '_gat_gtag_UA_1']);
  const expire = expireGaCookies(cookies, 'www.geper.in');
  assert.ok(expire.every((c) => c.includes('Max-Age=0')));
  assert.ok(!expire.some((c) => /theme|session|my_ga/.test(c)));
  assert.ok(expire.some((c) => c.includes('Domain=.geper.in')));
  assert.ok(expire.some((c) => c.includes('Domain=geper.in')));
  assert.deepEqual(expireGaCookies('theme=dark', 'geper.in'), []);
});

test('consent: cookie domains for a host never include a bare top-level domain', () => {
  assert.deepEqual(cookieDomains('geper.in'), ['geper.in', '.geper.in']);
  assert.ok(!cookieDomains('www.geper.in').includes('in'));
  assert.ok(!cookieDomains('www.geper.in').includes('.in'));
});

/* ------------------------------------------------------------ consent banner focus */
import { focusAfterChoice } from '../src/components/consent/consent.ts';

test('consent focus: reopened from the footer returns to that button, however it is dismissed', () => {
  for (const viaKeyboard of [true, false]) assert.equal(focusAfterChoice({ hasOpener: true, focusInside: true, viaKeyboard }), 'opener');
});

test('consent focus: first visit, dismissed by keyboard, lands on Analytics settings (never <body>)', () => {
  assert.equal(focusAfterChoice({ hasOpener: false, focusInside: true, viaKeyboard: true }), 'settings');
});

test('consent focus: a pointer dismissal does not move focus or scroll the page', () => {
  assert.equal(focusAfterChoice({ hasOpener: false, focusInside: true, viaKeyboard: false }), 'none');
  assert.equal(focusAfterChoice({ hasOpener: false, focusInside: false, viaKeyboard: true }), 'none');
});
