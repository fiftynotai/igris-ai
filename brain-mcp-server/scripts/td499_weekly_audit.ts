#!/usr/bin/env tsx
/**
 * TD-499 — the weekly review-coverage audit (Phase 0-lite, REPORT §4.9).
 *
 * Three read-only lists over a window: (1) briefs closed without review,
 * (2) closes without a fresh reviewer (`--no-review` and solo), (3) brief-less commits, plus (4) diffstat against the
 * registered size. It never gates anything (Phase 0-full is out of scope).
 *
 * READ-ONLY BY CONNECTION. The brain opens `{readonly: true, fileMustExist: true}`
 * with `query_only = ON`, read back; any other value exits 2. Unlike
 * `openBrainReadonly` there is NO read-write fallback: a brain this cannot open
 * read-only is reported, never opened writable. Git is only read: the script
 * runs `rev-parse`, `log`, `show`, `cat-file` and `config --get-regexp`, which do not
 * otherwise write. The one real write path — a partial clone's `show --numstat`
 * lazily fetching blobs into `.git/objects` — is closed by refusing every partial
 * clone up front; `GIT_NO_LAZY_FETCH=1` stays in each spawn's env as
 * defense-in-depth (a git that ignores it is not trusted), and
 * `GIT_OPTIONAL_LOCKS=0` likewise (none of these commands refreshes the index or
 * takes an optional lock). Every value flag is validated, so no argument reaches
 * git as an option.
 *
 * NOT SHIPPED. The `td<N>_` prefix is pruned from the CLI bundle by BR-101
 * (`cli/scripts/copy-templates.sh`), so this costs 0 B packed. That is also why
 * it may import `EFFORT_FOLD_SQL` / `DONE_FOLD_SQL` across the package boundary
 * from `cli/src/lib/kpi-read.ts` (type-only imports there; tsx and vitest
 * resolve it): the "zero cross-imports" rule is about shipped runtime, and this
 * file never ships. Re-using the fold keeps it from being a fourth reader of the
 * effort token rule (MAINTAINING, the `brief_status.effort` row).
 *
 * Every SQL statement and git command prints verbatim with `--sql`, so
 * `sqlite3 -readonly` reproduces it (AC6; T19 pipes the listing through the
 * sqlite3 shell). Its `.parameter set` lines use the shell's `"'…'"` form,
 * because a bare '2026-11-30' is evaluated as arithmetic (1985) and binds no rows. Definitions, blind spots and the
 * JUDGMENT thresholds are printed in the report header; the decision record is
 * `docs/reference/weekly-audit.md`.
 *
 * Usage (from brain-mcp-server/):
 *   npx tsx scripts/td499_weekly_audit.ts --repo <git dir> [--ref develop]
 *     [--project igris-ai] [--weeks N | --since YYYY-MM-DD --until YYYY-MM-DD]
 *     [--db <path>] [--json]
 *   npx tsx scripts/td499_weekly_audit.ts --sql
 * Exit: 0 after a read; 2 on a usage error (unknown flag, missing or `-`-leading
 * value, `--weeks` outside 1..520), an unreadable, non-SQLite or non-brain DB, a
 * non-git repo, a ref that is not a commit, a shallow clone, or any partial clone
 * (refused up front: the audit never fetches; the supported input is a full clone).
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import Database from 'better-sqlite3';
import { DONE_FOLD_SQL, EFFORT_FOLD_SQL } from '../../cli/src/lib/kpi-read.js';

// ---------------------------------------------------------------------------
// Predicates (each one a named fragment, so the printed SQL reads as the rule)
// ---------------------------------------------------------------------------

/** A1: an event's project — its own column, else its instance's project. NULL = unresolvable. */
function eventProject(a: string): string {
  return `COALESCE(${a}.project, (SELECT i.project_slug FROM instances i WHERE i.id = ${a}.instance_id))`;
}

/** The build anchor's agent set (A2: a DOCUMENTING-phase row is not a build). */
const BUILD_AGENTS = "('forger', 'mender')";
/**
 * A build row: forger or mender outside DOCUMENTING, or the BUILDING mark that `/do` writes
 * when the session itself builds (FR-279: agent orchestrator, start only). The outer
 * parentheses matter: the fragment is joined to other conditions with AND.
 */
function isBuild(a: string): string {
  return `((${a}.agent IN ${BUILD_AGENTS} AND COALESCE(${a}.phase, '') <> 'DOCUMENTING')
             OR (${a}.agent = 'orchestrator' AND ${a}.event_type = 'start' AND ${a}.phase = 'BUILDING'))`;
}

/** AC8: a TD-501 shadow marker on metadata. */
function isShadow(a: string): string {
  return `COALESCE(CASE WHEN json_valid(${a}.metadata) THEN json_extract(${a}.metadata, '$.shadow') IN (1, 'true') END, 0)`;
}

/** The phases a counted review may carry. */
const REVIEW_PHASES = "('TESTING', 'REVIEWING')";

/** A reviewer `stop` of the allowlisted agents (before the phase/shadow filter). */
function isReviewerStop(a: string): string {
  return `${a}.agent IN ('warden', 'sentinel') AND ${a}.event_type = 'stop'`;
}

/** The phase and shadow filter on a reviewer stop. */
function passesReviewFilter(a: string): string {
  return `COALESCE(${a}.phase, '') IN ${REVIEW_PHASES} AND NOT ${isShadow(a)}`;
}

