#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# Tests for core/scripts/brief_integration.sh: the Done briefs whose closing
# commit never reached the integration branch, and the class of every other
# brief (FR-278 AC5 to AC10, TD-311).
#
# WORLD (setup). A temp HOME with its own brain, and one repository `proj` on
# `develop` with a branch `feature/x`. The script runs under /bin/bash (3.2 on
# macOS). `classes` prints `<id>=<CLASS>` for every brief, so a case states the
# whole answer.
#
# Each behaviour has a control in the same case or the next one: a landed merge,
# a removed declaration, a one-line mutant of the script, or the plain command
# the script avoids.

load test_helper
load sql_escape_helpers

setup() {
  command -v sqlite3 >/dev/null 2>&1 || skip "sqlite3 not available"
  CHECK="$IGRIS_ROOT/core/scripts/brief_integration.sh"
  [ -x "$CHECK" ] || { echo "missing or not executable: $CHECK"; return 1; }
  T="$(cd "$TEST_TEMP_DIR" && pwd -P)"
  export HOME="$T/home" IGRIS_BRAIN_DIR="$T/home/.igris" GIT_CONFIG_NOSYSTEM=1
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR
  DB="$HOME/.igris/memory/knowledge.db"
  mkdir -p "${DB%/*}"
  git config --global user.name t
  git config --global user.email t@igris.invalid
  git config --global init.defaultBranch develop
  git config --global commit.gpgsign false
  sqlite3 "$DB" "
    CREATE TABLE projects (slug TEXT, path TEXT);
    CREATE TABLE brief_status (project TEXT, brief_id TEXT, title TEXT, status TEXT, phase TEXT);
    CREATE TABLE brief_files (project TEXT, brief_id TEXT, content TEXT);"
  R="$T/proj"
  new_repo "$R"
  register proj "$R"
}

teardown() {
  cleanup_test_temp_dir
}

commit() { local r="$1"; git -C "${r:?}" commit -q --allow-empty --no-verify -m "$2" -m "${3:-body}"; }
new_repo() { git init -q "$1"; commit "$1" base; }
on_branch() { local r="$1"; git -C "${r:?}" checkout -q -B "$2" "${3:-develop}"; }
back() { local r="$1"; git -C "${r:?}" checkout -q develop; }
register() { sqlite3 "$DB" "INSERT INTO projects VALUES ('$(sql_q "$1")', '$(sql_q "$2")');"; }
# brief <id> <status> [content] [project]
brief() {
  local project="${4:-proj}"
  sqlite3 "$DB" "INSERT INTO brief_status VALUES ('$(sql_q "$project")', '$1', 't', '$2', 'COMPLETE');"
  [ -z "${3:-}" ] || sqlite3 "$DB" "INSERT INTO brief_files VALUES ('$(sql_q "$project")', '$1', '$(sql_q "$3")');"
}

check() { /bin/bash "$CHECK" "$@"; }
# classes [args]: `<id>=<CLASS>` words in id order, whatever the status.
classes() { check --repo "$R" "$@" --tsv | awk -F'\t' '!/^#/ { printf "%s%s=%s", (n++ ? " " : ""), $2, $1 }'; }
field() { check --repo "$R" --tsv | awk -F'\t' -v id="$1" -v f="$2" '$2 == id { print $f }'; }
same() { [ "$1" = "$2" ] || { printf 'got:  [%s]\nwant: [%s]\n' "$1" "$2"; return 1; }; }

# four_cases: the brief's fixture: closed on develop, closed on an unmerged
# branch, a forward reference only, and a commit-less marker.
four_cases() {
  brief FR-1 Done; brief FR-2 Done; brief FR-3 Done
  brief FR-4 Done $'# FR-4\n**Commit:** none — runtime only\n'
  commit "$R" a "closes #FR-1"
  commit "$R" b "the rest is tracked in FR-3"
  on_branch "$R" feature/x; commit "$R" c "closes #FR-2"; back "$R"
}

# wrap_git <subcommand> <script line>: a `git` first on PATH that runs <line>
# before the real git when one of its arguments is <subcommand>.
wrap_git() {
  local real
  real="$(command -v git)"
  mkdir -p "$T/bin"
  printf '#!/bin/bash\nfor a in "$@"; do case "$a" in %s) %s ;; esac; done\nexec "%s" "$@"\n' \
    "$1" "$2" "$real" > "$T/bin/git"
  chmod +x "$T/bin/git"
}

