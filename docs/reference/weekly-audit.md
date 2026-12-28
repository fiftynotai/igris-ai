# Weekly review-coverage audit (TD-499)

**What this is.** Phase 0-lite audits the independence invariant instead of
enforcing it (REPORT §4.1 #1, §4.9). This audit is the weekly read that would
notice a brief closed without review, and the listing that DECISIONS rows 13
(`--no-review`) and 26 (brief-less chores) require. It lists:

1. **Unreviewed closes** — briefs that reached Done in the window with no
   counted reviewer stop after their last build event and no `independence:`
   record.
2. **Closes without a fresh reviewer** — briefs whose Agent Log holds an
   `independence:` record, with its kind (no-review, solo or other) and the
   closing commit.
3. **Brief-less commits** — non-merge commits on the ref with no closing
   footer: lines excluding lockfiles, the row 26 cap mark (`OVER(>10)`), and any
   brief ids the message mentions (`refs`). A declared chore also shows its
   kind and its changed paths.
4. **Diffstat vs registered size** — for each closing commit, non-test,
   non-doc, non-lockfile lines against the brief's folded effort, flagged
   `OVER`, `UNDER` or `NOSIZE`.

It enforces nothing: no gate, no receipt (Phase 0-full, REPORT §7.4).

---

## 1. Where it lives and how it runs (AC7)

**Location:** `brain-mcp-server/scripts/td499_weekly_audit.ts`. It is not a
section of `igris kpi`, not a `/scan` line, and not under `core/`.

**Altitude test** ("would a consumer with a fresh install benefit?"): **not
today.**

- Lists 1 and 2 read `independence:` records. Only `/do` writes them (FR-279),
  and since the D1 trial was stopped (2026-12-24) `/do` runs only when it is
  asked for by name (TD-537).
- List 3 reads the igris-ai `develop` branch model. Its `chore`
  column is filled only in a project that has an `.igris-chores` (FR-280).
- The shadow-review exclusion exists only for the igris-ai D1 trial (TD-501).

So every list is a framework-dev instrument, made for the D1 trial. The altitude
rule puts that in project scope or automation, not `cli/`.

**`/scan` rejected:** `core/skills/scan/SKILL.md` ships to consumers, and a line
there would call a script their installs do not have.

**Byte cost: 0 B.** The `td<N>_` prefix is pruned from the CLI bundle by
BR-101 (`cli/scripts/copy-templates.sh`), and the test sits under
`scripts/__tests__/`, which TD-298 prunes. An `igris kpi` section would have
cost an estimated 1.8–2.5 KB packed against the TD-374 ceiling.

**Cross-package import.** The script imports `EFFORT_FOLD_SQL` and
`DONE_FOLD_SQL` from `cli/src/lib/kpi-read.ts` (type-only imports there; tsx and
vitest resolve it), so it is not a fourth reader of the effort token rule. The
"zero cross-imports" boundary is about shipped runtime, and this script never
ships.

**Weekly run.** After merge, the operator creates a machine-local schedule
(`igris_schedule_create`, `handler_type: shell`, cron `0 8 * * 1`) whose command
is:

```
cd <repo>/brain-mcp-server && npx tsx scripts/td499_weekly_audit.ts \
  --project igris-ai --repo <repo> --ref develop --weeks 1 \
  > ~/.igris/projects/igris-ai/audits/weekly-$(date -u +%F).md
```

- Creating the schedule is a live-brain write, so it is an operator step and
  not part of any build or test.
- Schedules are machine-local and fire only while a brain process is up
  (TD-361). The fallback is a manual run.

**Promotion path.** The file is laid out like `kpi-read.ts`: pure SQL
constants, plus `buildAudit(db, opts)`, `renderAuditMarkdown` and
`auditSqlListing`. Moving it into `igris kpi --audit` is mechanical. Re-run the
altitude test before you promote it.

---

## 2. Running it

```
cd brain-mcp-server
npx tsx scripts/td499_weekly_audit.ts --repo <git dir> [--ref develop] [--project igris-ai] \
  [--weeks N | --since YYYY-MM-DD --until YYYY-MM-DD] [--db <path>] [--json]
npx tsx scripts/td499_weekly_audit.ts --sql
```

- **Window:** `--weeks N` (default 1) means complete UTC Monday weeks ending at
  the current Monday, so the current partial week is excluded. `--since` and
  `--until` override it, and `--until` is exclusive.
- **Brain:** `--db`, else `$IGRIS_BRAIN_DIR/memory/knowledge.db`, else
  `~/.igris/memory/knowledge.db`.
- **Exit codes:** 0 after a read. 2 on any of these:
  - a usage error: an unknown flag, a value flag with a missing, empty or
    `-`-leading value (so `--ref --output=<file>` never reaches git as an
    option), or `--weeks` outside 1..520;
  - a missing, unreadable or non-SQLite brain, or a SQLite file without the brain
    schema ("not an igris brain": every statement is prepared at open);
  - a non-git `--repo`, or a `--ref` that does not resolve to a commit;
  - a shallow clone (its boundary commit's diffstat would count every file as
    added);
  - any partial clone.
- **Partial clones are refused up front, whatever the git version.** The audit
  never fetches. `GIT_NO_LAZY_FETCH=1` stays in the environment as
  defense-in-depth, but a git that ignores it would fetch lazily, writing
  `.git/objects` and using the network, so the audit does not rely on it. The
  supported input is a full clone.
- **Reproducing a figure:** `--sql` prints the `.parameter set` preamble, every
  statement verbatim (the effort fold interpolated), every git command, and
  the definitions and thresholds. The SQL is deliberately not pasted here, so it
  cannot drift. Paste the preamble and a statement into `sqlite3 -readonly
  ~/.igris/memory/knowledge.db`, editing only the text inside the inner single
  quotes of each `.parameter set` line:

  ```
  .parameter set :since "'2026-11-30'"
  ```

  Keep the `"'…'"` form. The sqlite3 shell strips a bare `'2026-11-30'` and
  evaluates `2026-11-30` as arithmetic, so `:since` binds the integer 1985 and
  lists 1 and 2 silently return no rows (measured on sqlite3 3.51.0). Inside a
  value, write `''` for `'` and `\"` for `"` (the `:ids` JSON array needs the
  latter). T19 runs the printed listing through the sqlite3 shell against the
  fixture brain and compares every statement's rows with the audit's.

**Read-only.** The brain opens `{readonly: true, fileMustExist: true}` with
`query_only = ON`, and the header prints the read-back (`query_only=1`). There
is no read-write fallback: a brain the script cannot open read-only exits 2.

Git is only read: the script runs `rev-parse`, `log`, `show`, `cat-file` and `config
--get-regexp`, which do not otherwise write. Every git spawn carries two variables:

- `GIT_NO_LAZY_FETCH=1` closes the one real write path. On a partial clone,
  `show --numstat` would otherwise lazily fetch missing blobs into
  `.git/objects`.
- `GIT_OPTIONAL_LOCKS=0` is defense-in-depth only. None of these commands
  refreshes the index or takes an optional lock.

---

## 3. Definitions (printed in every report header)

- **Last diff change:** `MAX(created_at)` of any `agent_events` row with agent
  `forger` or `mender` for the brief, excluding phase `DOCUMENTING`, or of a
  `start` row with agent `orchestrator` and phase `BUILDING`. `/do` writes such a
  row when a build or a fix begins. If a brief has no build row, any counted
  review qualifies.
- **Counted review:** all four must hold.
  - agent `warden` or `sentinel`
  - `event_type = 'stop'`
  - phase `TESTING` or `REVIEWING`
  - no `metadata.shadow`

  A stop with a FAIL or REJECT result still counts, because AC1 is literal.
  Warden emits `error`, not `stop`, on REJECT.
- **Event project:** `COALESCE(agent_events.project, instances.project_slug via
  instance_id)`.
  - 258 of 7,762 live rows had a NULL `project` on 2026-12-06, so dropping them
    would falsely list reviewed briefs.
  - A reviewer stop whose project still resolves to NULL is not counted. A listed
    brief with such a stop after its anchor carries the note
    `unattributed-review`, and the diagnostics count them.
- **Record:** an `| independence:` cell under the first `## Agent Log` or
  `### Agent Log` heading line, matched lowercased. The same words inside a
  sentence are not read. List 2 shows every record with its kind: no-review,
  solo, or other for any other wording.
- **Closing commit:** a footer matched by a TS port of
  `core/git-hooks/commit-msg`'s two-stage grammar (`closes|fixes #ID`, with the
  ids validated as whole words). `Refs #X` is not a footer. The hook, the shell
  reader `core/scripts/brief_closes.sh` and this port are tested on one table,
  `test/fixtures/closing-footers.tsv`.
