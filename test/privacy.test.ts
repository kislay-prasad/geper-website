/**
 * The privacy notice must stay accurate about analytics. These checks read the page source, so they run
 * before the build: they keep the disclosure that accepting causes requests to Google, point to Google's own
 * documentation for retention, and refuse to state a Google data location or a retention period that nobody
 * has verified.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/pages/privacy.astro', import.meta.url), 'utf8');
const text = src.replace(/\s+/g, ' ');

test('privacy: says accepting analytics makes the browser contact Google, including the IP address', () => {
  assert.match(text, /until you accept analytics/);
  assert.match(text, /your browser then makes requests to Google, which receives technical request data such as your IP address/);
  assert.match(text, /If you reject, or do not choose, none of this happens/);
});

test('privacy: points to Google documentation for privacy and data retention, over https', () => {
  for (const href of [
    'https://policies.google.com/privacy',
    'https://policies.google.com/technologies/partner-sites',
    'https://support.google.com/analytics/answer/7667196',
    'https://support.google.com/analytics/answer/6004245',
  ]) assert.ok(text.includes(`href: '${href}'`), href);
  assert.match(text, /How long Google Analytics keeps it is set by the data-retention setting in GEPER’s Google Analytics account/);
  assert.match(src, /rel="noopener noreferrer"/, 'external links must not leak the opener');
});

test('privacy: never states a Google data-storage location or an invented retention period', () => {
  const analytics = text.slice(text.indexOf("lead: 'Analytics.'"), text.indexOf("lead: 'Cookies and storage.'"));
  assert.ok(analytics.length > 200, 'found the analytics section');
  assert.ok(!/\b(outside|inside|within|in) (India|the (EU|European|United States|US|USA))|\bIndia\b|\bEuropean\b|\bdata cent(er|re)s?\b|\bservers? (in|located)\b/i.test(analytics), 'no data-location claim');
  assert.ok(!/\b\d+\s*(-|\s)?(day|week|month|year)s?\b|\b(two|fourteen|twenty-six|fifty)\s+(day|week|month|year)s?\b/i.test(analytics), 'no invented retention period');
});

test('privacy: choices are stored locally and not transmitted to GEPER servers', () => {
  assert.match(text, /stored only in your browser’s local storage on your own device\. They are not transmitted to GEPER’s servers/);
  assert.match(text, /The website does not use advertising cookies/);
  assert.match(text, /The website does not use advertising cookies\. Google Analytics cookies are set only if you accept analytics\. On the contact page,/);
  assert.ok(!/The only cookies/.test(text), 'the notice must not claim these are the only cookies');
});

test('privacy: Cloudflare Web Analytics is described as cookie-free and independent of the analytics choice', () => {
  assert.match(text, /Cloudflare Web Analytics runs whatever you choose below and records anonymous page-view statistics without cookies or other browser storage/);
});

test('privacy: discloses what Cloudflare Turnstile stores on the contact page (a local-storage entry, no cookie)', () => {
  const section = text.slice(text.indexOf("lead: 'Cookies and storage.'"));
  assert.match(section, /On the contact page, Cloudflare Turnstile, the check that a submission comes from a person, stores a small entry in your browser’s local storage under Cloudflare’s own domain/);
  assert.match(section, /It sets no cookie on this website/);
  assert.match(section, /GEPER cannot read it/);
  assert.ok(!/cf_clearance/.test(section), 'no cf_clearance is used, so it is not named');
});
