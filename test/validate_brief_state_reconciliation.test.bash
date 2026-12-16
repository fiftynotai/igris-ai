#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# Tests for scripts/validate_brief_state_reconciliation.sh (TD-257).
#
# The validator reads brief_status.status/phase from a brain DB and cross-checks
# git history for closing commits, flagging status<->phase<->git contradictions:
#   C1 Done-but-not-COMPLETE  (status=Done, phase != COMPLETE)
#   C2 Done-but-no-commit     (status=Done, class NONE in brief_integration.sh)
#   C3 committed-but-open      (closing commit exists, status IN (Ready,Draft))
# The classes themselves are tested in test/brief_integration.test.bash.
#
# It is fail-open (exit 0 silent) when sqlite3/DB absent or no rows, and honors
# BRAIN_DB / REPO_DIR / PROJECT env overrides for test injection. Each test
# builds a throwaway brain DB + git repo so the live repo/DB is never touched.

load test_helper
load sql_escape_helpers

setup() {
  VALIDATOR="$IGRIS_ROOT/scripts/validate_brief_state_reconciliation.sh"
  [ -x "$VALIDATOR" ] || skip "validator missing or not executable at $VALIDATOR"

  SCRATCH="$TEST_TEMP_DIR/recon_$BATS_TEST_NUMBER"
  mkdir -p "$SCRATCH"
  FIXTURE_DB="$SCRATCH/knowledge.db"
  FIXTURE_REPO="$SCRATCH/repo"
  FIXTURE_PROJECT="repo"
}

teardown() {
  [ -d "$SCRATCH" ] && rm -rf "$SCRATCH"
  cleanup_test_temp_dir
}

# Create a minimal brief_status table in the fixture DB. Mirrors the canonical
# columns the validator SELECTs (brief_id, status, phase) under the real schema's
# project FK + NOT NULL shape.
init_fixture_db() {
  command -v sqlite3 >/dev/null 2>&1 || skip "sqlite3 not available"
  sqlite3 "$FIXTURE_DB" <<'SQL'
CREATE TABLE brief_status (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  phase TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
SQL
}

# seed_brief <brief_id> <status> <phase>
seed_brief() {
  local bid="$1" status="$2" phase="$3"
  sqlite3 "$FIXTURE_DB" \
    "INSERT INTO brief_status (project, brief_id, title, status, phase)
       VALUES ('$(sql_q "$FIXTURE_PROJECT")', '$bid', 'T $bid', '$status', '$phase');"
}

# Initialize a fixture git repo (no commits yet).
init_fixture_repo() {
  command -v git >/dev/null 2>&1 || skip "git not available"
  mkdir -p "$FIXTURE_REPO"
  git -C "${FIXTURE_REPO:?}" init -q
  git -C "${FIXTURE_REPO:?}" config user.email "t@t.dev"
  git -C "${FIXTURE_REPO:?}" config user.name "Test"
}

# make_closing_commit <brief_id> — a commit whose message references the brief.
make_closing_commit() {
  local bid="$1"
  echo "$bid" >> "$FIXTURE_REPO/log.txt"
  git -C "${FIXTURE_REPO:?}" add -A
  git -C "${FIXTURE_REPO:?}" commit -q -m "feat(x): do the thing

closes #$bid"
}

# Run the validator against the fixtures.
run_validator() {
  run env BRAIN_DB="$FIXTURE_DB" REPO_DIR="$FIXTURE_REPO" PROJECT="$FIXTURE_PROJECT" \
    bash "$VALIDATOR"
}

@test "validator is executable and shellcheck-clean" {
  [ -x "$VALIDATOR" ]
  if command -v shellcheck &> /dev/null; then
    run shellcheck "$VALIDATOR"
    assert_success
  else
    skip "shellcheck not available"
  fi
}

@test "literal-pin: names all three contradiction classes + the canonical phase enum" {
  # A future edit that silently drops a class (or the shared phase constant)
  # fails this test.
  run grep -c "C1" "$VALIDATOR"; [ "$status" -eq 0 ]
  run grep -c "C2" "$VALIDATOR"; [ "$status" -eq 0 ]
  run grep -c "C3" "$VALIDATOR"; [ "$status" -eq 0 ]
  grep -q "Done-but-not-COMPLETE" "$VALIDATOR"
  grep -q "Done-but-no-commit" "$VALIDATOR"
  grep -q "committed-but-open" "$VALIDATOR"
  # The shared phase enum constant TD-238 will source.
  grep -q "CANONICAL_PHASES" "$VALIDATOR"
  grep -q "TERMINAL_PHASE" "$VALIDATOR"
}

@test "positive: clean DB (every Done row is COMPLETE + committed) passes" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-100" "Done" "COMPLETE"
  make_closing_commit "FR-100"
  # An in-flight brief satisfies the invariant vacuously (not flagged).
  seed_brief "FR-101" "In Progress" "BUILDING"
  # A Ready brief with no commit is simply unbuilt (not flagged).
  seed_brief "FR-102" "Ready" "INIT"

  run_validator
  assert_success
  assert_output_contains "reconciliation clean"
}

@test "negative C1: Done but phase=COMMITTING is flagged" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-200" "Done" "COMMITTING"
  make_closing_commit "FR-200"   # commit exists, so ONLY C1 should fire

  run_validator
  assert_failure
  assert_output_contains "C1"
  assert_output_contains "FR-200"
  # C2 must NOT fire — a commit exists for this brief.
  run bash -c "echo '$output' | grep 'C2.*FR-200' || true"
  [ -z "$output" ]
}

