/**
 * TD-499 — `scripts/td499_weekly_audit.ts`, the weekly review-coverage audit.
 *
 * One fixture brain (a scratch FILE under a fresh mkdtemp dir; HOME and
 * IGRIS_BRAIN_DIR fenced there) and one fixture git repo (`develop`, hooks
 * disabled through an empty `core.hooksPath`, `GIT_CONFIG_GLOBAL=/dev/null`,
 * `GIT_CONFIG_NOSYSTEM=1`). Nothing here can reach `~/.igris/memory/knowledge.db`
 * or an Igris git hook. Every git spawn carries `options.timeout` (TD-336).
 *
 * The window is the complete UTC week 2026-11-30 (Mon) .. 2026-12-07 (Mon,
 * exclusive). Case ids T1..T11 follow the plan's Testing Strategy, plus the
 * orchestrator amendments (T1d, T2d, T2e, T2f); the mutation battery runs one
 * case at a time with `-t "<id> "`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import {
  AUDIT_SQL,
  CHORE_CAP,
  GIT_COMMANDS,
  LOCKFILES,
  sqliteParamSet,
  auditSqlListing,
  buildAudit,
  classifyPath,
  openAuditDb,
  parseChore,
  parseClosingIds,
  renderAuditMarkdown,
  resolveDbPath,
  resolveWindow,
  runCli,
  sizeFlag,
  type Audit,
} from '../td499_weekly_audit.js';
import { createSqliteAdapter } from '../../src/engine/storage/sqlite.js';
import { migrateSchema } from '../../src/db.js';
import { createInstancesComponent } from '../../src/engine/components/instances/index.js';

const PROJECT = 'igris-ai';
const SINCE = '2026-11-30';
const UNTIL = '2026-12-07';
/** Measured: a fixture git spawn takes ~10-30 ms; 15 s is a hang bound, not a budget. */
const GIT_TIMEOUT_MS = 15_000;

let dir: string;
let dbPath: string;
let repo: string;
const sha: Record<string, string> = {};

// ---------------------------------------------------------------------------
// Fixture brain
// ---------------------------------------------------------------------------

const AGENT_LOG = '## Agent Log\n\n| Time (UTC) | Agent | Event |\n|---|---|---|\n| 2026-12-01 09:00 | orchestrator | INIT |\n';

function content(id: string, extraProblem = '', extraLog = ''): string {
  return `# ${id}: fixture\n\n## Problem\nfixture problem.${extraProblem}\n\n${AGENT_LOG}${extraLog}`;
}

function seedBrain(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.exec(`
    CREATE TABLE instances (
      id TEXT PRIMARY KEY, machine_hostname TEXT NOT NULL, project_slug TEXT, metadata TEXT DEFAULT '{}');
    CREATE TABLE brief_status (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, brief_id TEXT NOT NULL, brief_type TEXT,
      title TEXT NOT NULL, status TEXT NOT NULL, priority TEXT, effort TEXT, phase TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE brief_files (
      id TEXT PRIMARY KEY, project TEXT NOT NULL, brief_id TEXT NOT NULL, filename TEXT NOT NULL,
      content TEXT NOT NULL, content_hash TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(project, brief_id));
    CREATE TABLE agent_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, instance_id TEXT NOT NULL, agent TEXT NOT NULL,
      event_type TEXT NOT NULL CHECK (event_type IN ('start', 'stop', 'error', 'retry')),
      phase TEXT, brief_id TEXT, duration_ms INTEGER DEFAULT 0, input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0, cache_read INTEGER DEFAULT 0, cache_create INTEGER DEFAULT 0,
      result TEXT, error_message TEXT, metadata TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      model_requested TEXT, model_resolved TEXT, round INTEGER NOT NULL DEFAULT 1, project TEXT);
  `);
  const inst = db.prepare('INSERT INTO instances (id, machine_hostname, project_slug) VALUES (?, ?, ?)');
  inst.run('inst-x', 'h', PROJECT);
  inst.run('inst-ai', 'h', PROJECT); // T2d: resolves a NULL-project row to igris-ai
  inst.run('inst-other', 'h', 'other'); // T2f: resolves elsewhere
  // 'inst-gone' deliberately has no row (T2e).

  const brief = db.prepare(
    "INSERT INTO brief_status (project, brief_id, title, status, effort, updated_at) VALUES (?, ?, 't', ?, ?, ?)",
  );
  const file = db.prepare(
    "INSERT INTO brief_files (id, project, brief_id, filename, content, content_hash) VALUES (?, ?, ?, ?, ?, 'h')",
  );
  const done = (id: string, c = content(id), effort: string | null = 'S', at = '2026-12-02 10:00:00', project = PROJECT) => {
    brief.run(project, id, 'Done', effort, at);
    file.run(`${project}/${id}`, project, id, `${id}.md`, c);
  };
  for (const id of ['FR-1', 'FR-2', 'FR-3', 'FR-4', 'FR-5', 'FR-6', 'FR-7', 'FR-8', 'FR-9', 'FR-10']) done(id);
  // FR-11's record is capitalised: the tail is matched lowercased.
  done('FR-11', content('FR-11', '', '| 2026-12-01 12:00 | orchestrator | Independence: operator |\n'));
  done('FR-12', content('FR-12', ' The record reads `| independence: operator` or `| independence: none (operator accepted)`.'));
  done('FR-13', content('FR-13', '', '| 2026-12-01 12:00 | orchestrator | independence: none (operator accepted) |\n'));
  for (const id of ['FR-14', 'FR-15', 'FR-16', 'FR-18', 'FR-19']) done(id);
  done('FR-17', content('FR-17'), 'S', '2026-11-20 10:00:00'); // Done BEFORE the window
  done('FR-7', content('FR-7'), 'S', '2026-12-02 10:00:00', 'other'); // T2c decoy
  // FR-29: the token without its leading cell pipe is not a record (§1 yes, §2 no).
  done('FR-29', content('FR-29', '', '| 2026-12-01 12:00 | orchestrator | asked about independence: none (operator accepted), declined |\n'));
  // Window bounds on a bare-date updated_at (legal TEXT): since inclusive, until exclusive.
  done('FR-30', content('FR-30'), 'S', '2026-11-30');
  done('FR-31', content('FR-31'), 'S', '2026-12-07');
  done('FR-32', content('FR-32', '', '| 2026-12-01 12:00 | orchestrator | independence: none (operator accepted) |\n'), 'S', '2026-11-30');
  done('FR-33', content('FR-33', '', '| 2026-12-01 12:00 | orchestrator | independence: none (operator accepted) |\n'), 'S', '2026-12-07');
  for (const id of ['FR-34', 'FR-35', 'FR-39']) done(id);
  // FR-36: a record-shaped line with NO Agent Log heading is not read.
  done('FR-36', '# FR-36: fixture\n\n| 2026-12-01 | orchestrator | independence: operator |\n');
  // FR-40: Done under igris-ai with no file; its file (with a record) is under 'other'.
  brief.run(PROJECT, 'FR-40', 'Done', 'S', '2026-12-02 10:00:00');
  done('FR-40', content('FR-40', '', '| 2026-12-01 12:00 | orchestrator | independence: none (operator accepted) |\n'), 'S', '2026-12-02 10:00:00', 'other');
  // FR-50: /do's fix after the last review (a BUILDING mark). FR-51: its control, a REVIEWING mark.
  // FR-52: an orchestrator stop is not a mark. FR-53: a record in neither known wording.
  for (const id of ['FR-50', 'FR-51', 'FR-52']) done(id);
  done('FR-53', content('FR-53', '', '| 2026-12-01 12:00 | operator | independence: none |\n'));
  // FR-54: the heading and the record are only quoted, above the real Agent Log.
  done('FR-54', content('FR-54', 'Write a row under the `## Agent Log` heading, for example\n`| t | operator | independence: none (operator accepted) |`.', ''));
  // FR-55: a record under a `### Agent Log` heading, a shape that real briefs use.
  done('FR-55', '# FR-55: fixture\n\n## Problem\nfixture problem.\n\n### Agent Log\n\n| Time | Agent | Event |\n|---|---|---|\n| 2026-12-01 12:00 | operator | independence: none (operator accepted) |\n');
  // misc.1: not a brief id (no closing lookup), effort NULL.
  done('misc.1', content('misc.1'), null);
  // AC4 sizes (not Done, so never in section 1).
  for (const [id, effort] of [
    ['FR-20', 'S'], ['FR-21', 'S'], ['FR-22', 'S-Small'], ['FR-23', 'S'],
    ['FR-24', 'S'], ['FR-25', 'L'], ['FR-26', 'TBD'], ['FR-27', 'M'], ['FR-28', 'S'],
    ['FR-41', 'S'], ['FR-42', null], ['FR-43', 'S'], ['FR-44', 'S'],
  ] as [string, string | null][]) brief.run(PROJECT, id, 'In Progress', effort, '2026-12-02 10:00:00');
  // brief_sizes reads ONLY the project: an 'other' FR-20 sized L must not leak in.
  brief.run('other', 'FR-20', 'In Progress', 'L', '2026-12-02 10:00:00');

  const ev = db.prepare(
    'INSERT INTO agent_events (instance_id, agent, event_type, phase, brief_id, result, metadata, created_at, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const e = (id: string, agent: string, type: string, phase: string | null, at: string,
    o: { project?: string | null; instance?: string; result?: string; metadata?: string; day?: string; createdAt?: string } = {}) =>
    ev.run(o.instance ?? 'inst-x', agent, type, phase, id, o.result ?? null, o.metadata ?? '{}',
      o.createdAt ?? `${o.day ?? '2026-12-01'} ${at}:00`, o.project === undefined ? PROJECT : o.project);
  const build = (id: string) => e(id, 'forger', 'stop', 'BUILDING', '10:00');
  // T1: build, then a REVIEWING warden stop.
  // Its metadata is not JSON (json_valid guards json_extract); a later forger row
  // under ANOTHER project is not this brief's build anchor.
  build('FR-1'); e('FR-1', 'warden', 'stop', 'REVIEWING', '11:00', { result: 'APPROVE', metadata: 'not-json' });
  e('FR-1', 'forger', 'stop', 'BUILDING', '12:00', { project: 'other', instance: 'inst-other' });
  // T1b: warden stop, then a later mender round, no re-review.
  build('FR-2'); e('FR-2', 'warden', 'stop', 'REVIEWING', '11:00'); e('FR-2', 'mender', 'stop', 'BUILDING', '12:00');
  // An unresolvable stop BEFORE the 12:00 anchor is not an unattributed review.
  e('FR-2', 'warden', 'stop', 'REVIEWING', '11:30', { project: null, instance: 'inst-gone' });
  // T1c: document after the review is not a build anchor. Phase NULL (the
  // legacy-row shape) on purpose: with phase DOCUMENTING the A2 phase rule
  // alone would hide these rows and T1c would not test the AGENT set (the M6
  // mutation survived exactly that way on the first battery run).
  build('FR-3'); e('FR-3', 'warden', 'stop', 'REVIEWING', '11:00');
  e('FR-3', 'document', 'start', null, '12:00'); e('FR-3', 'document', 'stop', null, '12:10');
  // T1d (A2): forger in DOCUMENTING after the review is not a build anchor.
  build('FR-4'); e('FR-4', 'warden', 'stop', 'REVIEWING', '11:00');
  e('FR-4', 'forger', 'start', 'DOCUMENTING', '12:00'); e('FR-4', 'forger', 'stop', 'DOCUMENTING', '12:10');
  // T2: no reviewer event.
  build('FR-5');
  // T2b: only a REJECT (error).
  build('FR-6'); e('FR-6', 'warden', 'error', 'REVIEWING', '11:00', { result: 'REJECT' });
  // T2c: the same id under 'other' has a warden stop.
  build('FR-7'); e('FR-7', 'warden', 'stop', 'REVIEWING', '11:00', { project: 'other', instance: 'inst-other' });
  // Another project's filtered stop is not in this project's diagnostics.
  e('FR-7', 'sentinel', 'stop', 'SHADOW', '11:30', { project: 'other', instance: 'inst-other' });
  // T2d (A1): NULL project, instance resolves to igris-ai.
  build('FR-8'); e('FR-8', 'warden', 'stop', 'REVIEWING', '11:00', { project: null, instance: 'inst-ai' });
  // T2e (A1): NULL project, no instance row.
  build('FR-9'); e('FR-9', 'warden', 'stop', 'REVIEWING', '11:00', { project: null, instance: 'inst-gone' });
  // T2f (A1): NULL project, instance says 'other'.
  build('FR-10'); e('FR-10', 'warden', 'stop', 'REVIEWING', '11:00', { project: null, instance: 'inst-other' });
  // T8a/b/c (AC8): shadow records in each of the three markers.
  build('FR-14'); e('FR-14', 'shadow-sentinel', 'stop', 'TESTING', '11:00');
  build('FR-15'); e('FR-15', 'sentinel', 'stop', 'SHADOW', '11:00');
  build('FR-16'); e('FR-16', 'sentinel', 'stop', 'TESTING', '11:00', { metadata: '{"shadow":true}' });
  // A plain sentinel TESTING stop counts as a review.
  build('FR-18'); e('FR-18', 'sentinel', 'stop', 'TESTING', '11:00', { result: 'PASS' });
  // T8d (AC8): the STRING form of the shadow marker. json_extract returns 1 for
  // {"shadow":true} but the text 'true' for {"shadow":"true"}; the predicate takes both.
  build('FR-19'); e('FR-19', 'sentinel', 'stop', 'TESTING', '11:00', { metadata: '{"shadow":"true"}' });
  // FR-34: a DOCUMENTING-phase and a NULL-phase reviewer stop are not reviews.
  build('FR-34'); e('FR-34', 'warden', 'stop', 'DOCUMENTING', '11:00'); e('FR-34', 'sentinel', 'stop', null, '11:10');
  // FR-35: a NULL-phase mender row IS a build; a review in the SAME second is not after it.
  build('FR-35'); e('FR-35', 'warden', 'stop', 'REVIEWING', '11:00');
  e('FR-35', 'mender', 'stop', null, '12:00'); e('FR-35', 'warden', 'stop', 'REVIEWING', '12:00');
  // FR-39: no build row at all; any counted review qualifies.
  e('FR-39', 'warden', 'stop', 'REVIEWING', '11:00');
  // FR-50..52: built by the session itself; warden passes at 11:00, then one orchestrator row.
  for (const [id, type, phase] of [['FR-50', 'start', 'BUILDING'], ['FR-51', 'start', 'REVIEWING'], ['FR-52', 'stop', 'BUILDING']] as const) {
    e(id, 'orchestrator', 'start', 'BUILDING', '10:00');
    e(id, 'warden', 'stop', 'REVIEWING', '11:00');
    e(id, 'orchestrator', type, phase, '12:00');
  }
  // FR-17 (Done out of window): filtered and unresolvable stops OUTSIDE the window
  // are not in the window's diagnostics.
  e('FR-17', 'sentinel', 'stop', 'SHADOW', '11:00', { day: '2026-11-20' });
  e('FR-17', 'warden', 'stop', 'REVIEWING', '11:10', { project: null, instance: 'inst-gone', day: '2026-11-20' });
  // Bare-date created_at on the window edges (legal TEXT): since inclusive, until
  // exclusive, for both diagnostics counts.
  e('FR-17', 'sentinel', 'stop', 'SHADOW', '', { createdAt: '2026-11-30' }); // counted
  e('FR-17', 'sentinel', 'stop', 'SHADOW', '', { createdAt: '2026-12-07' }); // not counted
  e('FR-17', 'warden', 'stop', 'REVIEWING', '', { project: null, instance: 'inst-gone', createdAt: '2026-11-30' }); // counted
  e('FR-17', 'warden', 'stop', 'REVIEWING', '', { project: null, instance: 'inst-gone', createdAt: '2026-12-07' }); // not counted
  db.close();
}