/** The text from the first `## agent log` heading on, lowercased; '' without one. */
function agentLogTail(c: string): string {
  // Only a heading line counts: a brief that quotes "## Agent Log" in its text has no record there.
  const text = `replace(char(10) || lower(${c}), char(10) || '### agent log', char(10) || '## agent log')`;
  const at = `instr(${text}, char(10) || '## agent log')`;
  return `CASE WHEN ${at} > 0 THEN substr(${text}, ${at}) ELSE '' END`;
}

const ANY_RECORD = "'| independence:'";
const NO_REVIEW_RECORD = "'| independence: none (operator accepted)'";
const SOLO_RECORD = "'| independence: operator'";

// ---------------------------------------------------------------------------
// The statements. Bind :project, :since, :until ('YYYY-MM-DD', until exclusive);
// brief_sizes binds :project and :ids (a JSON array of brief ids).
// ---------------------------------------------------------------------------

export const AUDIT_SQL = {
  unreviewed_closes: `
WITH done AS (
  SELECT brief_id, updated_at AS done_at, effort AS raw_effort, ${EFFORT_FOLD_SQL} AS size
    FROM brief_status
   WHERE ${DONE_FOLD_SQL} AND project = :project AND updated_at >= :since AND updated_at < :until),
anchored AS (
  SELECT d.*,
         (SELECT MAX(b.created_at) FROM agent_events b
           WHERE b.brief_id = d.brief_id AND ${isBuild('b')} AND ${eventProject('b')} = :project) AS last_build_at
    FROM done d),
assessed AS (
  SELECT a.*,
         (SELECT MAX(e.created_at) FROM agent_events e
           WHERE e.brief_id = a.brief_id AND ${isReviewerStop('e')} AND ${passesReviewFilter('e')}
             AND ${eventProject('e')} = :project
             AND e.created_at > COALESCE(a.last_build_at, '')) AS last_review_at,
         (SELECT COUNT(*) FROM agent_events e
           WHERE e.brief_id = a.brief_id AND ${isReviewerStop('e')} AND ${passesReviewFilter('e')}
             AND ${eventProject('e')} IS NULL
             AND e.created_at > COALESCE(a.last_build_at, '')) AS unattributed_reviews,
         (SELECT ${agentLogTail('bf.content')} FROM brief_files bf
           WHERE bf.project = :project AND bf.brief_id = a.brief_id) AS log_tail
    FROM anchored a)
SELECT brief_id, done_at, size, raw_effort, last_build_at, unattributed_reviews,
       CASE WHEN unattributed_reviews > 0 THEN 'unattributed-review' ELSE '' END AS note
  FROM assessed
 WHERE last_review_at IS NULL AND instr(COALESCE(log_tail, ''), ${ANY_RECORD}) = 0
 ORDER BY done_at, brief_id`,

  no_review: `
WITH recorded AS (
  SELECT bs.brief_id, bs.updated_at, ${agentLogTail('bf.content')} AS log_tail
    FROM brief_status bs
    JOIN brief_files bf ON bf.project = bs.project AND bf.brief_id = bs.brief_id
   WHERE bs.project = :project AND bs.updated_at >= :since AND bs.updated_at < :until)
SELECT brief_id, updated_at,
       CASE WHEN instr(log_tail, ${NO_REVIEW_RECORD}) > 0 THEN 'no-review'
            WHEN instr(log_tail, ${SOLO_RECORD}) > 0 THEN 'solo' ELSE 'other' END AS kind
  FROM recorded
 WHERE instr(log_tail, ${ANY_RECORD}) > 0
 ORDER BY updated_at, brief_id`,

  brief_sizes: `
SELECT brief_id, effort AS raw, ${EFFORT_FOLD_SQL} AS size
  FROM brief_status
 WHERE project = :project AND brief_id IN (SELECT value FROM json_each(:ids))`,

  diagnostics: `
SELECT
  (SELECT COUNT(*) FROM agent_events e
    WHERE ${isReviewerStop('e')} AND NOT (${passesReviewFilter('e')})
      AND ${eventProject('e')} = :project
      AND e.created_at >= :since AND e.created_at < :until) AS reviewer_stops_excluded_by_filter,
  (SELECT COUNT(*) FROM agent_events e
    WHERE ${isReviewerStop('e')} AND ${eventProject('e')} IS NULL
      AND e.created_at >= :since AND e.created_at < :until) AS reviewer_stops_unresolvable_project`,
} as const;

/** The git reads, verbatim with placeholders. All run with `GIT_NO_LAZY_FETCH=1` and `GIT_OPTIONAL_LOCKS=0`. */
export const GIT_COMMANDS = {
  G0: 'git -C <repo> rev-parse --git-dir',
  G1: 'git -C <repo> log <ref> --no-merges -z --format=%H%x00%cI%x00%s%x00%B --',
  G2: 'git -C <repo> show --raw --numstat --no-renames --diff-algorithm=myers -z --format= <sha>',
  G3: 'git -C <repo> log <ref> -z --format=%H%x00%cI%x00%B -E -i --grep=<ID> --',
  G4: 'git -C <repo> rev-parse --verify --quiet <ref>^{commit}',
  G5: 'git -C <repo> rev-parse --is-shallow-repository',
  G6: 'git -C <repo> config --get-regexp ^(remote\\..*\\.promisor|extensions\\.partialclone)$',
  G7: 'git -C <repo> cat-file blob <sha>^:.igris-chores',
} as const;

