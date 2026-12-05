#!/usr/bin/env tsx
/**
 * TD-495 — fold existing `brief_status.effort` rows to the bare XS / S / M / L / XL.
 *
 * New writes are folded at the three MCP write doors (`normalizeEffort`); this
 * one-off folds the rows written before that. It IMPORTS `normalizeEffort` — no
 * second copy of the rule.
 *
 * DRY RUN IS THE DEFAULT and is enforced by the CONNECTION: without `--apply`
 * the file is opened `readonly`, so SQLite itself refuses a write. Like
 * `normalize_brief_types.ts`, this never calls `getDb()` (which migrates).
 *
 * `--apply` needs `--backup <new path>`: a `VACUUM INTO` copy is taken from a
 * read-only connection BEFORE the write connection opens and is then made
 * read-only (0444); an existing path is refused, never overwritten. Then one
 * transaction updates ONLY `brief_status.effort`, compare-and-set on the planned
 * old value. `updated_at` (the LWW sync column) is never touched; nor is any
 * other table. So the fold does NOT replicate: run it on EACH brain (local, then
 * the VPS copy), each with its own dry run, backup and operator approval.
 *
 * Rules: a known token folds to its bare form; NULL / '' / whitespace become
 * NULL; anything else (`TBD`, `Tracking`, `n/a`) is kept and listed. A fold that
 * drops an annotation (`S-Small (< 4h)` -> `S`) is listed as LOSSY for the
 * operator — `brief_files.content` still holds the original text.
 *
 * Usage (run from brain-mcp-server/):
 *   npx tsx scripts/td495_normalize_brief_effort.ts --db <path> [--project <slug>]
 *   npx tsx scripts/td495_normalize_brief_effort.ts --db <path> --apply --backup <new path>
 *
 * The tarball prunes `td<N>_` scripts (copy-templates.sh, BR-101): this ships 0 B.
 */

import * as fs from 'node:fs';
import Database from 'better-sqlite3';
import { normalizeEffort, isCanonicalEffort, CANONICAL_EFFORTS } from '../src/tools/brief-normalize.js';

interface Row {
  id: number;
  project: string;
  brief_id: string;
  effort: string | null;
}

export interface EffortChange extends Row {
  to: string | null;
  lossy: boolean;
}

export interface EffortPlan {
  rows: number;
  changes: EffortChange[];
  canonical: number;
  kept: Map<string, number>;
  nulls: number;
  after: Map<string, number>;
}

/**
 * The words each token's own label may carry without losing detail (report-only:
 * this decides what is LISTED as lossy, never what folds).
 */
const LABEL_WORDS: Record<string, string[]> = {
  XS: ['extrasmall', 'trivial', 'tiny'],
  S: ['small'],
  M: ['medium'],
  L: ['large'],
  XL: ['extralarge'],
};

function isLossy(from: string, to: string): boolean {
  const rest = from.trim().slice(to.length).toLowerCase();
  if (/[^a-z\s\-_()]/.test(rest)) return true;
  const word = rest.replace(/[^a-z]/g, '');
  return word !== '' && !LABEL_WORDS[to].includes(word);
}

/** Plan the fold. Pure with respect to the database: SELECT only. */
export function planEffortBackfill(db: Database.Database, project?: string): EffortPlan {
  const rows = db
    .prepare(`SELECT id, project, brief_id, effort FROM brief_status ${project ? 'WHERE project = ?' : ''} ORDER BY project, id`)
    .all(...(project ? [project] : [])) as Row[];
  const plan: EffortPlan = { rows: rows.length, changes: [], canonical: 0, kept: new Map(), nulls: 0, after: new Map() };
  for (const r of rows) {
    const to = normalizeEffort(r.effort);
    if (to !== null && isCanonicalEffort(to)) plan.after.set(to, (plan.after.get(to) ?? 0) + 1);
    if (to !== r.effort) {
      plan.changes.push({ ...r, to, lossy: to !== null && isCanonicalEffort(to) && isLossy(r.effort as string, to) });
    } else if (to === null) {
      plan.nulls += 1;
    } else if (isCanonicalEffort(to)) {
      plan.canonical += 1;
    } else {
      plan.kept.set(to, (plan.kept.get(to) ?? 0) + 1);
    }
  }
  return plan;
}

