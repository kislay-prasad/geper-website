/**
 * Runs `npm audit signatures`, retrying ONLY when the npm registry itself misbehaved.
 *
 * Why: the registry occasionally answers a request with HTTP 200 and the plain text "OK" instead of JSON
 * (seen on /-/npm/v1/attestations/workerd@...), or serves inconsistent signing-key data. npm treats those as
 * hard errors (FETCH_ERROR, EMISSINGSIGNATUREKEY) and its built-in retry does not cover a 200 with a bad body,
 * so a one-off registry hiccup turned the whole check red. The same commit passes on a re-run.
 *
 * What this does NOT do: it never skips, softens or hides a check.
 *   - A genuine verification failure (invalid or missing signature, integrity error) is never retried and fails at once.
 *   - An error this script does not recognise is never retried and fails at once.
 *   - If a transient error persists for every attempt, the job fails, with every attempt's output printed.
 *   - Success is only ever reported when `npm audit signatures` itself exits 0.
 *
 * Usage (Node 22.18+ runs TypeScript directly): node --no-warnings scripts/audit-signatures.ts
 */
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const MAX_ATTEMPTS = 4;
/** Wait before attempt 2, 3 and 4. */
export const BACKOFF_MS = [10_000, 30_000, 60_000];

/** A real problem with a package. These win over anything transient in the same output. */
const VERIFICATION_FAILURE = [
  /\bEAUDITSIGNATURES\b/,
  /\bEINTEGRITY\b/,
  /\binvalid (registry )?signatures?\b/i,
  /\bmissing (registry )?signatures?\b/i,
  /\binvalid attestations?\b/i,
];

/** The registry or the network misbehaved; nothing is known to be wrong with a package. */
const TRANSIENT = [
  /\bFETCH_ERROR\b/,
  /invalid json response body/i,
  /\bEMISSINGSIGNATUREKEY\b/,
  /\bECONNRESET\b/,
  /\bETIMEDOUT\b/,
  /\bEAI_AGAIN\b/,
  /\bECONNREFUSED\b/,
  /\bENOTFOUND\b/,
  /socket hang up/i,
  /\bE(500|502|503|504)\b/,
  /\b(500|502|503|504)\b[^\n]*(Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out)/i,
];

export type Verdict = 'pass' | 'retry' | 'fail';

export function classify(output: string, exitCode: number | null): Verdict {
  if (exitCode === 0) return 'pass';
  if (VERIFICATION_FAILURE.some((re) => re.test(output))) return 'fail';
  if (TRANSIENT.some((re) => re.test(output))) return 'retry';
  return 'fail'; // unknown errors are never retried
}

/* ------------------------------------------------------------------ evidence (diagnostics only) */

/** Response headers worth recording: they say which cache, edge or origin produced the answer. */
const EVIDENCE_HEADERS = ['content-type', 'content-length', 'content-encoding', 'server', 'via', 'age', 'date', 'x-cache', 'x-served-by', 'cf-cache-status', 'cf-ray'];

/**
 * Registry URLs worth re-requesting after a failure: the URL in npm's error text, and the attestation URL of
 * every package that npm reported as having an invalid/missing signature or attestation. At most `max`, in order.
 */
