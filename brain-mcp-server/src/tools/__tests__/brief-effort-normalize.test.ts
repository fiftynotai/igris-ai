/**
 * TD-495 — the `brief_status.effort` vocabulary: bare XS / S / M / L / XL.
 *
 *   E1  every 2026-11-16 snapshot spelling (and the 2026-12-05 live ones) folds
 *       to the oracle's token; TBD / Tracking / n/a pass through, non-canonical
 *   E2  idempotent; every canonical value maps to itself
 *   E3  notation vs vocabulary: case, whitespace (incl. NBSP) and separators fold;
 *       a WORD (`Small`, `Spike`) and a no-boundary token (`S1`, `M_2`) do not
 *   E4  create, sync, update and the update INSERT fork store the folded value,
 *       echo it, and NOTE an unknown one; an update without effort leaves it
 *   E5  AC5 queue replay: payloads keyed exactly like the CLI's `buildToolArgs`
 *       output go through the same handlers and store the folded value
 *
 * The oracle is `test/fixtures/effort-spellings.tsv`, hand-written and read by
 * path. `getDb` is mocked at the I/O boundary with an in-memory DB; HOME and
 * IGRIS_BRAIN_DIR point at a fresh tmp dir, so nothing here can reach a brain.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../db.js', () => ({ getDb: vi.fn(), BRAIN_DIR: '/tmp/igris-test' }));
vi.mock('../../utils/vector-search.js', () => ({
  isVectorSearchAvailable: vi.fn(() => false),
  insertEmbeddingInto: vi.fn(),
  vectorSearchFrom: vi.fn(() => []),
  insertEmbedding: vi.fn(),
  deleteEmbedding: vi.fn(),
  vectorSearch: vi.fn(() => []),
}));

import { getDb } from '../../db.js';
import { handleBriefSync, handleBriefCreate, handleBriefUpdate } from '../briefs.js';
import * as norm from '../brief-normalize.js';

type Fn = (v: string | null | undefined) => unknown;
const normalizeEffort = (norm as unknown as Record<string, Fn>).normalizeEffort;
const isCanonicalEffort = (norm as unknown as Record<string, Fn>).isCanonicalEffort;
const nonCanonicalEffortNote = (norm as unknown as Record<string, Fn>).nonCanonicalEffortNote;

// ---------------------------------------------------------------------------
// The oracle
// ---------------------------------------------------------------------------

interface OracleRow {
  section: string;
  spelling: string | null;
  token: string | null;
  reader_class: string;
  parse_size: string;
}

const ORACLE = fileURLToPath(new URL('../../../../test/fixtures/effort-spellings.tsv', import.meta.url));

function cell(c: string): string | null {
  return c === '<NULL>' ? null : (JSON.parse(`"${c}"`) as string);
}

function loadOracle(): OracleRow[] {
  const out: OracleRow[] = [];
  let section = '';
  for (const line of readFileSync(ORACLE, 'utf-8').split('\n')) {
    if (line.startsWith('#section ')) section = line.slice(9).trim();
    if (line === '' || line.startsWith('#') || line.startsWith('spelling\t')) continue;
    const f = line.split('\t');
    if (f.length !== 4) throw new Error(`oracle row has ${f.length} columns: ${JSON.stringify(line)}`);
    out.push({ section, spelling: cell(f[0]), token: cell(f[1]), reader_class: f[2], parse_size: f[3] });
  }
  return out;
}

const rows = loadOracle();
const of = (s: string) => rows.filter((r) => r.section === s);

// ---------------------------------------------------------------------------
// E1–E3 — the pure normalizer
// ---------------------------------------------------------------------------

describe('TD-495 E1-E3 — normalizeEffort', () => {
  it('the oracle carries the 35 spellings measured 2026-11-16 plus NULL (provenance)', () => {
    const snap = of('snapshot');
    expect(snap.filter((r) => r.spelling !== null)).toHaveLength(35);
    expect(new Set(snap.map((r) => r.spelling)).size).toBe(36);
    expect(snap.some((r) => r.spelling === null)).toBe(true);
  });

  it('E1: every snapshot and live spelling (and NULL) folds to the oracle token', () => {
    expect(typeof normalizeEffort).toBe('function');
    for (const r of [...of('snapshot'), ...of('live')]) {
      expect(normalizeEffort(r.spelling), JSON.stringify(r.spelling)).toBe(r.token);
    }
    for (const v of ['TBD', 'Tracking', 'n/a']) {
      expect(normalizeEffort(v)).toBe(v);
      expect(isCanonicalEffort(v), v).toBe(false);
    }
  });

  it('E2: idempotent over the whole oracle; every canonical value maps to itself', () => {
    expect(typeof normalizeEffort).toBe('function');
    expect((norm as unknown as Record<string, unknown>).CANONICAL_EFFORTS).toEqual(['XS', 'S', 'M', 'L', 'XL']);
    for (const r of rows) {
      const once = normalizeEffort(r.spelling) as string | null;
      expect(normalizeEffort(once), JSON.stringify(r.spelling)).toBe(once);
    }
    for (const c of ['XS', 'S', 'M', 'L', 'XL']) {
      expect(normalizeEffort(c)).toBe(c);
      expect(isCanonicalEffort(c)).toBe(true);
    }
  });

  it('E3: notation folds, vocabulary does not — the planted and divergent rows', () => {
    expect(typeof normalizeEffort).toBe('function');
    for (const r of [...of('planted'), ...of('divergent')]) {
      expect(normalizeEffort(r.spelling), JSON.stringify(r.spelling)).toBe(r.token);
    }
    // Spelled out, so a reader need not decode the TSV.
    expect(normalizeEffort('Small')).toBe('Small');
    expect(normalizeEffort('Medium')).toBe('Medium');
    expect(normalizeEffort('Spike')).toBe('Spike');
    expect(normalizeEffort('n/a')).toBe('n/a');
    expect(normalizeEffort(' s ')).toBe('S');
    expect(normalizeEffort('xs')).toBe('XS');
    expect(normalizeEffort('\tS')).toBe('S');
    expect(normalizeEffort(' S')).toBe('S');
    expect(normalizeEffort('S1')).toBe('S1');
    expect(normalizeEffort('M_2')).toBe('M_2');
    expect(normalizeEffort('S_x')).toBe('S_x');
    expect(normalizeEffort('')).toBeNull();
    expect(normalizeEffort('   ')).toBeNull();
    expect(normalizeEffort('M - Medium (1-2d)')).toBe('M');
    // CONTROL: no word-form alias exists anywhere in the module.
    expect(Object.keys(norm).filter((k) => /EFFORT_ALIAS/i.test(k))).toEqual([]);
  });

  it('nonCanonicalEffortNote: silent for canonical / NULL / empty; names the value and the canonical list otherwise', () => {
    expect(typeof nonCanonicalEffortNote).toBe('function');
    for (const v of ['XS', 'S', 'M', 'L', 'XL', null, '', '  ']) expect(nonCanonicalEffortNote(v)).toBeNull();
    const note = nonCanonicalEffortNote('TBD') as string;
    expect(note).toContain('NOTE: effort "TBD"');
    expect(note).toContain('XS, S, M, L, XL');
  });
});

// ---------------------------------------------------------------------------
// E4–E5 — the write boundary
// ---------------------------------------------------------------------------

const mockedGetDb = vi.mocked(getDb);

function makeTestDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE brief_status (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, brief_id TEXT NOT NULL,
      brief_type TEXT, title TEXT NOT NULL, status TEXT NOT NULL, priority TEXT, effort TEXT, phase TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')), embedding BLOB, embedding_model TEXT DEFAULT '',
      UNIQUE(project, brief_id));
    CREATE TABLE brief_files (
      id TEXT PRIMARY KEY, project TEXT NOT NULL, brief_id TEXT NOT NULL, filename TEXT NOT NULL,
      content TEXT NOT NULL, content_hash TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(project, brief_id));
  `);
  return db;
}

function stored(db: Database.Database, id: string): Record<string, string | null> {
  return db.prepare('SELECT effort, priority, status, brief_type FROM brief_status WHERE brief_id = ?').get(id) as Record<
    string,
    string | null
  >;
}

let fence: string;
let savedEnv: NodeJS.ProcessEnv;
beforeAll(() => {
  fence = mkdtempSync(join(tmpdir(), 'igris-td495-'));
  savedEnv = { ...process.env };
  process.env.HOME = fence;
  process.env.IGRIS_BRAIN_DIR = fence;
});
afterAll(() => {
  process.env = savedEnv;
  rmSync(fence, { recursive: true, force: true });
});

describe('TD-495 E4 — create, sync, update and the update INSERT fork fold effort', () => {
  let db: Database.Database;
  beforeEach(() => {
    db = makeTestDb();
    mockedGetDb.mockReturnValue(db);
  });
  afterEach(() => {
    db.close();
    vi.clearAllMocks();
  });

  it('sync stores S, echoes "Effort: S"; the priority / status / type folds in the same call are unchanged', () => {
    const res = handleBriefSync({
      project: 'p', brief_id: 'TD-1', title: 't', status: 'completed', priority: 'P1', brief_type: 'TD',
      effort: 'S-Small (< 4h)',
    });
    expect(stored(db, 'TD-1')).toEqual({ effort: 'S', priority: 'P1-High', status: 'Done', brief_type: 'Technical Debt' });
    expect(res.content[0].text).toMatch(/^Effort: S$/m);
    expect(res.content[0].text).not.toContain('NOTE: effort');
  });

  it('create stores S and echoes "Effort: S"', async () => {
    const res = await handleBriefCreate({
      project: 'p', brief_id: 'TD-2', title: 't', content: '# TD-2\n\nbody', priority: 'P2', effort: 'S-Small (< 4h)',
    });
    expect(stored(db, 'TD-2')).toMatchObject({ effort: 'S', priority: 'P2-Medium' });
    expect(res.content[0].text).toContain('Effort: S');
  });

  it('update stores S and echoes it; the INSERT fork (no existing row) does too', () => {
    db.prepare(`INSERT INTO brief_status (project, brief_id, title, status, effort) VALUES ('p','TD-3','t','Ready','M-Medium')`).run();
    const res = handleBriefUpdate({ project: 'p', brief_id: 'TD-3', effort: 'S-Small (< 4h)' });
    expect(stored(db, 'TD-3').effort).toBe('S');
    expect(res.content[0].text).toContain('Effort: S');

    // The fork: the brief has a file but no status row yet.
    db.prepare(`INSERT INTO brief_files (id, project, brief_id, filename, content, content_hash) VALUES ('f4','p','TD-4','TD-4.md','# TD-4','h')`).run();
    const fork = handleBriefUpdate({ project: 'p', brief_id: 'TD-4', title: 'new', effort: 'S-Small (< 4h)', priority: 'P3' });
    expect(fork.content[0].text).toContain('brief_status (created)');
    expect(stored(db, 'TD-4')).toMatchObject({ effort: 'S', priority: 'P3-Low' });
  });

  it('TBD is stored as-is with a NOTE, at every door', async () => {
    const s = handleBriefSync({ project: 'p', brief_id: 'X-1', title: 't', status: 'Ready', effort: 'TBD' });
    const c = await handleBriefCreate({ project: 'p', brief_id: 'X-2', title: 't', content: '# X-2', effort: 'TBD' });
    const u = handleBriefUpdate({ project: 'p', brief_id: 'X-1', effort: 'Tracking' });
    expect(stored(db, 'X-2').effort).toBe('TBD');
    expect(stored(db, 'X-1').effort).toBe('Tracking');
    for (const r of [s, c]) expect(r.content[0].text).toContain('NOTE: effort "TBD"');
    expect(u.content[0].text).toContain('NOTE: effort "Tracking"');
  });

  it('an update that does not mention effort leaves it untouched and says nothing about it', () => {
    db.prepare(`INSERT INTO brief_status (project, brief_id, title, status, effort) VALUES ('p','TD-5','t','Ready','S-Small')`).run();
    const res = handleBriefUpdate({ project: 'p', brief_id: 'TD-5', status: 'Done' });
    expect(stored(db, 'TD-5').effort).toBe('S-Small');
    expect(res.content[0].text).not.toContain('Effort');
  });
});

describe('TD-495 E5 — AC5 queue replay through the handlers', () => {
  // `cli/src/lib/sync/data.ts` ALLOWED_KEYS_PER_OP, copied by key: `buildToolArgs`
  // forwards ONLY these, so a replayed call reaches the handler in exactly this shape.
  const BRIEF_SYNC_KEYS = ['project', 'brief_id', 'brief_type', 'title', 'status', 'priority', 'effort', 'phase'];
  const BRIEF_CREATE_KEYS = [
    'project', 'brief_id', 'title', 'content', 'filename', 'brief_type', 'status', 'priority', 'effort', 'phase', 'parent_brief',
  ];
  function allowListed(entry: Record<string, unknown>, keys: string[]): Record<string, unknown> {
    return Object.fromEntries(Object.entries(entry).filter(([k]) => keys.includes(k)));
  }

  let db: Database.Database;
  beforeEach(() => {
    db = makeTestDb();
    mockedGetDb.mockReturnValue(db);
  });
  afterEach(() => {
    db.close();
    vi.clearAllMocks();
  });

  it('a replayed brief_sync and brief_create carrying "XL-Extra Large (>1w)" store XL', async () => {
    const queued = { operation: 'brief_sync', project: 'p', brief_id: 'FR-1', title: 't', status: 'Ready', effort: 'XL-Extra Large (>1w)', queued_at: 'x' };
    const syncArgs = allowListed(queued, BRIEF_SYNC_KEYS);
    expect(Object.keys(syncArgs)).not.toContain('operation');
    handleBriefSync(syncArgs as never);
    expect(stored(db, 'FR-1').effort).toBe('XL');

    const created = { operation: 'brief_create', project: 'p', brief_id: 'FR-2', title: 't', content: '# FR-2', effort: 'XL-Extra Large (>1w)' };
    await handleBriefCreate(allowListed(created, BRIEF_CREATE_KEYS) as never);
    expect(stored(db, 'FR-2').effort).toBe('XL');
  });

  it('CONTROL: an allow-listed payload without effort behaves as today (NULL)', () => {
    handleBriefSync(allowListed({ project: 'p', brief_id: 'FR-3', title: 't', status: 'Ready' }, BRIEF_SYNC_KEYS) as never);
    expect(stored(db, 'FR-3').effort).toBeNull();
  });
});