- **Dates:**
  - The Done date is `brief_status.updated_at` of a Done row, so an edit after
    Done moves it.
  - The window filters on committer date in the script. git returns the ref's
    whole history: `--since` stops the walk at the first older-dated commit
    (a rebase, `--committer-date` or clock skew) and would drop every in-window
    commit behind it.
  - Brain event times and commit times are never compared, because work is
    built in a worktree and committed later.

**Blind spot (printed in every report).** Edits that emit no build row are
invisible:

- a `/do` build or fix whose BUILDING mark was not written
- APPROVE-WITH-EDITS record edits
- document-agent and DOCUMENTING-phase forger edits
- COMMITTING-phase CHANGELOG and MAINTAINING edits
- hand edits between the last review and the commit

A merge commit's closing footer gets no list 4 row (lists 3 and 4 read non-merge
commits only). Its brief's closing sha may be the merge, and the merged work
commits appear in list 3.

---

## 4. Thresholds (JUDGMENT, labelled so in the output)

- **Lockfiles** (excluded from every count; a declared chore has its own rule,
  see list 3):
  - `package-lock.json`, `npm-shrinkwrap.json`
  - `yarn.lock`, `pnpm-lock.yaml`, `bun.lock`, `bun.lockb`
  - `Cargo.lock`, `Gemfile.lock`, `poetry.lock`, `uv.lock`
  - `composer.lock`, `pubspec.lock`, `Podfile.lock`, `go.sum`
