#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# Tests for core/scripts/brief_closes.sh: which commits close a brief, and
# which only name it (FR-278, TD-311).
#
# The footer grammar is owned by core/git-hooks/commit-msg. BC1 holds the two
# patterns together byte for byte. BC2 runs the shared table
# (test/fixtures/closing-footers.tsv) through the hook's own extractor lines,
# `ids` and `scan`; the same table runs through parseClosingIds in vitest
# (td499_weekly_audit.test.ts T7).
#
# Every case runs the script under /bin/bash (3.2 on macOS) on throwaway
# repositories with a temp HOME. `pairs` reads the scan as `<kind> <id>` words,
# sorted, so a case states its whole expected answer, not one line of it.

load test_helper

setup() {
  CLOSES="$IGRIS_ROOT/core/scripts/brief_closes.sh"
  HOOK="$IGRIS_ROOT/core/git-hooks/commit-msg"
  TABLE="$IGRIS_ROOT/test/fixtures/closing-footers.tsv"
  [ -x "$CLOSES" ] || { echo "missing or not executable: $CLOSES"; return 1; }
  T="$(cd "$TEST_TEMP_DIR" && pwd -P)"
  export HOME="$T/home" GIT_CONFIG_NOSYSTEM=1
  mkdir -p "$HOME"
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR
  git config --global user.name t
  git config --global user.email t@igris.invalid
  git config --global init.defaultBranch develop
  git config --global commit.gpgsign false
  R="$T/repo"
  git init -q "$R"
}

teardown() {
  cleanup_test_temp_dir
}

# say <repo>: commit the message on stdin exactly as given.
say() { local r="$1"; git -C "${r:?}" commit -q --allow-empty --no-verify --cleanup=verbatim -F -; }

scan() { /bin/bash "$CLOSES" scan "$@"; }

# pairs <repo>: `<kind> <id>` for every row, sorted, joined with `, `.
pairs() { scan --repo "$1" | awk -F'\t' '{ print $1 " " $2 }' | sort | awk '{ printf "%s%s", (NR > 1 ? ", " : ""), $0 }'; }

same() { [ "$1" = "$2" ] || { printf 'got:  [%s]\nwant: [%s]\n' "$1" "$2"; return 1; }; }

# hook_patterns <hook file>: the two patterns between the quotes of the
# hook's extractor, one per line.
hook_patterns() {
  sed -n -e "s/^  | grep -iowE '\(.*\)' 2>\/dev\/null \\\\\$/\1/p" \
         -e "s/^  | grep -owE '\(.*\)' 2>\/dev\/null \\\\\$/\1/p" "$1"
}

# hook_extractor <hook file>: the extractor's five lines, as they stand.
hook_extractor() { sed -n '/^msg_body="\$(grep /,/| sort -u)"$/p' "$1"; }

# run_table <brief_closes.sh>: every row through the hook, `ids` and `scan`.
# Prints one line per disagreement, then `rows=N bad=N`.
run_table() {
  local script="$1" want raw got reader rows=0 bad=0
  hook_extractor "$HOOK" > "$T/extractor"
  [ "$(awk 'END { print NR }' "$T/extractor")" = 5 ] || { echo "hook extractor: expected 5 lines"; return 1; }
  while IFS=$'\t' read -r want raw; do
    case "$want" in ''|'#'*) continue ;; esac
    rows=$((rows + 1))
    [ "$want" != "-" ] || want=""
    printf '%b\n' "$raw" > "$T/msg"
    git init -q "$T/row$rows"
    say "$T/row$rows" < "$T/msg"
    for reader in hook ids scan; do
      case "$reader" in
        hook) got="$(MSG_FILE="$T/msg" /bin/bash -c '. "$1"; printf "%s\n" "$brief_ids"' x "$T/extractor")" ;;
        ids) got="$(/bin/bash "$script" ids < "$T/msg")" ;;
        scan) got="$(/bin/bash "$script" scan --repo "$T/row$rows" | awk -F'\t' '$1 == "close" { print $2 }' | LC_ALL=C sort)" ;;
      esac
      got="$(printf '%s' "$got" | tr '\n' ' ')"
      [ "${got% }" = "$want" ] || { bad=$((bad + 1)); echo "$reader: [$raw] -> [$got], want [$want]"; }
    done
  done < "$TABLE"
  echo "rows=$rows bad=$bad"
}

@test "BC0 the script is executable, parses under /bin/bash and is shellcheck-clean" {
  /bin/bash -n "$CLOSES"
  command -v shellcheck >/dev/null 2>&1 || skip "shellcheck not available"
  shellcheck "$CLOSES"
}

