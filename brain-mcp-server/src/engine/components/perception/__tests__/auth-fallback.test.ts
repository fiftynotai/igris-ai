/**
 * Perception moves a run to the next harness after an `auth_error`, as the engine
 * does (TD-471).
 *
 * Separate from `llm_via_claude_code.test.ts`, which mocks the backend: each case
 * here runs `selectLlmExtractor`, `runPerception` and the real backend against stub
 * CLIs.
 *
 * @module engine/components/perception/__tests__/auth-fallback.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';

vi.mock('../../../../db.js', () => ({ getDb: vi.fn(), BRAIN_DIR: '/tmp/igris-test' }));
vi.mock('../../../../utils/embeddings.js', () => ({
  generateEmbedding: vi.fn(async () => new Float32Array(384)),
  embeddingToBuffer: vi.fn((e: Float32Array) => Buffer.from(e.buffer, e.byteOffset, e.byteLength)),
  EMBEDDING_MODEL: 'Xenova/all-MiniLM-L6-v2',
  EMBEDDING_DIMENSIONS: 384,
}));
vi.mock('../../../../utils/vector-search.js', () => ({
  isVectorSearchAvailable: vi.fn(() => false),
  insertEmbedding: vi.fn(),
}));

import { getDb } from '../../../../db.js';
import type { LlmExtractorGlobalConfig } from '../../cognition/backend/env.js';
import { CODEX_MODEL_400, CODEX_TURN_FAILED_401 } from '../../cognition/__tests__/fixtures/br109-cli-failures.js';
import {
  CLAUDE_AUTH_FAILED,
  CLAUDE_AUTH_MESSAGE,
  armStubClis,
  claudeAnswers,
  codexAnswers,
  type StubClis,
} from '../../cognition/__tests__/fixtures/td471-stub-clis.js';
import { selectLlmExtractor, type LlmExtractor } from '../extractors/llm_via_claude_code.js';
import { handlePerceptionExtractNow, setHandlerContext } from '../handlers.js';
import { runPerception, type RunPerceptionResult } from '../runner.js';
import { DEFAULT_PERCEPTION_CONFIG, type PerceptionCandidate } from '../types.js';

vi.setConfig({ testTimeout: 60_000 });

const ANSWER = JSON.stringify([
  { category: 'pattern', title: 'P1', content: 'body', tags: [], confidence: 0.5, evidence: {} },
]);
const CODEX_AUTH = { harness: 'codex', reason: 'auth_error', detail: 'Your session has expired. (http 401)' };
const CONFIG = { ...DEFAULT_PERCEPTION_CONFIG, extractor_llm_enabled: true, llm_min_transcript_bytes: 0, llm_timeout_ms: 40_000 };

let clis: StubClis;
let db: Database.Database;

beforeEach(() => {
  clis = armStubClis();
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE learnings (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, category TEXT NOT NULL,
      title TEXT NOT NULL, content TEXT NOT NULL, tags TEXT DEFAULT '', tech_stack TEXT DEFAULT '',
      scope TEXT DEFAULT 'local', source_brief TEXT DEFAULT '', confidence REAL DEFAULT 0.8,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      access_count INTEGER DEFAULT 0, last_accessed_at TEXT, seen_again_count INTEGER NOT NULL DEFAULT 0,
      last_seen_at TEXT, deleted_at TEXT, embedding BLOB, embedding_model TEXT DEFAULT '',
      provenance TEXT NOT NULL DEFAULT 'observed', review_status TEXT NOT NULL DEFAULT 'approved',
      source_extractor TEXT NOT NULL DEFAULT 'manual'
    );
    CREATE TABLE event_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, event_name TEXT NOT NULL, component TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}', machine_hostname TEXT, project_slug TEXT, instance_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
});

afterEach(() => {
  db.close();
  clis.disarm();
});

function run(globalConfig: LlmExtractorGlobalConfig): Promise<RunPerceptionResult> {
  return runWith(selectLlmExtractor(CONFIG, undefined, globalConfig));
}

function runWith(extractor: LlmExtractor): Promise<RunPerceptionResult> {
  return runPerception(
    db,
    { events: [{ role: 'user', content: 'transcript', timestamp: '' }], project: 'p', source: 'session_end' },
    CONFIG,
    extractor,
  );
}

/** Run the MCP tool and return its result and the bus events that it adds. */
async function extractNow(globalConfig: LlmExtractorGlobalConfig) {
  vi.mocked(getDb).mockReturnValue(db);
  const emit = vi.fn();
  setHandlerContext({
    bus: { on: vi.fn(), off: vi.fn(), emit },
    config: CONFIG,
    llmExtractor: selectLlmExtractor(CONFIG, undefined, globalConfig),
  });
  const out = await handlePerceptionExtractNow({ project: 'p', transcript_text: 'a plain transcript' });
  const added = (name: string): Record<string, unknown> | undefined =>
    emit.mock.calls.find(([n]) => n === `perception.${name}`)?.[1] as Record<string, unknown> | undefined;
  return { out, added };
}

function events(): Array<{ name: string; payload: Record<string, unknown> }> {
  const rows = db.prepare('SELECT event_name, payload FROM event_log ORDER BY id').all() as Array<{
    event_name: string;
    payload: string;
  }>;
  return rows.map((r) => ({ name: r.event_name, payload: JSON.parse(r.payload) as Record<string, unknown> }));
}