// ---------------------------------------------------------------------------
// Fixture git repo
// ---------------------------------------------------------------------------

function lines(n: number, tag: string): string {
  return Array.from({ length: n }, (_, i) => `${tag} ${i}`).join('\n') + '\n';
}

function git(args: string[], date?: string, authorDate?: string): string {
  const hooks = join(dir, 'no-hooks');
  return execFileSync(
    'git',
    ['-c', `core.hooksPath=${hooks}`, '-c', 'user.name=fixture', '-c', 'user.email=fixture@igris.invalid',
      '-c', 'commit.gpgsign=false', ...args],
    {
      cwd: repo,
      encoding: 'utf-8',
      timeout: GIT_TIMEOUT_MS,
      env: {
        ...process.env,
        HOME: dir,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        ...(date ? { GIT_AUTHOR_DATE: authorDate ?? date, GIT_COMMITTER_DATE: date } : {}),
      },
    },
  );
}

function commit(key: string, files: Record<string, string>, msg: string, date: string, authorDate?: string): void {
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    writeFileSync(join(repo, p), body);
  }
  git(['add', '-A']);
  git(['commit', '-q', '-m', msg], date, authorDate);
  sha[key] = git(['rev-parse', 'HEAD']).trim();
}

function seedRepo(): void {
  mkdirSync(repo, { recursive: true });
  mkdirSync(join(dir, 'no-hooks'), { recursive: true });
  git(['init', '-q', '-b', 'develop']);
  commit('c0', { 'README.md': lines(1, 'r') }, 'chore: init', '2026-11-20T12:00:00Z'); // before the window
  // At EXACTLY the inclusive --since second; closes two ids of different sizes with
  // the `closed` verb (judged against the LARGEST size, M).
  commit('start', { 'src/start.ts': lines(400, 's') }, 'feat: start\n\nclosed #FR-27, #FR-28', '2026-11-30T00:00:00Z');
  // T5: 8 source lines + a 200-line lockfile.
  commit('lock', { 'src/a.ts': lines(8, 'a'), 'package-lock.json': lines(200, 'l') }, 'chore: tweak a', '2026-12-01T09:00:00Z');
  // T5b: 5 source + 25 test lines. The row 26 cap reads every non-lockfile line
  // (AC3 excludes lockfiles only), so a source-only count (8 here) would hide it.
  commit('big', { 'src/b.ts': lines(5, 'b'), 'src/__tests__/b.test.ts': lines(25, 't') }, 'chore: big b', '2026-12-01T09:10:00Z');
  // T5c: 10 text lines plus a binary file (counted 0, shown in `bin`); the pipe in
  // the subject must be escaped in the rendered cell.
  commit('ten', { 'src/c.ts': lines(10, 'c'), 'assets/ten.bin': 'B\0\x01\x02' }, 'chore: ten | c', '2026-12-01T09:20:00Z');
  // T5d. T25: this repository has no .igris-chores, so the last line is plain text.
  commit('refs', { 'src/d.ts': lines(3, 'd') }, 'wip: thing\n\nRefs #FR-2, FR-1, #FR-1\n\nChore: docs', '2026-12-01T09:30:00Z');
  git(['checkout', '-q', '-b', 'side']);
  commit('side', { 'src/side.ts': lines(2, 's') }, 'chore: side', '2026-12-01T09:40:00Z');
  git(['checkout', '-q', 'develop']);
  git(['merge', '-q', '--no-ff', 'side', '-m', 'Merge branch side'], '2026-12-01T09:50:00Z');
  sha.merge = git(['rev-parse', 'HEAD']).trim();
  // T20: a branch named like a tracked directory (docs/): `git log docs` alone is
  // ambiguous ("both revision and filename").
  git(['branch', 'docs', 'side']);
  // T6: S closed with 400 source lines.
  commit('c20', { 'src/big20.ts': lines(400, 'x') }, 'feat: twenty\n\ncloses #FR-20', '2026-12-01T10:00:00Z');
  // T6b: 100 source + 400 test + 300 doc.
  commit('c21', {
    'src/s21.ts': lines(100, 'x'),
    'src/__tests__/x21.test.ts': lines(400, 't'),
    'docs/guide21.md': lines(300, 'g'),
  }, 'feat: twenty-one\n\ncloses #FR-21', '2026-12-01T10:10:00Z');
  commit('c22', { 'src/s22.ts': lines(400, 'x') }, 'feat: x\n\ncloses #FR-22', '2026-12-01T10:20:00Z'); // T6c
  commit('c23', { 'src/s23.ts': lines(300, 'x') }, 'feat: x\n\ncloses #FR-23', '2026-12-01T10:30:00Z'); // T6d
  commit('c24', { 'src/s24.ts': lines(301, 'x') }, 'feat: x\n\ncloses #FR-24', '2026-12-01T10:40:00Z');
  commit('c25', { 'src/s25.ts': lines(20, 'x') }, 'feat: x\n\ncloses #FR-25', '2026-12-01T10:50:00Z');
  commit('c26', { 'src/s26.ts': lines(50, 'x') }, 'feat: x\n\ncloses #FR-26', '2026-12-01T11:00:00Z');
  commit('c13', { 'src/s13.ts': lines(2, 'x') }, 'fix: x\n\ncloses #FR-13', '2026-12-02T09:00:00Z'); // T4
  // Committer date in the window, author date before it: the window reads %cI.
  commit('authold', { 'src/ao.ts': lines(5, 'x') }, 'feat: x\n\ncloses #FR-41', '2026-12-03T12:00:00Z', '2026-11-25T12:00:00Z');
  commit('unreg', { 'src/u.ts': lines(5, 'x') }, 'feat: x\n\ncloses #FR-100, #FR-42', '2026-12-03T12:10:00Z');
  // A pure move counts as a full delete plus a full add (--no-renames): 600.
  git(['mv', 'src/s23.ts', 'src/moved23.ts']);
  commit('mv', {}, 'refactor: move\n\ncloses #FR-43', '2026-12-03T12:20:00Z');
  // Non-ASCII doc path and a tab-containing test path: read unquoted (-z), so only
  // the 7 source lines count (47 when git quotes the paths).
  commit('quote', { 'docs/café.md': lines(40, 'd'), 'src/x\t.test.ts': lines(40, 't'), 'src/q.ts': lines(7, 'q') }, 'feat: x\n\ncloses #FR-44', '2026-12-03T12:30:00Z');
  // A second closing commit for FR-13: the MOST RECENT one is reported.
  commit('c13b', { 'src/s13b.ts': lines(1, 'x') }, 'fix: y\n\nfixes #FR-13', '2026-12-03T13:00:00Z');
  // The body carries the git-legal \x1e and \x1f: the -z parser must keep the footer.
  commit('sep', { 'src/sep.ts': lines(3, 'x') }, 'feat: sep\n\nnotes \x1e and \x1f here\ncloses #FR-45', '2026-12-03T14:00:00Z');
  // Committer date 2026-11-30T02:00+04:00 = 2026-11-29T22:00Z: out of the UTC window,
  // and OLDER than its parent, so `git log --since` would stop the walk here and drop
  // every in-window commit behind it.
  commit('skew', { 'src/skew.ts': lines(1, 'x') }, 'chore: skew', '2026-11-30T02:00:00+04:00');
  // T5e: committed at EXACTLY the exclusive until second; the script's `t < hi`
  // filter drops it (git is not asked to filter the window).
  commit('edge', { 'src/edge.ts': lines(1, 'x') }, 'chore: edge', '2026-12-07T00:00:00Z');
  commit('late', { 'src/late.ts': lines(1, 'x') }, 'chore: late', '2026-12-08T09:00:00Z'); // after the window
}

