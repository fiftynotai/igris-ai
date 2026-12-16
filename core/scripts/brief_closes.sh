#!/bin/bash
# Description: Say which commits close a brief, and which only name it, from a
#              repository's history. The closing form is the footer that
#              core/git-hooks/commit-msg gates on (`closes #<ID>`, `fixes #<ID>`
#              and their spellings); this is the same grammar applied to
#              commits that already exist.
#
# Usage:
#   brief_closes.sh ids                 message on stdin -> the ids it closes, sorted, one per line
#   brief_closes.sh is-id <string>      exit 0 when <string> is a brief id, 1 when it is not
#   brief_closes.sh grammar             the hook's two patterns, one per line
#   brief_closes.sh scan [--repo DIR]   one TSV row per commit and id, in `git log` order:
#                                         close|weak <id> <sha> <commit epoch> <branch or ->
#
# Exit codes:
#   0 - ran (no ids is still 0)
#   1 - `is-id` only: not a brief id
#   2 - usage
#   3 - not a git repository, or the history, or the message on stdin, could not
#       be read. `scan` and `ids` then print no rows at all, so a partial answer
#       is never read as a whole one.
#
# `scan` reads every ref and every worktree's HEAD, except the stash, with one
# `git log`. A commit that both closes and names an id gives one `close` row.
#   branch - the last `Closed-on: <branch>` line of the message, at column 0.
#            The commit-msg hook writes it; a commit without one gives `-`.
#   weak   - the id is named, not closed, in one of two places:
#              - the subject, inside a pair of parentheses that holds no other
#                pair;
#              - a later line that starts, after optional spaces and in any
#                letter case, with Ref, Refs, Brief, Briefs, Completes or
#                Implements, then a space, `:` or `#`, then a list of ids
#                separated by commas or spaces. Ids after that list do not count.
# Lines whose first non-blank character is `#` are ignored, as in the hook.
#
# What it misses:
#   - Prose that fits the grammar counts: "closes FR-1's first half" closes FR-1.
#   - A negated line still counts as weak: "refs FR-1 (not closed here)".
#   - A shallow clone holds only part of the history, so closes can be absent.
#   - A commit that no ref and no worktree HEAD reaches is not read.
#
# The grammar is also spelled in the hook (its owner) and in parseClosingIds, a
# TypeScript audit that cannot source bash. test/brief_closes.test.bash compares
# the hook's patterns with `grammar` byte for byte, and runs the shared table
# test/fixtures/closing-footers.tsv through the hook's extractor, `ids` and
# `scan`. The audit's own test runs the same table through parseClosingIds.
#
# bash 3.2, BSD or GNU userland. No `set -e` and no `pipefail`: grep exits 1
# when nothing matches, which is a normal answer here.

ID='[A-Z]{2,3}-[0-9]+[a-z]?'
CLOSES="(clos(e|es|ed)|fix(es|ed))[[:space:]]*:?[[:space:]]*#?$ID([[:space:]]*,[[:space:]]*#?$ID)*"
NAMES="(refs?|briefs?|completes|implements)([[:space:]]*:[[:space:]]*#?|[[:space:]]+#?|#)$ID([[:space:],]+#?$ID)*"

usage() {
  cat >&2 <<'USAGE'
usage: brief_closes.sh ids                 (commit message on stdin)
       brief_closes.sh is-id <string>
       brief_closes.sh grammar
       brief_closes.sh scan [--repo DIR]
USAGE
  exit 2
}

# A git hook exports these, and they win over `git -C`. They are named one by
# one because `git rev-parse --local-env-vars` also lists GIT_CONFIG_COUNT,
# which callers use to inject config for one command.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR \
      GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_PREFIX
export GIT_OPTIONAL_LOCKS=0 LC_ALL=C

# rows_of <output>: print it without its last line, the exit codes of a pipe.
rows_of() { [ "${1%$'\n'*}" = "$1" ] || printf '%s\n' "${1%$'\n'*}"; }