@test "BI0 the script is executable, parses under /bin/bash and is shellcheck-clean" {
  /bin/bash -n "$CHECK"
  command -v shellcheck >/dev/null 2>&1 || skip "shellcheck not available"
  shellcheck "$CHECK"
}

@test "BI1 (AC6, AC7) of the four cases only the unmerged close is listed; merging its branch clears the row" {
  four_cases
  same "$(classes)" "FR-1=INTEGRATED FR-2=NOT_INTEGRATED FR-3=NONE FR-4=NO_COMMIT"
  run check --repo "$R"
  echo "$output"
  [ "$status" -eq 0 ]
  same "${lines[0]}" "project proj  branch develop (default)  Done 4: integrated 1, not integrated 1, unchecked 0, no commit by design 1, sibling 0, weak 0 (0 off the branch), none 1"
  [ "${#lines[@]}" -eq 2 ]
  [[ "${lines[1]}" == "  FR-2  "*"  0d  feature/x (inferred)" ]] || return 1

  # Control: the row goes when the branch lands.
  git -C "${R:?}" merge -q --no-ff -m "merge feature/x" feature/x
  same "$(classes)" "FR-1=INTEGRATED FR-2=INTEGRATED FR-3=NONE FR-4=NO_COMMIT"
}

@test "BI2 a marker counts only in its exact form at the start of a line, and never hides a stranded close" {
  brief FR-1 Done $'x\n**Commit:** none — reason'
  brief FR-2 Done 'DONE-verified: first line'
  brief FR-3 Done $'x\n**Commit:** none yet'
  brief FR-4 Done $'x\n  **Commit:** none — indented\n  DONE-verified: indented'
  brief FR-5 Done $'x\nsee **Commit:** none — mid-line, DONE-verified: too'
  brief FR-6 Done $'**Commit:** none — but a commit exists'
  on_branch "$R" feature/x; commit "$R" a "closes #FR-6"; back "$R"
  same "$(classes)" "FR-1=NO_COMMIT FR-2=NO_COMMIT FR-3=NONE FR-4=NONE FR-5=NONE FR-6=NOT_INTEGRATED"
}

@test "BI3 (TD-311 D2) a close in a sibling counts only while the sibling is declared" {
  new_repo "$T/sib"; commit "$T/sib" a "closes #FR-1"
  brief FR-1 Done
  same "$(classes)" "FR-1=NONE"
  git -C "${R:?}" config --add igris.siblingRepo "$T/sib/"
  same "$(classes)" "FR-1=SIBLING"
  same "$(field FR-1 8)" "sib"
  git -C "${R:?}" config --unset-all igris.siblingRepo
  same "$(classes)" "FR-1=NONE"
  # Injected for one command, nothing written.
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=igris.siblingRepo GIT_CONFIG_VALUE_0="$T/sib"
  same "$(classes)" "FR-1=SIBLING"
}

@test "BI3b a backslash in a sibling's folder name is kept, and the row keeps its eight columns" {
  new_repo "$T/s b\\t"; commit "$T/s b\\t" a "closes #FR-1"
  brief FR-1 Done
  git -C "${R:?}" config --add igris.siblingRepo "$T/s b\\t"
  same "$(classes)" "FR-1=SIBLING"
  same "$(field FR-1 8)" 's b\t'
  same "$(check --repo "$R" --tsv | awk -F'\t' '$2 == "FR-1" { print NF }')" 8
}

