#!/bin/bash
# Description: Merge one finished commit into the local integration branch, by
#              fast-forward only (FR-279). `/do` runs it between the close
#              commit and Done. It never pushes, rebases, stashes or makes a
#              commit.
#
# Usage:
#   land_commit.sh [--repo DIR] [--commits N] <commit>
#     --repo DIR     any checkout of the repository (default: the current folder)
#     --commits N    how many commits may land at most (default 1). The branch
#                    moves to <commit>, so everything below it lands too.
#                    Commits that origin's copy of the branch already has are
#                    not counted.
#
# Output: one line on success, `LANDED <short sha> branch=<name> how=<already|merge|ref>`.
#   Everything else goes to stderr, after `land_commit: `.
#
# Exit codes; only 0 moves the branch:
#   0 - <commit> is in the local integration branch
#   1 - refused; the message says why
#   2 - the call is wrong: usage, not a git repository, no such commit
#   3 - no local integration branch; the message names the command that helps
#   4 - the branch has commits that <commit> lacks. The message lists the files
#       that both sides changed.
#   5 - busy for 30 s: another session is landing, or a git command holds a lock
#       in the checkout that has the branch
#
# The branch is the one brief_integration.sh finds (its header has the order);
# test/land_commit.test.bash keeps the two copies of that code equal.
#
# Two ways to move it. If a checkout has the branch, `git merge --ff-only` runs
# there, so its files follow and unsaved edits in other files stay. If none has
# it, `git update-ref` moves it from the exact commit that was tested.
#
# The lock is a flock on <git folder>/igris-land.flock. The kernel drops it when
# this script ends in any way, so it cannot go stale. The file stays; it holds
# what git said at the last move.
#
# What it misses:
#   - It locks out other runs of itself, not a commit, merge or checkout made by
#     hand. If another commit lands in the checkout at the moment of the merge,
#     the files of <commit> can stay staged there; the next landing clears them.
#   - An integration branch that is a symbolic ref to another branch.
#   - A repository made with --separate-git-dir is refused (exit 1) while its
#     main checkout has the branch.
#   - Git Bash on Windows is untested.
#
# bash 3.2, BSD or GNU userland, perl for the lock. No `set -e`: git answers
# with its exit codes.

set -u
usage() {
  echo "usage: land_commit.sh [--repo DIR] [--commits N] <commit>" >&2
  exit 2
}
die() { echo "land_commit: $2" >&2; exit "$1"; }

# A git hook exports these, and they win over `git -C` (brief_integration.sh).
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR \
      GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_PREFIX
export LC_ALL=C   # the lock messages are matched in English

repo="$PWD" commits=1 arg=""
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) [ $# -ge 2 ] && [ -n "$2" ] || usage; repo="$2"; shift 2 ;;
    --commits)
      [ $# -ge 2 ] || usage
      case "$2" in ''|0*|*[!0-9]*) usage ;; esac
      commits="$2"; shift 2 ;;
    ''|-*) usage ;;
    *) [ -z "$arg" ] || usage; arg="$1"; shift ;;
  esac
done
[ -n "$arg" ] || usage
git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || die 2 "not a git repository: $repo"

# copies_of <repo> <branch>: the full ref names of the copies that exist.
copies_of() {
  local ref out=""
  for ref in "refs/heads/$2" "refs/remotes/origin/$2"; do
    git -C "$1" show-ref -q --verify "$ref" 2>/dev/null && out="$out $ref"
  done
  printf '%s' "${out# }"
}

# find_branch <repo>: sets IB (name or -), IB_FROM (declared|default|none) and
# IB_REFS (its existing copies, separated by spaces; no ref name holds one).
find_branch() {
  local name
  IB_FROM=declared
  IB="$(git -C "$1" config --get igris.integrationBranch 2>/dev/null)"
  if [ -n "$IB" ]; then IB_REFS="$(copies_of "$1" "$IB")"; return 0; fi
  IB_FROM=default
  for name in develop dev staging origin/HEAD main master; do
    if [ "$name" = origin/HEAD ]; then
      name="$(git -C "$1" symbolic-ref -q refs/remotes/origin/HEAD 2>/dev/null)"
      name="${name#refs/remotes/origin/}"
      [ -n "$name" ] || continue
    fi
    IB_REFS="$(copies_of "$1" "$name")"
    if [ -n "$IB_REFS" ]; then IB="$name"; return 0; fi
  done
  IB="-" IB_FROM=none
}

find_branch "$repo"
ref="refs/heads/$IB"
case " $IB_REFS " in
  *" $ref "*) ;;
  "  ") die 3 "no integration branch ($IB_FROM: $IB). Name one: git config igris.integrationBranch <name>" ;;
  *) die 3 "'$IB' exists only on origin. Make the local copy: git branch $IB origin/$IB" ;;