@test "BC1 grammar prints the hook's two patterns byte for byte; one changed character in the hook is seen" {
  hook_patterns "$HOOK" > "$T/hook"
  [ "$(awk 'END { print NR }' "$T/hook")" = 2 ] || { echo "expected 2 patterns in the hook"; cat "$T/hook"; return 1; }
  /bin/bash "$CLOSES" grammar > "$T/mine"
  cmp "$T/hook" "$T/mine"

  # Control: the same comparison against a hook whose verb list lost a letter.
  sed "s/fix(es|ed)/fix(es|e)/" "$HOOK" > "$T/hook.mutant"
  ! cmp -s "$HOOK" "$T/hook.mutant" || { echo "mutation did not land"; return 1; }
  hook_patterns "$T/hook.mutant" > "$T/hook"
  ! cmp -s "$T/hook" "$T/mine" || { echo "the comparison missed a changed pattern"; return 1; }
}

@test "BC2 the shared table: the hook's extractor, ids and scan agree on all 34 rows" {
  run run_table "$CLOSES"
  echo "$output"
  [ "$output" = "rows=34 bad=0" ]
}

@test "BC2m control: a reader without the letter suffix disagrees with the table" {
  sed "s/^ID='\(.*\)\[a-z\]?'\$/ID='\1'/" "$CLOSES" > "$T/mutant.sh"
  ! cmp -s "$CLOSES" "$T/mutant.sh" || { echo "mutation did not land"; return 1; }
  run run_table "$T/mutant.sh"
  echo "$output"
  [[ "$output" == *"rows=34"* ]] || return 1
  [[ "$output" != *"bad=0"* ]] || return 1
  [[ "$output" == *"ids: "*"want [FR-3 FR-3e]"* ]] || return 1
}

@test "BC3 is-id accepts a brief id and refuses everything else" {
  local s
  for s in FR-1 TD-311 ABC-12 FR-212a; do
    /bin/bash "$CLOSES" is-id "$s" || { echo "refused $s"; return 1; }
  done
  for s in '' fr-1 F-1 ABCD-1 FR- FR-1ab FR-1A 'FR-1 ' '../FR-1' 'FR-1.md' $'FR-1\nFR-2' 'x FR-1'; do
    run /bin/bash "$CLOSES" is-id "$s"
    [ "$status" -eq 1 ] || { echo "[$s]: exit $status, want 1"; return 1; }
  done
}

@test "BC4 a forward reference never closes; a footer does" {
  printf 'feat: a\n\npromotion tracked in FR-900\n' | say "$R"
  same "$(pairs "$R")" ""
  printf 'feat: b\n\ncloses #FR-900\n' | say "$R"
  same "$(pairs "$R")" "close FR-900"
}

@test "BC5 each id keeps its own commit through tabs, blank lines, CRLF, invalid UTF-8, a stray RS and forged markers" {
  printf 'a\n\nline\twith\ttab closes #FR-2\n\n\n\npara\n\ncloses #FR-3\n' | say "$R"
  printf 'b\n\n# closes #FR-4\n  # closes #FR-5\ncloses #FR-6\n' | say "$R"
  printf 'c \036 closes #FR-10\n@@ deadbeef 1 x closes #FR-12\n@W refs FR-11\n' | say "$R"
  printf 'd\r\n\r\ncloses #FR-13\r\n' | say "$R"
  printf 'latin \351\351 closes #FR-19\n' | say "$R"
  same "$(pairs "$R")" "close FR-10, close FR-12, close FR-13, close FR-19, close FR-2, close FR-3, close FR-6"
  # Every row names a real commit, and the commit whose message holds that id.
  local kind id sha rest n=0
  while IFS=$'\t' read -r kind id sha rest; do
    n=$((n + 1))
    git -C "${R:?}" log -1 --format=%B "$sha" | LC_ALL=C grep -aqw -- "$id" || { echo "$id tied to the wrong commit $sha"; return 1; }
  done < <(scan --repo "$R")
  [ "$n" -eq 7 ]
}

@test "BC6 Closed-on: the last line at column 0 with a space after the colon names the branch" {
  printf 'a\n\ncloses #FR-1\n\nClosed-on: old/name\nClosed-on: fix/z\n' | say "$R"
  same "$(scan --repo "$R" | cut -f5)" "fix/z"
  printf 'b\n\ncloses #FR-2\n\n  Closed-on: indented\nClosed-on:glued\nquoted Closed-on: mid\n' | say "$R"
  same "$(scan --repo "$R" | awk -F'\t' '$2 == "FR-2" { print $5 }')" "-"
  # A control character in the name never reaches a terminal.
  printf 'c\n\ncloses #FR-3\n\nClosed-on: a\033[31mb\n' | say "$R"
  same "$(scan --repo "$R" | awk -F'\t' '$2 == "FR-3" { print $5 }')" "a[31mb"
  # A name of control characters only leaves no empty column.
  printf 'd\n\ncloses #FR-4\n\nClosed-on: \001\n' | say "$R"
  same "$(scan --repo "$R" | awk -F'\t' '$2 == "FR-4" { print $5 }')" "-"
}