describe('perception after an auth failure (TD-471)', () => {
  it('P1: codex answers 401, claude answers → the candidate is saved and run_succeeded names both', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    const r = await run({ harness: 'codex' });

    expect(r).toMatchObject({ inserted: 1, llm_status: 'ran' });
    expect(events().map((e) => e.name)).toEqual(['perception.run_started', 'perception.run_succeeded']);
    expect(events()[1].payload).toMatchObject({ llm_status: 'ran', harness: 'claude', fell_through: [CODEX_AUTH] });
  });

  it('P2 (control): codex refuses the model → one run_failed, and claude gets no prompt', async () => {
    clis.install('codex', CODEX_MODEL_400);
    clis.install('claude', claudeAnswers(ANSWER));
    const r = await run({ harness: 'codex' });

    expect(r).toMatchObject({ inserted: 0, llm_status: 'failed:model_unsupported' });
    expect(events().map((e) => e.name)).toEqual(['perception.run_started', 'perception.run_failed']);
    expect(events()[1].payload).not.toHaveProperty('fell_through');
    expect(clis.prompts('claude')).toEqual([]);
  });

  it('P3: each harness fails authentication → one run_failed on the last one', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', CLAUDE_AUTH_FAILED);
    const r = await run({ harness: 'codex', fallback_order: ['codex', 'claude'] });

    expect(r.llm_status).toBe('failed:auth_error');
    expect(events().map((e) => e.name)).toEqual(['perception.run_started', 'perception.run_failed']);
    expect(events()[1].payload).toMatchObject({
      reason: 'auth_error',
      error_message: CLAUDE_AUTH_MESSAGE,
      harness: 'claude',
      fell_through: [CODEX_AUTH],
    });
  });

  it.each([
    ['gemini', 'harness_refused', 'harness_retired'],
    ['codex', 'cli_missing', 'cli_missing'],
  ] as const)('P4: a chosen %s that cannot run → run_skipped (%s) and no success, with another CLI on PATH', async (harness, reason, why) => {
    clis.install('claude', claudeAnswers(ANSWER));
    const r = await run({ harness });

    expect(events().map((e) => e.name)).toEqual(['perception.run_started', 'perception.run_skipped']);
    expect(events()[1].payload).toMatchObject({ project: 'p', reason, refused: [{ harness, reason: why }] });
    expect(r).toMatchObject({ inserted: 0, llm_status: `skipped:${reason}`, refused: [{ harness, reason: why }] });
    expect(clis.prompts('claude')).toEqual([]);
  });

  it.each([
    ['gemini', 'harness_refused'],
    ['codex', 'cli_missing'],
  ] as const)('P4: the MCP path repeats the reason and the refusal of %s, and its run_succeeded says skipped', async (harness, reason) => {
    const { out, added } = await extractNow({ harness });

    expect(added('run_skipped')).toMatchObject({ reason, llm_status: `skipped:${reason}`, refused: [{ harness }] });
    expect(added('run_succeeded')).toMatchObject({ llm_status: `skipped:${reason}` });
    expect(JSON.stringify(out)).toContain(`skipped:${reason}`);
  });

  it.each([[['codex']], ['codex']])('fallback_order %j limits perception too → claude gets no prompt', async (order) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    await run({ harness: 'codex', fallback_order: order } as LlmExtractorGlobalConfig);
    error.mockRestore();

    expect(events()[1].payload).toMatchObject({ harness: 'codex', reason: 'auth_error' });
    expect(clis.prompts('codex')).toHaveLength(1);
    expect(clis.prompts('claude')).toEqual([]);
  });

  it.each([
    ['returns a value that the runner cannot read', async () => [null] as unknown as PerceptionCandidate[]],
    ['throws', () => Promise.reject(new Error('fx'))],
  ])('a run_failed that the runner writes, because the extractor %s, keeps the harness facts', async (_what, then) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runWith(async (_events, _ctx, log) => {
      log?.onHarnessRun?.({ harness: 'claude', fell_through: [{ ...CODEX_AUTH, harness: 'codex', reason: 'auth_error' }] });
      return then();
    }).catch(() => {});
    error.mockRestore();

    expect(events().map((e) => e.name)).toEqual(['perception.run_started', 'perception.run_failed']);
    expect(events()[1].payload).toMatchObject({ reason: 'unknown', harness: 'claude', fell_through: [CODEX_AUTH] });
  });

  it('P5: the model pin reaches the argv of codex; without a pin there is no -m', async () => {
    clis.install('codex', codexAnswers(ANSWER));
    await run({ harness: 'codex', models: { codex: 'gpt-6-luna' } });
    await run({ harness: 'codex' });

    const [withPin, without] = clis.prompts('codex');
    expect(withPin[withPin.indexOf('-m') + 1]).toBe('gpt-6-luna');
    expect(without).not.toContain('-m');
  });

  it('P6: the MCP path puts the same facts on the run_succeeded that it adds, and none in the tool result', async () => {
    clis.install('codex', CODEX_TURN_FAILED_401);
    clis.install('claude', claudeAnswers(ANSWER));
    const { out, added } = await extractNow({ harness: 'codex', fallback_order: ['gemini', 'claude'] });

    expect(added('run_succeeded')).toMatchObject({
      harness: 'claude',
      fell_through: [CODEX_AUTH],
      refused: [{ harness: 'gemini', reason: 'harness_retired' }],
    });
    expect(JSON.stringify(out)).not.toContain('fell_through');
  });
});