esac
sha="$(git -C "$repo" rev-parse -q --verify "$arg^{commit}" 2>/dev/null)" || die 2 "no such commit: $arg"

# holds <descendant> <ancestor>: 0 yes, 1 no. Anything else is a git error.
holds() {
  local rc
  git -C "$repo" merge-base --is-ancestor "$2" "$1" 2>/dev/null; rc=$?
  [ "$rc" -le 1 ] || die 1 "git cannot compare $2 with $1"
  return "$rc"
}
changed_since() { git -C "$repo" diff --name-only --no-renames "$1" "$2" | sort; }

common="$(cd -- "$repo" && cd -- "$(git rev-parse --git-common-dir)" && pwd -P)" || die 1 "cannot enter the git folder"
command -v perl >/dev/null 2>&1 || die 1 "perl not found; it takes the lock"
lock="$common/igris-land.flock" wait="${IGRIS_LAND_WAIT:-30}"
{ exec 9>>"$lock"; } 2>/dev/null || die 1 "cannot write in $common"
perl -MFcntl=:flock -e 'open(my $l, ">&=", 9) or exit 2; $SIG{ALRM} = sub { exit 1 };
  alarm shift; exit(flock($l, LOCK_EX) ? 0 : 2)' "$wait"
case $? in
  0) ;;
  1) die 5 "another session is landing a commit" ;;
  *) die 1 "cannot take the lock in $common" ;;
esac

# One pass looks at everything and tries once. A move that worked is confirmed by
# the next pass; a lock held by another git command is waited for. git writes to
# the lock file: a pipe would wait for a process that a post-merge hook leaves
# behind, and with 9>&- that process does not keep the lock.
how=already
until old="$(git -C "$repo" rev-parse -q --verify "$ref")" || die 1 "cannot read $ref"; holds "$old" "$sha"; do
  [ "$how" = already ] || die 1 "git reported success, but $IB does not hold the commit. Look at: git -C '$dir' status"

  set --
  for copy in $IB_REFS; do set -- "$@" "^$copy"; done
  n="$(git -C "$repo" rev-list --count "$sha" "$@")" || die 1 "git cannot count the commits"
  [ "$n" -le "$commits" ] || {
    git -C "$repo" log --format='  %h %s' -20 "$sha" "$@" >&2
    die 1 "$n commits would land on $IB, not $commits (listed above, 20 at most). To land them all: --commits $n. If $IB is the wrong branch: git config igris.integrationBranch <name>"
  }
  holds "$sha" "$old" || {
    base="$(git -C "$repo" merge-base "$sha" "$old")"
    both="$(comm -12 <(changed_since "$base" "$old") <(changed_since "$base" "$sha") | tr '\n' ' ')"
    die 4 "$IB has moved on. Files changed on both sides: ${both:-none}"
  }

  # A rebase keeps its branch out of `git worktree list` until it ends.
  for f in "$common"/rebase-*/head-name "$common"/worktrees/*/rebase-*/head-name; do
    [ -f "$f" ] && [ "$(cat "$f")" = "$ref" ] && die 1 "a rebase of $IB is running (${f%/*})"
  done
  dir="$(git -C "$repo" worktree list --porcelain \
    | awk -v want="branch $ref" '/^worktree /{ w = substr($0, 10) } $0 == want { print w }')"
  case "$dir" in
    *$'\n'*) die 1 "$IB is checked out in more than one folder: $(printf '%s' "$dir" | tr '\n' ' ')" ;;
  esac
  if [ -z "$dir" ]; then
    how=ref dir="$repo"
    git -C "$repo" update-ref -m "land_commit: fast-forward" "$ref" "$sha" "$old" > "$lock" 2>&1 9>&- && continue
  else
    [ -d "$dir" ] || die 1 "$IB is checked out in $dir, and that folder is gone. If it is gone for good: git worktree prune"
    # The flags win over merge.autostash and branch.<name>.mergeOptions.
    how=merge
    git -C "$dir" merge --ff-only --no-squash --no-autostash "$sha" > "$lock" 2>&1 9>&- && continue
  fi
  how=already out="$(cat "$lock")"
  case "$out" in
    *".lock': File exists"*)
      [ "$SECONDS" -lt "$wait" ] || die 5 "a git command is busy in $dir (it holds $(printf '%s' "$out" | sed -n "s/.*Unable to create '\([^']*\.lock\)'.*/\1/p" | head -1))"
      sleep 1 ;;
    *)
      [ "$(git -C "$repo" rev-parse -q --verify "$ref")" = "$old" ] || continue   # it moved: look again
      printf '%s\n' "$out" >&2
      die 1 "git refused to move $IB in $dir" ;;
  esac
done
echo "LANDED $(git -C "$repo" rev-parse --short "$sha") branch=$IB how=$how"