const OPTS = () => ({ project: PROJECT, since: SINCE, until: UNTIL, repo, ref: 'develop' });
const CLI_ARGS = () => ['--db', dbPath, '--repo', repo, '--ref', 'develop', '--project', PROJECT, '--since', SINCE, '--until', UNTIL];

let audit: Audit;
let auditError: unknown;
let savedGitConfig: { g?: string; s?: string } = {};
let savedEnv: NodeJS.ProcessEnv;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'igris-td499-'));
  dbPath = join(dir, 'memory', 'knowledge.db');
  repo = join(dir, 'repo');
  // Fence git config BEFORE the script's first git call: buildAudit runs here,
  // before beforeEach, and a user's diff.renames or similar must not reach it.
  savedGitConfig = { g: process.env.GIT_CONFIG_GLOBAL, s: process.env.GIT_CONFIG_NOSYSTEM };
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  seedBrain(dbPath);
  seedRepo();
  // Recorded, not thrown: a broken open or statement then fails T0 on an assertion
  // instead of skipping the whole file.
  let db: Database.Database | undefined;
  try {
    db = openAuditDb(dbPath);
    audit = buildAudit(db, OPTS());
  } catch (err) {
    auditError = err;
  } finally {
    db?.close();
  }
}, 60_000);

afterAll(() => {
  for (const [k, v] of [['GIT_CONFIG_GLOBAL', savedGitConfig.g], ['GIT_CONFIG_NOSYSTEM', savedGitConfig.s]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  savedEnv = { ...process.env };
  process.env.HOME = dir;
  process.env.IGRIS_BRAIN_DIR = dir;
});

afterEach(() => {
  process.env = savedEnv;
});

const listed = () => audit.unreviewed.map((r) => r.brief_id);
const short = (s: string) => s.slice(0, 10);
/** runCli with a throw turned into a value, so a pre-fix crash fails an ASSERTION. */
function safeCli(args: string[]): { code: number | string; out: string } {
  let out = '';
  try {
    return { code: runCli(args, (s) => (out += s)), out };
  } catch (err) {
    return { code: `threw: ${String((err as Error).message).split('\n')[0]}`, out };
  }
}
const row1 = (id: string) => audit.unreviewed.find((r) => r.brief_id === id);
const chore = (k: string) => audit.chores.find((c) => c.sha === sha[k]);
const diff = (k: string) => audit.diffstat.find((d) => d.sha === sha[k]);

// ---------------------------------------------------------------------------
// Section 1 — unreviewed closes (AC1, AC8, amendments A1/A2)
// ---------------------------------------------------------------------------

describe('TD-499 §1 unreviewed closes (AC1)', () => {
  it('T0 the listing is exactly the expected set, in done_at/brief_id order', () => {
    expect(auditError).toBeUndefined();
    // FR-30 sorts first: its Done date is the bare '2026-11-30'.
    expect(listed()).toEqual(['FR-30', 'FR-10', 'FR-12', 'FR-14', 'FR-15', 'FR-16', 'FR-19', 'FR-2', 'FR-29', 'FR-34',
      'FR-35', 'FR-36', 'FR-40', 'FR-5', 'FR-50', 'FR-54', 'FR-6', 'FR-7', 'FR-9', 'misc.1']);
  });
  it('T1 a warden stop after the last build: not listed', () => {
    expect(listed()).not.toContain('FR-1');
    expect(listed()).not.toContain('FR-18'); // a sentinel TESTING stop counts too
    expect(listed()).not.toContain('FR-31'); // Done at the exclusive until date
    expect(listed()).not.toContain('FR-39'); // no build row: any counted review qualifies
  });
  it('T1b a build round after the review, no re-review: listed', () => {
    expect(row1('FR-2')?.last_build_at).toBe('2026-12-01 12:00:00');
  });
  it('T1c document after the review is not a build anchor: not listed', () => {
    expect(listed()).not.toContain('FR-3');
  });
  it('T1d forger in DOCUMENTING after the review is not a build anchor: not listed', () => {
    expect(listed()).not.toContain('FR-4');
  });
  it('T1e a /do BUILDING mark after the review is a build: listed; a REVIEWING mark or a stop is not', () => {
    expect(row1('FR-50')?.last_build_at).toBe('2026-12-01 12:00:00');
    expect(listed()).not.toContain('FR-51');
    expect(listed()).not.toContain('FR-52');
  });
  it('T2 no reviewer event: listed, effort folded, no closing commit', () => {
    expect(row1('FR-5')).toMatchObject({ size: 'S', raw_effort: 'S', note: '', closing_sha: '(none on develop)' });
  });
  it('T2b a REJECT (error) is not a review: listed', () => {
    expect(listed()).toContain('FR-6');
  });
  it('T2c the same brief id reviewed under another project: still listed', () => {
    expect(listed()).toContain('FR-7');
  });
  it('T2d a NULL-project stop whose instance resolves to the project counts: not listed', () => {
    expect(listed()).not.toContain('FR-8');
  });
  it('T2e a NULL-project stop with no instance row: listed with unattributed-review', () => {
    expect(row1('FR-9')?.note).toBe('unattributed-review');
    expect(audit.diagnostics.unattributed_on_listed).toBe(1);
    // FR-9's stop, FR-2's 11:30 stop and FR-17's bare-date 2026-11-30 stop are in the
    // window; FR-17's 2026-11-20 and bare 2026-12-07 stops are not.
    expect(audit.diagnostics.reviewer_stops_unresolvable_project).toBe(3);
    // FR-2's unresolvable stop is BEFORE its anchor, so FR-2 carries no note.
    expect(row1('FR-2')?.note).toBe('');
  });
  it('T2h the closing sha needs a closing FOOTER, not a grep hit (--grep=FR-2 also hits closes #FR-20..26)', () => {
    expect(row1('FR-2')?.closing_sha).toBe('(none on develop)');
    for (const r of audit.unreviewed) {
      expect(r.closing_sha, r.brief_id).toBe(r.brief_id === 'misc.1' ? '(not a brief id)' : '(none on develop)');
    }
  });
  it('T2f a NULL-project stop attributed to another project: listed, no note', () => {
    expect(row1('FR-10')?.note).toBe('');
  });
  it('T2g a Done brief outside the window is not read', () => {
    expect(listed()).not.toContain('FR-17');
  });
  it('T3 independence: operator — not in §1, in §2 as solo', () => {
    expect(listed()).not.toContain('FR-11');
    const ids2 = audit.no_review.map((r) => r.brief_id);
    expect(audit.no_review.find((r) => r.brief_id === 'FR-11')?.kind).toBe('solo');
    for (const id of ['FR-29', 'FR-33', 'FR-40']) expect(ids2, id).not.toContain(id);
  });
  it('T3c a record in another wording leaves §1 but is named in §2, so no record hides a brief', () => {
    expect(listed()).not.toContain('FR-53');
    expect(audit.no_review.find((r) => r.brief_id === 'FR-53')?.kind).toBe('other');
  });
  it('T3d a record quoted under a quoted heading is not a record: listed in §1, absent from §2', () => {
    expect(listed()).toContain('FR-54');
    expect(audit.no_review.map((r) => r.brief_id)).not.toContain('FR-54');
  });
  it('T3e a record under a `### Agent Log` heading is read: not in §1, in §2 as no-review', () => {
    expect(listed()).not.toContain('FR-55');
    expect(audit.no_review.find((r) => r.brief_id === 'FR-55')?.kind).toBe('no-review');
  });
  it('T3b independence quoted only in prose, not in the Agent Log: listed', () => {
    expect(listed()).toContain('FR-12');
  });
  it('T8a AC8 a shadow-sentinel stop is not a review', () => {
    expect(listed()).toContain('FR-14');
  });
  it('T8b AC8 a sentinel stop in phase SHADOW is not a review; diagnostics count it', () => {
    expect(listed()).toContain('FR-15');
    // FR-15 (phase) + FR-16 and FR-19 (metadata.shadow, boolean and string forms);
    // FR-14's agent is outside the allowlist.
    // + FR-34's DOCUMENTING and NULL-phase stops; FR-7's 'other' stop and FR-17's
    // out-of-window stop are not counted.
    // + FR-17's bare-date 2026-11-30 SHADOW stop (its bare 2026-12-07 one is out).
    expect(audit.diagnostics.reviewer_stops_excluded_by_filter).toBe(6);
  });
  it('T8c AC8 a sentinel stop with metadata.shadow is not a review', () => {
    expect(listed()).toContain('FR-16');
  });
  it('T8d AC8 a sentinel stop with metadata.shadow "true" (string) is not a review', () => {
    expect(listed()).toContain('FR-19');
  });
});

describe('TD-499 §2 closes without a fresh reviewer (AC2; FR-279 AC17)', () => {
  it('T4 independence: none (operator accepted) is listed with its closing sha, and not in §1', () => {
    // FR-32 (bare-date since boundary) first; FR-13's MOST RECENT closing commit.
    expect(audit.no_review).toEqual([
      { brief_id: 'FR-32', updated_at: '2026-11-30', kind: 'no-review', closing_sha: '(none on develop)' },
      { brief_id: 'FR-11', updated_at: '2026-12-02 10:00:00', kind: 'solo', closing_sha: '(none on develop)' },
      { brief_id: 'FR-13', updated_at: '2026-12-02 10:00:00', kind: 'no-review', closing_sha: sha.c13b },
      { brief_id: 'FR-53', updated_at: '2026-12-02 10:00:00', kind: 'other', closing_sha: '(none on develop)' },
      { brief_id: 'FR-55', updated_at: '2026-12-02 10:00:00', kind: 'no-review', closing_sha: '(none on develop)' },
    ]);
    expect(listed()).not.toContain('FR-13');
  });
});

// ---------------------------------------------------------------------------
// Section 3 — brief-less commits (AC3); section 4 — diffstat vs size (AC4)
// ---------------------------------------------------------------------------

describe('TD-499 §3 brief-less commits (AC3)', () => {
  it('T5 8 source lines + a 200-line lockfile: lines 8, lock 200, unmarked', () => {
    expect(chore('lock')).toMatchObject({ subject: 'chore: tweak a', lines: 8, lock: 200, bin: 0, mark: '' });
  });
  it('T5b 30 lines: marked OVER(>10)', () => {
    expect(chore('big')).toMatchObject({ lines: 30, mark: 'OVER(>10)' });
  });
  it('T5c exactly 10 lines: listed, not marked', () => {
    expect(chore('ten')).toMatchObject({ lines: 10, bin: 1, mark: '' });
  });
  it('T5d a merge is absent; a Refs commit is listed with its refs', () => {
    expect(audit.chores.map((c) => c.sha)).not.toContain(sha.merge);
    expect(chore('refs')?.refs).toEqual(['FR-1', 'FR-2']); // sorted, deduplicated
    expect(chore('side')).toBeDefined();
  });
  it('T5e commits outside the window and closing commits are absent', () => {
    const shas = audit.chores.map((c) => c.sha);
    // skew: out of the UTC window (and older than its parent, the --since trap).
    for (const k of ['c0', 'late', 'edge', 'skew', 'c20', 'c13', 'sep']) expect(shas).not.toContain(sha[k]);
    expect(shas).toHaveLength(5); // lock, big, ten, refs, side
  });
});

describe('TD-499 §4 diffstat vs registered size (AC4)', () => {
  it('T6 an S brief closed with 400 source lines: OVER', () => {
    expect(diff('c20')).toMatchObject({ ids: ['FR-20'], lines: 400, size: 'S', flag: 'OVER' });
  });
  it('T6b tests, docs and lockfiles do not count: 100 lines, ok', () => {
    expect(diff('c21')).toMatchObject({ lines: 100, size: 'S', flag: 'ok' });
  });
  it('T6c an unfolded S-Small reads as S and is flagged', () => {
    expect(diff('c22')).toMatchObject({ size: 'S', raw: 'S-Small', flag: 'OVER' });
  });
  it('T6d boundaries: S 300 ok, S 301 OVER, L 20 UNDER, TBD NOSIZE', () => {
    expect(diff('c23')?.flag).toBe('ok');
    expect(diff('c24')?.flag).toBe('OVER');
    expect(diff('c25')?.flag).toBe('UNDER');
    expect(diff('c26')).toMatchObject({ size: '(other)', raw: 'TBD', flag: 'NOSIZE' });
  });
  it('T6e sizeFlag rule table', () => {
    expect(sizeFlag(60, 'XS')).toBe('ok');
    expect(sizeFlag(61, 'XS')).toBe('OVER');
    expect(sizeFlag(1000, 'M')).toBe('ok');
    expect(sizeFlag(1001, 'M')).toBe('OVER');
    expect(sizeFlag(99_999, 'XL')).toBe('ok');
    expect(sizeFlag(30, 'XL')).toBe('UNDER');
    expect(sizeFlag(31, 'L')).toBe('ok');
    expect(sizeFlag(5, '(none)')).toBe('NOSIZE');
    expect(sizeFlag(3000, 'L')).toBe('ok');
    expect(sizeFlag(3001, 'L')).toBe('OVER');
    expect(sizeFlag(5, 'S')).toBe('ok'); // UNDER is for L and XL only
  });
  it('T6f classifyPath', () => {
    expect(classifyPath('package-lock.json')).toBe('lock');
    expect(classifyPath('cli/pnpm-lock.yaml')).toBe('lock');
    expect(classifyPath('a/__tests__/x.ts')).toBe('test');
    expect(classifyPath('test/x.test.bash')).toBe('test');
    expect(classifyPath('cli/tests/integration/x.bats')).toBe('test');
    expect(classifyPath('src/foo.spec.ts')).toBe('test');
    expect(classifyPath('docs/reference/x.md')).toBe('doc');
    expect(classifyPath('CHANGELOG.md')).toBe('doc');
    expect(classifyPath('MAINTAINING.md')).toBe('doc');
    expect(classifyPath('core/skills/hunt/SKILL.md')).toBe('source');
    expect(classifyPath('src/latest.ts')).toBe('source');
    for (const p of ['tests/helper.sh', 'test/helper.sh', 'a/fixtures/x.json', 'spec/h.rb', 'scripts/x.bats', 'src/x.test.ts', 'docs/__tests__/x.md']) {
      expect(classifyPath(p), p).toBe('test');
    }
    expect(classifyPath('tests/package-lock.json')).toBe('lock');
    for (const p of ['README.md', 'LICENSE', 'CONTRIBUTING.md']) expect(classifyPath(p), p).toBe('doc');
    for (const p of ['bin/test', 'src/NOTREADME.md', 'CONTRIBUTING.txt', 'a/docs/x.md', 'src/a.bats.txt']) {
      expect(classifyPath(p), p).toBe('source');
    }
    expect(LOCKFILES).toEqual([
      'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb',
      'Cargo.lock', 'Gemfile.lock', 'poetry.lock', 'uv.lock', 'composer.lock', 'pubspec.lock', 'Podfile.lock', 'go.sum',
    ]);
  });
  it('T6g multi-id, author-date, unregistered, rename and non-ASCII-path closing commits', () => {
    expect(diff('start')).toMatchObject({ ids: ['FR-27', 'FR-28'], lines: 400, size: 'M', raw: 'M, S', flag: 'ok' });
    expect(diff('authold')?.date ?? '(no row: filtered out of the window)').toMatch(/^2026-12-03T12:00:00/);
    expect(diff('unreg')).toMatchObject({ ids: ['FR-100', 'FR-42'], size: '(none)', raw: '(not registered), (null)', flag: 'NOSIZE' });
    expect(diff('mv')).toMatchObject({ lines: 600, size: 'S', flag: 'OVER' });
    expect(diff('quote')).toMatchObject({ lines: 7, flag: 'ok' });
    // The body's \x1e and \x1f do not split the record: the footer is still read.
    expect(diff('sep')).toMatchObject({ ids: ['FR-45'], lines: 3, size: '(none)', raw: '(not registered)', flag: 'NOSIZE' });
    expect(audit.diffstat).toHaveLength(15);
  });
});

// ---------------------------------------------------------------------------
// T7 — the footer grammar port (test/brief_ac_gate.test.bash PART 6)
// ---------------------------------------------------------------------------

describe('TD-499 T7 parseClosingIds mirrors commit-msg', () => {
  // The table is shared with test/brief_closes.test.bash, which runs it through the hook's own
  // extractor and through core/scripts/brief_closes.sh. Its header states the format.
  const ESCAPES: Record<string, string> = { '\\n': '\n', '\\t': '\t', '\\v': '\v', '\\f': '\f', '\\r': '\r' };
  const rows = readFileSync(resolve(import.meta.dirname, '../../../test/fixtures/closing-footers.tsv'), 'utf8')
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'));
  const table = rows.map((line): [string, string[]] => {
    const [ids, message] = line.split('\t');
    return [message.replace(/\\[ntvfr]/g, (e) => ESCAPES[e]), ids === '-' ? [] : ids.split(' ')];
  });

  it('T7 the shared table was read: 34 rows, and no escape was left undecoded', () => {
    expect(table).toHaveLength(34);
    expect(table.filter(([message]) => message.includes('\\'))).toEqual([]);
  });

  it.each(table)('T7 %j', (msg, ids) => {
    expect(parseClosingIds(msg)).toEqual(ids);
  });
});

// ---------------------------------------------------------------------------
// AC5 read-only, AC6 reproducible, T11 schema drift
// ---------------------------------------------------------------------------

const fileSha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

function rowCounts(p: string): Record<string, number> {
  const db = new Database(p, { readonly: true });
  try {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    return Object.fromEntries(tables.map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n]));
  } finally {
    db.close();
  }
}