@test "BI4 a declared sibling that cannot be read is named on stderr, and the others still count" {
  new_repo "$T/sib"; commit "$T/sib" a "closes #FR-1"
  brief FR-1 Done
  git -C "${R:?}" config --add igris.siblingRepo "$T/gone"
  git -C "${R:?}" config --add igris.siblingRepo relative/path
  git -C "${R:?}" config --add igris.siblingRepo "$T/sib"
  check --repo "$R" --tsv > "$T/out" 2> "$T/err"
  grep -q $'^SIBLING\tFR-1\t' "$T/out"
  grep -qF "brief_integration: sibling skipped: not a git repository: $T/gone" "$T/err"
  grep -qF "brief_integration: sibling skipped, not an absolute path: relative/path" "$T/err"

  # A relative path is not read even where the current folder has one.
  new_repo "$T/here/sib2"; commit "$T/here/sib2" a "closes #FR-2"
  brief FR-2 Done
  git -C "${R:?}" config --unset-all igris.siblingRepo
  git -C "${R:?}" config igris.siblingRepo sib2
  cd "$T/here"
  same "$(classes 2>/dev/null)" "FR-1=NONE FR-2=NONE"
  git -C "${R:?}" config igris.siblingRepo "$T/here/sib2"
  same "$(classes)" "FR-1=NONE FR-2=SIBLING"

  # git cannot expand this value, so it lists no sibling at all.
  git -C "${R:?}" config igris.siblingRepo '~no-such-user-x/sib'
  check --repo "$R" --tsv > "$T/out" 2> "$T/err"
  grep -qF "brief_integration: cannot read igris.siblingRepo in $R" "$T/err"
}

@test "BI5 (AC8) the default order: develop, dev, staging, origin/HEAD, main, master, each when the earlier ones are gone" {
  local name
  git -C "${R:?}" checkout -q -b trunk
  git -C "${R:?}" update-ref refs/remotes/origin/released HEAD
  git -C "${R:?}" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/released
  for name in dev staging main master; do git -C "${R:?}" branch "$name"; done
  for name in develop dev staging released main master; do
    run check --repo "$R"
    [[ "$output" == "project proj  branch $name (default)  Done 0"* ]] || { echo "want $name: $output"; return 1; }
    case "$name" in
      released) git -C "${R:?}" symbolic-ref -d refs/remotes/origin/HEAD ;;
      *) git -C "${R:?}" branch -q -D "$name" ;;
    esac
  done
  run check --repo "$R"
  [[ "$output" == "project proj  branch - (none)  Done 0"* ]] || { echo "$output"; return 1; }
}

@test "BI6 (AC8) a declared branch wins; one that does not exist gives UNCHECKED and never falls back" {
  four_cases
  git -C "${R:?}" config igris.integrationBranch feature/x
  same "$(classes)" "FR-1=INTEGRATED FR-2=INTEGRATED FR-3=NONE FR-4=NO_COMMIT"
  check --repo "$R" | grep -q '^project proj  branch feature/x (declared)  '
  git -C "${R:?}" config igris.integrationBranch nosuch
  same "$(classes)" "FR-1=UNCHECKED FR-2=UNCHECKED FR-3=NONE FR-4=NO_COMMIT"
  same "$(field FR-1 8)" "declared branch not found"
  check --repo "$R" | grep -q '^project proj  branch nosuch (declared, not found)  .*not integrated 0, unchecked 2,'
}

@test "BI7 a branch that exists only as origin/<name> counts, and either copy clears a close" {
  brief FR-1 Done
  on_branch "$R" feature/x; commit "$R" a "closes #FR-1"; back "$R"
  same "$(classes)" "FR-1=NOT_INTEGRATED"
  git -C "${R:?}" update-ref refs/remotes/origin/develop feature/x
  same "$(classes)" "FR-1=INTEGRATED"
  git -C "${R:?}" checkout -q feature/x
  git -C "${R:?}" branch -q -D develop
  same "$(classes)" "FR-1=INTEGRATED"
}

@test "BI8 a git error is UNCHECKED, never NOT_INTEGRATED" {
  four_cases
  wrap_git merge-base 'exit 128'
  PATH="$T/bin:$PATH" run classes
  same "$output" "FR-1=INTEGRATED FR-2=UNCHECKED FR-3=NONE FR-4=NO_COMMIT"
  wrap_git rev-list 'exit 128'
  PATH="$T/bin:$PATH" run classes
  same "$output" "FR-1=UNCHECKED FR-2=UNCHECKED FR-3=NONE FR-4=NO_COMMIT"
  # Control: merge-base's own "not an ancestor" answer is not an error.
  wrap_git merge-base 'exit 1'
  PATH="$T/bin:$PATH" run classes
  same "$output" "FR-1=INTEGRATED FR-2=NOT_INTEGRATED FR-3=NONE FR-4=NO_COMMIT"
}