@test "negative C2: Done + COMPLETE but no closing commit is flagged" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-300" "Done" "COMPLETE"
  # No commit referencing FR-300.

  run_validator
  assert_failure
  assert_output_contains "C2"
  assert_output_contains "FR-300"
}

@test "negative C3: closing commit exists but status=Ready is flagged (#811 inverse)" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-400" "Ready" "INIT"
  make_closing_commit "FR-400"

  run_validator
  assert_failure
  assert_output_contains "C3"
  assert_output_contains "FR-400"
}

@test "Archived is treated as terminal (C1 fires when phase != COMPLETE)" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-500" "Archived" "SUPERSEDED"
  make_closing_commit "FR-500"

  run_validator
  assert_failure
  assert_output_contains "C1"
  assert_output_contains "FR-500"
}

@test "fail-open: nonexistent BRAIN_DB path exits 0 with no output" {
  # No DB created at all.
  init_fixture_repo
  run env BRAIN_DB="$SCRATCH/does-not-exist.db" REPO_DIR="$FIXTURE_REPO" \
    PROJECT="$FIXTURE_PROJECT" bash "$VALIDATOR"
  assert_success
  [ -z "$output" ]
}

@test "fail-open: empty DB (no rows for project) exits 0" {
  init_fixture_db
  init_fixture_repo
  # No briefs seeded.
  run_validator
  assert_success
  [ -z "$output" ]
}

@test "fail-open: sqlite3 simulated-absent exits 0 with no output" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-600" "Done" "COMMITTING"   # a contradiction that WOULD flag

  # Simulate sqlite3 absence WITHOUT breaking the rest of PATH: build a curated
  # bin dir that symlinks every command the validator + bash need EXCEPT
  # sqlite3, then point PATH at it alone so `command -v sqlite3` fails.
  local fakebin="$SCRATCH/curatedbin"
  mkdir -p "$fakebin"
  for cmd in bash sh git grep sed tr basename dirname realpath cat env head; do
    local p
    p="$(command -v "$cmd" 2>/dev/null || true)"
    [ -n "$p" ] && ln -sf "$p" "$fakebin/$cmd"
  done

  run env PATH="$fakebin" BRAIN_DB="$FIXTURE_DB" REPO_DIR="$FIXTURE_REPO" \
    PROJECT="$FIXTURE_PROJECT" "$fakebin/bash" "$VALIDATOR"
  assert_success
  [ -z "$output" ]
}

@test "env override: PROJECT scopes the query (other projects ignored)" {
  init_fixture_db
  init_fixture_repo
  # Seed a contradiction under a DIFFERENT project — must NOT be flagged when
  # PROJECT points at the fixture project.
  sqlite3 "$FIXTURE_DB" \
    "INSERT INTO brief_status (project, brief_id, title, status, phase)
       VALUES ('other-proj', 'FR-700', 'T', 'Done', 'COMMITTING');"
  # And a clean row under the queried project.
  seed_brief "FR-701" "Done" "COMPLETE"
  make_closing_commit "FR-701"

  run_validator
  assert_success
  assert_output_contains "reconciliation clean"
}

@test "pre-commit integration: contradiction surfaces a WARN but does NOT block" {
  # Simulate the pre-commit run block's WARN downgrade: the validator exits 1
  # internally, but the hook block (modeled here) must still exit 0.
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-800" "Done" "COMMITTING"
  make_closing_commit "FR-800"

  run env BRAIN_DB="$FIXTURE_DB" REPO_DIR="$FIXTURE_REPO" PROJECT="$FIXTURE_PROJECT" \
    bash -c '
      if ! bash "'"$VALIDATOR"'"; then
        echo "[pre-commit] Brief-state contradictions surfaced above (WARN only — not blocking)."
      fi
      exit 0
    '
  assert_success
  assert_output_contains "C1"
  assert_output_contains "WARN only"
}

# ===========================================================================
# TD-333 — the widened terminal arm, and the negative controls that prove
# each half of the widening is load-bearing.
# ===========================================================================

# Write a copy of the validator with its terminal `case` arm NARROWED back to
# the pre-TD-333 vocabulary, for use as a negative control. Proves the mutation
# actually landed before returning — a control that silently failed to mutate
# would "pass" for the wrong reason.
narrowed_validator() {
  local out="$SCRATCH/validator_narrow.sh"
  sed 's/^    done|archived|completed|complete)$/    done|archived)/' \
    "$VALIDATOR" > "$out"
  # ARM CHECK: the file must actually differ, and in exactly this way.
  ! cmp -s "$VALIDATOR" "$out" || return 1
  grep -q '^    done|archived)$' "$out" || return 1
  ! grep -q 'completed|complete)' "$out" || return 1
  echo "$out"
}

# The same, for the NOTATION half: strip the three `tr`/expansion fold lines so
# the case matches the raw status.
unfolded_validator() {
  local out="$SCRATCH/validator_unfolded.sh"
  sed 's/^  status_folded="\$(printf .*$/  status_folded="$status"/' "$VALIDATOR" \
    | sed '/^  status_folded="\${status_folded\/\//d' > "$out"
  ! cmp -s "$VALIDATOR" "$out" || return 1
  grep -q '^  status_folded="\$status"$' "$out" || return 1
  ! grep -q 'tr .\[:upper:\]' "$out" || return 1
  echo "$out"
}

run_with() {
  local script="$1"
  run env BRAIN_DB="$FIXTURE_DB" REPO_DIR="$FIXTURE_REPO" PROJECT="$FIXTURE_PROJECT" \
    bash "$script"
}

