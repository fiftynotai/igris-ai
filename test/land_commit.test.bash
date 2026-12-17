#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# Tests for core/scripts/land_commit.sh (FR-279): one finished commit into the
# local integration branch.
#
# WORLD (setup). A temp HOME, a main checkout on `develop` and a session
# worktree on `fix/a` with one closing commit that changes a.txt and adds
# new.txt. Every folder name holds a space. The script runs under /bin/bash (3.2
# on macOS). `land` runs it from the session worktree.
#
# Each case has a control in the same case or the one its name gives. The header
# of the case names the change to the script that turns it red.

load test_helper

setup() {
  command -v perl >/dev/null 2>&1 || skip "perl not available"
  LAND="$IGRIS_ROOT/core/scripts/land_commit.sh"
  [ -x "$LAND" ] || { echo "missing or not executable: $LAND"; return 1; }
  T="$(cd "$TEST_TEMP_DIR" && pwd -P)"
  export HOME="$T/home" IGRIS_BRAIN_DIR="$T/home/.igris" GIT_CONFIG_NOSYSTEM=1 IGRIS_LAND_WAIT=1
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR
  mkdir -p "$HOME"
  git config --global user.name t
  git config --global user.email t@igris.invalid
  git config --global init.defaultBranch develop
  git config --global commit.gpgsign false
  M="$T/the main" W="$T/session a" W2="$T/session b"
  git init -q "$M"
  printf 'a\n' > "$M/a.txt"; printf 'b\n' > "$M/b.txt"; printf 'c\n' > "$M/c.txt"
  git -C "${M:?}" add .
  git -C "${M:?}" commit -q -m base
  BASE="$(tip)"
  session "$W" fix/a a.txt new.txt; A="$SHA"
}

teardown() {
  [ -z "${HOLDER:-}" ] || kill "$HOLDER" 2>/dev/null || true
  cleanup_test_temp_dir
}

# session <folder> <branch> <file>...: a worktree with one commit, its id in SHA.
session() {
  local d="$1" b="$2" f; shift 2
  git -C "${M:?}" worktree add -q -b "$b" "$d" develop
  for f in "$@"; do printf 'new\n' > "$d/$f"; git -C "${d:?}" add "$f"; done
  git -C "${d:?}" commit -q -m "fix: $b" -m "closes #TD-9"
  SHA="$(git -C "${d:?}" rev-parse HEAD)"
}
land() { run /bin/bash "$LAND" --repo "$W" "$@"; echo "exit $status: $output"; }
exits() { [ "$status" -eq "$1" ] || { echo "exit $status, want $1"; return 1; }; }
says() { [[ "$output" == *"$1"* ]] || { echo "missing: $1"; return 1; }; }
tip() { git -C "${M:?}" rev-parse -q --verify "refs/heads/${1:-develop}"; }
refs() { git -C "${M:?}" for-each-ref --format='%(refname) %(objectname)'; }
same() { [ "$1" = "$2" ] || { printf 'got:  [%s]\nwant: [%s]\n' "$1" "$2"; return 1; }; }
main_is() { same "$(git -C "${M:?}" status --porcelain)" "$1"; }
free_develop() { git -C "${M:?}" checkout -q -b feature; }   # nobody has develop now
# commit_main <file>: another session's commit in the main checkout.
commit_main() { printf 'theirs\n' > "$M/$1"; git -C "${M:?}" commit -q -m "theirs: $1" -- "$1"; }
# hold_lock: a live process that holds the script's lock, its pid in HOLDER.
hold_lock() {
  perl -MFcntl=:flock -e 'open(my $l, ">>", $ARGV[0]) or die; flock($l, LOCK_EX) or die; open(my $r, ">", $ARGV[1]); close $r; sleep 60' \
    "$M/.git/igris-land.flock" "$T/held" 3>&- &
  HOLDER=$!
  until [ -e "$T/held" ]; do sleep 0.05; done
}

@test "L0 the script parses under /bin/bash and is shellcheck-clean" {
  /bin/bash -n "$LAND"
  command -v shellcheck >/dev/null 2>&1 || skip "shellcheck not available"
  shellcheck "$LAND"
}

