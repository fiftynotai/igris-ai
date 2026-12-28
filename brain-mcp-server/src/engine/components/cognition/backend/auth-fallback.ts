/**
 * Brain Engine v7.1 — Cognition backend: move a run to the next harness after an
 * authentication failure (TD-471; docs/COGNITION.md).
 *
 * Shared by the engine and by perception's extractor, which calls `runBackend`
 * itself. It is not part of `runBackend`, because that call runs one named
 * harness and knows no config.
 *
 * Imports only types from `./index.js`, so a test can replace that module.
 *
 * @module engine/components/cognition/backend/auth-fallback
 * @author fifty.dev
 */

import type {
  ExtractorHarness,
  ExtractorHarnessSelection,
  FellThrough,
  HarnessPreflight,
  HarnessRefusal,
  HarnessRunFacts,
} from '../types.js';
import type { BackendRunResult } from './index.js';
import { firstUsableHarness } from './env.js';

/** The share of the run's timeout that a next attempt needs: with less it could only time out, and that reason would replace the login failure. */
const MIN_ATTEMPT_SHARE = 0.1;

/** The result of a run and the harnesses it went through. */
export interface FallbackRun {
  /** The harness that produced `result`. */
  harness: ExtractorHarness;
  result: BackendRunResult;
  /** Harnesses that failed authentication before `harness` ran, in order. */
  fell_through: FellThrough[];
  /** Harnesses that the walk passed over: not usable, or no time left. */
  refused: HarnessRefusal[];
}

/**
 * Run `first`, and on an `auth_error` run the next usable candidate, until one
 * gives another result or none is left. Only `auth_error` moves on: another
 * failure says nothing about the login, and a second vendor would hide it.
 *
 * `timeoutMs` is one deadline for the whole walk, the preflights included. When
 * less than `MIN_ATTEMPT_SHARE` of it is left, the harnesses that remain are
 * refused with `no_time_left` and the auth failure stays the result.
 */
export async function runWithAuthFallback(o: {
  first: ExtractorHarness;
  /** Harnesses to try after `first`, in order (`authFallbackCandidates`). */
  candidates: readonly ExtractorHarnessSelection[];
  timeoutMs: number;
  run: (harness: ExtractorHarness, remainingMs: number) => Promise<BackendRunResult>;
  preflight: (harness: ExtractorHarness) => HarnessPreflight;
  /** Clock in ms (tests inject one). */
  now?: () => number;
}): Promise<FallbackRun> {
  const now = o.now ?? Date.now;
  const deadline = now() + o.timeoutMs;
  const fell_through: FellThrough[] = [];
  const refused: HarnessRefusal[] = [];
  let harness = o.first;
  let rest = o.candidates;
  let remainingMs = o.timeoutMs;
  const remaining = (): number => Math.max(0, deadline - now());
  const tooLate = (): HarnessPreflight | null => {
    const left = remaining();
    if (left >= o.timeoutMs * MIN_ATTEMPT_SHARE) return null;
    return { usable: false, reason: 'no_time_left', detail: `${left} of ${o.timeoutMs} ms left` };
  };
  // The clock is read again after the preflight: a first preflight can take seconds.
  const preflightInTime = (h: ExtractorHarness): HarnessPreflight => {
    const verdict = tooLate() ?? o.preflight(h);
    return verdict.usable ? (tooLate() ?? verdict) : verdict;
  };

  for (;;) {
    const result = await o.run(harness, remainingMs);
    const settled: FallbackRun = { harness, result, fell_through, refused };
    if (result.ok || result.fail_reason !== 'auth_error') return settled;

    const next = firstUsableHarness(rest, preflightInTime, refused);
    if (next === null) return settled;

    fell_through.push({ harness, reason: 'auth_error', detail: result.detail ?? '' });
    rest = rest.slice(rest.indexOf(next) + 1);
    harness = next;
    remainingMs = remaining();
  }
}

/** The fields of a run that its terminal event carries; an empty list is left out. */
export function harnessRunFacts(run: FallbackRun): HarnessRunFacts {
  return {
    harness: run.harness,
    ...(run.fell_through.length > 0 ? { fell_through: run.fell_through } : {}),
    ...(run.refused.length > 0 ? { refused: run.refused } : {}),
  };
}