@test "TD-333 T12: Completed + phase=COMMITTING fires C1 (the exemption is closed)" {
  init_fixture_db
  init_fixture_repo
  # This row was TERMINAL by meaning and INVISIBLE to this validator for its
  # entire lifetime: `Completed` fell to the default arm, commented "other
  # in-flight states". 26 live rows were exempt exactly this way.
  seed_brief "FR-900" "Completed" "COMMITTING"
  make_closing_commit "FR-900"   # commit exists, so ONLY C1 should fire

  run_validator
  assert_failure
  assert_output_contains "C1"
  assert_output_contains "FR-900"
  # The report echoes the STORED spelling, not the folded key.
  assert_output_contains "status='Completed'"
}

@test "TD-333 T12 NEGATIVE CONTROL: the pre-TD-333 arm does NOT fire on Completed" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-900" "Completed" "COMMITTING"
  make_closing_commit "FR-900"

  local narrow
  narrow="$(narrowed_validator)" || return 1
  run_with "$narrow"
  # Silence, and exit 0 — the defect this widening removes.
  assert_success
  assert_output_contains "reconciliation clean"
}

@test "TD-333 T12: Complete (adjectival, 1 live row) fires C1 too" {
  init_fixture_db
  init_fixture_repo
  seed_brief "TD-001" "Complete" "DONE"
  make_closing_commit "TD-001"

  run_validator
  assert_failure
  assert_output_contains "C1"
  assert_output_contains "TD-001"
}

@test "TD-333 T12: the NOTATION fold catches DONE / in-flight spellings" {
  init_fixture_db
  init_fixture_repo
  # A terminal status in a notation the literal list never named.
  seed_brief "FR-901" "DONE" "COMMITTING"
  make_closing_commit "FR-901"

  run_validator
  assert_failure
  assert_output_contains "C1"
  assert_output_contains "FR-901"
}

@test "TD-333 T12 NEGATIVE CONTROL: without the notation fold, DONE escapes" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-901" "DONE" "COMMITTING"
  make_closing_commit "FR-901"

  local unfolded
  unfolded="$(unfolded_validator)" || return 1
  run_with "$unfolded"
  assert_success
  assert_output_contains "reconciliation clean"
}

@test "TD-333: InProgress stays VACUOUS — in-flight is not a contradiction" {
  init_fixture_db
  init_fixture_repo
  # The notation fold must not sweep an in-flight spelling into the terminal
  # arm. `inprogress` is neither terminal nor C3-eligible.
  seed_brief "BR-002" "InProgress" "BUILDING"
  seed_brief "BR-003" "In Progress" "BUILDING"
  seed_brief "BR-004" "in_progress" "BUILDING"

  run_validator
  assert_success
  assert_output_contains "reconciliation clean"
}

@test "TD-333: the three MISSING STATES stay VACUOUS — this validator does not decide" {
  init_fixture_db
  init_fixture_repo
  # Whether Cancelled/Superseded/Deferred are terminal for C1/C2 is the
  # follow-up lifecycle brief's question. Assuming an answer here would be the
  # planner deciding a brief's state (TD-311).
  seed_brief "TD-010" "Cancelled" "BUILDING"
  seed_brief "TD-011" "Superseded" "INIT"
  seed_brief "TD-012" "Deferred" "INIT"
  make_closing_commit "TD-010"

  run_validator
  assert_success
  assert_output_contains "reconciliation clean"
}

@test "TD-333: the SENTENCE and welded-payload statuses stay VACUOUS and unflagged" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-054" "Split (see FR-061, FR-062, FR-063)" "INIT"
  seed_brief "BR-128" "Done(Resolvedbydec8d1f)" "COMMITTING"

  run_validator
  assert_success
  assert_output_contains "reconciliation clean"
}

@test "TD-333 T13: C3 is IDENTICAL across the whole fold source+target corpus" {
  init_fixture_db
  init_fixture_repo

  # Every fold SOURCE and every fold TARGET, plus the C3 population. No fold
  # source or target touches Ready/Draft, so C3 must be exactly 2 — this is the
  # cheapest tripwire TD-333 has: if C3 moves, something folded that must not.
  seed_brief "FR-001" "Completed" "COMPLETE"
  seed_brief "FR-002" "Complete" "COMPLETE"
  seed_brief "FR-003" "InProgress" "BUILDING"
  seed_brief "FR-004" "Done" "COMPLETE"
  seed_brief "FR-005" "In Progress" "BUILDING"
  seed_brief "FR-006" "Archived" "COMPLETE"
  seed_brief "FR-007" "Ready" "INIT"
  seed_brief "FR-008" "Draft" "INIT"
  for b in FR-001 FR-002 FR-003 FR-004 FR-005 FR-006 FR-007 FR-008; do
    make_closing_commit "$b"
  done

  run_validator
  assert_failure
  local c3_after
  c3_after="$(printf '%s\n' "$output" | grep -c 'CONTRADICTION C3' || true)"
  [ "$c3_after" -eq 2 ] || { echo "C3 was $c3_after, expected 2"; return 1; }

  # Now apply the v25 fold to the SAME corpus (Completed/Complete -> Done,
  # InProgress -> In Progress) and re-measure. C3 must be byte-identical.
  sqlite3 "$FIXTURE_DB" \
    "UPDATE brief_status SET status='Done' WHERE LOWER(TRIM(status)) IN ('completed','complete');
     UPDATE brief_status SET status='In Progress' WHERE LOWER(TRIM(status))='inprogress';"
  run_validator
  assert_failure
  local c3_folded
  c3_folded="$(printf '%s\n' "$output" | grep -c 'CONTRADICTION C3' || true)"
  [ "$c3_folded" -eq "$c3_after" ] || {
    echo "C3 MOVED across the fold: $c3_after -> $c3_folded"; return 1;
  }
}