# Red: update-ref here too (main then shows the commit as undone).
@test "L1 develop checked out in main: the commit lands and main follows" {
  land "$A"; exits 0
  same "$output" "LANDED $(git -C "${M:?}" rev-parse --short "$A") branch=develop how=merge"
  same "$(tip)" "$A"
  main_is ""
}

# Red: merge in the main checkout always (feature moves, develop does not).
@test "L2 develop checked out nowhere: only the branch moves, and the reflog names the script" {
  free_develop
  land "$A"; exits 0; says "how=ref"
  same "$(tip)" "$A"; same "$(tip feature)" "$BASE"
  main_is ""
  [[ "$(git -C "${M:?}" reflog -1 --format=%gs develop)" == land_commit* ]] || return 1
}

# Red: no `already` test, or one that runs after the move.
@test "L3 a commit that is in the branch: exit 0 and nothing moves, in both ways" {
  land "$A"; land "$A"; exits 0; says "how=already"
  commit_main c.txt; now="$(tip)"
  land "$A"; exits 0; says "how=already"; same "$(tip)" "$now"
  free_develop
  land "$A"; exits 0; says "how=already"; same "$(tip)" "$now"
}

# Red: no test that the branch is below the commit (the other commit is lost).
@test "L4 the branch moved: exit 4, every ref stays, and shared files are named" {
  commit_main c.txt; before="$(refs)"
  land "$A"; exits 4; says "changed on both sides: none"; same "$(refs)" "$before"
  commit_main a.txt; before="$(refs)"
  land "$A"; exits 4; says "changed on both sides: a.txt"; same "$(refs)" "$before"
  free_develop; before="$(refs)"
  land "$A"; exits 4; same "$(refs)" "$before"
}

# Red: update-ref without the old value (their commit is lost). A `git` first on
# PATH moves develop once, just before the script does.
@test "L4b the branch moves between the look and the move: exit 4, and their commit stays" {
  git -C "${M:?}" checkout -q --detach; commit_main c.txt; theirs="$(git -C "${M:?}" rev-parse HEAD)"
  real="$(command -v git)"; mkdir "$T/bin"
  printf '#!/bin/bash\ncase " $* " in *" update-ref "*) [ -e "%s" ] || { : > "%s"; "%s" -C "%s" update-ref refs/heads/develop %s; } ;; esac\nexec "%s" "$@"\n' \
    "$T/once" "$T/once" "$real" "$M" "$theirs" "$real" > "$T/bin/git"
  chmod +x "$T/bin/git"
  PATH="$T/bin:$PATH" land "$A"; exits 4; [ -e "$T/once" ]; same "$(tip)" "$theirs"
}

# Red: no --no-autostash. Control: L5b.
@test "L5 the same file edited in main: exit 1 and the edit is intact, whatever git is set to" {
  printf 'mine\n' > "$M/a.txt"
  land "$A"; exits 1; says "a.txt"; main_is " M a.txt"
  git -C "${M:?}" config merge.autostash true
  land "$A"; exits 1; main_is " M a.txt"
  git -C "${M:?}" config branch.develop.mergeOptions --autostash
  land "$A"; exits 1; main_is " M a.txt"
  same "$(cat "$M/a.txt")" mine; same "$(tip)" "$BASE"
}

@test "L5b another file edited or staged in main: the commit lands and the edit stays" {
  printf 'mine\n' > "$M/b.txt"; printf 'mine\n' > "$M/c.txt"; git -C "${M:?}" add c.txt
  land "$A"; exits 0; same "$(tip)" "$A"
  main_is $' M b.txt\nM  c.txt'
}

# Red: no --no-squash.
@test "L5c branch.develop.mergeOptions cannot turn the landing into a squash" {
  git -C "${M:?}" config branch.develop.mergeOptions --squash
  land "$A"; exits 0; same "$(tip)" "$A"; main_is ""
}