export function evidenceUrls(output: string, max = 3): string[] {
  const urls: string[] = [];
  const add = (u: string) => { if (!urls.includes(u)) urls.push(u); };
  for (const m of output.matchAll(/https:\/\/registry\.npmjs\.org\/-\/npm\/v1\/[^\s"')]+/g)) add(m[0]);
  // "<name>@<version> (https://registry.npmjs.org/…)" lines under "N package(s) has an invalid …"
  if (/\b(invalid|missing) (registry )?(signature|attestation)/i.test(output)) {
    for (const m of output.matchAll(/^(?:npm error )?\s*((?:@[\w.-]+\/)?[\w.-]+)@(\d[\w.+-]*)\s+\(https:\/\/registry\.npmjs\.org\//gm)) {
      add(`https://registry.npmjs.org/-/npm/v1/attestations/${m[1].replace('/', '%2f')}@${m[2]}`);
    }
  }
  return urls.slice(0, max);
}

/** One readable block describing what the registry actually answered. Pure: takes the pieces of a response. */
export function describeResponse(url: string, status: number, headers: { get(name: string): string | null }, body: string): string {
  let json = 'no';
  try { JSON.parse(body); json = 'yes'; } catch { /* not JSON */ }
  const hs = EVIDENCE_HEADERS.map((h) => [h, headers.get(h)] as const).filter(([, v]) => v !== null).map(([h, v]) => `${h}=${v}`).join(' ');
  const preview = JSON.stringify(body.slice(0, 120));
  return `  GET ${url}\n    -> HTTP ${status}, ${body.length} bytes, valid JSON: ${json}\n    headers: ${hs || '(none)'}\n    body starts: ${preview}`;
}

async function fetchEvidence(url: string): Promise<string> {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    return describeResponse(url, res.status, res.headers, await res.text());
  } catch (err) {
    return `  GET ${url}\n    -> request failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export interface RunDeps {
  exec?: () => { status: number | null; output: string };
  sleep?: (ms: number) => Promise<void>;
  log?: Pick<Console, 'log' | 'error'>;
  attempts?: number;
  backoff?: number[];
  /**
   * Called after every attempt that did not pass. It only LOGS what the registry returns for the URLs involved,
   * from the same machine, right after the failure. Its result and any error are ignored: it can never turn a
   * failure into a pass or a pass into a failure.
   */
  diagnose?: (output: string) => Promise<string[]>;
}

async function defaultDiagnose(output: string): Promise<string[]> {
  return Promise.all(evidenceUrls(output).map(fetchEvidence));
}

async function logEvidence(deps: RunDeps, log: Pick<Console, 'log' | 'error'>, output: string) {
  try {
    const blocks = await (deps.diagnose ?? defaultDiagnose)(output);
    if (blocks.length) log.log(`Registry evidence from this machine, right after the failure (diagnostic only; it does not change the verdict):\n${blocks.join('\n')}`);
  } catch { /* diagnostics must never affect the result */ }
}

function defaultExec() {
  const r = spawnSync('npm', ['audit', 'signatures'], { encoding: 'utf8' });
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** Returns the process exit code: 0 only if `npm audit signatures` passed. */
export async function run(deps: RunDeps = {}): Promise<number> {
  const exec = deps.exec ?? defaultExec;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = deps.log ?? console;
  const attempts = deps.attempts ?? MAX_ATTEMPTS;
  const backoff = deps.backoff ?? BACKOFF_MS;

  for (let n = 1; n <= attempts; n++) {
    const { status, output } = exec();
    const verdict = classify(output, status);

    if (verdict === 'pass') {
      log.log(output.trim());
      if (n > 1) log.log(`::warning::npm audit signatures passed on attempt ${n} of ${attempts}, after a transient npm registry error.`);
      return 0;
    }
    if (verdict === 'fail') {
      log.error(`npm audit signatures FAILED (attempt ${n}); this is not a transient registry error, so it is not retried.\n${output.trim()}`);
      await logEvidence(deps, log, output);
      return 1;
    }
    log.error(`::warning::npm audit signatures hit a transient npm registry error (attempt ${n} of ${attempts}).\n${output.trim()}`);
    await logEvidence(deps, log, output);
    if (n < attempts) {
      const wait = backoff[Math.min(n - 1, backoff.length - 1)];
      log.log(`Retrying in ${Math.round(wait / 1000)}s...`);
      await sleep(wait);
    }
  }
  log.error(`npm audit signatures kept failing with transient registry errors on all ${attempts} attempts. Failing the check; it was not skipped.`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await run());
}