@test "TD-333: the retained synonyms are still in the source (do NOT clean them up)" {
  # After v25 `completed`/`complete` match zero rows locally. They stay as
  # defense in depth for igris import (a deliberate non-consumer of the ingress
  # fold) and for any writer outside the fold table. Deleting them silently
  # re-opens the exemption.
  grep -q 'done|archived|completed|complete)' "$VALIDATOR" || return 1
  grep -q 'RETAINED SYNONYMS' "$VALIDATOR" || return 1
  # ...and the C3 arm was NOT widened with a third state.
  grep -q '^    ready|draft)$' "$VALIDATOR" || return 1
}

# =============================================================================
# BR-104 (2026-09-08) — the bash-3.2 SQL-escape fail-open. The validator's
# PROJECT_SQL escape was the double-quoted `"${PROJECT//\'/\'\'}"`; under
# /bin/bash 3.2 (the interpreter the pre-commit hook's shebang selects) a
# PROJECT carrying a quote becomes `it\'\'s-proj`, sqlite3 rejects the query,
# stderr is discarded and the validator reports an EMPTY (clean) pass. The
# PROJECT here comes from the env override — the pre-commit hook invokes this
# validator with no PROJECT (all projects), so the hook path never reaches the
# site; the env override is the only input that does, and it is what the
# operator's ad-hoc runs use. This validator ALSO defaults PROJECT from REPO_DIR (TD-510: the project it resolves to) — see V1r.
# V1 runs the real validator under /bin/bash; V1m the quoted-form mutant on a
# scratch copy (RED only under /bin/bash 3.x — skipped with the reason on a
# newer interpreter); V5 is the clean-name control (real AND mutant both fire).
# =============================================================================

run_validator_bin_q() {
  run env BRAIN_DB="$FIXTURE_DB" PROJECT="$FIXTURE_PROJECT" /bin/bash "${1:-$VALIDATOR}"
}

@test "(V1) BR-104: PROJECT=it's-proj under /bin/bash -> the offender is NAMED (exit 1)" {
  init_fixture_db
  FIXTURE_PROJECT="it's-proj"
  seed_brief "FR-200" "Done" "COMMITTING"
  run_validator_bin_q
  [ "$status" -eq 1 ] || { echo "expected exit 1, got $status; output: [$output]"; return 1; }
  assert_output_contains "C1"
  assert_output_contains "FR-200"
}

@test "(V1m) BR-104 mutant: the quoted-form validator under /bin/bash 3.x reads an EMPTY PASS on V1's world (exit 0)" {
  skip_unless_bin_bash_3
  command -v python3 >/dev/null 2>&1 || skip "python3 not available"
  build_quoted_mutant "$VALIDATOR" "$SCRATCH/validator.quoted" 1 || return 1
  init_fixture_db
  FIXTURE_PROJECT="it's-proj"
  seed_brief "FR-200" "Done" "COMMITTING"
  run_validator_bin_q "$SCRATCH/validator.quoted"
  [ "$status" -eq 0 ] || { echo "mutant: expected the empty pass (exit 0), got $status; output: [$output]"; return 1; }

  # Positive control in the SAME fixture: the real validator names it.
  run_validator_bin_q
  [ "$status" -eq 1 ] || return 1
  assert_output_contains "C1"
  assert_output_contains "FR-200"
}

@test "(V5-V1) BR-104 control: the same offender under PROJECT=repo fires on the real validator AND on the quoted-form mutant" {
  command -v python3 >/dev/null 2>&1 || skip "python3 not available"
  init_fixture_db
  seed_brief "FR-200" "Done" "COMMITTING"
  run_validator_bin_q
  [ "$status" -eq 1 ] || return 1
  assert_output_contains "C1"
  assert_output_contains "FR-200"
  build_quoted_mutant "$VALIDATOR" "$SCRATCH/validator.quoted" 1 || return 1
  run_validator_bin_q "$SCRATCH/validator.quoted"
  [ "$status" -eq 1 ] || { echo "mutant on a clean name: expected exit 1, got $status"; return 1; }
  assert_output_contains "C1"
  assert_output_contains "FR-200"
}

# -----------------------------------------------------------------------------
# (V1r) The HOOK's own input. This validator defaults PROJECT to the project
#       REPO_DIR resolves to (TD-510; an unregistered repo is git-main, its
#       directory name); the pre-commit hook invokes it with no PROJECT, so a
#       repo named it's-proj reaches the site WITHOUT the env override — the
#       only validator of the five where the hook path itself can carry a quote.
# -----------------------------------------------------------------------------
@test "(V1r) BR-104: REPO_DIR whose basename is it's-proj, PROJECT unset -> C1 still named under /bin/bash" {
  init_fixture_db
  FIXTURE_PROJECT="it's-proj"
  FIXTURE_REPO="$SCRATCH/$FIXTURE_PROJECT"
  init_fixture_repo
  seed_brief "FR-200" "Done" "COMMITTING"
  make_closing_commit "FR-200"

  # TD-510: with PROJECT unset the validator resolves REPO_DIR through
  # _gate.sh, which reads the registry at $HOME/.igris — so HOME is fenced.
  mkdir -p "$SCRATCH/fakehome"
  run env -u PROJECT HOME="$SCRATCH/fakehome" IGRIS_BRAIN_DIR="$SCRATCH/fakehome/.igris" \
    BRAIN_DB="$FIXTURE_DB" REPO_DIR="$FIXTURE_REPO" /bin/bash "$VALIDATOR"
  [ "$status" -eq 1 ] || { echo "expected exit 1, got $status; output: [$output]"; return 1; }
  assert_output_contains "C1"
  assert_output_contains "FR-200"
}