@test "BI9 (AC9) the row names the branch: recorded by the trailer, else inferred, else on no branch" {
  brief FR-1 Done; brief FR-2 Done; brief FR-3 Done
  on_branch "$R" feature/x
  commit "$R" a $'closes #FR-1\n\nClosed-on: fix/gone'
  commit "$R" b "closes #FR-2"
  git -C "${R:?}" branch feature/y
  back "$R"
  git -C "${R:?}" worktree add -q --detach "$T/wt"
  commit "$T/wt" c "closes #FR-3"
  run check --repo "$R"
  echo "$output"
  [[ "$output" == *"  FR-1  "*"  fix/gone (recorded)"* ]] || return 1
  [[ "$output" == *"  FR-2  "*"  feature/x (inferred, +1 more)"* ]] || return 1
  [[ "$output" == *"  FR-3  "*"  on no branch"* ]] || return 1
  same "$(field FR-1 6) $(field FR-1 7)" "fix/gone recorded"
  same "$(field FR-2 6) $(field FR-2 7)" "feature/x inferred"
  same "$(field FR-3 6) $(field FR-3 7)" "- -"
}

@test "BI10 weak: terminal briefs only, below every other class, and off-branch work is counted apart" {
  brief FR-1 Done; brief FR-2 Archived; brief FR-3 Ready; brief FR-4 Done
  commit "$R" "feat: x (FR-1)" "Refs: FR-2, FR-3"
  on_branch "$R" feature/x; commit "$R" y "refs #FR-4"; back "$R"
  same "$(classes)" "FR-1=WEAK FR-2=WEAK FR-3=NONE FR-4=WEAK"
  same "$(field FR-1 8)" "-"
  same "$(field FR-4 8)" "off the branch"
  check --repo "$R" | grep -q 'not integrated 0, .*, weak 2 (1 off the branch), none 0$'
}

@test "BI11 (AC10) a worktree reports its project, not the rows filed under the worktree's own name" {
  four_cases
  git -C "${R:?}" worktree add -q --detach "$T/elsewhere"
  brief FR-900 Done "" elsewhere
  run bash -c 'cd "$1" && /bin/bash "$2" --tsv' x "$T/elsewhere" "$CHECK"
  echo "$output"
  [ "${lines[0]}" = "# project=proj branch=develop default" ]
  [[ "$output" == *$'NOT_INTEGRATED\tFR-2\t'* ]] || return 1
  [[ "$output" != *"FR-900"* ]] || return 1

  # Control: the same script with the folder name as the project reads the decoy.
  mkdir -p "$T/core/scripts"
  cp "${CHECK%/*}/brief_closes.sh" "$T/core/scripts/"
  sed 's/^    igris_resolve_project "\$repo"$/    _IGRIS_RES_SLUG="$(basename "$repo")"/' "$CHECK" > "$T/core/scripts/brief_integration.sh"
  ! cmp -s "$CHECK" "$T/core/scripts/brief_integration.sh" || { echo "mutation did not land"; return 1; }
  mkdir -p "$T/core/hooks/shared"
  cp "$IGRIS_ROOT/core/hooks/shared/_gate.sh" "$T/core/hooks/shared/"
  run bash -c 'cd "$1" && /bin/bash "$2" --tsv' x "$T/elsewhere" "$T/core/scripts/brief_integration.sh"
  [ "${lines[0]}" = "# project=elsewhere branch=develop default" ]
  [[ "$output" == *"FR-900"* ]] || return 1
}

@test "BI12 a hook's exported GIT_DIR redirects neither the repository nor its sibling" {
  four_cases
  brief FR-5 Done
  new_repo "$T/sib"; commit "$T/sib" a "closes #FR-5"
  git -C "${R:?}" config igris.siblingRepo "$T/sib"
  new_repo "$T/other"
  export GIT_DIR="$T/other/.git" GIT_INDEX_FILE="$T/other/.git/index"
  # Control: the variables do redirect a plain `git -C`.
  [ "$(git -C "${R:?}" rev-list --all --count)" = 1 ] || { echo "control: GIT_DIR had no effect"; return 1; }
  same "$(classes)" "FR-1=INTEGRATED FR-2=NOT_INTEGRATED FR-3=NONE FR-4=NO_COMMIT FR-5=SIBLING"
}

