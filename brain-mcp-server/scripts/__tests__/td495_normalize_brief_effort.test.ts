/**
 * TD-495 S1 — `scripts/td495_normalize_brief_effort.ts`, the effort backfill.
 *
 * DRY RUN IS THE DEFAULT and is enforced by a read-only connection. Every test
 * runs on a scratch FILE under a fresh tmp dir (HOME and IGRIS_BRAIN_DIR fenced
 * there too); nothing here can reach `~/.igris/memory/knowledge.db`.
 *
 *   - dry run: the file's sha256 is unchanged; per-spelling before→after counts
 *   - --apply: folds; `updated_at` unchanged; TBD / Tracking / NULL untouched;
 *     the ceremony_events checksum unchanged; a backup is written FIRST
 *   - a second --apply changes 0 rows; a canonical `S` row is never a change
 *   - a row whose annotation is dropped is in the lossy list
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runCli } from '../td495_normalize_brief_effort.js';


let dir: string;
let dbPath: string;
let savedEnv: NodeJS.ProcessEnv;

function seed(): void {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE brief_status (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, brief_id TEXT NOT NULL, brief_type TEXT,
      title TEXT NOT NULL, status TEXT NOT NULL, priority TEXT, effort TEXT, phase TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE ceremony_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, ceremony TEXT NOT NULL, event_type TEXT NOT NULL,
      machine_hostname TEXT NOT NULL, instance_id TEXT, brief_id TEXT, duration_ms INTEGER,
      metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')));
  `);
  const ins = db.prepare(
    "INSERT INTO brief_status (project, brief_id, title, status, effort, updated_at) VALUES (?, ?, 't', 'Done', ?, '2026-01-01 00:00:00')",
  );
  const data: [string, string, string | null][] = [
    ['igris-ai', 'FR-1', 'S-Small'],
    ['igris-ai', 'FR-2', 'S-Small'],
    ['igris-ai', 'FR-3', 'S-Small (< 4h)'],
    ['igris-ai', 'FR-4', 'XL-Extra Large (5-7d, revised from M)'],
    ['igris-ai', 'FR-5', 'M - Medium (1-2d)'],
    ['igris-ai', 'FR-6', 'S'],
    ['igris-ai', 'FR-7', 'TBD'],
    ['igris-ai', 'FR-8', 'Tracking'],
    ['igris-ai', 'FR-9', null],
    ['igris-ai', 'FR-10', 'XS-Trivial'],
    ['other', 'OT-1', 'L-Large'],
  ];
  for (const [p, b, e] of data) ins.run(p, b, e);
  db.prepare("INSERT INTO ceremony_events (project, ceremony, event_type, machine_hostname, created_at) VALUES ('igris-ai','hunt-init','start','h','2026-01-01 00:00:00')").run();
  db.close();
}

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

function read(sql: string): unknown[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

async function cli(args: string[]): Promise<{ code: number; out: string }> {
  let out = '';
  const code = runCli(args, (s) => (out += s));
  return { code, out };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'igris-td495-s1-'));
  savedEnv = { ...process.env };
  process.env.HOME = dir;
  process.env.IGRIS_BRAIN_DIR = dir;
  dbPath = join(dir, 'scratch.db');
  seed();
});
afterEach(() => {
  process.env = savedEnv;
  rmSync(dir, { recursive: true, force: true });
});

describe('TD-495 S1 — the effort backfill script', () => {
  it('dry run (the default): the file is byte-identical and the report lists before→after counts per spelling', async () => {
    const before = sha(dbPath);
    const { code, out } = await cli(['--db', dbPath]);
    expect(code).toBe(0);
    expect(sha(dbPath)).toBe(before);
    expect(out).toContain('DRY RUN');
    expect(out).toContain('"S-Small" -> "S"  2');
    expect(out).toContain('"S-Small (< 4h)" -> "S"  1');
    expect(out).toContain('"XS-Trivial" -> "XS"  1');
    expect(out).toContain('"L-Large" -> "L"  1');
    expect(out).toContain('rows 11, change 7, already canonical 1, kept non-canonical 2, NULL 1');
    expect(out).toContain('after: XS 1, S 4, M 1, L 1, XL 1');
    expect(out).toContain('kept: "TBD" 1, "Tracking" 1');
    // CONTROL: the canonical S row is never listed as a change.
    expect(out).not.toMatch(/^ {2}"S" -> /m);
  });

  it('--project scopes the plan', async () => {
    const { out } = await cli(['--db', dbPath, '--project', 'other']);
    expect(out).toContain('rows 1, change 1');
  });

  it('a row whose annotation is dropped is in the lossy list; a plain word form is not', async () => {
    const { out } = await cli(['--db', dbPath]);
    const lossy = out.slice(out.indexOf('lossy'));
    expect(lossy).toContain('igris-ai FR-3 "S-Small (< 4h)" -> "S"');
    expect(lossy).toContain('igris-ai FR-4 "XL-Extra Large (5-7d, revised from M)" -> "XL"');
    expect(lossy).not.toContain('FR-1 ');
    expect(lossy).not.toContain('FR-10 ');
  });

  it('--apply without --backup is refused and writes nothing', async () => {
    const before = sha(dbPath);
    const { code, out } = await cli(['--db', dbPath, '--apply']);
    expect(code).toBe(2);
    expect(out).toContain('--apply needs --backup');
    expect(sha(dbPath)).toBe(before);
  });

  it('--apply folds, takes the backup first, leaves updated_at / TBD / Tracking / NULL / ceremony_events alone; a second --apply changes 0', async () => {
    const cer = () => JSON.stringify(read('SELECT * FROM ceremony_events ORDER BY id'));
    const cerBefore = cer();
    const backup = join(dir, 'pre-td495.db');
    const { code, out } = await cli(['--db', dbPath, '--apply', '--backup', backup]);
    expect(code).toBe(0);
    expect(out).toContain('APPLIED: 7 row(s)');
    expect(existsSync(backup)).toBe(true);
    // The backup is read-only on disk (AC6).
    expect((statSync(backup).mode & 0o777).toString(8)).toBe('444');
    // The backup holds the PRE-fold spellings.
    const b = new Database(backup, { readonly: true });
    expect((b.prepare("SELECT effort FROM brief_status WHERE brief_id = 'FR-3'").get() as { effort: string }).effort).toBe('S-Small (< 4h)');
    b.close();

    expect(read('SELECT brief_id, effort FROM brief_status ORDER BY id')).toEqual([
      { brief_id: 'FR-1', effort: 'S' },
      { brief_id: 'FR-2', effort: 'S' },
      { brief_id: 'FR-3', effort: 'S' },
      { brief_id: 'FR-4', effort: 'XL' },
      { brief_id: 'FR-5', effort: 'M' },
      { brief_id: 'FR-6', effort: 'S' },
      { brief_id: 'FR-7', effort: 'TBD' },
      { brief_id: 'FR-8', effort: 'Tracking' },
      { brief_id: 'FR-9', effort: null },
      { brief_id: 'FR-10', effort: 'XS' },
      { brief_id: 'OT-1', effort: 'L' },
    ]);
    expect(read("SELECT DISTINCT updated_at FROM brief_status")).toEqual([{ updated_at: '2026-01-01 00:00:00' }]);
    expect(cer()).toBe(cerBefore);

    const again = await cli(['--db', dbPath, '--apply', '--backup', join(dir, 'second.db')]);
    expect(again.code).toBe(0);
    expect(again.out).toContain('APPLIED: 0 row(s)');
  });

  it('an existing backup path is refused (never overwritten)', async () => {
    const backup = join(dir, 'taken.db');
    await cli(['--db', dbPath, '--apply', '--backup', backup]);
    const { code, out } = await cli(['--db', dbPath, '--apply', '--backup', backup]);
    expect(code).toBe(2);
    expect(out).toContain('already exists');
  });
});