@test "BC7 weak: the keyword forms and the subject's parentheses count" {
  local line n=0
  while IFS= read -r line; do
    n=$((n + 1))
    git init -q "$T/w$n"
    printf 'subject\n\n%s\n' "$line" | say "$T/w$n"
    same "$(pairs "$T/w$n")" "weak TD-900" || { echo "line: $line"; return 1; }
  done <<'LINES'
refs TD-900
Refs #TD-900
  Ref: TD-900
Refs:#TD-900
Refs#TD-900
Brief: TD-900
BRIEFS TD-900 is the one
Completes TD-900.
Implements: #TD-900
LINES
  [ "$n" -eq 9 ]
  printf 'feat(x): y (TD-900)\n\nbody\n' | say "$R"
  same "$(pairs "$R")" "weak TD-900"
  git init -q "$T/list"
  printf 's\n\nRefs: TD-900, #TD-901 TD-902\n' | say "$T/list"
  same "$(pairs "$T/list")" "weak TD-900, weak TD-901, weak TD-902"
}

@test "BC7c control: other words, other places and ids after the list do not count" {
  local line n=0
  while IFS= read -r line; do
    n=$((n + 1))
    git init -q "$T/w$n"
    printf 'subject TD-900\n\n%s\n' "$line" | say "$T/w$n"
    same "$(pairs "$T/w$n")" "" || { echo "line: $line"; return 1; }
  done <<'LINES'
Refactor TD-900
Briefly, TD-900
RefsTD-900
References TD-900
see refs TD-900
follow-up (TD-900)
# refs TD-900
Refs the fix in TD-900
LINES
  [ "$n" -eq 8 ]
  printf 's\n\nRefs TD-901. See TD-900\n' | say "$R"
  printf '# a comment as the subject (TD-900)\n\nbody\n' | say "$R"
  same "$(pairs "$R")" "weak TD-901"
}

@test "BC8 a commit that closes and names one id gives one close row" {
  printf 'fix: x (FR-1)\n\nRefs FR-1, FR-2\ncloses #FR-1\n' | say "$R"
  same "$(pairs "$R")" "close FR-1, weak FR-2"
}

@test "BC9 refs: an empty repository, an unborn HEAD, a detached worktree and the stash" {
  run scan --repo "$R"
  [ "$status" -eq 0 ] && [ -z "$output" ] || { echo "empty repository: $status [$output]"; return 1; }

  printf 'a\n\ncloses #FR-1\n' | say "$R"
  git -C "${R:?}" symbolic-ref HEAD refs/heads/unborn
  same "$(pairs "$R")" "close FR-1"
  git -C "${R:?}" symbolic-ref HEAD refs/heads/develop

  git -C "${R:?}" worktree add -q --detach "$T/wt"
  printf 'b\n\ncloses #FR-2\n' | say "$T/wt"
  same "$(pairs "$R")" "close FR-1, close FR-2"

  echo x > "$R/f"; git -C "${R:?}" add f
  git -C "${R:?}" stash push -q -m 'closes #FR-3'
  git -C "${R:?}" log -1 --format=%s refs/stash | grep -q 'closes #FR-3' || { echo "stash fixture"; return 1; }
  same "$(pairs "$R")" "close FR-1, close FR-2"
}

@test "BC10 a hook's exported GIT_DIR does not redirect the scan, and git settings do not change it" {
  printf 'a\n\ncloses #FR-1\n' | say "$R"
  git init -q "$T/other"
  printf 'b\n\ncloses #FR-2\n' | say "$T/other"
  export GIT_DIR="$T/other/.git" GIT_INDEX_FILE="$T/other/.git/index"
  # Control: the variables do redirect a plain `git -C`.
  [ "$(git -C "${R:?}" log -1 --format=%s)" = b ] || { echo "control: GIT_DIR had no effect"; return 1; }
  same "$(pairs "$R")" "close FR-1"
  unset GIT_DIR GIT_INDEX_FILE
  git -C "${R:?}" config log.showSignature true
  git -C "${R:?}" config color.ui always
  git -C "${R:?}" config format.pretty oneline
  git -C "${R:?}" config i18n.logOutputEncoding UTF-16
  same "$(pairs "$R")" "close FR-1"
}