// ---------------------------------------------------------------------------
// Classifiers (JUDGMENT — printed in the header and with --sql)
// ---------------------------------------------------------------------------

/** Lockfile basenames excluded from line counts (AC3, AC4). */
export const LOCKFILES: readonly string[] = [
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb',
  'Cargo.lock', 'Gemfile.lock', 'poetry.lock', 'uv.lock', 'composer.lock', 'pubspec.lock', 'Podfile.lock', 'go.sum',
];
const TEST_SEGMENTS = ['__tests__', 'test', 'tests', 'fixtures', 'spec'];
const TEST_BASENAME = /\.(test|spec)\.|\.bats$/;
const DOC_BASENAME = /^(CHANGELOG|README|LICENSE)|^(MAINTAINING|CONTRIBUTING)\.md$/;

/**
 * Row 26's chore cap: a brief-less commit over this many lines is marked. The commit-msg
 * hook refuses a declared chore over the same number (`chore_cap`); T24 compares the two.
 */
export const CHORE_CAP = 10;
/** Upper bound of each size band in changed source lines (XL unbounded). */
export const BAND_UPPER: Record<string, number> = { XS: 30, S: 150, M: 500, L: 1500, XL: Infinity };
/** OVER when lines exceed this multiple of the band's upper bound. */
const OVER_FACTOR = 2;
/** UNDER when an L or XL brief changes at most this many lines. */
const UNDER_MAX = 30;

/**
 * Class of a changed path: `lock` (excluded everywhere), `test` and `doc`
 * (excluded from AC4), else `source`. Other `.md` files are source — prompts
 * are the product here.
 */
export function classifyPath(path: string): 'lock' | 'test' | 'doc' | 'source' {
  const parts = path.split('/');
  const base = parts[parts.length - 1];
  if (LOCKFILES.includes(base)) return 'lock';
  if (parts.slice(0, -1).some((p) => TEST_SEGMENTS.includes(p)) || TEST_BASENAME.test(base)) return 'test';
  if (parts[0] === 'docs' || DOC_BASENAME.test(base)) return 'doc';
  return 'source';
}

/** AC4 flag for `lines` source lines against a folded size (JUDGMENT thresholds). */
export function sizeFlag(lines: number, size: string): DiffFlag {
  const upper = BAND_UPPER[size];
  if (upper === undefined) return 'NOSIZE';
  if (lines > OVER_FACTOR * upper) return 'OVER';
  if ((size === 'L' || size === 'XL') && lines <= UNDER_MAX) return 'UNDER';
  return 'ok';
}

// ---------------------------------------------------------------------------
// The closing-footer grammar: a TS port of core/git-hooks/commit-msg's two
// stages (comment lines stripped; stage 1 case-insensitive whole word; stage 2
// case-sensitive whole word). `grep -w` is emulated with lookarounds, per line.
// ---------------------------------------------------------------------------

const W_BEFORE = '(?<![A-Za-z0-9_])';
const W_AFTER = '(?![A-Za-z0-9_])';
const ID = '[A-Z]{2,3}-[0-9]+[a-z]?';
const SP = '[ \\t\\v\\f\\r]';
const STAGE1 = new RegExp(`${W_BEFORE}(clos(e|es|ed)|fix(es|ed))${SP}*:?${SP}*#?${ID}(${SP}*,${SP}*#?${ID})*${W_AFTER}`, 'gi');
const STAGE2 = new RegExp(`${W_BEFORE}${ID}${W_AFTER}`, 'g');

