/**
 * The signature-audit wrapper must retry registry hiccups and nothing else. These tests pin that down: a real
 * verification failure, or an error nobody anticipated, is never retried and never turned into a pass.
 * No network and no real npm: `exec` and `sleep` are injected.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, run, MAX_ATTEMPTS } from '../scripts/audit-signatures.ts';

/** The exact output that failed CI on 3961691 and b430cb6. */
const OK_BODY = `npm error code FETCH_ERROR
npm error errno FETCH_ERROR
npm error invalid json response body at https://registry.npmjs.org/-/npm/v1/attestations/workerd@1.20261123.1 reason: Unexpected token 'O', "OK
npm error " is not valid JSON`;
/** The one-off failure seen on 28 November. */
const MISSING_KEY = `npm error code EMISSINGSIGNATUREKEY
npm error enhanced-resolve@5.27.0 has attestations but no corresponding public key(s) can be found`;
const GOOD = `384 packages have verified registry signatures\n\n144 packages have verified attestations`;
const INVALID_SIG = `npm error code EAUDITSIGNATURES
npm error 1 package has an invalid registry signature:
npm error
npm error some-package@1.2.3 (https://registry.npmjs.org/some-package/-/some-package-1.2.3.tgz)`;

function harness(results: { status: number; output: string }[]) {
  const logs: string[] = [];
  const sleeps: number[] = [];
  let calls = 0;
  return {
    logs, sleeps, calls: () => calls,
    deps: {
      exec: () => results[Math.min(calls++, results.length - 1)],
      sleep: async (ms: number) => { sleeps.push(ms); },
      log: { log: (m: string) => logs.push(String(m)), error: (m: string) => logs.push(String(m)) },
    },
  };
}

test('classify: success is only ever exit code 0', () => {
  assert.equal(classify(GOOD, 0), 'pass');
  assert.equal(classify(OK_BODY, 0), 'pass', 'exit 0 wins');
  assert.equal(classify('', 1), 'fail', 'a non-zero exit with no known cause is a failure');
  // Text that merely mentions "verified" must never turn a failing exit into a pass.
  assert.equal(classify(`${GOOD}\nnpm error code E500x something broke`, 1), 'fail');
  assert.equal(classify(`${GOOD}\n${INVALID_SIG}`, 1), 'fail');
});

test('classify: the registry returning "OK" instead of JSON is transient', () => {
  assert.equal(classify(OK_BODY, 1), 'retry');
  assert.equal(classify(MISSING_KEY, 1), 'retry');
  for (const text of ['npm error code ECONNRESET', 'npm error code ETIMEDOUT', 'npm error code EAI_AGAIN', 'request failed: socket hang up', 'npm error code E503', 'npm error 502 Bad Gateway - GET https://registry.npmjs.org/x']) {
    assert.equal(classify(text, 1), 'retry', text);
  }
});

test('classify: a real verification failure is never transient, even with transient noise in the same output', () => {
  assert.equal(classify(INVALID_SIG, 1), 'fail');
  assert.equal(classify(`${OK_BODY}\n${INVALID_SIG}`, 1), 'fail');
  assert.equal(classify('npm error code EINTEGRITY\nnpm error sha512 mismatch', 1), 'fail');
  assert.equal(classify('1 package has a missing registry signature', 1), 'fail');
  assert.equal(classify('1 package has an invalid attestation', 1), 'fail');
});

test('classify: errors nobody anticipated are failures, not retries', () => {
  for (const text of ['npm error something unexpected happened', 'Error: Cannot find module', 'npm error code E401', 'npm error code E403']) {
    assert.equal(classify(text, 1), 'fail', text);
  }
});

test('run: a clean pass runs npm once and exits 0', async () => {
  const h = harness([{ status: 0, output: GOOD }]);
  assert.equal(await run(h.deps), 0);
  assert.equal(h.calls(), 1);
  assert.deepEqual(h.sleeps, []);
});

test('run: the "OK" response is retried with backoff and the later pass is reported, loudly', async () => {
  const h = harness([{ status: 1, output: OK_BODY }, { status: 1, output: OK_BODY }, { status: 0, output: GOOD }]);
  assert.equal(await run(h.deps), 0);
  assert.equal(h.calls(), 3);
  assert.deepEqual(h.sleeps, [10_000, 30_000]);
  assert.ok(h.logs.some((l) => /passed on attempt 3 of 4/.test(l)), 'the retry is visible in the log');
  assert.ok(h.logs.filter((l) => /transient npm registry error/.test(l)).length >= 2, 'each failed attempt is logged');
});

test('run: a persistent registry problem still fails the check after the last attempt', async () => {
  const h = harness([{ status: 1, output: OK_BODY }]);
  assert.equal(await run(h.deps), 1);
  assert.equal(h.calls(), MAX_ATTEMPTS);
  assert.equal(h.sleeps.length, MAX_ATTEMPTS - 1, 'no wait after the final attempt');
  assert.ok(h.logs.some((l) => /Failing the check; it was not skipped/.test(l)));
});

test('run: a genuine signature failure is never retried', async () => {
  const h = harness([{ status: 1, output: INVALID_SIG }, { status: 0, output: GOOD }]);
  assert.equal(await run(h.deps), 1);
  assert.equal(h.calls(), 1, 'npm ran once; the later "pass" in the script is never reached');
  assert.deepEqual(h.sleeps, []);
});

test('run: an unrecognised error is never retried', async () => {
  const h = harness([{ status: 1, output: 'npm error code E401\nnpm error Unable to authenticate' }, { status: 0, output: GOOD }]);
  assert.equal(await run(h.deps), 1);
  assert.equal(h.calls(), 1);
});

test('run: a signature failure that appears after a transient one still fails', async () => {
  const h = harness([{ status: 1, output: OK_BODY }, { status: 1, output: INVALID_SIG }, { status: 0, output: GOOD }]);
  assert.equal(await run(h.deps), 1);
  assert.equal(h.calls(), 2);
});

test('run: a failing exit is never reported as a pass just because the output says "verified"', async () => {
  const h = harness([{ status: 1, output: `${GOOD}\nnpm error something else went wrong` }]);
  assert.equal(await run(h.deps), 1);
  assert.equal(h.calls(), 1);
});