- **List 3:**
  - Lines are added + deleted, and binary entries count 0 (shown in `bin`).
  - A rename counts as a full delete plus a full add (`--no-renames`), so a
    pure move of 300 lines counts 600. Paths are read unquoted (`-z`), so a
    non-ASCII doc or lockfile path is classified correctly.
  - A commit over 10 lines is marked `OVER(>10)`.
  - The list holds every brief-less commit. `chore` shows the kind of a declared
    chore (FR-280) and is empty for the others. `paths` is filled for declared
    chores only.
  - A declared chore has a `Chore:` line and an `.igris-chores` in the commit
    before it. Without that file the line is plain text, for the hook too.
  - The lockfiles of a declared chore are the modified files on the `lock` lines
    of that `.igris-chores`, as in the hook. The names above do not apply to it.
  - Lines are counted with git's default algorithm, whatever `diff.algorithm`
    says, because the hook counts that way.
  - The hook refuses a chore over the limit. `OVER` on a declared chore means
    that the hook did not run, or that it measured the change from another
    commit: a rebase came after it, or it missed an amend
    (`core/enforcement/chore-path.md`). Look at the commit.
  - The audit does not repeat the hook's other checks. A path that is not on the
    list, a mode change or a binary file gets no mark; read `paths` and `bin`.
  - The same path in several rows of one week is the sign of one change cut
    into pieces. Nothing counts this; read the column.
  - Under the table, each declared chore that changed such a lockfile gets one
    line that says CI was not checked, and how to look.
- **List 4 path classes:**
  - Tests: a `__tests__/`, `test/`, `tests/`, `fixtures/` or `spec/` segment,
    or a basename matching `*.test.*`, `*.spec.*` or `*.bats`.
  - Docs: `docs/**`, or a basename matching `CHANGELOG*`, `README*`,
    `LICENSE*`, `MAINTAINING.md` or `CONTRIBUTING.md`.
  - Other `.md` files count as source, because prompts are the product here.
- **List 4 bands and flags:**
  - Band upper bounds: XS 30, S 150, M 500, L 1500, XL unbounded.
  - `OVER`: lines > 2 × the band's upper bound.
  - `UNDER`: L or XL with ≤ 30 lines.
  - `NOSIZE`: no canonical size.
  - A commit closing several ids is shown as `shared(n)` and judged on its total
    against the largest registered size.

---

## 5. Input contracts

- **TD-501 (shadow review):** a shadow record written to `agent_events` MUST use
  agent `shadow-sentinel`, phase `SHADOW` and `metadata.shadow = true`.
  - Any one of the three keeps it out of list 1; all three are required.
  - A record stored outside `agent_events` is never read.
- **`/do` (`--no-review`, solo; FR-279):**
  - The choice is an Agent Log table row under `## Agent Log` whose Event cell
    starts with `independence: none (operator accepted)` or
    `independence: operator`. `core/skills/do/review-and-land.md` part 4 holds
    both rows, and `test/do_shape_skills.test.bash` S8 compares them with the
    script's search texts.
  - The session builds without a forger event. Its BUILDING mark takes that
    place, so a fix after the last review shows up in list 1.
- **FR-280 (chore marker):** `parseChore` reads the `Chore: <kind>` line by the
  same rule as the `commit-msg` hook. T23 and the hook's suite share the table
  `test/fixtures/chore-markers.tsv`, and T24 compares the cap of 10 lines.
  `choreLocks` reads the `lock` lines from the commit before the chore (T25).

The contract row is in `MAINTAINING.md` (TD-499). A footer-grammar change in
`commit-msg` sweeps `core/scripts/brief_closes.sh`, `parseClosingIds` and the
shared table `test/fixtures/closing-footers.tsv`, which T7 reads.

---

## 6. Baseline

The first run, over the 4 weeks before the D1 trial (2026-11-08 .. 2026-12-07),
is recorded in brief TD-499 as the pre-trial baseline (AC9).
