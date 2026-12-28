/**
 * Every production path passes the operator's `llm_extractor` section to the
 * extractor (TD-471). `fallback_order` in it limits which vendors see a prompt
 * after a failed login, and an absent section means no limit, so a path that
 * drops the section removes the limit without a sign.
 *
 * `runExtractor` and `selectLlmExtractor` are replaced: no run and no CLI starts.
 * The detached CLI has its own case in `scripts/__tests__/perception_extract_cli.test.ts`.
 *
 * @module engine/components/cognition/__tests__/llm-extractor-config-wiring.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

vi.mock('../../../../db.js', () => ({ getDb: vi.fn() }));
vi.mock('../engine/index.js', async (original) => ({
  ...(await original<typeof import('../engine/index.js')>()),
  runExtractor: vi.fn(async (_db, instance) => ({ instance_id: instance.id, outcome: 'skipped', persisted: 0 })),
}));
vi.mock('../../perception/extractors/llm_via_claude_code.js', async (original) => ({
  ...(await original<typeof import('../../perception/extractors/llm_via_claude_code.js')>()),
  selectLlmExtractor: vi.fn(() => async () => []),
}));

import { getDb } from '../../../../db.js';
import type { BrainComponent, ComponentContext } from '../../../types.js';
import { edgeMigrations } from '../../edges/schema.js';
import { createJanitorComponent } from '../../janitor/index.js';
import { janitorMigrations } from '../../janitor/schema.js';
import { selectLlmExtractor } from '../../perception/extractors/llm_via_claude_code.js';
import { createPerceptionComponent, resolveLlmExtractorGlobalConfig as perceptionResolver } from '../../perception/index.js';
import { createSubconsciousComponent, resolveLlmExtractorGlobalConfig as sharedResolver } from '../../subconscious/index.js';
import { subconsciousMigrations } from '../../subconscious/schema.js';
import { createSynapseComponent } from '../../synapse/index.js';
import { authFallbackCandidates, probeOrder } from '../backend/env.js';
import { runExtractor } from '../engine/index.js';

const SECTION = { harness: 'codex', fallback_order: ['codex'], models: { codex: 'm-codex' } };

let home: string;
let db: Database.Database;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'td471-wiring-'));
  vi.stubEnv('HOME', home);
  expect(homedir()).toBe(home);
  expect(homedir()).not.toBe(userInfo().homedir);
  mkdirSync(join(home, '.igris'));
  writeFileSync(join(home, '.igris', 'config.json'), JSON.stringify({ llm_extractor: SECTION }));
  db = new Database(':memory:');
  db.exec(`CREATE TABLE learnings (id INTEGER PRIMARY KEY, project TEXT, category TEXT, title TEXT, content TEXT,
    confidence REAL, review_status TEXT, seen_again_count INTEGER DEFAULT 0, last_seen_at TEXT, created_at TEXT, updated_at TEXT);`);
  for (const m of [...subconsciousMigrations, ...edgeMigrations, ...janitorMigrations]) db.exec(m.sql);
  vi.mocked(getDb).mockReturnValue(db);
  vi.mocked(runExtractor).mockClear();
  vi.mocked(selectLlmExtractor).mockClear();
});

afterEach(() => {
  db.close();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

/** Start a component as the engine does. */
function start(component: BrainComponent): BrainComponent {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  component.init({ bus: { on: vi.fn(), off: vi.fn(), emit: vi.fn() }, log, db } as unknown as ComponentContext);
  return component;
}

describe('the llm_extractor section reaches the extractor (TD-471)', () => {
  it.each([
    ['igris_subconscious_run', createSubconsciousComponent, ['subconscious']],
    ['igris_synapse_run', createSynapseComponent, ['synapse']],
    ['igris_janitor_run_now', createJanitorComponent, ['janitor', 'arbiter', 'curator', 'cartographer']],
  ] as const)('%s passes it to each run', async (tool, create, instances) => {
    const component = start(create());
    await component.tools!().find((t) => t.name === tool)!.handler({});

    const runs = vi.mocked(runExtractor).mock.calls.map(([, instance, , deps]) => [instance.id, deps?.globalConfig]);
    expect(runs).toEqual(instances.map((id) => [id, SECTION]));
  });

  it('perception passes it when the brain starts', () => {
    start(createPerceptionComponent());
    expect(vi.mocked(selectLlmExtractor).mock.calls.map(([, , globalConfig]) => globalConfig)).toEqual([SECTION]);
  });
});

/**
 * A config file that exists but cannot be used may hold a limit that nobody can
 * read, so it must not mean "no limit".
 */
describe.each([
  ['perception', perceptionResolver],
  ['subconscious, synapse and janitor', sharedResolver],
] as const)('an unusable config.json allows no move to another vendor (TD-471): %s', (_label, resolve) => {
  const SECRET = 'sk-not-a-real-key-0123456789';
  const file = (): string => join(home, '.igris', 'config.json');
  /** The harnesses that a run may move to after claude's login failed. */
  const candidates = (): string[] => {
    const config = resolve();
    return authFallbackCandidates(config, probeOrder(config, 'claude'), 'claude');
  };
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => error.mockRestore());

  it.each([
    ['is not valid JSON', `{"remote_brain":{"api_key":"${SECRET}"},"llm_extractor":{"fallback_order":["claude","codex"]}`],
    ['is not valid JSON', ''],
    ['holds no JSON object', '["claude"]'],
    ['holds no JSON object', 'null'],
    ['has an llm_extractor that is not an object', '{"llm_extractor":"claude"}'],
    ['has an llm_extractor that is not an object', '{"llm_extractor":["claude","codex"]}'],
    ['has an llm_extractor that is not an object', '{"llm_extractor":false}'],
  ])('%s: %s', (reason, content) => {
    writeFileSync(file(), content);
    expect(candidates()).toEqual([]);
    const lines = error.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(lines).toEqual([`[llm_extractor] ~/.igris/config.json ${reason}. After a failed login a run moves to no other harness.`]);
  });

  it.skipIf(process.getuid?.() === 0)('cannot be read', () => {
    chmodSync(file(), 0o000);
    expect(candidates()).toEqual([]);
    expect(String(error.mock.calls[0][0])).toContain('config.json cannot be read (EACCES).');
  });

  it.each([
    ['no file', null, ['codex', 'opencode', 'antigravity']],
    ['no llm_extractor', '{}', ['codex', 'opencode', 'antigravity']],
    ['llm_extractor null', '{"llm_extractor":null}', ['codex', 'opencode', 'antigravity']],
    ['a limit', '{"llm_extractor":{"fallback_order":["claude","codex"]}}', ['codex']],
  ])('control: %s is usable and is not logged', (_name, content, expected) => {
    if (content === null) rmSync(file());
    else writeFileSync(file(), content);
    expect([...candidates()].sort()).toEqual([...expected].sort());
    expect(error).not.toHaveBeenCalled();
  });
});