@test "BI13 one git log and one git rev-list for ten briefs, and one more log per sibling" {
  local i
  for i in 1 2 3 4 5 6 7 8 9 10; do brief "FR-$i" Done; commit "$R" "c$i" "closes #FR-$i"; done
  new_repo "$T/sib"
  wrap_git 'log|rev-list' "echo \"\$a\" >> '$T/calls'"
  PATH="$T/bin:$PATH" run classes
  [[ "$output" == *"FR-10=INTEGRATED"* ]] || return 1
  same "$(sort "$T/calls" | uniq -c | awk '{ printf "%s=%s ", $2, $1 }')" "log=1 rev-list=1 "
  git -C "${R:?}" config igris.siblingRepo "$T/sib"
  rm "$T/calls"
  PATH="$T/bin:$PATH" run classes
  same "$(sort "$T/calls" | uniq -c | awk '{ printf "%s=%s ", $2, $1 }')" "log=2 rev-list=1 "
}

@test "BI14 read-only: the database bytes and every ref are the same after a run" {
  four_cases
  witness() { cksum < "$DB"; git -C "${R:?}" for-each-ref; git -C "${R:?}" config --list --local; }
  witness > "$T/before"
  check --repo "$R" --project proj > /dev/null
  check --all-projects > /dev/null
  witness > "$T/after"
  cmp "$T/before" "$T/after"
  # Control: the witness moves when one row is written.
  brief FR-9 Done
  witness > "$T/after"
  ! cmp -s "$T/before" "$T/after" || { echo "the witness cannot see a write"; return 1; }
}

@test "BI15 a WAL brain that no process has open is read (no -wal and no -shm file)" {
  four_cases
  sqlite3 "$DB" "PRAGMA journal_mode=WAL; PRAGMA wal_checkpoint(TRUNCATE);" > /dev/null
  rm -f "$DB-wal" "$DB-shm"
  # The world is armed: the header says WAL (bytes 18 and 19 are 2).
  same "$(od -An -tu1 -j18 -N2 "$DB" | tr -d ' ')" "22"
  # --project, so the resolver does not open the database first.
  run check --repo "$R" --project proj
  echo "$output"
  [ "$status" -eq 0 ]
  [[ "$output" == *"Done 4: integrated 1, not integrated 1"* ]] || return 1
}

@test "BI15m control: without the retry that WAL brain cannot be read (exit 3, reason named)" {
  four_cases
  sqlite3 "$DB" "PRAGMA journal_mode=WAL; PRAGMA wal_checkpoint(TRUNCATE);" > /dev/null
  rm -f "$DB-wal" "$DB-shm"
  cp "$DB" "$T/probe.db"
  ! sqlite3 -readonly "$T/probe.db" "SELECT count(*) FROM projects;" > /dev/null 2>&1 \
    || skip "this sqlite3 opens a WAL file read-only without its -shm, so the retry is not needed here"
  mkdir -p "$T/m"
  cp "${CHECK%/*}/brief_closes.sh" "$T/m/"
  sed -e '/\[\[ QUERY_ONLY RETRY \]\]/d' -e '/-cmd .PRAGMA query_only=1;/d' "$CHECK" > "$T/m/brief_integration.sh"
  [ "$(grep -c 'PRAGMA query_only' "$T/m/brief_integration.sh" || true)" = 0 ] || { echo "mutation did not land"; return 1; }
  /bin/bash -n "$T/m/brief_integration.sh"
  run /bin/bash "$T/m/brief_integration.sh" --repo "$R" --project proj
  echo "$output"
  [ "$status" -eq 3 ]
  [[ "$output" == "brief_integration: cannot read $DB: "* ]] || return 1
}