@test "BC11 a history that cannot be read: exit 3 and no rows at all" {
  printf 'a\n\ncloses #FR-1\n' | say "$R"
  printf 'b\n\ncloses #FR-2\n' | say "$R"
  local old
  old="$(git -C "${R:?}" rev-parse HEAD~1)"
  rm -f "$R/.git/objects/${old:0:2}/${old:2}"
  /bin/bash "$CLOSES" scan --repo "$R" > "$T/out" 2> "$T/err" && { echo "exit 0"; return 1; }
  run /bin/bash "$CLOSES" scan --repo "$R"
  [ "$status" -eq 3 ]
  [ ! -s "$T/out" ] || { echo "partial answer:"; cat "$T/out"; return 1; }
  grep -q '^brief_closes: could not read the history' "$T/err"
}

@test "BC12 usage errors exit 2; a folder that is no repository exits 3" {
  local args
  for args in "" "nope" "is-id" "is-id FR-1 FR-2" "ids extra" "scan --repo" "scan extra" "grammar extra"; do
    # shellcheck disable=SC2086 # words on purpose
    run /bin/bash "$CLOSES" $args
    [ "$status" -eq 2 ] || { echo "[$args]: exit $status, want 2"; return 1; }
  done
  # `git -C ""` reads the current folder, so an empty DIR must not reach git.
  run /bin/bash "$CLOSES" scan --repo ""
  [ "$status" -eq 2 ]
  mkdir "$T/plain"
  run /bin/bash "$CLOSES" scan --repo "$T/plain"
  [ "$status" -eq 3 ] && [ "$output" = "brief_closes: not a git repository: $T/plain" ] || { echo "$output"; return 1; }
  run /bin/bash "$CLOSES" scan --repo "$T/none"
  [ "$status" -eq 3 ]
}

@test "BC13 ids: a message that cannot be read exits 3, not 0 with no ids; no id and no text are still 0" {
  run /bin/bash -c '/bin/bash "$1" ids < "$2"' x "$CLOSES" "$T"   # a folder
  echo "$output"
  [ "$status" -eq 3 ]
  [[ "$output" == *"brief_closes: could not read the message on stdin"* ]] || return 1
  # Stdin closed. A run that hangs is killed after 10 seconds with its children:
  # a `cat` left behind would keep the output pipe of `run` open.
  # shellcheck disable=SC2016 # perl variables
  run perl -e '$p = fork; if (!$p) { setpgrp(0, 0); exec @ARGV; exit 127 }
               $SIG{ALRM} = sub { kill "KILL", -$p }; alarm 10; waitpid $p, 0;
               exit($? & 127 ? 142 : $? >> 8)' \
    /bin/bash -c '/bin/bash "$1" ids <&-' x "$CLOSES"
  [ "$status" -eq 3 ] || { echo "stdin closed: exit $status [$output]"; return 1; }
  same "$output" "brief_closes: could not read the message on stdin"
  run /bin/bash -c 'echo "closes nothing" | /bin/bash "$1" ids' x "$CLOSES"
  [ "$status" -eq 0 ] && [ -z "$output" ] || { echo "$status [$output]"; return 1; }
  run /bin/bash -c '/bin/bash "$1" ids < /dev/null' x "$CLOSES"
  [ "$status" -eq 0 ] && [ -z "$output" ] || { echo "$status [$output]"; return 1; }
}

@test "BC14 log.showSignature does not put the signature check's text into the scan" {
  local sha
  printf 'a\n\ncloses #FR-1\n' | say "$R"
  # A commit with a signature block, and a gpg that prints a footer.
  sha="$(git -C "${R:?}" cat-file commit HEAD \
    | awk '/^$/ && !done { print "gpgsig -----BEGIN PGP SIGNATURE-----"; print " x"; print " -----END PGP SIGNATURE-----"; done = 1 } { print }' \
    | git -C "${R:?}" hash-object -t commit -w --stdin)"
  git -C "${R:?}" update-ref HEAD "$sha"
  printf '#!/bin/bash\necho "closes #FR-66" >&2\nexit 1\n' > "$T/gpg"; chmod +x "$T/gpg"
  git -C "${R:?}" config gpg.program "$T/gpg"
  git -C "${R:?}" config log.showSignature true
  # Control: a plain log does print that text.
  git -C "${R:?}" log -1 --format=%H 2>&1 | grep -q 'closes #FR-66' || { echo "control: no signature text"; return 1; }
  same "$(scan --repo "$R" | cut -f1-3)" "$(printf 'close\tFR-1\t%s' "$sha")"
}