# -----------------------------------------------------------------------------
# TD-468 — a LETTERED brief id enters the population. The "well-formed id"
# filter used to be `^[A-Z]+-[0-9]+$`, which silently EXEMPTED every lettered
# sub-brief (igris-ai's FR-212a..d had never once been evaluated by C1/C2/C3).
# RED at HEAD: the C1 row below is skipped and the validator reports clean.
# -----------------------------------------------------------------------------
@test "(TD-468) a lettered Done brief with phase=COMMITTING is flagged C1 (it is no longer skipped)" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-212a" "Done" "COMMITTING"
  make_closing_commit "FR-212a"   # commit exists, so ONLY C1 fires

  run_validator
  [ "$status" -eq 1 ] || { echo "expected exit 1 (C1), got $status; output: [$output]"; return 1; }
  [[ "$output" == *"C1 (Done-but-not-COMPLETE): FR-212a "* ]] || { echo "FR-212a not named: [$output]"; return 1; }
  [[ "$output" != *"C2 (Done-but-no-commit): FR-212a"* ]] || return 1
}

@test "(TD-468 control) a lettered Done brief that is COMPLETE and committed is clean; a two-letter suffix stays outside the population" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-212a" "Done" "COMPLETE"
  make_closing_commit "FR-212a"
  # Outside the admitted shape (measured population: one lowercase letter):
  # a two-letter suffix is still skipped, never evaluated.
  seed_brief "FR-212ab" "Done" "COMMITTING"

  run_validator
  [ "$status" -eq 0 ] || { echo "expected exit 0, got $status; output: [$output]"; return 1; }
  [[ "$output" == *"reconciliation clean"* ]] || return 1
}

# =============================================================================
# TD-510 — the validator reconciles the project REPO_DIR RESOLVES to.
#
# THE DEFECT. With PROJECT unset (the pre-commit hook passes none) the slug
# was `basename "$REPO_DIR"`, so a worktree whose directory name is not the
# slug reconciled a PHANTOM project with no rows and passed silently. With
# PROJECT unset the validator now sources _gate.sh (its own checkout's copy,
# then the runtime mirror) and asks `igris_resolve_project`; a tagged basename
# is the last resort when neither copy defines the resolver.
#
# WORLD (build_worktree_world). A registered main checkout `mainrepo` (slug
# recon-slug) and its linked worktree `wt-lane`: neither directory name is the
# slug. FR-300 is Done/COMMITTING under recon-slug (C1, and C2: no commit
# names it); nothing is filed under wt-lane or mainrepo. HOME is a fake home
# whose knowledge.db holds both the registry and the briefs.
#   R1   REPO_DIR=$WT, PROJECT/BRAIN_DB unset   exit 1, project 'recon-slug'  (HEAD: exit 0, silent)
#   R1d  the hook's own shape: run from $WT/scripts/ with REPO_DIR, PROJECT
#        and BRAIN_DB unset (locator rung 1, the checkout's own _gate.sh)
#                                                exit 1                        (HEAD: exit 0)
#   R2   no _gate.sh reachable                   exit 0, no error; then a row
#        filed under wt-lane is named (the tagged basename)       (control)
#   MR   the [[ TD-510 RESOLVE ]] block deleted  real exit 1, mutant exit 0
# =============================================================================

# td510_git <dir> <git args...> — fixture git: fenced identity, no hooks, no
# signing, the location variables unset.
td510_git() {
  local d="$1"
  shift
  env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR \
    git -c user.name=recon -c user.email=recon@igris.invalid -c commit.gpgsign=false \
        -c core.hooksPath=/dev/null -c init.defaultBranch=main -C "$d" "$@"
}

build_worktree_world() {
  command -v git >/dev/null 2>&1 || skip "git not available"
  command -v sqlite3 >/dev/null 2>&1 || skip "sqlite3 not available"
  SCRATCH="$(cd "$SCRATCH" && pwd -P)"
  FAKEHOME="$SCRATCH/fakehome"
  HOME_DB="$FAKEHOME/.igris/memory/knowledge.db"
  MAIN="$SCRATCH/mainrepo"
  WT="$SCRATCH/wt-lane"
  mkdir -p "$FAKEHOME/.igris/memory" "$MAIN"
  td510_git "$MAIN" init -q || return 1
  printf 'x\n' > "$MAIN/README.md"
  td510_git "$MAIN" add README.md || return 1
  td510_git "$MAIN" commit -q --no-verify -m "chore: init" || return 1
  td510_git "$MAIN" worktree add -q -b lane "$WT" || return 1
  sqlite3 "$HOME_DB" "
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL, path TEXT NOT NULL
    );
    CREATE TABLE brief_status (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL,
      brief_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
      phase TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO projects (slug, name, path) VALUES ('recon-slug', 'recon-slug', '$(sql_q "$MAIN")');
    INSERT INTO brief_status (project, brief_id, title, status, phase)
      VALUES ('recon-slug', 'FR-300', 't', 'Done', 'COMMITTING');
  " || return 1
  # Arm: the world discriminates. Both directory names differ from the slug,
  # and the worktree really is a linked worktree of the registered checkout.
  [ "$(basename "$WT")" != recon-slug ] && [ "$(basename "$MAIN")" != recon-slug ] || return 1
  [ "$(td510_git "$WT" rev-parse --path-format=absolute --git-common-dir)" = "$MAIN/.git" ] || return 1
}