/** The brief ids a commit message closes, sorted and unique (`sort -u` order). */
export function parseClosingIds(message: string): string[] {
  const ids = new Set<string>();
  for (const line of message.split('\n')) {
    if (/^[ \t]*#/.test(line)) continue;
    for (const m of line.matchAll(STAGE1)) for (const id of m[0].matchAll(STAGE2)) ids.add(id[0]);
  }
  return [...ids].sort();
}

/**
 * The kind a commit message declares with a `Chore: <kind>` line (FR-280), `(no kind)` for an
 * empty value, or '' when it declares none. The same rule as `chore_declared` in the commit-msg
 * hook: the last paragraph's last such line, at column 0, when that is not the subject's
 * paragraph. T23 and the hook's suite share test/fixtures/chore-markers.tsv.
 */
export function parseChore(message: string): string {
  const all = message.split('\n');
  const cut = all.findIndex((l) => /^# -+ >8 -+$/.test(l));
  const text = (cut < 0 ? all : all.slice(0, cut)).filter((l) => !l.startsWith('#'));
  const paragraphs: string[][] = [];
  let open = false;
  for (const line of text) {
    if (/^[ \t\r]*$/.test(line)) {
      open = false;
      continue;
    }
    if (!open) paragraphs.push([]);
    open = true;
    paragraphs[paragraphs.length - 1].push(line);
  }
  if (paragraphs.length < 2) return '';
  const marker = paragraphs[paragraphs.length - 1].filter((l) => l.startsWith('Chore:')).pop();
  return marker === undefined ? '' : marker.slice('Chore:'.length).trim() || '(no kind)';
}

/**
 * The `lock` patterns of the `.igris-chores` in the commit before `sha`, or null when that commit
 * has none: the line `Chore:` is plain text there, for the commit-msg hook too. The matching is
 * the hook's `chore_match`: a star stands for any characters except `/`.
 */
function choreLocks(repo: string, sha: string): RegExp[] | null {
  let list: string;
  try {
    list = gitRead(repo, ['cat-file', 'blob', `${sha}^:.igris-chores`]);
  } catch {
    return null;
  }
  return [...list.matchAll(/^[ \t]*lock[ \t]+([\w./@+*-]+)[ \t]*$/gm)]
    .map((m) => new RegExp(`^${m[1].replace(/[.+]/g, '\\$&').replace(/\*/g, '[^/]*')}$`));
}

/** Brief ids mentioned anywhere in a message (stage 2 only): the §3 `refs` hint. */
function mentionedIds(message: string): string[] {
  return [...new Set([...message.matchAll(STAGE2)].map((m) => m[0]))].sort();
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** What one run reads. `since`/`until` are 'YYYY-MM-DD' UTC, `until` exclusive. */
export interface AuditOptions {
  project: string;
  since: string;
  until: string;
  repo: string;
  ref: string;
  generatedAt?: string;
}
/** §1: a Done brief with no counted review after its last build and no record. */
export interface UnreviewedRow {
  brief_id: string;
  done_at: string;
  size: string;
  raw_effort: string | null;
  last_build_at: string | null;
  note: string;
  closing_sha: string;
}
/** §2: a brief with an `independence:` record. `other` is a record in neither known wording. */
export interface NoReviewRow {
  brief_id: string;
  updated_at: string;
  kind: 'no-review' | 'solo' | 'other';
  closing_sha: string;
}
/** §3: a non-merge commit with no closing footer. */
export interface ChoreRow {
  sha: string;
  date: string;
  subject: string;
  lines: number;
  lock: number;
  bin: number;
  mark: string;
  refs: string[];
  /** The declared kind (FR-280), '' for a commit that is not a declared chore. */
  chore: string;
  /** A declared chore that modified a file on a `lock` line of its project's list. */
  lockfile: boolean;
  /** Every changed path of a declared chore, lockfiles included; empty for the others. */
  paths: string[];
}
export type DiffFlag = 'OVER' | 'UNDER' | 'NOSIZE' | 'ok';
/** §4: a closing commit's source lines against the registered size. */
export interface DiffstatRow {
  sha: string;
  date: string;
  ids: string[];
  lines: number;
  size: string;
  raw: string;
  flag: DiffFlag;
}
export interface AuditDiagnostics {
  reviewer_stops_excluded_by_filter: number;
  reviewer_stops_unresolvable_project: number;
  unattributed_on_listed: number;
}
/** The whole report (`--json` emits exactly this). */
export interface Audit {
  project: string;
  since: string;
  until: string;
  repo: string;
  ref: string;
  head_sha: string;
  query_only: number;
  generated_at: string;
  unreviewed: UnreviewedRow[];
  no_review: NoReviewRow[];
  chores: ChoreRow[];
  diffstat: DiffstatRow[];
  diagnostics: AuditDiagnostics;
}

// ---------------------------------------------------------------------------
// Opening, window, git
// ---------------------------------------------------------------------------

/** The brain path: explicit, else `$IGRIS_BRAIN_DIR/memory/knowledge.db`, else `~/.igris/memory/knowledge.db`. */
export function resolveDbPath(explicit?: string): string {
  if (explicit) return explicit;
  const env = process.env.IGRIS_BRAIN_DIR;
  return env ? join(resolve(env), 'memory', 'knowledge.db') : join(homedir(), '.igris', 'memory', 'knowledge.db');
}

/** A readable SQLite file that lacks a table or column the audit reads. */
export class NotABrainError extends Error {}

/** Open the brain read-only, arm and read back `query_only`, and probe the schema. */
export function openAuditDb(path: string): Database.Database {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  db.pragma('query_only = ON');
  if (db.pragma('query_only', { simple: true }) !== 1) {
    db.close();
    throw new Error('query_only could not be armed');
  }
  // A non-SQLite file opens and arms query_only; only the first read reveals
  // SQLITE_NOTADB. Probe here so runCli reports it as an unreadable brain (exit 2).
  try {
    db.prepare('SELECT count(*) FROM sqlite_master').get();
  } catch (e) {
    db.close();
    throw e;
  }
  // A valid SQLite file without the brain schema (a 0-byte file, another app's DB):
  // preparing every statement checks exactly the tables and columns the audit reads.
  try {
    for (const sql of Object.values(AUDIT_SQL)) db.prepare(sql);
  } catch (e) {
    db.close();
    throw new NotABrainError((e as Error).message);
  }
  return db;
}

const DAY_MS = 86_400_000;
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
const arg = (argv: string[], k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** `--weeks N` (default 1): complete UTC Monday weeks ending at the current Monday; `--since`/`--until` override. */
export function resolveWindow(argv: string[], now: Date): { since: string; until: string } {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const monday = midnight - ((now.getUTCDay() + 6) % 7) * DAY_MS;
  const weeks = Number(arg(argv, '--weeks') ?? '1');
  const until = arg(argv, '--until') ?? ymd(monday);
  const since = arg(argv, '--since') ?? ymd(Date.parse(`${until}T00:00:00Z`) - 7 * weeks * DAY_MS);
  return { since, until };
}

/** Measured: a git read on the igris-ai repo takes < 1 s; 30 s is a hang bound. */
const GIT_TIMEOUT_MS = 30_000;

function gitRead(repo: string, args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf-8',
    // maxBuffer 256 MiB: the whole-history G1 on igris-ai is about 1 MB today, just
    // under the 1 MiB default (T18 pins a read over 1 MiB). GIT_TIMEOUT_MS is a hang
    // bound, deliberately untested: a test would need a hang of at least 30 s.
    maxBuffer: 256 * 1024 * 1024,
    timeout: GIT_TIMEOUT_MS,
    // GIT_NO_LAZY_FETCH: no partial-clone blob fetch into .git/objects (the one real
    // write path); GIT_OPTIONAL_LOCKS: defense-in-depth, these reads take no optional lock.
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

interface Commit {
  sha: string;
  date: string;
  subject: string;
  body: string;
}

/**
 * Parse `log -z --format=%H%x00%cI%x00[%s%x00]%B`: NUL-separated fields, NUL
 * between commits. A commit message cannot hold a NUL (git refuses one, and %B
 * truncates a crafted one), so the fields stay aligned even when a body carries
 * the git-legal \x1e or \x1f that a delimiter-based split would break on.
 */
function parseLog(out: string, withSubject: boolean): Commit[] {
  const n = withSubject ? 4 : 3;
  const f = out.split('\0');
  if (f[f.length - 1] === '') f.pop();
  const commits: Commit[] = [];
  for (let i = 0; i + n <= f.length; i += n) {
    commits.push(withSubject
      ? { sha: f[i], date: f[i + 1], subject: f[i + 2], body: f[i + 3] }
      : { sha: f[i], date: f[i + 1], subject: '', body: f[i + 2] });
  }
  return commits;
}

interface Numstat {
  source: number;
  nonLock: number;
  lock: number;
  bin: number;
  paths: string[];
  lockfile: boolean;
}

/** `locks` (a declared chore only) replaces LOCKFILES, and then only a modified file is a lockfile. */
function numstat(repo: string, sha: string, locks: RegExp[] | null): Numstat {
  const n: Numstat = { source: 0, nonLock: 0, lock: 0, bin: 0, paths: [], lockfile: false };
  const modified = new Set<string>();
  // -z: NUL-terminated records with RAW paths. Without it git quotes a non-ASCII
  // or tab-containing path ("docs/caf\303\251.md"), and the classifier misreads it.
  // --raw comes first: `:<modes> <ids> <status>` and the path, as two records.
  // --diff-algorithm: `show` follows the user's diff.algorithm, the hook's diff-index does not.
  const records = gitRead(repo, ['show', '--raw', '--numstat', '--no-renames', '--diff-algorithm=myers', '-z', '--format=', sha]).split('\0');
  for (let i = 0; i < records.length; i++) {
    if (records[i].startsWith(':')) {
      if (records[i].endsWith(' M')) modified.add(records[i + 1]);
      i += 1;
      continue;
    }
    const f = records[i].split('\t');
    if (f.length < 3) continue;
    const path = f.slice(2).join('\t');
    n.paths.push(path);
    const cls = classifyPath(path);
    const isLock = locks ? modified.has(path) && locks.some((r) => r.test(path)) : cls === 'lock';
    if (locks && isLock) n.lockfile = true;
    if (f[0] === '-') {
      n.bin += 1;
      continue;
    }
    const lines = Number(f[0]) + Number(f[1]);
    if (isLock) n.lock += lines;
    else n.nonLock += lines;
    if (cls === 'source') n.source += lines;
  }
  return n;
}

/** The most recent commit on `ref` whose footer closes `id`, else `(none on <ref>)`. */
function closingSha(repo: string, ref: string, id: string): string {
  if (!new RegExp(`^${ID}$`).test(id)) return '(not a brief id)';
  const hit = parseLog(gitRead(repo, ['log', ref, '-z', '--format=%H%x00%cI%x00%B', '-E', '-i', `--grep=${id}`, '--']), false)
    .find((c) => parseClosingIds(c.body).includes(id));
  return hit ? hit.sha : `(none on ${ref})`;
}

// ---------------------------------------------------------------------------
// The audit
// ---------------------------------------------------------------------------

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL'];

/** Run every read. SELECTs only on `db`; git is only read. */
export function buildAudit(db: Database.Database, opts: AuditOptions): Audit {
  const { project, since, until, repo, ref } = opts;
  const bind = { project, since, until };
  const unreviewedRaw = db.prepare(AUDIT_SQL.unreviewed_closes).all(bind) as (Omit<UnreviewedRow, 'closing_sha'> & { unattributed_reviews: number })[];
  const noReviewRaw = db.prepare(AUDIT_SQL.no_review).all(bind) as Omit<NoReviewRow, 'closing_sha'>[];
  const diag = db.prepare(AUDIT_SQL.diagnostics).get(bind) as Omit<AuditDiagnostics, 'unattributed_on_listed'>;

  const lo = Date.parse(`${since}T00:00:00Z`);
  const hi = Date.parse(`${until}T00:00:00Z`);
  const commits = parseLog(
    // The trailing `--` makes <ref> a revision even when a tracked path has the
    // same name (a branch `docs` beside `docs/`); without it git refuses it as
    // ambiguous. It goes LAST: every option must come before it.
    gitRead(repo, ['log', ref, '--no-merges', '-z', '--format=%H%x00%cI%x00%s%x00%B', '--']),
    true,
  ).filter((c) => {
    // The window is filtered HERE only, on the committer date: git's --since stops
    // the walk at the first older-dated commit (a rebase, --committer-date or clock
    // skew), dropping every in-window commit behind it. git returns the whole history.
    const t = Date.parse(c.date);
    return t >= lo && t < hi;
  });

  const chores: ChoreRow[] = [];
  const closing: { c: Commit; ids: string[]; n: Numstat }[] = [];
  for (const c of commits) {
    const ids = parseClosingIds(c.body);
    if (ids.length > 0) {
      closing.push({ c, ids, n: numstat(repo, c.sha, null) });
      continue;
    }
    const kind = parseChore(c.body);
    const locks = kind === '' ? null : choreLocks(repo, c.sha);
    const n = numstat(repo, c.sha, locks);
    const chore = locks ? kind : '';
    chores.push({
      sha: c.sha, date: c.date, subject: c.subject, lines: n.nonLock, lock: n.lock, bin: n.bin,
      mark: n.nonLock > CHORE_CAP ? `OVER(>${CHORE_CAP})` : '', refs: mentionedIds(c.body),
      chore, lockfile: n.lockfile, paths: chore === '' ? [] : n.paths,
    });
  }

  const allIds = [...new Set(closing.flatMap((x) => x.ids))];
  const sizes = new Map(
    (db.prepare(AUDIT_SQL.brief_sizes).all({ project, ids: JSON.stringify(allIds) }) as { brief_id: string; raw: string | null; size: string }[])
      .map((r) => [r.brief_id, r]),
  );
  const diffstat: DiffstatRow[] = closing.map(({ c, ids, n }) => {
    const known = ids.map((id) => sizes.get(id));
    // A commit closing several ids is judged on its total against the LARGEST registered size (JUDGMENT).
    const canonical = known.map((k) => k?.size ?? '(none)').filter((s) => SIZE_ORDER.includes(s));
    const size = canonical.length > 0
      ? canonical.sort((a, b) => SIZE_ORDER.indexOf(b) - SIZE_ORDER.indexOf(a))[0]
      : (known[0]?.size ?? '(none)');
    const raw = known.map((k) => (k ? (k.raw ?? '(null)') : '(not registered)')).join(', ');
    return { sha: c.sha, date: c.date, ids, lines: n.source, size, raw, flag: sizeFlag(n.source, size) };
  });

  const unreviewed = unreviewedRaw.map(({ unattributed_reviews: _u, ...r }) => ({ ...r, closing_sha: closingSha(repo, ref, r.brief_id) }));
  return {
    project, since, until, repo, ref,
    head_sha: gitRead(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim(),
    query_only: Number(db.pragma('query_only', { simple: true })),
    generated_at: opts.generatedAt ?? new Date().toISOString(),
    unreviewed,
    no_review: noReviewRaw.map((r) => ({ ...r, closing_sha: closingSha(repo, ref, r.brief_id) })),
    chores,
    diffstat,
    diagnostics: { ...diag, unattributed_on_listed: unreviewedRaw.reduce((s, r) => s + r.unattributed_reviews, 0) },
  };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** The definitions, blind spots and JUDGMENT thresholds — printed in every report and in `--sql`. */
export const DEFINITIONS: readonly string[] = [
  'Last diff change = MAX(created_at) of any agent_events row with agent forger or mender for the brief, excluding phase DOCUMENTING, or of a start row with agent orchestrator and phase BUILDING (/do writes one when a build or a fix begins). No build row: any counted review qualifies.',
  'Counted review = agent warden or sentinel, event_type stop, phase TESTING or REVIEWING, no metadata.shadow (AC8: a TD-501 shadow record carries agent shadow-sentinel, phase SHADOW or metadata.shadow and is never counted). A FAIL or REJECT result on a stop still counts (AC1 is literal).',
  'Event project = COALESCE(agent_events.project, instances.project_slug via instance_id). A reviewer stop whose project resolves to NULL is not counted; a listed brief with one after its anchor is noted unattributed-review.',
  'Record = a "| independence:" cell under the first "## agent log" heading (lowercased). Section 2 lists every brief with one: kind no-review is "| independence: none (operator accepted)", kind solo is "| independence: operator", and other is any other wording.',
  'Closing commit = a footer matched by the commit-msg grammar (closes|fixes #ID). Done date = brief_status.updated_at of a Done row; a post-Done edit moves it. The window filters on committer date in the script; git returns the ref\'s whole history (--since would stop at the first older-dated commit).',
  'Blind spot: edits that emit no build row are invisible — a /do build or fix whose BUILDING mark was not written, APPROVE-WITH-EDITS record edits, document-agent and DOCUMENTING-phase forger edits, COMMITTING-phase CHANGELOG/MAINTAINING edits, and hand edits between the last review and the commit. Brain event times are not compared with git commit times. A merge commit\'s closing footer gets no §4 row (non-merge commits only); its brief\'s closing sha may be the merge, and the merged work commits appear in §3.',
  `JUDGMENT (section 3): lines = added + deleted excluding lockfiles (${LOCKFILES.join(', ')}); binary entries count 0; a rename counts as a full delete plus a full add (--no-renames); paths are read unquoted (-z); over ${CHORE_CAP} lines is marked OVER(>${CHORE_CAP}). The list holds every brief-less commit; chore shows the kind of a declared chore (FR-280) and is empty for the others, and paths is filled for declared chores only. A declared chore has a Chore: line and an .igris-chores in the commit before it; there the lockfiles are the modified files on that list's lock lines, not the names above. The commit-msg hook refuses a chore over the limit, so OVER on a declared chore means that the hook did not run or measured the change from another commit.`,
  'JUDGMENT (section 4): source lines exclude tests (__tests__/ test/ tests/ fixtures/ spec/ segments, *.test.*, *.spec.*, *.bats), docs (docs/**, CHANGELOG*, README*, LICENSE*, MAINTAINING.md, CONTRIBUTING.md) and lockfiles; other .md counts. Bands XS 30, S 150, M 500, L 1500, XL unbounded. OVER > 2x the band; UNDER = L or XL with <= 30 lines; NOSIZE = no canonical size. A commit closing several ids is judged on its total against the largest registered size. A rename counts as a full delete plus a full add (--no-renames); paths are read unquoted (-z).',
];

const cell = (s: string | null | undefined) => (s ?? '').replace(/\|/g, '\\|');
const short = (s: string) => (/^[0-9a-f]{40}$/.test(s) ? s.slice(0, 10) : s);

function table(head: string[], rows: string[][]): string[] {
  if (rows.length === 0) return ['(none)'];
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)];
}

/** A line per declared chore that modified a lockfile: the hook cannot see CI, and neither can this. */
function lockfileNotes(a: Audit): string[] {
  const notes = a.chores
    .filter((c) => c.lockfile)
    .map((c) => `- ${short(c.sha)} changed a lockfile. CI is not checked here; look for a green run on ${a.ref} at or after it: gh run list --branch ${a.ref}`);
  return notes.length > 0 ? ['', ...notes] : [];
}

/** The weekly report as markdown. */
export function renderAuditMarkdown(a: Audit): string {
  return [
    `# TD-499 weekly audit — ${a.project}`,
    '',
    `- Window: ${a.since} .. ${a.until} (UTC, until exclusive)`,
    `- Repo: ${a.repo} ref ${a.ref} HEAD ${a.head_sha}`,
    `- Brain: read-only, query_only=${a.query_only}`,
    `- Generated: ${a.generated_at}`,
    '',
    ...DEFINITIONS.map((d) => `- ${d}`),
    '',
    `## 1. Unreviewed closes (${a.unreviewed.length})`,
    ...table(['brief', 'done_at', 'effort', 'last_build_at', 'closing sha', 'note'],
      a.unreviewed.map((r) => [r.brief_id, r.done_at, `${r.size} (${r.raw_effort ?? 'null'})`, r.last_build_at ?? '(no build row)', short(r.closing_sha), r.note])),
    '',
    `## 2. Closes without a fresh reviewer (${a.no_review.length})`,
    ...table(['brief', 'kind', 'updated_at', 'closing sha'], a.no_review.map((r) => [r.brief_id, r.kind, r.updated_at, short(r.closing_sha)])),
    '',
    `## 3. Brief-less commits (${a.chores.length})`,
    ...table(['sha', 'date', 'subject', 'lines', 'lock', 'bin', 'cap', 'refs', 'chore', 'paths'],
      a.chores.map((c) => [short(c.sha), c.date, c.subject, String(c.lines), String(c.lock), String(c.bin), c.mark, c.refs.join(' '), c.chore, c.paths.join(', ')])),
    ...lockfileNotes(a),
    '',
    `## 4. Diffstat vs registered size (${a.diffstat.length})`,
    ...table(['sha', 'ids', 'lines', 'size', 'raw effort', 'flag'],
      a.diffstat.map((d) => [short(d.sha), d.ids.length > 1 ? `${d.ids.join(' ')} shared(${d.ids.length})` : d.ids[0], String(d.lines), d.size, d.raw, d.flag])),
    '',
    '## Diagnostics',
    `- reviewer stops excluded by the phase or shadow filter in window: ${a.diagnostics.reviewer_stops_excluded_by_filter}`,
    `- reviewer stops with unresolvable project in window: ${a.diagnostics.reviewer_stops_unresolvable_project}`,
    `- reviewer stops with unresolvable project whose brief_id matches a listed brief: ${a.diagnostics.unattributed_on_listed}`,
    '',
  ].join('\n');
}

/** The `--sql` listing: bindings, every statement verbatim, the git commands, the rules. */
/**
 * One sqlite3-shell `.parameter set` line that binds `value` as TEXT. Two layers:
 * an SQL string literal ('' for '), then a shell double-quoted argument (\\ and \").
 * A bare '...' is NOT safe: the shell strips the quotes and evaluates the rest as
 * an SQL expression, so '2026-11-30' binds the integer 1985 (sqlite3 3.51.0).
 */
export function sqliteParamSet(name: string, value: string): string {
  if (/[\r\n]/.test(value)) throw new Error('a .parameter value cannot span lines');
  const literal = `'${value.replace(/'/g, "''")}'`;
  return `.parameter set :${name} "${literal.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function auditSqlListing(): string {
  const head = [
    '-- td499_weekly_audit.ts --sql (TD-499): every statement verbatim. Reproduce with:',
    '--   sqlite3 -readonly ~/.igris/memory/knowledge.db',
    '-- Edit only the text inside the inner single quotes. The value stays TEXT only in',
    '-- this "\'...\'" form: the sqlite3 shell strips a bare \'2026-11-30\' and evaluates',
    '-- 2026-11-30 as arithmetic (1985). Inside the value write \'\' for \' and \\" for ".',
    sqliteParamSet('project', 'igris-ai'),
    sqliteParamSet('since', '2026-11-30'),
    sqliteParamSet('until', '2026-12-07'),
    sqliteParamSet('ids', '["TD-499"]'),
    '',
  ];
  const sql = (Object.keys(AUDIT_SQL) as (keyof typeof AUDIT_SQL)[]).map((k) => `-- AUDIT_SQL.${k}\n${AUDIT_SQL[k].trim()};\n`);
  const git = ['-- git reads (env GIT_NO_LAZY_FETCH=1 GIT_OPTIONAL_LOCKS=0):', ...Object.entries(GIT_COMMANDS).map(([k, v]) => `-- ${k}: ${v}`), ''];
  const rules = ['-- Definitions and JUDGMENT thresholds:', ...DEFINITIONS.map((d) => `-- ${d}`), ''];
  return head.concat(sql, git, rules).join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const USAGE = 'usage: td499_weekly_audit.ts --repo <git dir> [--ref develop] [--project igris-ai] [--weeks N | --since YYYY-MM-DD --until YYYY-MM-DD] [--db <path>] [--json] | --sql\n';
const VALUE_FLAGS = ['--repo', '--ref', '--project', '--weeks', '--since', '--until', '--db'];
const BOOL_FLAGS = ['--json', '--sql'];
const MAX_WEEKS = 520;

/**
 * Strict argv: only known flags; every value flag takes a value that is neither
 * empty nor `-`-leading (a `--ref --output=<file>` would otherwise reach git as an
 * OPTION and make `git log` write a file); `--weeks` is an integer 1..520.
 */
function argvOk(argv: string[]): boolean {
  for (let i = 0; i < argv.length; i++) {
    if (BOOL_FLAGS.includes(argv[i])) continue;
    if (!VALUE_FLAGS.includes(argv[i])) return false;
    const v = argv[i + 1];
    if (!v || v.startsWith('-')) return false;
    i++;
  }
  const w = arg(argv, '--weeks');
  return w === undefined || (/^[0-9]+$/.test(w) && Number(w) >= 1 && Number(w) <= MAX_WEEKS);
}

/** CLI entry. Returns the exit code: 0 after a read, 2 on any refusal (see the header's Exit line). */
export function runCli(argv: string[], write: (s: string) => void = (s) => process.stdout.write(s)): number {
  if (!argvOk(argv)) {
    write(USAGE);
    return 2;
  }
  if (argv.includes('--sql')) {
    write(auditSqlListing());
    return 0;
  }
  const { since, until } = resolveWindow(argv, new Date());
  const valid = (d: string) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return DATE_RE.test(d) && !Number.isNaN(t) && ymd(t) === d;
  };
  const repo = arg(argv, '--repo');
  if (!repo || !valid(since) || !valid(until) || since >= until) {
    write(USAGE);
    return 2;
  }
  try {
    if (gitRead(repo, ['rev-parse', '--git-dir']).trim() === '') throw new Error('not a git repo');
  } catch {
    write(`refused: ${repo} is not a git repository\n`);
    return 2;
  }
  const ref = arg(argv, '--ref') ?? 'develop';
  try {
    gitRead(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    write(`refused: --ref ${ref} does not resolve to a commit in ${repo}\n`);
    return 2;
  }
  if (gitRead(repo, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    write(`refused: ${repo} is a shallow clone; the boundary commit's diffstat would count every file as added. Run git fetch --unshallow first.\n`);
    return 2;
  }
  // Refused UP FRONT, whatever the git version: GIT_NO_LAZY_FETCH stays in the env as
  // defense-in-depth, but a git that ignores it would fetch into .git/objects.
  let partial = false;
  try {
    partial = gitRead(repo, ['config', '--get-regexp', '^(remote\\..*\\.promisor|extensions\\.partialclone)$']).trim() !== '';
  } catch {
    partial = false; // git config exits 1 when no key matches
  }
  if (partial) {
    write(`refused: ${repo} is a partial clone; the audit never fetches and does not trust git to honour GIT_NO_LAZY_FETCH. Run it on a full clone.\n`);
    return 2;
  }
  const dbPath = resolveDbPath(arg(argv, '--db'));
  if (!existsSync(dbPath)) {
    write(`refused: no brain at ${dbPath}\n`);
    return 2;
  }
  let db: Database.Database;
  try {
    db = openAuditDb(dbPath);
  } catch (e) {
    write(e instanceof NotABrainError
      ? `refused: ${dbPath} is not an igris brain (${e.message})\n`
      : `refused: ${dbPath} could not be opened read-only (${(e as Error).message})\n`);
    return 2;
  }
  try {
    const audit = buildAudit(db, { project: arg(argv, '--project') ?? 'igris-ai', since, until, repo, ref });
    write(argv.includes('--json') ? JSON.stringify(audit, null, 2) + '\n' : renderAuditMarkdown(audit));
    return 0;
  } finally {
    db.close();
  }
}

if (process.argv[1] && basename(process.argv[1]) === 'td499_weekly_audit.ts') {
  process.exitCode = runCli(process.argv.slice(2));
}
