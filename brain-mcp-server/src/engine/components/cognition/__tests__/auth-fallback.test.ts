/**
 * The engine moves a run to the next harness after an `auth_error`, and after no
 * other failure (TD-471, AC3).
 *
 * Each case runs the real `runExtractor`, preflight and `runBackend` against stub
 * CLIs. The walk itself is tested in `auth-fallback-walk.test.ts`.
 *
 * @module engine/components/cognition/__tests__/auth-fallback.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { readdirSync } from 'node:fs';
import { runExtractor, type LlmExtractorGlobalConfig, type RunExtractorDeps } from '../engine/index.js';
import { evaluateBudget } from '../budget.js';
import type { CognitionInstance, ExtractorHarness, ExtractorResult } from '../types.js';
import { CODEX_400_MESSAGE, CODEX_MODEL_400, CODEX_TURN_FAILED_401 } from './fixtures/br109-cli-failures.js';
import {
  CLAUDE_AUTH_FAILED,
  CLAUDE_AUTH_MESSAGE,
  armStubClis,
  claudeAnswers,
  codexAnswers,
  type StubClis,
} from './fixtures/td471-stub-clis.js';

// The first run of a new stub is slow on macOS, and a case starts several.
vi.setConfig({ testTimeout: 60_000 });

const ANSWER = '[{"title":"x"}]';
const CODEX_AUTH = { harness: 'codex', reason: 'auth_error', detail: 'Your session has expired. (http 401)' };

let clis: StubClis;
let db: Database.Database;

beforeEach(() => {
  clis = armStubClis();
  db = new Database(':memory:');
  db.exec(`CREATE TABLE event_log (id INTEGER PRIMARY KEY AUTOINCREMENT, event_name TEXT NOT NULL, component TEXT NOT NULL,
    payload TEXT NOT NULL DEFAULT '{}', machine_hostname TEXT, project_slug TEXT, instance_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
});

afterEach(() => {
  // Every isolated HOME is removed, on each harness that ran.
  expect(readdirSync(clis.scratch)).toEqual([]);
  db.close();
  clis.disarm();
});

function run(
  globalConfig: LlmExtractorGlobalConfig,
  o: { deps?: RunExtractorDeps; persist?: () => Promise<void>; timeoutMs?: number } = {},
): Promise<ExtractorResult> {
  const instance: CognitionInstance<null, { title: string }> = {
    id: 'dummy',
    health: {
      component: 'cognition.dummy',
      event_prefix: 'cognition.dummy',
      gate_keys: [],
      gate_default: false,
      driver: 'manual',
      driver_ref: null,
      output: 'nothing (test dummy)',
      produced: 'nothing (test dummy)',
    },
    buildContext: async () => null,
    promptBuilder: () => ({ system: 'extract', user: 'ctx' }),
    parseResponse: (raw) => {
      try {
        return JSON.parse(raw) as { title: string }[];
      } catch {
        return [];
      }
    },
    persistCandidate: o.persist ?? (async () => {}),
    config: { timeout_ms: o.timeoutMs ?? 40_000, daily_budget: 8, min_input_bytes: 0, enabled: true, harness: null },
  };
  return runExtractor(db, instance, {}, { isColdStart: () => false, autoPush: () => {}, env: {}, globalConfig, ...o.deps });
}

function events(): Array<{ stage: string; payload: Record<string, unknown> }> {
  const rows = db.prepare('SELECT event_name, payload FROM event_log ORDER BY id').all() as Array<{
    event_name: string;
    payload: string;
  }>;
  return rows.map((r) => ({
    stage: r.event_name.replace('cognition.dummy.', ''),
    payload: JSON.parse(r.payload) as Record<string, unknown>,
  }));
}

const stages = (): string[] => events().map((e) => e.stage);
const terminal = (): Record<string, unknown> => events()[events().length - 1].payload;

describe('an auth_error moves the run to the next harness (TD-471)', () => {
  it('A1: codex answers 401, claude answers → one run_succeeded on claude that names codex, for one budget unit', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    const r = await run({ harness: 'codex' });

    expect(stages()).toEqual(['run_started', 'run_succeeded']);
    expect(events()[0].payload.harness).toBe('codex');
    expect(terminal()).toMatchObject({ harness: 'claude', fell_through: [CODEX_AUTH], persisted: 1 });
    expect(terminal()).not.toHaveProperty('refused');
    expect(r).toMatchObject({ outcome: 'succeeded', backend: { harness: 'claude' } });
    expect(evaluateBudget(db, 'dummy', 8).usedToday).toBe(1);
  });

  it('A2 (control): codex refuses the model → run_failed on codex, and claude gets no prompt', async () => {
    clis.install('codex', CODEX_MODEL_400);
    clis.install('claude', claudeAnswers(ANSWER));
    await run({ harness: 'codex' });

    expect(stages()).toEqual(['run_started', 'run_failed']);
    expect(terminal()).toMatchObject({ harness: 'codex', reason: 'model_unsupported', detail: `${CODEX_400_MESSAGE} (http 400)` });
    expect(terminal()).not.toHaveProperty('fell_through');
    expect(clis.prompts('codex')).toHaveLength(1);
    expect(clis.prompts('claude')).toEqual([]);
  });

  it('A3: each harness fails authentication → one run_failed with the last harness, the earlier one in fell_through', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', CLAUDE_AUTH_FAILED);
    const r = await run({ harness: 'codex' });

    expect(stages()).toEqual(['run_started', 'run_failed']);
    expect(terminal()).toMatchObject({
      harness: 'claude',
      reason: 'auth_error',
      detail: CLAUDE_AUTH_MESSAGE,
      fell_through: [CODEX_AUTH],
    });
    expect(r).toMatchObject({ outcome: 'failed', fail_reason: 'auth_error', backend: { harness: 'claude' } });
  });

  it('A4: no other harness is usable → run_failed on codex, the others in refused, no fell_through', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    await run({ harness: 'codex' });

    expect(stages()).toEqual(['run_started', 'run_failed']);
    expect(terminal()).toMatchObject({ harness: 'codex', reason: 'auth_error' });
    expect(terminal()).not.toHaveProperty('fell_through');
    expect((terminal().refused as Array<{ harness: string; reason: string }>).map((x) => `${x.harness}:${x.reason}`)).toEqual([
      'claude:cli_missing',
      'opencode:cli_missing',
      'antigravity:cli_missing',
    ]);
  });

  it('A5: gemini is next → it is refused as harness_retired and the walk goes on to claude', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    await run({ harness: 'codex', fallback_order: ['gemini', 'claude'] });

    expect(terminal()).toMatchObject({
      harness: 'claude',
      fell_through: [CODEX_AUTH],
      refused: [{ harness: 'gemini', reason: 'harness_retired' }],
    });
  });

  it('A11: claude answers with text that is not JSON → one parse_error that still names codex', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers('no array here'));
    await run({ harness: 'codex' });

    expect(stages()).toEqual(['run_started', 'run_failed']);
    expect(terminal()).toMatchObject({ harness: 'claude', reason: 'parse_error', fell_through: [CODEX_AUTH] });
  });

  it('claude answers but nothing can be saved → one db_error that still names both', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    await run({ harness: 'codex' }, { persist: () => Promise.reject(new Error('disk full')) });

    expect(stages()).toEqual(['run_started', 'run_failed']);
    expect(terminal()).toMatchObject({ harness: 'claude', reason: 'db_error', fell_through: [CODEX_AUTH] });
  });
});

describe('what the engine passes to the walk (fakes, no CLI)', () => {
  const AUTH = { ok: false, text: '', fail_reason: 'auth_error' as const, detail: 'expired' };

  it('the second harness gets the time that the first one left, not the full timeout', async () => {
    const calls: Array<[string | null, number]> = [];
    const deps: RunExtractorDeps = {
      preflight: () => ({ usable: true }),
      runBackend: async (h, _prompt, timeoutMs) => {
        calls.push([h, timeoutMs]);
        if (h !== 'codex') return { ok: true, text: ANSWER };
        await new Promise((r) => setTimeout(r, 60));
        return AUTH;
      },
    };
    await run({ harness: 'codex' }, { deps, timeoutMs: 1_000 });

    expect(calls.map(([h]) => h)).toEqual(['codex', 'claude']);
    expect(calls[0][1]).toBe(1_000);
    expect(calls[1][1]).toBeLessThanOrEqual(945);
  });

  it('each preflight gets the model pin of its own harness', async () => {
    const pins: Array<[ExtractorHarness, string | undefined]> = [];
    const deps: RunExtractorDeps = {
      preflight: (h, opts) => {
        pins.push([h, opts.model]);
        return { usable: true };
      },
      runBackend: async (h) => (h === 'codex' ? AUTH : { ok: true, text: ANSWER }),
    };
    await run({ harness: 'codex', models: { codex: 'm-codex', claude: 'm-claude' } }, { deps });

    expect(pins).toEqual([['codex', 'm-codex'], ['claude', 'm-claude']]);
  });
});

describe('a non-empty fallback_order is the closed list for the auth walk (A6)', () => {
  it.each([
    ['["codex"]', ['codex']],
    ['["antigravity"]', ['antigravity']],
  ] as const)('A6: fallback_order %s → claude gets no prompt', async (_label, order) => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    await run({ harness: 'codex', fallback_order: [...order] });

    expect(terminal()).toMatchObject({ harness: 'codex', reason: 'auth_error' });
    expect(clis.prompts('claude')).toEqual([]);
  });

  it('A6 (control): fallback_order [] is the same as unset → claude runs', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    await run({ harness: 'codex', fallback_order: [] });

    expect(terminal()).toMatchObject({ harness: 'claude' });
  });
});

describe('llm_extractor.models pins a model for one harness (A8)', () => {
  it('A8: codex gets -m with its pin, and claude, which has none, gets no --model', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    await run({ harness: 'codex', models: { codex: 'gpt-6-luna' } });

    const [codex] = clis.prompts('codex');
    expect(codex[codex.indexOf('-m') + 1]).toBe('gpt-6-luna');
    const [claude] = clis.prompts('claude');
    expect(claude).not.toContain('--model');
    expect(claude).not.toContain('gpt-6-luna');
  });

  it('A8 (control): no pin → codex gets no -m', async () => {
    clis.install('codex', codexAnswers(ANSWER));
    await run({ harness: 'codex' });

    expect(terminal()).toMatchObject({ harness: 'codex', persisted: 1 });
    expect(clis.prompts('codex')[0]).not.toContain('-m');
  });
});