@test "BI16 could not check: exit 3 with the reason, nothing on stdout, and no database is created" {
  run check --repo "$R" --project proj --db "$T/none.db"
  [ "$status" -eq 3 ] && [ "$output" = "brief_integration: no brain database at $T/none.db" ] || { echo "$output"; return 1; }
  [ ! -e "$T/none.db" ]
  mkdir "$T/plain"
  run check --repo "$T/plain"
  [ "$status" -eq 3 ] && [ "$output" = "brief_integration: not a git repository: $T/plain" ] || { echo "$output"; return 1; }
  echo "not a database, and long enough to be read as one" > "$T/bad.db"
  check --repo "$R" --project proj --db "$T/bad.db" > "$T/out" 2> "$T/err" && { echo "exit 0"; return 1; }
  [ ! -s "$T/out" ]
  grep -q "^brief_integration: cannot read $T/bad.db: " "$T/err"
}

@test "BI17 usage errors exit 2" {
  local args
  for args in --nope --repo "--limit x" "--limit 9999999999" "--all-projects --repo $R" "--all-projects --project proj"; do
    # shellcheck disable=SC2086 # words on purpose
    run check $args
    [ "$status" -eq 2 ] || { echo "[$args]: exit $status, want 2"; return 1; }
  done
}

@test "BI18 a project named it's-proj is read under /bin/bash" {
  new_repo "$T/q"; commit "$T/q" a "closes #FR-1"
  register "it's-proj" "$T/q"
  brief FR-1 Done "" "it's-proj"
  run check --repo "$T/q"
  echo "$output"
  [[ "$output" == "project it's-proj  branch develop (default)  Done 1: integrated 1,"* ]] || return 1
}

@test "BI18m control: the quoted escape form cannot read it's-proj under /bin/bash 3.x" {
  skip_unless_bin_bash_3
  command -v python3 >/dev/null 2>&1 || skip "python3 not available"
  new_repo "$T/q"; brief FR-1 Done "" "it's-proj"
  mkdir "$T/m"; cp "${CHECK%/*}/brief_closes.sh" "$T/m/"
  build_quoted_mutant "$CHECK" "$T/m/brief_integration.sh" 1 || return 1
  run /bin/bash "$T/m/brief_integration.sh" --repo "$T/q" --project "it's-proj"
  echo "$output"
  [ "$status" -eq 3 ]
}

@test "BI19 (AC5) --all-projects: known totals, each skipped project named with its Done count, none lost" {
  four_cases
  new_repo "$T/b"; register b "$T/b"
  brief FR-1 Done "" b; brief FR-2 Ready "" b
  on_branch "$T/b" side; commit "$T/b" a "closes #FR-1"; back "$T/b"
  register gone "$T/none"; brief FR-7 Done "" gone; brief FR-8 Completed "" gone; brief FR-9 Ready "" gone
  # An empty or relative path must not read the current folder.
  register nopath ""; brief FR-5 Done "" nopath
  register relpath .; brief FR-6 Done "" relpath
  cd "$R"
  run check --all-projects
  echo "$output"
  [ "$status" -eq 0 ]
  [[ "$output" == *"project b  branch develop (default)  Done 1: integrated 0, not integrated 1,"* ]] || return 1
  [[ "$output" == *$'\n'"SKIPPED gone: Done 2, not a git repository: $T/none"$'\n'* ]] || return 1
  [[ "$output" == *$'\n'"SKIPPED nopath: Done 1, no absolute path"$'\n'* ]] || return 1
  [[ "$output" == *$'\n'"SKIPPED relpath: Done 1, no absolute path"$'\n'* ]] || return 1
  same "${lines[$((${#lines[@]} - 1))]}" "TOTAL Done 5: integrated 1, not integrated 2, unchecked 0, no commit by design 1, sibling 0, weak 0 (0 off the branch), none 1; skipped projects 3, with Done 4"

  # TSV: rows start with the slug, every other line starts with `# `.
  run check --all-projects --tsv
  echo "$output"
  same "$(printf '%s\n' "$output" | grep -v '^# ' | cut -f1-3 | tr '\t\n' ': ')" \
    "b:NOT_INTEGRATED:FR-1 b:NONE:FR-2 proj:INTEGRATED:FR-1 proj:NOT_INTEGRATED:FR-2 proj:NONE:FR-3 proj:NO_COMMIT:FR-4 "
  [[ "$output" == *$'\n'"# SKIPPED gone: Done 2, "* ]] || return 1
}