# run_recon <validator> [VAR=value...] — the validator under /bin/bash with
# PROJECT and BRAIN_DB unset, HOME fenced on the fake home.
run_recon() {
  local v="$1"
  shift
  run env -u PROJECT -u BRAIN_DB -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR \
    HOME="$FAKEHOME" IGRIS_BRAIN_DIR="$FAKEHOME/.igris" "$@" /bin/bash "$v"
  echo "status=$status"
  echo "$output"
}

# stage_in_worktree — the validator and _gate.sh copied into the worktree, as
# a checkout carries them; REPO_ROOT then defaults to the worktree.
stage_in_worktree() {
  mkdir -p "$WT/scripts" "$WT/core/hooks/shared"
  cp "$VALIDATOR" "$WT/scripts/validate_brief_state_reconciliation.sh"
  cp "$IGRIS_ROOT/core/hooks/shared/_gate.sh" "$WT/core/hooks/shared/_gate.sh"
}

@test "(R1) TD-510: a worktree whose directory is not the slug reconciles the RESOLVED project (FR-300 named under recon-slug)" {
  build_worktree_world || return 1
  run_recon "$VALIDATOR" REPO_DIR="$WT"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"C1 (Done-but-not-COMPLETE): FR-300 "* ]] || return 1
  [[ "$output" == *"project 'recon-slug'"* ]] || return 1
}

@test "(R1d) TD-510: the hook's own shape, run from the worktree's scripts/ with REPO_DIR, PROJECT and BRAIN_DB unset" {
  build_worktree_world || return 1
  stage_in_worktree
  run_recon "$WT/scripts/validate_brief_state_reconciliation.sh"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"C1 (Done-but-not-COMPLETE): FR-300 "* ]] || return 1
  [[ "$output" == *"project 'recon-slug'"* ]] || return 1
}

@test "(R2) TD-510 control: with no _gate.sh reachable the validator degrades to the tagged basename and never errors" {
  build_worktree_world || return 1
  mkdir -p "$SCRATCH/lone/scripts"
  cp "$VALIDATOR" "$SCRATCH/lone/scripts/validate_brief_state_reconciliation.sh"
  # Arm: neither locator rung exists.
  [ ! -e "$SCRATCH/lone/core" ] && [ ! -e "$FAKEHOME/.igris/core" ] || return 1
  run_recon "$SCRATCH/lone/scripts/validate_brief_state_reconciliation.sh" REPO_DIR="$WT"
  [ "$status" -eq 0 ] || return 1
  [ -z "$output" ] || return 1
  # The degraded slug IS the worktree's basename: a row filed there is named.
  sqlite3 "$HOME_DB" "INSERT INTO brief_status (project, brief_id, title, status, phase)
                      VALUES ('wt-lane', 'FR-301', 't', 'Done', 'COMMITTING');"
  run_recon "$SCRATCH/lone/scripts/validate_brief_state_reconciliation.sh" REPO_DIR="$WT"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"project 'wt-lane'"* ]] || return 1
  [[ "$output" == *"FR-301"* ]] || return 1
  [[ "$output" != *"FR-300"* ]] || return 1
}

@test "(MR) TD-510 mutation: the validator without its RESOLVE block reconciles the phantom wt-lane again (exit 0)" {
  build_worktree_world || return 1
  stage_in_worktree
  local real="$WT/scripts/validate_brief_state_reconciliation.sh" mutant="$WT/scripts/mutant.sh"
  local m_real m_mut r_real r_mut
  sed '/\[\[ TD-510 RESOLVE BEGIN \]\]/,/\[\[ TD-510 RESOLVE END \]\]/d' "$real" > "$mutant"
  m_real="$(grep -c 'TD-510 RESOLVE' "$real" || true)"
  m_mut="$(grep -c 'TD-510 RESOLVE' "$mutant" || true)"
  r_real="$(grep -vE '^[[:space:]]*#' "$real" | grep -c 'igris_resolve_project' || true)"
  r_mut="$(grep -vE '^[[:space:]]*#' "$mutant" | grep -c 'igris_resolve_project' || true)"
  echo "markers: real=$m_real mutant=$m_mut; resolver calls: real=$r_real mutant=$r_mut"
  # The mutation LANDED: both markers and every live resolver call are gone.
  [ "$m_real" -eq 2 ] || { echo "the [[ TD-510 RESOLVE BEGIN/END ]] markers are absent: the mutation cannot land"; return 1; }
  [ "$m_mut" -eq 0 ] || return 1
  [ "$r_real" -ge 1 ] && [ "$r_mut" -eq 0 ] || return 1
  [ "$(wc -l < "$mutant")" -lt "$(wc -l < "$real")" ] || return 1
  run_recon "$real"
  [ "$status" -eq 1 ] || return 1
  [[ "$output" == *"project 'recon-slug'"* ]] || return 1
  run_recon "$mutant"
  [ "$status" -eq 0 ] || return 1
  [ -z "$output" ] || return 1
}