# Red: the configured name is ignored.
@test "L6 the declared branch is used; one that does not exist is exit 3" {
  git -C "${M:?}" branch release develop
  git -C "${M:?}" config igris.integrationBranch release
  land "$A"; exits 0; says "branch=release"; same "$(tip release)" "$A"; same "$(tip)" "$BASE"
  git -C "${M:?}" config igris.integrationBranch gone
  land "$A"; exits 3; says "git config igris.integrationBranch <name>"
  # Control: not declared, the default order picks develop.
  git -C "${M:?}" config --unset igris.integrationBranch
  land "$A"; exits 0; says "branch=develop"
}

# Red: origin's copy is enough.
@test "L7 a branch that only origin has is exit 3, and the command it names helps" {
  git -C "${M:?}" update-ref refs/remotes/origin/develop develop
  free_develop; git -C "${M:?}" branch -q -D develop
  land "$A"; exits 3; says "git branch develop origin/develop"
  git -C "${W:?}" branch develop origin/develop
  land "$A"; exits 0; same "$(tip)" "$A"
}

# Red: no lock.
@test "L8 another run holds the lock: exit 5; a run that was killed leaves none" {
  hold_lock
  land "$A"; exits 5; says "another session is landing"; same "$(tip)" "$BASE"
  kill -9 "$HOLDER"; wait "$HOLDER" 2>/dev/null || true; HOLDER=""
  land "$A"; exits 0; same "$(tip)" "$A"
}

# Red: no look at rebase-*/head-name.
@test "L9 a stopped rebase of develop: exit 1; of another branch: the commit lands" {
  git -C "${M:?}" checkout -q -b side; commit_main c.txt
  git -C "${M:?}" checkout -q develop; printf 'ours\n' > "$M/c.txt"; git -C "${M:?}" commit -q -am ours
  git -C "${W:?}" rebase -q develop; A="$(git -C "${W:?}" rev-parse HEAD)"; now="$(tip)"
  for backend in --merge --apply; do
    git -C "${M:?}" rebase "$backend" side >/dev/null 2>&1 && return 1
    land "$A"; exits 1; says "a rebase of develop is running"; same "$(tip)" "$now"
    git -C "${M:?}" rebase --abort
  done
  git -C "${M:?}" checkout -q side
  git -C "${M:?}" rebase develop >/dev/null 2>&1 && return 1
  land "$A"; exits 0; same "$(tip)" "$A"
}

# Timing decides, so no single change turns it red every time; L8 proves the
# lock. Without one, main was left dirty in 15 of 40 rounds.
@test "L10 two sessions land at once: one wins, the other gets exit 4, main stays clean" {
  session "$W2" fix/b b.txt; B="$SHA"; export IGRIS_LAND_WAIT=30
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    git -C "${M:?}" reset -q --hard "$BASE"
    (rc=0; /bin/bash "$LAND" --repo "$W" "$A" >/dev/null 2>&1 || rc=$?; echo "$rc" > "$T/rc1") 3>&- & one=$!
    (rc=0; /bin/bash "$LAND" --repo "$W2" "$B" >/dev/null 2>&1 || rc=$?; echo "$rc" > "$T/rc2") 3>&- & two=$!
    wait "$one" "$two"
    same "$(sort "$T/rc1" "$T/rc2" | tr '\n' ' ')" "0 4 "
    main_is ""
  done
}

# Red: one letter changed in either copy.
@test "L11 copies_of and find_branch are brief_integration.sh's, word for word" {
  code() { sed -n '/^# copies_of/,/^}/p;/^# find_branch/,/^}/p' "$1"; }
  [ "$(code "$LAND" | grep -c '^}')" -eq 2 ]
  diff <(code "$LAND") <(code "$IGRIS_ROOT/core/scripts/brief_integration.sh")
}

# Red: no count.
@test "L12 more commits than expected: exit 1 with the list; --commits lands them" {
  printf 'x\n' > "$W/c.txt"; git -C "${W:?}" commit -q -am "fix: second"; S="$(git -C "${W:?}" rev-parse HEAD)"
  land "$S"; exits 1; says "2 commits would land on develop, not 1"; says "fix: fix/a"; same "$(tip)" "$BASE"
  land --commits 2 "$S"; exits 0; same "$(tip)" "$S"
}