@test "BI20 --limit N keeps the oldest N rows and counts the rest; archived briefs are not listed" {
  local i
  on_branch "$R" feature/x
  for i in 3 1 2; do
    brief "FR-$i" Done
    GIT_COMMITTER_DATE="2026-01-0$i 12:00 +0000" commit "$R" "c$i" "closes #FR-$i"
  done
  brief FR-4 Archived; commit "$R" c4 "closes #FR-4"
  back "$R"
  run check --repo "$R" --limit 2
  echo "$output"
  [ "${#lines[@]}" -eq 4 ]
  [[ "${lines[1]}" == "  FR-1  "*"  2026-01-01  "* ]] || return 1
  [[ "${lines[2]}" == "  FR-2  "*"  2026-01-02  "* ]] || return 1
  [ "${lines[3]}" = "  +1 more" ]
  run check --repo "$R"
  [ "${#lines[@]}" -eq 4 ]
  [[ "${lines[3]}" == "  FR-3  "* ]] || return 1
  # A leading zero does not make the number octal.
  for i in 4 5 6 7 8 9; do
    brief "TD-$i" Done
    git -C "${R:?}" checkout -q feature/x
    commit "$R" "t$i" "closes #TD-$i"
  done
  run check --repo "$R" --limit 08
  echo "$output"
  [ "${#lines[@]}" -eq 10 ]
  [ "${lines[9]}" = "  +1 more" ]
}

@test "BI21 odd rows: no brief_files table, an empty status, a tab in a status, a repository with no commits" {
  sqlite3 "$DB" "DROP TABLE brief_files;"
  sqlite3 "$DB" "INSERT INTO brief_status VALUES ('proj','FR-1','t','',NULL),
                 ('proj','FR-2','t','Do'||char(9)||'ne'||char(10)||'x',NULL);"
  run check --repo "$R" --tsv
  echo "$output"
  [ "$status" -eq 0 ]
  # Two rows of eight columns, and no column is empty.
  same "$(printf '%s\n' "$output" | awk -F'\t' '!/^#/ { e = 0; for (i = 1; i <= NF; i++) if ($i == "") e++; printf "%s:%d:%d ", $2, NF, e }')" "FR-1:8:0 FR-2:8:0 "
  git init -q "$T/empty"
  run check --repo "$T/empty" --project proj --tsv
  [ "$status" -eq 0 ]
  [ "${lines[0]}" = "# project=proj branch=- none" ]
}

@test "BI22 a step that fails while the landed commits are found gives UNCHECKED, never INTEGRATED" {
  local tool
  brief FR-1 Done; brief FR-2 Done
  commit "$R" a "closes #FR-1"
  on_branch "$R" feature/x; commit "$R" b "closes #FR-2"; back "$R"
  # Each stand-in reads its input first. Where SIGPIPE is ignored, as on a CI
  # runner, the real `cut` would else say "Broken pipe" on stderr. /dev/null is
  # for the calls that read files, so none waits on the stdin of this test.
  for tool in cut sort comm; do
    mkdir "$T/no-$tool"
    printf '#!/bin/bash\ncat > /dev/null\nexit 1\n' > "$T/no-$tool/$tool"; chmod +x "$T/no-$tool/$tool"
    PATH="$T/no-$tool:$PATH" run classes < /dev/null
    same "$output" "FR-1=UNCHECKED FR-2=UNCHECKED" || { echo "tool: $tool"; return 1; }
  done
  # Control: with the tools back, both answers are there. A copy that takes a
  # commit without an answer for landed calls the stranded close integrated.
  same "$(classes)" "FR-1=INTEGRATED FR-2=NOT_INTEGRATED"
  mkdir "$T/m"; cp "${CHECK%/*}/brief_closes.sh" "$T/m/"
  sed 's/? state\[\$3\] : "err"/? state[$3] : "on"/' "$CHECK" > "$T/m/brief_integration.sh"
  ! cmp -s "$CHECK" "$T/m/brief_integration.sh" || { echo "mutation did not land"; return 1; }
  CHECK="$T/m/brief_integration.sh"
  PATH="$T/no-comm:$PATH" run classes --project proj < /dev/null
  same "$output" "FR-1=INTEGRATED FR-2=INTEGRATED"
}