cmd="${1:-}"
[ $# -eq 0 ] || shift
case "$cmd" in
  grammar)
    [ $# -eq 0 ] || usage
    printf '%s\n%s\n' "$CLOSES" "$ID"
    exit 0 ;;
  is-id)
    [ $# -eq 1 ] || usage
    case "$1" in ''|*[!A-Za-z0-9-]*) exit 1 ;; esac
    printf '%s\n' "$1" | grep -qxE "$ID"
    exit $? ;;
  ids)
    [ $# -eq 0 ] || usage
    # With stdin closed, the pipe of the `$(...)` below gets descriptor 0, and
    # `cat` waits for its own output. `<&0` alone does not fail, so copy it to 3.
    { true 3<&0; } 2>/dev/null \
      || { echo "brief_closes: could not read the message on stdin" >&2; exit 3; }
    # `cat` is here for its exit code: BSD grep answers 1, as for no match, when
    # it cannot read its input.
    out="$(
      cat | grep -avE '^[[:space:]]*#' | grep -aiowE "$CLOSES" | grep -aowE "$ID" | sort -u
      echo "${PIPESTATUS[*]}"
    )"
    case "${out##*$'\n'}" in
      '0 '[01]' '[01]' '[01]' 0') ;;
      *) echo "brief_closes: could not read the message on stdin" >&2; exit 3 ;;
    esac
    rows_of "$out"
    exit 0 ;;
  scan) ;;
  *) usage ;;
esac

repo="."
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) [ $# -ge 2 ] && [ -n "$2" ] || usage; repo="$2"; shift 2 ;;
    *) usage ;;
  esac
done
git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 \
  || { echo "brief_closes: not a git repository: $repo" >&2; exit 3; }

# How an id stays tied to its commit:
#   - `-z` ends each commit with a NUL, which no message can hold. `tr` first
#     turns a stray RS (octal 036) in a message into a space, then the NUL into
#     RS, because RS="\0" means paragraph mode in BSD awk and would cut a body
#     at its first blank line.
#   - awk prints one `@@ <sha> <epoch> <branch>` line per commit, then the
#     candidate lines. Both greps pass the `@@` line through, so each id that
#     follows belongs to that commit. `grep -n` cannot do this: the second grep
#     would number the first one's output.
#   - A closing candidate that starts with `@` gets a leading space, so no
#     message can forge a marker.
#   - Weak candidates come after the commit's closing lines, marked `@P `
#     (parentheses) or `@W ` (keyword), so `close` wins for an id that has both.
# HEAD is not passed: `--all` includes it, and an unborn HEAD named explicitly
# is a fatal error.
out="$(
  git -C "$repo" log -z --no-show-signature --encoding=UTF-8 --exclude=refs/stash --all \
      --format='%H %ct%n%B' 2>/dev/null \
    | tr '\036\000' ' \036' \
    | awk 'BEGIN { RS = "\036" }
        $0 == "" { next }
        {
          n = split($0, line, "\n"); split(line[1], head, " ")
          branch = "-"; subject = 0
          for (i = 2; i <= n; i++) {
            if (!subject && line[i] ~ /[^[:space:]]/) subject = i
            if (line[i] ~ /^Closed-on: +[^[:space:]]/) {
              branch = line[i]
              sub(/^Closed-on: +/, "", branch); sub(/[[:space:]].*/, "", branch)
              gsub(/[[:cntrl:]]/, "", branch)
              if (branch == "") branch = "-"
            }
          }
          print "@@ " head[1] " " head[2] " " branch
          for (i = 2; i <= n; i++) {
            if (line[i] ~ /^[[:space:]]*#/) continue
            if (tolower(line[i]) ~ /clos|fix/) print (line[i] ~ /^@/ ? " " : "") line[i]
          }
          s = subject ? line[subject] : ""
          if (s !~ /^[[:space:]]*#/)
            while (match(s, /\([^()]*\)/)) {
              print "@P " substr(s, RSTART, RLENGTH)
              s = substr(s, RSTART + RLENGTH)
            }
          for (i = subject + 1; subject && i <= n; i++) {
            s = line[i]; sub(/^[[:space:]]+/, "", s)
            if (tolower(s) ~ /^(ref|brief|completes|implements)/) print "@W " s
          }
        }' \
    | grep -aiowE -e '^@@ .*$' -e '^@P .*$' -e "^@W $NAMES" -e "$CLOSES" \
    | grep -aowE -e '^@@ .*$' -e '^@[PW]' -e "$ID" \
    | awk 'BEGIN { OFS = "\t" }
        /^@@ / { split($0, head, " "); kind = "close"; split("", seen); next }
        $0 == "@P" || $0 == "@W" { kind = "weak"; next }
        !($0 in seen) { seen[$0] = 1; print kind, $0, head[2], head[3], head[4] }'
  echo "${PIPESTATUS[*]}"
)"
# The last line holds the six exit codes: git, tr, awk, grep, grep, awk. The
# greps may say 1 (an empty repository has no line to match).
case "${out##*$'\n'}" in
  '0 0 0 '[01]' '[01]' 0') ;;
  *) echo "brief_closes: could not read the history of $repo (exit codes ${out##*$'\n'})" >&2; exit 3 ;;
esac
rows_of "$out"
exit 0
