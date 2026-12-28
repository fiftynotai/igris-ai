/**
 * `runWithAuthFallback` — which failures move on, and how the deadline is shared
 * (TD-471). No CLI: the run and the preflight are fakes.
 *
 * @module engine/components/cognition/__tests__/auth-fallback-walk.test
 */

import { describe, expect, it } from 'vitest';
import { harnessRunFacts, runWithAuthFallback } from '../backend/auth-fallback.js';
import type { BackendFailReason, BackendRunResult } from '../backend/index.js';
import type { ExtractorHarness, ExtractorHarnessSelection, HarnessPreflight } from '../types.js';

const AUTH: BackendRunResult = { ok: false, text: '', fail_reason: 'auth_error', detail: 'expired' };
const OK: BackendRunResult = { ok: true, text: '[]' };

/** A walk whose clock moves by `runMs` per call and `preflightMs` per preflight. */
async function walk(o: {
  results: Partial<Record<ExtractorHarness, BackendRunResult>>;
  runMs?: number;
  preflightMs?: number;
  unusable?: ExtractorHarness[];
  timeoutMs?: number;
  candidates?: ExtractorHarnessSelection[];
}) {
  let clock = 1_000;
  const ran: Array<[ExtractorHarness, number]> = [];
  const probed: ExtractorHarness[] = [];
  const run = await runWithAuthFallback({
    first: 'codex',
    candidates: o.candidates ?? ['claude', 'opencode'],
    timeoutMs: o.timeoutMs ?? 100,
    now: () => clock,
    run: async (h, remainingMs) => {
      ran.push([h, remainingMs]);
      clock += o.runMs ?? 0;
      return o.results[h] ?? AUTH;
    },
    preflight: (h): HarnessPreflight => {
      probed.push(h);
      clock += o.preflightMs ?? 0;
      return o.unusable?.includes(h) ? { usable: false, reason: 'cli_incompatible', detail: 'fx' } : { usable: true };
    },
  });
  return { run, ran, probed };
}

describe('only auth_error moves on (A2)', () => {
  const OTHERS: Record<Exclude<BackendFailReason, 'auth_error'>, true> = {
    timeout: true,
    non_zero_exit: true,
    spawn_error: true,
    empty_response: true,
    api_error: true,
    model_unsupported: true,
    cli_incompatible: true,
    account_unsupported: true,
  };

  it.each(Object.keys(OTHERS) as BackendFailReason[])('%s → the first harness settles the run, nothing is probed', async (reason) => {
    const { run, ran, probed } = await walk({ results: { codex: { ok: false, text: '', fail_reason: reason } } });
    expect(ran.map(([h]) => h)).toEqual(['codex']);
    expect(probed).toEqual([]);
    expect(run.result.fail_reason).toBe(reason);
    expect(harnessRunFacts(run)).toEqual({ harness: 'codex' });
  });

  it('a second harness that fails for another reason settles the run with that reason', async () => {
    const { run } = await walk({ results: { claude: { ok: false, text: '', fail_reason: 'api_error' } } });
    expect(run.result.fail_reason).toBe('api_error');
    expect(harnessRunFacts(run)).toEqual({
      harness: 'claude',
      fell_through: [{ harness: 'codex', reason: 'auth_error', detail: 'expired' }],
    });
  });
});

describe('the walk', () => {
  it('passes over an unusable candidate, names it, and tries each harness at most once', async () => {
    const { run, ran, probed } = await walk({ results: { opencode: OK }, unusable: ['claude'] });
    expect(ran.map(([h]) => h)).toEqual(['codex', 'opencode']);
    expect(probed).toEqual(['claude', 'opencode']);
    expect(run.refused.map((r) => r.harness)).toEqual(['claude']);
  });
});

describe('timeoutMs is one deadline for the whole walk (A7)', () => {
  it('each later harness gets the time that the runs and preflights left', async () => {
    const { ran } = await walk({ results: { opencode: OK }, runMs: 30, preflightMs: 5 });
    expect(ran).toEqual([['codex', 100], ['claude', 65], ['opencode', 30]]);
  });

  it('no time left after the run → stop with the auth failure, and probe nothing', async () => {
    const { run, ran, probed } = await walk({ results: { claude: OK }, runMs: 100 });
    expect(ran).toEqual([['codex', 100]]);
    expect(probed).toEqual([]);
    expect(run.result).toBe(AUTH);
    expect(run.fell_through).toEqual([]);
  });

  it('the preflight uses up the time → stop with the auth failure', async () => {
    const { run, ran } = await walk({ results: { claude: OK }, runMs: 60, preflightMs: 40 });
    expect(ran).toEqual([['codex', 100]]);
    expect(run.harness).toBe('codex');
    expect(run.fell_through).toEqual([]);
  });

  it.each([
    [99_999, 1],
    [90_001, 9_999],
  ])('a failure at %i of 100000 ms leaves %i ms, too little → the auth failure settles the run and says why', async (runMs, left) => {
    const { run, ran, probed } = await walk({ results: { claude: OK }, timeoutMs: 100_000, runMs });
    expect(ran).toEqual([['codex', 100_000]]);
    expect(probed).toEqual([]);
    expect(run.result).toBe(AUTH);
    const late = { reason: 'no_time_left', detail: `${left} of 100000 ms left` };
    expect(harnessRunFacts(run)).toEqual({
      harness: 'codex',
      refused: [{ harness: 'claude', ...late }, { harness: 'opencode', ...late }],
    });
  });

  it('a failure at 90000 of 100000 ms leaves exactly 10 percent → the next harness runs', async () => {
    const { ran } = await walk({ results: { claude: OK }, timeoutMs: 100_000, runMs: 90_000 });
    expect(ran).toEqual([['codex', 100_000], ['claude', 10_000]]);
  });

  it('a preflight that leaves less than 10 percent → that harness is not run, and no other is probed', async () => {
    const { run, ran, probed } = await walk({ results: { claude: OK }, runMs: 60, preflightMs: 31 });
    expect(ran).toEqual([['codex', 100]]);
    expect(probed).toEqual(['claude']);
    expect(run.refused.map((r) => `${r.harness}:${r.reason}`)).toEqual(['claude:no_time_left', 'opencode:no_time_left']);
  });

  it('a retired harness is refused as retired, also when no time is left', async () => {
    const { run } = await walk({ results: {}, runMs: 100, candidates: ['gemini'] });
    expect(run.refused.map((r) => r.reason)).toEqual(['harness_retired']);
  });
});