// Measured 2026-12-07: the slowest test here runs a full audit in 1.6 s (T16; T9d 1.3 s).
// Under a mutation harness the same tests crossed vitest's 5 s default, so a timeout
// reported a kill that no assertion made. 30 s bounds a hang; the git spawns carry
// their own options.timeout (TD-336).
describe('TD-499 AC5 read-only', { timeout: 30_000 }, () => {
  it('T9 a run changes no brain byte, no row, no repo file; a write through openAuditDb is refused', () => {
    const before = { sha: fileSha(dbPath), counts: rowCounts(dbPath), index: statSync(join(repo, '.git', 'index')).mtimeMs };
    let out = '';
    expect(runCli(CLI_ARGS(), (s) => (out += s))).toBe(0);
    expect(out).toContain('query_only=1');
    expect(fileSha(dbPath)).toBe(before.sha);
    expect(rowCounts(dbPath)).toEqual(before.counts);
    // The mtime is read BEFORE the test's own `git status`: `status` is the
    // command that refreshes the index opportunistically, so it runs with
    // GIT_OPTIONAL_LOCKS=0. The script never runs `status` (rev-parse, log and
    // show do not refresh the index); this mtime pin observes that, it is not
    // what GIT_OPTIONAL_LOCKS buys (T9d pins the spawn env separately).
    expect(statSync(join(repo, '.git', 'index')).mtimeMs).toBe(before.index);
    process.env.GIT_OPTIONAL_LOCKS = '0';
    expect(git(['status', '--porcelain'])).toBe('');
    expect(audit.query_only).toBe(1);
    const db = openAuditDb(dbPath);
    try {
      expect(() => db.prepare("INSERT INTO instances (id, machine_hostname) VALUES ('w', 'h')").run()).toThrow(/readonly/i);
    } finally {
      db.close();
    }
  });

  it('T9b a WAL brain with a writer held open: the run reads the WAL and leaves the main file alone', () => {
    const wal = join(dir, 'wal', 'knowledge.db');
    mkdirSync(dirname(wal), { recursive: true });
    copyFileSync(dbPath, wal);
    const writer = new Database(wal);
    try {
      writer.pragma('journal_mode = WAL');
      writer.pragma('wal_autocheckpoint = 0');
      // A review for FR-5 that lives only in the -wal file.
      writer.prepare("INSERT INTO agent_events (instance_id, agent, event_type, phase, brief_id, created_at, project) VALUES ('inst-x', 'warden', 'stop', 'REVIEWING', 'FR-5', '2026-12-01 11:00:00', 'igris-ai')").run();
      const before = fileSha(wal);
      let out = '';
      const args = CLI_ARGS();
      args[1] = wal;
      expect(runCli([...args, '--json'], (s) => (out += s))).toBe(0);
      expect(out.trimStart()[0], '--json output').toBe('{');
      const got = JSON.parse(out) as Audit;
      expect(got.unreviewed.map((r) => r.brief_id)).not.toContain('FR-5');
      expect(fileSha(wal)).toBe(before);
    } finally {
      writer.close();
    }
  });

  it('T9c the open is read-only by CONNECTION: disarming query_only still cannot write', () => {
    // On a copy, so a mutant that opens read-write cannot dirty the shared fixture.
    const p = join(dir, 'ro', 'knowledge.db');
    mkdirSync(dirname(p), { recursive: true });
    copyFileSync(dbPath, p);
    const db = openAuditDb(p);
    try {
      expect(db.readonly).toBe(true);
      db.pragma('query_only = OFF');
      expect(() => db.prepare("INSERT INTO instances (id, machine_hostname) VALUES ('w', 'h')").run()).toThrow(/readonly/i);
    } finally {
      db.close();
    }
  });

  it('T9d spawn-env propagation: every git spawn carries GIT_OPTIONAL_LOCKS=0 and GIT_NO_LAZY_FETCH=1', () => {
    // This pins the ENVIRONMENT each git child receives (a PATH shim logs it,
    // then execs the real git). It is not a proof that git writes nothing:
    // GIT_OPTIONAL_LOCKS is defense-in-depth (rev-parse, log and show take no
    // optional lock), and GIT_NO_LAZY_FETCH closes the one real write path
    // (a partial clone's `show --numstat` lazily fetching blobs into .git/objects).
    delete process.env.GIT_OPTIONAL_LOCKS;
    delete process.env.GIT_NO_LAZY_FETCH;
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8', timeout: GIT_TIMEOUT_MS }).trim();
    const bin = join(dir, 'shim');
    mkdirSync(bin, { recursive: true });
    const log = join(dir, 'git-env.log');
    writeFileSync(
      join(bin, 'git'),
      `#!/bin/sh\nprintf '%s %s|%s\\n' "\${GIT_OPTIONAL_LOCKS-unset}" "\${GIT_NO_LAZY_FETCH-unset}" "$*" >> '${log}'\nexec '${realGit}' "$@"\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}:${process.env.PATH}`;
    expect(runCli(CLI_ARGS(), () => undefined)).toBe(0);
    const entries = readFileSync(log, 'utf-8').trim().split('\n').map((l) => {
      const i = l.indexOf('|');
      return { env: l.slice(0, i), argv: l.slice(i + 1) };
    });
    expect(entries.length).toBeGreaterThan(3);
    expect([...new Set(entries.map((x) => x.env))]).toEqual(['0 1']);
    // Every executed argv is one of the PRINTED templates (AC6), and every template runs:
    // this pins each git flag and any drift between --sql and what actually runs.
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tpl = Object.entries(GIT_COMMANDS).map(([k, v]) => {
      const r = esc(v.replace(/^git /, ''))
        .replace('<repo>', esc(repo)).replace('<ref>', 'develop').replace('<since>', SINCE).replace('<until>', UNTIL)
        .replace('<sha>', '[0-9a-f]{40}').replace('<ID>', '[A-Z]{2,3}-[0-9]+[a-z]?');
      return [k, new RegExp(`^${r}$`)] as const;
    });
    expect(entries.filter((x) => !tpl.some(([, r]) => r.test(x.argv))).map((x) => x.argv)).toEqual([]);
    for (const [k, r] of tpl) expect(entries.some((x) => r.test(x.argv)), k).toBe(true);
  });

  /** A blob:none partial clone of the fixture repo (offline: file:// from a bare copy). */
  function partialClone(name: string): { part: string; objects: () => string[] } {
    const run = (args: string[]) => execFileSync('git', args, { encoding: 'utf-8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    const bare = join(dir, `${name}.git`);
    const part = join(dir, name);
    run(['clone', '-q', '--bare', repo, bare]);
    // The filter must be allowed on the SOURCE; a client-side -c is ignored.
    run(['-C', bare, 'config', 'uploadpack.allowFilter', 'true']);
    run(['clone', '-q', '--no-checkout', '--filter=blob:none', `file://${bare}`, part]);
    const objects = () => (readdirSync(join(part, '.git', 'objects'), { recursive: true }) as string[]).map(String).sort();
    return { part, objects };
  }

  it('T9e a partial clone is refused with exit 2, and nothing is fetched', () => {
    const { part, objects } = partialClone('part');
    const before = objects();
    const r = safeCli(['--db', dbPath, '--repo', part, '--ref', 'develop', '--since', SINCE, '--until', UNTIL]);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/partial clone/);
    expect(objects()).toEqual(before);
  });

  it('T9f a partial clone is refused even by a git that IGNORES GIT_NO_LAZY_FETCH', () => {
    // A PATH shim unsets the variable before exec-ing the real git: the old-git case.
    // Without the up-front refusal this git lazily fetches blobs into .git/objects.
    const { part, objects } = partialClone('part-oldgit');
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8', timeout: GIT_TIMEOUT_MS }).trim();
    const bin = join(dir, 'shim-nolazy');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nunset GIT_NO_LAZY_FETCH\nexec '${realGit}' "$@"\n`, { mode: 0o755 });
    const before = objects();
    process.env.PATH = `${bin}:${process.env.PATH}`;
    const r = safeCli(['--db', dbPath, '--repo', part, '--ref', 'develop', '--since', SINCE, '--until', UNTIL]);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/partial clone/);
    expect(objects()).toEqual(before);
  });

  it('T9g a shallow clone is refused with exit 2', () => {
    const shallow = join(dir, 'shallow');
    // file:// is required for --depth on a local path; it works offline.
    execFileSync('git', ['clone', '-q', '--depth', '3', `file://${repo}`, shallow], { encoding: 'utf-8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    const r = safeCli(['--db', dbPath, '--repo', shallow, '--ref', 'develop', '--since', SINCE, '--until', UNTIL]);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/shallow clone/);
  });
});

function printed(listing: string, name: string): string {
  const m = new RegExp(`-- AUDIT_SQL\\.${name}\\n([\\s\\S]*?);\\n`).exec(listing);
  expect(m, `statement ${name} printed`).not.toBeNull();
  return (m as RegExpExecArray)[1];
}

describe('TD-499 AC6 reproducible', () => {
  it('T10 --sql prints every statement and git command; the printed SQL reproduces the rows', () => {
    let listing = '';
    expect(runCli(['--sql'], (s) => (listing += s))).toBe(0);
    expect(listing).toBe(auditSqlListing());
    for (const [k, v] of Object.entries(AUDIT_SQL)) {
      expect(v.length, k).toBeGreaterThan(40);
      expect(printed(listing, k)).toBe(v.trim());
    }
    for (const g of Object.values(GIT_COMMANDS)) {
      expect(g).toMatch(/^git -C <repo> /);
      expect(listing).toContain(g);
    }
    // The TEXT-safe shell form (T19 runs it through the sqlite3 shell).
    expect(listing).toContain(`.parameter set :project "'igris-ai'"`);
    const db = new Database(dbPath, { readonly: true });
    try {
      const b = { project: PROJECT, since: SINCE, until: UNTIL };
      const u = db.prepare(printed(listing, 'unreviewed_closes')).all(b) as { brief_id: string; note: string }[];
      expect(u.map((r) => [r.brief_id, r.note])).toEqual(audit.unreviewed.map((r) => [r.brief_id, r.note]));
      const n = db.prepare(printed(listing, 'no_review')).all(b) as { brief_id: string }[];
      expect(n.map((r) => r.brief_id)).toEqual(audit.no_review.map((r) => r.brief_id));
      const d = db.prepare(printed(listing, 'diagnostics')).get(b) as Record<string, number>;
      expect(d.reviewer_stops_excluded_by_filter).toBe(audit.diagnostics.reviewer_stops_excluded_by_filter);
      expect(d.reviewer_stops_unresolvable_project).toBe(audit.diagnostics.reviewer_stops_unresolvable_project);
      const s = db.prepare(printed(listing, 'brief_sizes')).all({ project: PROJECT, ids: JSON.stringify(['FR-22', 'FR-26']) }) as { brief_id: string; size: string }[];
      expect(s.map((r) => [r.brief_id, r.size]).sort()).toEqual([['FR-22', 'S'], ['FR-26', '(other)']]);
    } finally {
      db.close();
    }
  });
});

const haveSqlite3 = spawnSync('sqlite3', ['--version'], { encoding: 'utf-8', timeout: GIT_TIMEOUT_MS }).status === 0;

/** Run one printed statement through the sqlite3 SHELL with the printed .parameter lines. */
function shellRows(preamble: string[], sql: string): Record<string, unknown>[] {
  const r = spawnSync('sqlite3', ['-readonly', dbPath], {
    input: [...preamble, '.mode json', `${sql};`, ''].join('\n'), encoding: 'utf-8', timeout: GIT_TIMEOUT_MS,
  });
  expect(r.stderr, 'sqlite3 stderr').toBe('');
  // A malformed dot-command makes the shell print its usage text on STDOUT, not
  // stderr: check the shape before parsing so that fails an assertion.
  expect(r.stdout.trimStart()[0] ?? '[', 'sqlite3 stdout is a JSON array (or empty)').toBe('[');
  return r.stdout.trim() === '' ? [] : (JSON.parse(r.stdout) as Record<string, unknown>[]);
}

describe('TD-499 AC6 through the sqlite3 shell', () => {
  it.skipIf(!haveSqlite3)('T19 the --sql listing reproduces the rows under sqlite3 -readonly (skipped only when no sqlite3 binary is on PATH)', () => {
    let listing = '';
    expect(runCli(['--sql'], (s) => (listing += s))).toBe(0);
    const params = listing.split('\n').filter((l) => l.startsWith('.parameter set '));
    expect(params.map((l) => l.split(' ')[2])).toEqual([':project', ':since', ':until', ':ids']);
    const check = (preamble: string[], a: Audit, ids: string[], since: string) => {
      const u = shellRows(preamble, printed(listing, 'unreviewed_closes'));
      expect(u.map((r) => [r.brief_id, r.note]), `unreviewed_closes from ${since}`).toEqual(a.unreviewed.map((r) => [r.brief_id, r.note]));
      const n = shellRows(preamble, printed(listing, 'no_review'));
      expect(n.map((r) => r.brief_id), `no_review from ${since}`).toEqual(a.no_review.map((r) => r.brief_id));
      const d = shellRows(preamble, printed(listing, 'diagnostics'))[0];
      expect(d, `diagnostics from ${since}`).toMatchObject({
        reviewer_stops_excluded_by_filter: a.diagnostics.reviewer_stops_excluded_by_filter,
        reviewer_stops_unresolvable_project: a.diagnostics.reviewer_stops_unresolvable_project,
      });
      const s = shellRows(preamble, printed(listing, 'brief_sizes'));
      const db = new Database(dbPath, { readonly: true });
      try {
        expect(s, `brief_sizes for ${ids.join(',')}`).toEqual(
          db.prepare(AUDIT_SQL.brief_sizes).all({ project: PROJECT, ids: JSON.stringify(ids) }));
      } finally {
        db.close();
      }
    };
    // Pass 1: the printed example window and project ARE the fixture's, so the
    // listing runs verbatim.
    expect(listing).toContain(SINCE);
    check(params, audit, ['TD-499'], SINCE);
    // Pass 2: edit the values the way the doc says (only the text inside the
    // inner single quotes), to another window and an id list.
    const edit = (line: string, v: string) => line.replace(/'[^']*'"$/, `'${v}'"`);
    const ids2 = ['FR-22', 'FR-26'];
    const edited = [edit(params[0], PROJECT), edit(params[1], '2026-12-01'), edit(params[2], UNTIL),
      edit(params[3], JSON.stringify(ids2).replace(/"/g, '\\"'))];
    const db = openAuditDb(dbPath);
    let a2: Audit;
    try {
      a2 = buildAudit(db, { ...OPTS(), since: '2026-12-01' });
    } finally {
      db.close();
    }
    expect(a2.unreviewed.length, 'pass 2 window is not empty').toBeGreaterThan(0);
    check(edited, a2, ids2, '2026-12-01');
  }, 60_000);

  it.skipIf(!haveSqlite3)('T19b sqliteParamSet binds any one-line value as exact TEXT in the sqlite3 shell (skipped only when no sqlite3 binary is on PATH)', () => {
    const values = ["O'Brien", 'a"b', 'a\\b', '["TD-499","FR-1"]', '2026-11-30', "it's \"quoted\" \\ here"];
    for (const v of values) {
      const r = spawnSync('sqlite3', ['-readonly', dbPath], {
        input: [sqliteParamSet('v', v), '.mode json', 'SELECT :v AS v, typeof(:v) AS t;', ''].join('\n'), encoding: 'utf-8', timeout: GIT_TIMEOUT_MS,
      });
      expect(r.stderr, v).toBe('');
      expect(r.stdout.trimStart()[0], `${v}: sqlite3 stdout is JSON`).toBe('[');
      expect(JSON.parse(r.stdout), v).toEqual([{ v, t: 'text' }]);
    }
    expect(() => sqliteParamSet('v', 'a\nb')).toThrow(/cannot span lines/);
  }, 60_000);
});

describe('TD-499 declared chores (FR-280)', () => {
  /** Each case starts dozens of git processes; on a busy machine that passes vitest's 5 s. */
  const SLOW = 60_000;
  const root = resolve(import.meta.dirname, '../../..');
  // A repository of its own, so the counts of the main fixture stay as they are.
  const inChoreRepo = <T>(work: (key: Record<string, string>) => T): T => {
    const main = repo;
    const mainSha = { ...sha };
    repo = join(dir, 'chore-repo');
    try {
      return work(sha);
    } finally {
      rmSync(repo, { recursive: true, force: true });
      repo = main;
      for (const k of Object.keys(sha)) delete sha[k];
      Object.assign(sha, mainSha);
    }
  };
  const seedChores = () => {
    mkdirSync(repo, { recursive: true });
    git(['init', '-q', '-b', 'develop']);
    commit('base', { '.igris-chores': 'path docs/*.md\nlock package-lock.json\n', 'docs/a.md': lines(3, 'a'), 'package-lock.json': lines(3, 'l') }, 'feat: base', '2026-11-20T12:00:00Z');
    commit('one', { 'docs/a.md': lines(5, 'a'), 'docs/b|c.md': lines(4, 'b') }, 'docs: one\n\nChore: typo', '2026-12-01T09:00:00Z');
    commit('two', { 'docs/a.md': lines(9, 'a') }, 'docs: two\n\nBody.\n\nChore: docs', '2026-12-01T10:00:00Z');
    commit('over', { 'docs/a.md': lines(20, 'a') }, 'docs: over\n\nChore: docs', '2026-12-01T11:00:00Z');
    commit('plain', { 'docs/a.md': lines(21, 'a'), 'package-lock.json': lines(4, 'l') }, 'chore: plain', '2026-12-01T12:00:00Z');
    commit('lock', { 'package-lock.json': lines(60, 'l') }, 'build: bump\n\nChore: lockfile', '2026-12-01T13:00:00Z');
  };
  const run = (): Audit => {
    const db = openAuditDb(dbPath);
    try {
      return buildAudit(db, { ...OPTS(), repo });
    } finally {
      db.close();
    }
  };

  it('T21 a declared chore shows its kind, paths and lines; other commits leave both cells empty', () => {
    inChoreRepo((key) => {
      seedChores();
      const a = run();
      const got = Object.fromEntries(a.chores.map((c) => [c.sha, [c.chore, c.paths, c.lines, c.lock, c.mark]]));
      expect(got).toEqual({
        [key.one]: ['typo', ['docs/a.md', 'docs/b|c.md'], 6, 0, ''],
        [key.two]: ['docs', ['docs/a.md'], 4, 0, ''],
        [key.over]: ['docs', ['docs/a.md'], 11, 0, 'OVER(>10)'],
        [key.plain]: ['', [], 1, 1, ''],
        [key.lock]: ['lockfile', ['package-lock.json'], 0, 56, ''],
      });
      const md = renderAuditMarkdown(a);
      expect(md).toContain('| sha | date | subject | lines | lock | bin | cap | refs | chore | paths |');
      expect(md).toMatch(new RegExp(`\\| ${short(key.one)} \\|.*\\| typo \\| docs/a\\.md, docs/b\\\\\\|c\\.md \\|`));
      expect(md).toMatch(new RegExp(`\\| ${short(key.plain)} \\|.*\\| 1 \\| 1 \\| 0 \\|  \\|  \\|  \\|  \\|`));
      // One CI line, for the declared lockfile chore only; the table ends before it.
      expect(md.match(/changed a lockfile/g)).toHaveLength(1);
      expect(md).toContain(`\n\n- ${short(key.lock)} changed a lockfile. CI is not checked here; look for a green run on develop at or after it: gh run list --branch develop\n`);
    });
  }, SLOW);

  it('T22 chore commits do not change the unreviewed closes (AC5)', () => {
    const before = audit.unreviewed.map((r) => r.brief_id);
    inChoreRepo(() => {
      seedChores();
      const a = run();
      expect(a.chores.filter((c) => c.chore !== '')).toHaveLength(4);
      expect(a.unreviewed.map((r) => r.brief_id)).toEqual(before);
      expect(before.length).toBeGreaterThan(0);
    });
  }, SLOW);

  it('T25 the lockfiles of a declared chore are the modified files on the lock lines of the list before it', () => {
    // Without a list the line is plain text, as it is for the hook.
    expect(audit.chores.find((c) => c.sha === sha.refs)).toMatchObject({ chore: '', paths: [], lockfile: false });
    inChoreRepo((key) => {
      mkdirSync(repo, { recursive: true });
      git(['init', '-q', '-b', 'develop']);
      const list = '# a comment\npath src/a.ts\npath yarn.lock\n  lock\tdeps/*.lock \n';
      commit('base', { '.igris-chores': list, 'src/a.ts': 'a\n', 'yarn.lock': 'y\n', 'deps/mix.lock': 'm\n', 'deps/sub/mix.lock': 'm\n', 'deps/mixxlock': 'm\n' },
        'feat: base', '2026-11-20T12:00:00Z');
      const chore = (name: string, files: Record<string, string>) => commit(name, files, `build: ${name}\n\nChore: lockfile`, '2026-12-01T09:00:00Z');
      chore('listed', { 'deps/mix.lock': 'm\n' + lines(100, 'm') });
      chore('binary', { 'deps/mix.lock': 'm\0' });
      chore('pathOnly', { 'yarn.lock': 'y\n' + lines(12, 'y') });
      chore('source', { 'src/a.ts': 'a\n' + lines(3, 'a') });
      chore('added', { 'deps/new.lock': lines(11, 'n') });
      chore('deeper', { 'deps/sub/mix.lock': 'm\n' + lines(2, 'm') });
      chore('noDot', { 'deps/mixxlock': 'm\n' + lines(2, 'm') });
      chore('widened', { '.igris-chores': `${list}lock yarn.lock\n`, 'yarn.lock': 'y\n' });
      const a = run();
      expect(Object.fromEntries(a.chores.map((c) => [c.subject.slice(7), [c.lines, c.lock, c.bin, c.mark, c.lockfile]]))).toEqual({
        listed: [0, 100, 0, '', true],
        binary: [0, 0, 1, '', true],
        pathOnly: [12, 0, 0, 'OVER(>10)', false],
        source: [3, 0, 0, '', false],
        added: [11, 0, 0, 'OVER(>10)', false],
        deeper: [2, 0, 0, '', false],
        noDot: [2, 0, 0, '', false],
        widened: [13, 0, 0, 'OVER(>10)', false],
      });
      expect(renderAuditMarkdown(a).match(/^- \S+ changed a lockfile/gm)).toEqual(
        expect.arrayContaining([`- ${short(key.listed)} changed a lockfile`, `- ${short(key.binary)} changed a lockfile`]));
      expect(renderAuditMarkdown(a).match(/changed a lockfile/g)).toHaveLength(2);
    });
  }, SLOW);

  it('T26 the count does not follow the user\'s diff.algorithm, as the hook\'s count does not', () => {
    inChoreRepo((key) => {
      mkdirSync(repo, { recursive: true });
      git(['init', '-q', '-b', 'develop']);
      git(['config', 'diff.algorithm', 'histogram']);
      const text = (s: string) => [...s].join('\n') + '\n';
      commit('base', { '.igris-chores': 'path docs/*.md\n', 'docs/a.md': text('}yxyyxy{}') }, 'feat: base', '2026-11-20T12:00:00Z');
      commit('one', { 'docs/a.md': text('{}{yyxy') }, 'docs: one\n\nChore: docs', '2026-12-01T09:00:00Z');
      // The fixture tells the two apart: the configured algorithm counts 12.
      expect(git(['show', '--numstat', '--format=', key.one]).trim()).toBe('5\t7\tdocs/a.md');
      expect(run().chores.map((c) => [c.lines, c.mark])).toEqual([[6, '']]);
    });
  }, SLOW);

  // The hook reads the same rows in test/chore_commit.test.bash CH23.
  const ESC: Record<string, string> = { '\\n': '\n', '\\t': '\t', '\\r': '\r' };
  const table = readFileSync(join(root, 'test/fixtures/chore-markers.tsv'), 'utf8')
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line): [string, string] => {
      const [kind, message] = line.split('\t');
      return [message.replace(/\\[ntr]/g, (e) => ESC[e]), kind === '-' ? '' : kind];
    });
  it('T23 the shared table was read: 29 rows, and no escape was left undecoded', () => {
    expect(table).toHaveLength(29);
    expect(table.filter(([message]) => message.includes('\\'))).toEqual([]);
  });
  it.each(table)('T23 %j', (message, kind) => {
    expect(parseChore(message)).toBe(kind);
  });

  it('T24 the cap equals the hook\'s', () => {
    const hook = readFileSync(join(root, 'core/git-hooks/commit-msg'), 'utf8');
    expect([...hook.matchAll(/^chore_cap=(\d+)$/gm)].map((m) => Number(m[1]))).toEqual([CHORE_CAP]);
  });
});

describe('TD-499 T11 schema drift', () => {
  it('T11 every AUDIT_SQL statement prepares against the real legacy + instances migrations', () => {
    const p = join(dir, 'migrated', 'brain.db');
    mkdirSync(dirname(p), { recursive: true });
    const storage = createSqliteAdapter(p);
    try {
      migrateSchema(storage.rawConnection);
      storage.runMigrations('instances', createInstancesComponent().schema());
      for (const [k, v] of Object.entries(AUDIT_SQL)) {
        expect(() => storage.rawConnection.prepare(v), k).not.toThrow();
      }
    } finally {
      storage.close();
    }
  });
});

// ---------------------------------------------------------------------------
// CLI, window, render
// ---------------------------------------------------------------------------

// Measured 2026-12-07: the slowest test here runs a full audit in 1.6 s (T16; T9d 1.3 s).
// Under a mutation harness the same tests crossed vitest's 5 s default, so a timeout
// reported a kill that no assertion made. 30 s bounds a hang; the git spawns carry
// their own options.timeout (TD-336).
describe('TD-499 CLI', { timeout: 30_000 }, () => {
  it('T12 the default DB path honours IGRIS_BRAIN_DIR, then HOME', () => {
    expect(resolveDbPath()).toBe(join(dir, 'memory', 'knowledge.db'));
    delete process.env.IGRIS_BRAIN_DIR;
    expect(resolveDbPath()).toBe(join(dir, '.igris', 'memory', 'knowledge.db'));
    expect(resolveDbPath('/x/y.db')).toBe('/x/y.db');
  });
  it('T13 --weeks N is complete UTC Monday weeks ending at the current Monday; --since/--until override', () => {
    const sun = new Date('2026-12-06T12:00:00Z');
    expect(resolveWindow([], sun)).toEqual({ since: '2026-11-23', until: '2026-11-30' });
    expect(resolveWindow(['--weeks', '4'], sun)).toEqual({ since: '2026-11-02', until: '2026-11-30' });
    expect(resolveWindow([], new Date('2026-11-30T00:30:00Z'))).toEqual({ since: '2026-11-23', until: '2026-11-30' });
    expect(resolveWindow(['--since', '2026-11-08', '--until', '2026-12-07'], sun)).toEqual({ since: '2026-11-08', until: '2026-12-07' });
  });
  it('T14 usage errors exit 2: missing DB, non-git repo, bad date', () => {
    const sink = () => undefined;
    expect(runCli(['--db', join(dir, 'nope.db'), '--repo', repo, '--since', SINCE, '--until', UNTIL], sink)).toBe(2);
    expect(runCli(['--db', dbPath, '--repo', join(dir, 'memory'), '--since', SINCE, '--until', UNTIL], sink)).toBe(2);
    expect(runCli(['--db', dbPath, '--repo', repo, '--since', '2026-13-40', '--until', UNTIL], sink)).toBe(2);
    expect(runCli(['--db', dbPath, '--repo', repo, '--since', UNTIL, '--until', SINCE], sink)).toBe(2);
    const base = ['--db', dbPath, '--repo', repo];
    expect(safeCli([...base, '--since', SINCE, '--until', SINCE]).code, 'since == until').toBe(2);
    expect(safeCli([...base, '--since', '2026-02-31', '--until', UNTIL]).code, 'Feb 31 parses as Mar 3').toBe(2);
    expect(safeCli([...base, '--since', SINCE, '--until', '2026-12-32']).code, 'bad until').toBe(2);
    const noRepo = safeCli(['--db', dbPath, '--since', SINCE, '--until', UNTIL]);
    expect(noRepo.code, 'no --repo').toBe(2);
    // Refused as a USAGE error, not by the later git-dir probe (which also exits 2).
    expect(noRepo.out).toMatch(/^usage: /);
    const junk = join(dir, 'junk.db');
    writeFileSync(junk, 'this is not a sqlite database\n'.repeat(40));
    const j = safeCli(['--db', junk, '--repo', repo, '--since', SINCE, '--until', UNTIL]);
    expect(j.code, 'non-SQLite --db').toBe(2);
    expect(j.out).toMatch(/could not be opened read-only/);
    expect(safeCli(['--db', join(dir, 'memory'), '--repo', repo, '--since', SINCE, '--until', UNTIL]).code, 'directory --db').toBe(2);
    // A ref that is not a commit: missing, and an unborn branch.
    const noRef = safeCli([...base, '--ref', 'nosuch', '--since', SINCE, '--until', UNTIL]);
    expect(noRef.code, '--ref nosuch').toBe(2);
    expect(noRef.out).toMatch(/does not resolve/);
    const unborn = join(dir, 'unborn');
    execFileSync('git', ['init', '-q', '-b', 'develop', unborn], { encoding: 'utf-8', timeout: GIT_TIMEOUT_MS });
    expect(safeCli(['--db', dbPath, '--repo', unborn, '--since', SINCE, '--until', UNTIL]).code, 'unborn ref').toBe(2);
    // A `-`-leading value never reaches git as an option: `git log --output=<f>` would write <f>.
    const leak = join(dir, 'leak.txt');
    const inj = safeCli([...base, '--ref', `--output=${leak}`, '--since', SINCE, '--until', UNTIL]);
    expect(inj.code, '--ref --output=').toBe(2);
    // Refused by the argv check, before ANY git call (the later ref verify would
    // also refuse this one, but it is not the guard).
    expect(inj.out, '--ref --output= refused as usage').toMatch(/^usage: /);
    expect(existsSync(leak), 'leak.txt written').toBe(false);
    // A `-`-leading value on a flag that has no later guard.
    expect(safeCli([...base, '--since', SINCE, '--until', UNTIL, '--project', '-x']).code, '--project -x').toBe(2);
    // --weeks: an integer 1..520 (no --since/--until, so --weeks drives the window).
    for (const w of ['abc', '1e9', '1.5', '0', '521']) expect(safeCli([...base, '--weeks', w]).code, `--weeks ${w}`).toBe(2);
    expect(safeCli([...base, '--weeks', '520']).code, '--weeks 520').toBe(0);
    // Unknown flag, a value flag as the last token, an empty value.
    expect(safeCli([...base, '--since', SINCE, '--until', UNTIL, '--jsn']).code, 'unknown flag').toBe(2);
    expect(safeCli([...base, '--until', UNTIL, '--since']).code, 'value flag last').toBe(2);
    expect(safeCli([...base, '--since', SINCE, '--until', UNTIL, '--project', '']).code, 'empty --project').toBe(2);
    // A readable SQLite file without the brain schema: 0 bytes, and another app's DB.
    const empty = join(dir, 'empty.db');
    writeFileSync(empty, '');
    const other = join(dir, 'other-app.db');
    new Database(other).exec('create table t(x)').close();
    for (const p of [empty, other]) {
      const r = safeCli(['--db', p, '--repo', repo, '--since', SINCE, '--until', UNTIL]);
      expect(r.code, p).toBe(2);
      expect(r.out, p).toMatch(/not an igris brain/);
    }
  });
  it('T14b --project and --ref default to igris-ai and develop', () => {
    const r = safeCli(['--db', dbPath, '--repo', repo, '--since', SINCE, '--until', UNTIL, '--json']);
    expect(r.code).toBe(0);
    expect(r.out.trimStart()[0], '--json output').toBe('{');
    expect(JSON.parse(r.out)).toMatchObject({ project: 'igris-ai', ref: 'develop' });
    // A non-default --ref reaches the audit itself, not just the up-front check.
    const s = safeCli(['--db', dbPath, '--repo', repo, '--ref', 'side', '--since', SINCE, '--until', UNTIL, '--json']);
    expect(s.code).toBe(0);
    expect(JSON.parse(s.out)).toMatchObject({ ref: 'side', head_sha: sha.side });
  });
  it('T20 a --ref that is also a tracked path (branch docs beside docs/) is read as a revision', () => {
    const side = safeCli(['--db', dbPath, '--repo', repo, '--ref', 'side', '--since', SINCE, '--until', UNTIL, '--json']);
    const docs = safeCli(['--db', dbPath, '--repo', repo, '--ref', 'docs', '--since', SINCE, '--until', UNTIL, '--json']);
    expect(docs.code, '--ref docs').toBe(0);
    expect(docs.out.trimStart()[0], '--json output').toBe('{');
    const got = JSON.parse(docs.out) as Audit;
    const want = JSON.parse(side.out) as Audit;
    expect(got.head_sha).toBe(sha.side);
    expect(got.chores.map((c) => c.sha)).toEqual(want.chores.map((c) => c.sha));
    expect(got.chores.length).toBeGreaterThan(0);
    expect(got.diffstat).toEqual(want.diffstat);
    // `(none on <ref>)` names the ref asked for; the commit is the same.
    const norm = (s: string) => s.replace(/^\(none on (docs|side)\)$/, '(none on REF)');
    expect(got.unreviewed.map((r) => [r.brief_id, norm(r.closing_sha)])).toEqual(want.unreviewed.map((r) => [r.brief_id, norm(r.closing_sha)]));
  });
  it('T15 the markdown carries the header contract and the four sections', () => {
    const md = renderAuditMarkdown(audit);
    for (const s of ['query_only=1', 'Blind spot', 'JUDGMENT', 'unattributed-review', 'DOCUMENTING',
      '## 1. Unreviewed closes', '## 2. Closes without a fresh reviewer', '## 3. Brief-less commits', '## 4. Diffstat vs registered size',
      '## Diagnostics', `HEAD ${sha.late}`, '(none on develop)', 'OVER(>10)',
      '- Window: 2026-11-30 .. 2026-12-07 (UTC, until exclusive)',
      `- Generated: ${audit.generated_at}`,
      '## 1. Unreviewed closes (20)', '## 2. Closes without a fresh reviewer (5)', '## 3. Brief-less commits (5)',
      '## 4. Diffstat vs registered size (15)',
      'reviewer stops excluded by the phase or shadow filter in window: 6',
      'reviewer stops with unresolvable project in window: 3',
      'closing footer gets no §4 row',
      'reviewer stops with unresolvable project whose brief_id matches a listed brief: 1',
      // One full row per section (cell escaping, short shas, effort cell, shared(n)).
      '| misc.1 | 2026-12-02 10:00:00 | (none) (null) | (no build row) | (not a brief id) |  |',
      '| FR-5 | 2026-12-02 10:00:00 | S (S) | 2026-12-01 10:00:00 | (none on develop) |  |',
      `| FR-13 | no-review | 2026-12-02 10:00:00 | ${short(sha.c13b)} |`,
      `| ${short(sha.ten)} | ${chore('ten')?.date} | chore: ten \\| c | 10 | 0 | 1 |  |  |`,
      `| ${short(sha.start)} | FR-27 FR-28 shared(2) | 400 | M | M, S | ok |`]) {
      expect(md, s).toContain(s);
    }
  });
  it('T15b an empty section renders (none)', () => {
    expect(renderAuditMarkdown({ ...audit, no_review: [] })).toContain('## 2. Closes without a fresh reviewer (0)\n(none)');
  });
  it('T16 --json emits the audit object', () => {
    let out = '';
    expect(runCli([...CLI_ARGS(), '--json'], (s) => (out += s))).toBe(0);
    expect(out.trimStart()[0], '--json output').toBe('{');
    const got = JSON.parse(out) as Audit;
    expect(got.unreviewed.map((r) => r.brief_id)).toEqual(listed());
    expect(got.chores).toHaveLength(5);
    expect(got.head_sha).toBe(sha.late);
    expect(audit.generated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const db = openAuditDb(dbPath);
    try {
      expect(buildAudit(db, { ...OPTS(), generatedAt: 'G' }).generated_at).toBe('G');
    } finally {
      db.close();
    }
  });
  it('T16c an empty window lists nothing and renders (none)', () => {
    const db = openAuditDb(dbPath);
    try {
      const a = buildAudit(db, { ...OPTS(), since: '2025-01-06', until: '2025-01-13' });
      expect([a.unreviewed, a.no_review, a.chores, a.diffstat].map((l) => l.length)).toEqual([0, 0, 0, 0]);
      expect(renderAuditMarkdown(a)).toContain('## 3. Brief-less commits (0)\n(none)');
    } finally {
      db.close();
    }
  });
  it('T18 a whole-history log over 1 MiB is read (maxBuffer, not the 1 MiB default)', () => {
    const big = join(dir, 'bigrepo');
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_DATE: '2026-12-01T09:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T09:00:00Z' };
    const g = (args: string[]) => execFileSync('git', ['-c', `core.hooksPath=${join(dir, 'no-hooks')}`, '-c', 'user.name=fixture',
      '-c', 'user.email=fixture@igris.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: big, env, encoding: 'utf-8', timeout: GIT_TIMEOUT_MS });
    mkdirSync(big, { recursive: true });
    g(['init', '-q', '-b', 'develop']);
    const msg = join(dir, 'big-msg.txt');
    writeFileSync(msg, 'chore: big body\n\n' + ('x'.repeat(79) + '\n').repeat(16_000)); // 1.28 MB
    g(['commit', '--allow-empty', '-q', '-F', msg]);
    const db = openAuditDb(dbPath);
    let got: Audit | undefined;
    let err = '';
    try {
      got = buildAudit(db, { ...OPTS(), repo: big });
    } catch (e) {
      err = String((e as Error).message).split('\n')[0]; // ENOBUFS under a 1 MiB maxBuffer
    } finally {
      db.close();
    }
    expect(err).toBe('');
    expect(got?.chores.map((c) => c.subject)).toEqual(['chore: big body']);
  });
  it('T17 the entrypoint runs runCli: --sql exits 0 with the listing, no arguments exit 2', () => {
    const root = resolve(import.meta.dirname, '../..');
    const tsx = join(root, 'node_modules', '.bin', 'tsx');
    expect(existsSync(tsx)).toBe(true);
    // Measured: one tsx start of this script takes ~1-2 s; 60 s bounds a hang (TD-336).
    const sql = spawnSync(tsx, ['scripts/td499_weekly_audit.ts', '--sql'], { cwd: root, encoding: 'utf-8', timeout: 60_000 });
    expect(sql.status).toBe(0);
    expect(sql.stdout).toBe(auditSqlListing());
    const none = spawnSync(tsx, ['scripts/td499_weekly_audit.ts'], { cwd: root, encoding: 'utf-8', timeout: 60_000 });
    expect(none.status).toBe(2);
  }, 130_000);
});