@test "BI23 when git cannot say which branches hold a commit, the row does not say that none does" {
  brief FR-1 Done
  on_branch "$R" feature/x; commit "$R" a "closes #FR-1"; back "$R"
  wrap_git for-each-ref 'exit 128'
  PATH="$T/bin:$PATH" run check --repo "$R"
  echo "$output"
  [[ "${lines[1]}" == "  FR-1  "*"  branch not known" ]] || return 1
  # Control: the same commit on a branch that git can name.
  run check --repo "$R"
  [[ "${lines[1]}" == "  FR-1  "*"  feature/x (inferred)" ]] || return 1
}

@test "BI24 could not check, the other reasons: no reader, no history, no project, no sqlite3" {
  local sha d
  brief FR-1 Done
  mkdir "$T/m"; cp "$CHECK" "$T/m/"
  run /bin/bash "$T/m/brief_integration.sh" --repo "$R" --project proj
  [ "$status" -eq 3 ] && [ "$output" = "brief_integration: brief_closes.sh is missing beside this script" ] || { echo "$output"; return 1; }

  commit "$R" a "closes #FR-1"
  sha="$(git -C "${R:?}" rev-parse HEAD~1)"
  mv "$R/.git/objects/${sha:0:2}/${sha:2}" "$T/object"
  check --repo "$R" --project proj > "$T/out" 2> "$T/err" && { echo "exit 0"; return 1; }
  [ ! -s "$T/out" ] || { cat "$T/out"; return 1; }
  grep -q '^brief_integration: could not read the history of ' "$T/err"
  run check --all-projects
  [[ "$output" == *"SKIPPED proj: Done 1, could not read the history of "* ]] || { echo "$output"; return 1; }
  mv "$T/object" "$R/.git/objects/${sha:0:2}/${sha:2}"

  # A copy whose resolver answers nothing.
  mkdir -p "$T/c/core/scripts" "$T/c/core/hooks/shared"
  cp "$CHECK" "${CHECK%/*}/brief_closes.sh" "$T/c/core/scripts/"
  echo 'igris_resolve_project() { _IGRIS_RES_SLUG=""; }' > "$T/c/core/hooks/shared/_gate.sh"
  run /bin/bash "$T/c/core/scripts/brief_integration.sh" --repo "$R"
  [ "$status" -eq 3 ] && [ "$output" = "brief_integration: could not resolve the project of $R; pass --project" ] || { echo "$output"; return 1; }
  # A folder that is no repository is named as that, also by this copy.
  mkdir "$T/plain"
  run /bin/bash "$T/c/core/scripts/brief_integration.sh" --repo "$T/plain"
  [ "$status" -eq 3 ] && [ "$output" = "brief_integration: not a git repository: $T/plain" ] || { echo "$output"; return 1; }

  mkdir "$T/few"
  for d in bash dirname; do ln -s "$(command -v "$d")" "$T/few/$d"; done
  PATH="$T/few" run /bin/bash "$CHECK" --repo "$R" --project proj
  [ "$status" -eq 3 ] && [ "$output" = "brief_integration: sqlite3 not found" ] || { echo "$output"; return 1; }
}

@test "BI25 one query, the classing step or the temp folder failing is exit 3, not a list with less in it" {
  local tool part want n=0
  four_cases
  while IFS='|' read -r tool part want; do
    n=$((n + 1)); mkdir "$T/shim$n"
    printf '#!/bin/bash\ncase "$*" in *"%s"*) echo refused >&2; exit 1 ;; esac\nexec "%s" "$@"\n' \
      "$part" "$(command -v "$tool")" > "$T/shim$n/$tool"
    chmod +x "$T/shim$n/$tool"
    PATH="$T/shim$n:$PATH" run check --all-projects
    [ "$status" -eq 3 ] && [ "${lines[$((${#lines[@]} - 1))]}" = "brief_integration: $want" ] || { echo "$part: $status $output"; return 1; }
  done <<ROWS
sqlite3|sqlite_master|cannot read $DB: refused
sqlite3|FROM brief_status|cannot read $DB: refused
sqlite3|FROM projects|cannot read $DB: refused
awk|unknown=|awk failed
mktemp||no temp folder
ROWS
  [ "$n" -eq 5 ]
}