# =============================================================================
# TD-311 and FR-278: C2 and C3 read the closing footer, not a bare mention.
#
# The validator asks core/scripts/brief_integration.sh, in its own checkout, for
# each brief's class. C2 is a terminal brief of class NONE. C3 is a Ready or
# Draft brief that this repository closes.
#   G1   the seven commit texts that were reported as C3 give none; a footer does
#   G2   a declared sibling's close clears C2; without the declaration it is back
#   G3   both marker forms clear C2; indented or mid-line they do not
#   G4   a commit that only names the brief clears C2 and never gives a C3
#   G5   a Done brief closed off the branch is counted, not reported
#   G6   the check is missing or fails: C1 still runs, the output says C2 and C3
#        were not evaluated, and the clean line does not claim the invariant
#   G7   a declared sibling that cannot be read is named
#   G8   the pre-commit hook runs the validator when either script is staged
#   G9   an open brief with a closing commit is a C3 when git cannot say whether
#        the commit landed (UNCHECKED), and when it did not land
#   G10  a database that is there but cannot be read is said to be unread
# =============================================================================

# mention <text>: a commit whose body is <text>.
mention() {
  git -C "${FIXTURE_REPO:?}" commit -q --allow-empty -m "feat(x): earlier work" -m "$1"
}

# brief_body <id> <content>: the stored content of one brief.
brief_body() {
  sqlite3 "$FIXTURE_DB" "CREATE TABLE IF NOT EXISTS brief_files (project TEXT, brief_id TEXT, content TEXT);
    INSERT INTO brief_files VALUES ('$FIXTURE_PROJECT', '$1', '$(sql_q "$2")');"
}

# stage_validator: a checkout holding the validator and the two scripts it
# needs. Prints the validator's path.
stage_validator() {
  mkdir -p "$SCRATCH/co/scripts" "$SCRATCH/co/core/scripts"
  cp "$VALIDATOR" "$SCRATCH/co/scripts/"
  cp "$IGRIS_ROOT/core/scripts/brief_closes.sh" "$IGRIS_ROOT/core/scripts/brief_integration.sh" "$SCRATCH/co/core/scripts/"
  echo "$SCRATCH/co/scripts/${VALIDATOR##*/}"
}

# reported <class> <id>: the report holds that contradiction.
reported() { printf '%s\n' "$output" | grep -qF "CONTRADICTION $1 (" && printf '%s\n' "$output" | grep -F "CONTRADICTION $1 (" | grep -qwF -- "$2"; }

@test "(G1) TD-311: the seven quoted forward references give no C3; a closing footer does" {
  init_fixture_db
  init_fixture_repo
  local id
  for id in FR-112 FR-147 FR-234 TD-158; do seed_brief "$id" "Ready" "INIT"; done
  for id in TD-185 TD-260 TD-288; do seed_brief "$id" "Draft" "INIT"; done
  mention "reusable by FR-112 brief clustering"
  mention "Scaffold. Deferred (FR-147 / fast-follow)"
  mention "Cursor stays off. Promotion tracked in FR-234"
  mention "VPS hardening follow-up tracked as TD-158"
  mention "WARDEN APPROVE (3 minor follow-ups -> TD-185)"
  mention "Portable restore is tracked in TD-260"
  mention "Hardening follow-ups are tracked in TD-288"
  run_validator
  echo "$output"
  assert_success
  assert_output_contains "reconciliation clean"

  # Control: a footer for one of them is a C3, for that brief only.
  make_closing_commit "TD-260"
  run_validator
  assert_failure
  reported C3 TD-260 || return 1
  [ "$(printf '%s\n' "$output" | grep -c 'CONTRADICTION')" -eq 1 ]
}

@test "(G2) TD-311: a close in a declared sibling repo clears C2; without the declaration C2 is back" {
  init_fixture_db
  init_fixture_repo
  mention "base"
  seed_brief "BR-036" "Done" "COMPLETE"
  local sib="$SCRATCH/sibling"
  git init -q "$sib"
  git -C "${sib:?}" -c user.name=t -c user.email=t@igris.invalid commit -q --allow-empty -m s -m "closes #BR-036"
  git -C "${FIXTURE_REPO:?}" config --add igris.siblingRepo "$(cd "$sib" && pwd -P)"
  run_validator
  echo "$output"
  assert_success
  assert_output_contains "sibling 1"
  git -C "${FIXTURE_REPO:?}" config --unset-all igris.siblingRepo
  run_validator
  assert_failure
  reported C2 BR-036 || return 1
}

@test "(G3) TD-311: both commit-less markers clear C2; indented or mid-line they do not" {
  init_fixture_db
  init_fixture_repo
  mention "base"
  seed_brief "TD-207" "Done" "COMPLETE"; brief_body "TD-207" $'# t\n**Commit:** none — runtime only'
  seed_brief "TD-116" "Done" "COMPLETE"; brief_body "TD-116" $'# t\nDONE-verified: no change needed'
  run_validator
  echo "$output"
  assert_success
  assert_output_contains "no commit by design 2"
  seed_brief "TD-208" "Done" "COMPLETE"; brief_body "TD-208" $'# t\n  **Commit:** none — indented'
  seed_brief "TD-209" "Done" "COMPLETE"; brief_body "TD-209" $'# t\nsee DONE-verified: mid-line'
  run_validator
  assert_failure
  reported C2 TD-208 || return 1
  reported C2 TD-209 || return 1
  [ "$(printf '%s\n' "$output" | grep -c 'CONTRADICTION')" -eq 2 ]
  # The advice names the marker.
  [[ "$output" == *"**Commit:** none — <reason>"* ]] || return 1
}

@test "(G4) TD-311: a commit that names a brief without closing it clears C2 and never gives a C3" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-310" "Done" "COMPLETE"
  seed_brief "FR-311" "Ready" "INIT"
  mention "Refs: FR-310, FR-311"
  run_validator
  echo "$output"
  assert_success
  [[ "$output" == *"weak 1 (0 off the branch)"* ]] || return 1
}