/** Apply a plan in one transaction; returns the rows actually changed. */
export function applyEffortBackfill(db: Database.Database, plan: EffortPlan): number {
  const stmt = db.prepare('UPDATE brief_status SET effort = ? WHERE id = ? AND effort IS ?');
  return db.transaction(() => plan.changes.reduce((n, c) => n + stmt.run(c.to, c.id, c.effort).changes, 0))();
}

export function renderPlan(plan: EffortPlan, header: string): string {
  const q = (v: string | null) => (v === null ? 'NULL' : JSON.stringify(v));
  const bySpelling = new Map<string, { from: string | null; to: string | null; n: number }>();
  for (const c of plan.changes) {
    const k = `${q(c.effort)}\u0000${q(c.to)}`;
    const e = bySpelling.get(k) ?? { from: c.effort, to: c.to, n: 0 };
    e.n += 1;
    bySpelling.set(k, e);
  }
  const lines = [
    header,
    `rows ${plan.rows}, change ${plan.changes.length}, already canonical ${plan.canonical}, kept non-canonical ${[...plan.kept.values()].reduce((a, b) => a + b, 0)}, NULL ${plan.nulls}`,
    'before -> after  count:',
    ...[...bySpelling.values()].sort((a, b) => b.n - a.n).map((e) => `  ${q(e.from)} -> ${q(e.to)}  ${e.n}`),
    `after: ${CANONICAL_EFFORTS.map((t) => `${t} ${plan.after.get(t) ?? 0}`).join(', ')}`,
    `kept: ${[...plan.kept.entries()].map(([v, n]) => `${q(v)} ${n}`).join(', ') || '(none)'}`,
    `lossy (annotation dropped; brief_files.content keeps it): ${plan.changes.filter((c) => c.lossy).length}`,
    ...plan.changes.filter((c) => c.lossy).map((c) => `  ${c.project} ${c.brief_id} ${q(c.effort)} -> ${q(c.to)}`),
  ];
  return lines.join('\n') + '\n';
}

/** CLI entry. Returns the exit code: 0 ok, 2 usage / refused. */
export function runCli(argv: string[], write: (s: string) => void = (s) => process.stdout.write(s)): number {
  const arg = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const dbPath = arg('--db');
  const project = arg('--project');
  const apply = argv.includes('--apply');
  const backup = arg('--backup');
  if (!dbPath || !fs.existsSync(dbPath)) {
    write('usage: td495_normalize_brief_effort.ts --db <existing path> [--project <slug>] [--apply --backup <new path>]\n');
    return 2;
  }
  if (apply && !backup) {
    write('refused: --apply needs --backup <new path> (a copy is taken before any write)\n');
    return 2;
  }
  if (backup && fs.existsSync(backup)) {
    write(`refused: backup ${backup} already exists (never overwritten)\n`);
    return 2;
  }

  const ro = new Database(dbPath, { readonly: true, fileMustExist: true });
  let plan: EffortPlan;
  try {
    plan = planEffortBackfill(ro, project);
    if (!apply) {
      write(renderPlan(plan, `TD-495 effort backfill — DRY RUN (read-only connection; nothing written)\ndb ${dbPath}  project ${project ?? '(all)'}`));
      return 0;
    }
    ro.prepare('VACUUM INTO ?').run(backup);
    fs.chmodSync(backup as string, 0o444);
  } finally {
    ro.close();
  }

  const rw = new Database(dbPath, { fileMustExist: true });
  try {
    plan = planEffortBackfill(rw, project);
    const n = applyEffortBackfill(rw, plan);
    write(renderPlan(plan, `TD-495 effort backfill — APPLY\ndb ${dbPath}  project ${project ?? '(all)'}  backup ${backup}`));
    write(`APPLIED: ${n} row(s)\n`);
  } finally {
    rw.close();
  }
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith('td495_normalize_brief_effort.ts')) {
  process.exitCode = runCli(process.argv.slice(2));
}