# Red: the count looks at the local copy only, or must be met exactly.
@test "L12b commits that origin's copy already has are not counted" {
  git -C "${W:?}" update-ref refs/remotes/origin/develop "$A"   # local develop is behind origin
  land "$A"; exits 0; same "$(tip)" "$A"
  git -C "${M:?}" reset -q --hard "$BASE"
  printf 'x\n' > "$W/c.txt"; git -C "${W:?}" commit -q -am "fix: second"; S="$(git -C "${W:?}" rev-parse HEAD)"
  land "$S"; exits 0; same "$(tip)" "$S"
}

# Red: a busy checkout is reported as a refusal.
@test "L13 a git command holds a lock: exit 5 without git's advice to delete it; when it ends, the commit lands" {
  : > "$M/.git/index.lock"
  land "$A"; exits 5; says "busy"; says "index.lock"; same "$(tip)" "$BASE"
  [[ "$output" != *"remove the file"* ]] || return 1
  export IGRIS_LAND_WAIT=20
  (sleep 2; rm -f "$M/.git/index.lock") 3>&- & HOLDER=$!
  land "$A"; exits 0; same "$(tip)" "$A"
}

# Red: the folder is not tested, or only the first of two is used.
@test "L14 develop in a folder that is gone, or in two folders: exit 1 and nothing moves" {
  git -C "${M:?}" worktree add -q --force "$T/second" develop
  land "$A"; exits 1; says "more than one folder"; same "$(tip)" "$BASE"
  git -C "${M:?}" checkout -q -b feature; rm -rf "${T:?}/second"
  land "$A"; exits 1; says "git worktree prune"; same "$(tip)" "$BASE"
  git -C "${M:?}" worktree prune
  land "$A"; exits 0; says "how=ref"
}

@test "L15 a short id, a branch and a tag name the commit; a wrong call is exit 2" {
  for name in "${A:0:8}" fix/a rel; do
    git -C "${M:?}" reset -q --hard "$BASE"; git -C "${M:?}" tag -f -a -m x rel "$A" >/dev/null
    land "$name"; exits 0; same "$(tip)" "$A"
  done
  git -C "${M:?}" reset -q --hard "$BASE"
  land deadbeef; exits 2; says "no such commit"
  land; exits 2; land ""; exits 2; land "$A" extra; exits 2; land --force "$A"; exits 2; land --commits 0 "$A"; exits 2
  run /bin/bash "$LAND" --repo "$T" "$A"; exits 2; says "not a git repository"
  same "$(tip)" "$BASE"
}

# Red: the GIT_* variables are kept (git then answers for the other repository).
@test "L16 called from a git hook of another repository, it still works on --repo" {
  git init -q "$T/other"
  GIT_DIR="$T/other/.git" GIT_INDEX_FILE="$T/other/.git/index" land "$A"; exits 0; same "$(tip)" "$A"
}

# Red: no check that the branch holds the commit after git reported success
# (the script then tries again for ever; the alarm turns that into a red).
@test "L18 git reports success but a post-merge hook undoes it: exit 1, not LANDED" {
  printf '#!/bin/bash\ngit reset -q --hard HEAD~1\n' > "$M/.git/hooks/post-merge"; chmod +x "$M/.git/hooks/post-merge"
  run perl -e 'alarm 20; exec @ARGV' /bin/bash "$LAND" --repo "$W" "$A" 3>&-; echo "exit $status: $output"
  exits 1; says "git reported success, but develop does not hold the commit"
  [[ "$output" != *LANDED* ]] || return 1
  same "$(tip)" "$BASE"
}

# Red: git writes to a pipe, or keeps file descriptor 9.
@test "L17 a process that a post-merge hook leaves behind holds up nobody" {
  printf '#!/bin/bash\nsleep 15 &\n' > "$M/.git/hooks/post-merge"; chmod +x "$M/.git/hooks/post-merge"
  session "$W2" fix/b b.txt
  SECONDS=0; land "$A" 3>&-; exits 0
  git -C "${W2:?}" rebase -q develop
  run /bin/bash "$LAND" --repo "$W2" fix/b 3>&-; exits 0
  [ "$SECONDS" -lt 10 ] || { echo "took $SECONDS s"; return 1; }
}