@test "(G5) FR-278: a Done brief closed off the integration branch is counted, not a contradiction" {
  init_fixture_db
  init_fixture_repo
  git -C "${FIXTURE_REPO:?}" checkout -q -b develop
  mention "base"
  git -C "${FIXTURE_REPO:?}" checkout -q -b feature/x
  make_closing_commit "FR-320"
  git -C "${FIXTURE_REPO:?}" checkout -q develop
  seed_brief "FR-320" "Done" "COMPLETE"
  run_validator
  echo "$output"
  assert_success
  assert_output_contains "not integrated 1,"
}

@test "(G6) the check missing or failing: C1 still runs and the output says C2 and C3 were not evaluated" {
  init_fixture_db
  init_fixture_repo
  mention "base"
  seed_brief "FR-330" "Done" "COMPLETE"   # a C2 when the check runs
  local copy
  copy="$(stage_validator)"
  # Control: staged whole, the copy does evaluate C2.
  run_with "$copy"
  assert_failure
  reported C2 FR-330 || return 1

  rm "$SCRATCH/co/core/scripts/brief_integration.sh"
  run_with "$copy"
  echo "$output"
  assert_success
  assert_output_contains "reconciliation clean"
  assert_output_contains "C2 and C3 were NOT evaluated: core/scripts/brief_integration.sh is missing"
  [[ "$output" != *"invariant holds"* ]] || return 1

  copy="$(stage_validator)"
  rm "$SCRATCH/co/core/scripts/brief_closes.sh"   # the check exits 3
  run_with "$copy"
  echo "$output"
  assert_success
  assert_output_contains "C2 and C3 were NOT evaluated: brief_closes.sh is missing beside this script"

  seed_brief "FR-331" "Done" "COMMITTING"
  run_with "$copy"
  assert_failure
  reported C1 FR-331 || return 1
  assert_output_contains "C2 and C3 were NOT evaluated: brief_closes.sh"
}

@test "(G7) a declared sibling that cannot be read is named in the validator's output" {
  init_fixture_db
  init_fixture_repo
  seed_brief "FR-340" "Done" "COMPLETE"
  make_closing_commit "FR-340"
  git -C "${FIXTURE_REPO:?}" config --add igris.siblingRepo "$SCRATCH/gone"
  run_validator
  echo "$output"
  assert_success
  assert_output_contains "sibling skipped: not a git repository: $SCRATCH/gone"
}

@test "(G9) FR-278: an open brief with a closing commit is a C3 whether the commit landed or not, or is unknown" {
  init_fixture_db
  init_fixture_repo
  git -C "${FIXTURE_REPO:?}" checkout -q -b develop
  mention "base"
  git -C "${FIXTURE_REPO:?}" checkout -q -b feature/x
  make_closing_commit "FR-350"
  make_closing_commit "FR-351"
  seed_brief "FR-350" "Ready" "INIT"
  seed_brief "FR-351" "Done" "COMPLETE"   # its count names the class both have
  run_validator
  echo "$output"
  assert_failure
  assert_output_contains "not integrated 1, unchecked 0,"
  reported C3 FR-350 || return 1

  git -C "${FIXTURE_REPO:?}" config igris.integrationBranch gone
  run_validator
  echo "$output"
  assert_failure
  assert_output_contains "not integrated 0, unchecked 1,"
  reported C3 FR-350 || return 1
  [ "$(printf '%s\n' "$output" | grep -c 'CONTRADICTION')" -eq 1 ]
}

@test "(G10) FR-278: a database that cannot be read exits 0 and says that nothing was evaluated" {
  init_fixture_db
  init_fixture_repo
  mention "base"
  seed_brief "FR-360" "Done" "COMMITTING"
  # Control: the readable database holds a contradiction.
  run_validator
  assert_failure
  reported C1 FR-360 || return 1
  echo "not a database, and long enough to be read as one" > "$FIXTURE_DB"
  run_validator
  echo "$output"
  assert_success
  # The reason is sqlite3's own; these words are in the text of every version.
  [[ "$output" == *"was NOT evaluated (project 'repo'): cannot read $FIXTURE_DB: "*"is not a database"* ]] || return 1
  [[ "$output" != *"clean"* ]] || return 1
}

@test "(G8) the pre-commit trigger: the two scripts, the hunt skill, the brief tools and the map; nothing else" {
  local hook="$IGRIS_ROOT/core/git-hooks/pre-commit" block="$SCRATCH/trigger.sh" f
  # The hook's own lines, from the validator's file test to the closing `fi`.
  sed -n '/^if \[ -f "\$REPO_ROOT\/scripts\/validate_brief_state_reconciliation\.sh" \]; then$/,/^fi$/p' "$hook" > "$block"
  [ "$(grep -c 'needs_reconciliation_check=1' "$block")" -eq 1 ] || { echo "trigger block not found"; return 1; }
  triggers() { REPO_ROOT="$IGRIS_ROOT" staged="$1" bash -c '. "$1"; [ "${needs_reconciliation_check:-0}" = 1 ]' x "$block"; }
  for f in core/scripts/brief_closes.sh core/scripts/brief_integration.sh core/skills/hunt/SKILL.md \
           brain-mcp-server/src/tools/briefs.ts MAINTAINING.md; do
    triggers "README.md"$'\n'"$f" || { echo "does not trigger: $f"; return 1; }
  done
  for f in README.md core/scripts/brief_ac_check.sh core/scripts/brief_closes.sh.bak docs/MAINTAINING.md; do
    ! triggers "$f" || { echo "triggers: $f"; return 1; }
  done
}
