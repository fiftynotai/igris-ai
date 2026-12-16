#!/bin/bash
# Description: List the Done briefs whose closing commit never reached the
#              project's integration branch, and say for every brief what the
#              history knows about its close. Read-only: it changes no brief,
#              ref or file outside its own temp folder. brief_closes.sh, beside
#              this script, decides which commit closes a brief.
#
# Usage:
#   brief_integration.sh [--repo DIR] [--project SLUG] [--db PATH]
#                        [--limit N] [--tsv] [--all-projects]
#     --repo DIR       repository to read (default: the current folder)
#     --project SLUG   default: the project DIR resolves to (igris_resolve_project
#                      in _gate.sh), so a linked worktree reports its project
#     --db PATH        brief rows (default: ~/.igris/memory/knowledge.db). The
#                      resolver always reads the default file.
#     --limit N        human output: at most N rows per project (0 = all; up to
#                      nine digits)
#     --tsv            one row per brief, whatever its status
#     --all-projects   every row of the projects table; not with --repo or --project
#
# Exit codes:
#   0 - ran, whatever it found
#   2 - usage
#   3 - could not check; the reason is on stderr, after `brief_integration: `
#
# Human output counts Done briefs, then lists the ones not integrated, oldest first:
#   project P  branch B (default)  Done N: integrated N, not integrated N, unchecked N, no commit by design N, sibling N, weak N (N off the branch), none N
#     <id>  <short sha>  <date>  <age>d  <branch> (recorded|inferred)
#     +N more
# The word after the branch is `declared`, `default`, `declared, not found` or
# `none`. --all-projects adds `SKIPPED <slug>: Done N, <reason>` lines and a TOTAL.
# TSV: a `# project=P branch=B <declared|default|none>` line, then
#   class  id  status  sha  epoch  branch  recorded|inferred|-  detail
# with the status in lower case without spaces, `-` or `_`, and `-` for an
# unknown value. With --all-projects each row starts with the slug, and SKIPPED
# and TOTAL lines start with `# `.
#
# The integration branch is a property of the repository:
#   git config igris.integrationBranch <name>
# Unset, it is the first of these that exists: develop, dev, staging, the branch
# origin/HEAD names, main, master. A branch exists as a local branch or as
# origin/<name>, and both copies count. A declared branch that does not exist
# never falls back to that order. Closes in other repositories count once they
# are declared, one absolute path each:
#   git config --add igris.siblingRepo <path>
# Any git config source works, GIT_CONFIG_COUNT for one command included.
#
# Classes; the first that applies wins:
#   INTEGRATED      a closing commit is an ancestor of a copy of the branch
#   UNCHECKED       it has a closing commit, none is known to be an ancestor, and
#                   git could not answer: no such branch, or a git error
#   NOT_INTEGRATED  it has closing commits and none is an ancestor
#   NO_COMMIT       the brief says so, at the start of a line, with
#                   `**Commit:** none — ` or `DONE-verified:`
#   SIBLING         a declared sibling repository holds a closing commit
#   WEAK            a terminal brief that a commit names without a closing footer
#   NONE            none of the above
# A marker cannot hide a stranded commit: UNCHECKED and NOT_INTEGRATED come first.
#
# What it misses:
#   - Work squashed onto the branch without its footer reads as not integrated.
#   - One landed and one stranded close read as integrated.
#   - A local merge that was never pushed reads as integrated.
#   - origin/<branch> is as old as the last fetch.
#   - A shallow clone lacks history, so its rows can be wrong.
#   - A close that was later reverted reads as integrated.
#   - An id used twice in one project passes on the older brief's commit.
#   - Two project slugs with the same repository path share its commits: an id
#     that both use passes on a commit made for either one.
#   - A sibling close counts on whatever branch the sibling holds it, and an
#     unrelated sibling brief with the same id counts too.
#   - A marker quoted at the start of a line inside a code block counts.
#   - Git config is per clone: a fresh clone has the default order, no siblings.
#   - --all-projects does not see briefs whose project has no projects row.
#   - A project folder inside another repository is read as that repository.
#
# bash 3.2, BSD or GNU userland. No `set -e`: grep, merge-base and sqlite3
# answer with their exit codes.

usage() {
  cat >&2 <<'USAGE'
usage: brief_integration.sh [--repo DIR] [--project SLUG] [--db PATH] [--limit N] [--tsv]
       brief_integration.sh --all-projects [--db PATH] [--limit N] [--tsv]
USAGE
  exit 2
}
die() { echo "brief_integration: $1" >&2; exit 3; }

HERE="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)"
CLOSES="$HERE/brief_closes.sh"
TAB=$'\t'

# A git hook exports these, and they win over `git -C`. They are named one by
# one because `git rev-parse --local-env-vars` also lists GIT_CONFIG_COUNT.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR \
      GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_PREFIX
export GIT_OPTIONAL_LOCKS=0 LC_ALL=C

repo="" project="" db="$HOME/.igris/memory/knowledge.db" limit=0 tsv=0 all=0
while [ $# -gt 0 ]; do
  case "$1" in
    --repo|--project|--db|--limit)
      [ $# -ge 2 ] && [ -n "$2" ] || usage
      case "$1" in
        --repo) repo="$2" ;;
        --project) project="$2" ;;
        --db) db="$2" ;;
        --limit)
          case "$2" in *[!0-9]*|??????????*) usage ;; esac
          limit=$((10#$2)) ;;   # 10#: `010` is ten, not an octal eight
      esac
      shift 2 ;;
    --tsv) tsv=1; shift ;;
    --all-projects) all=1; shift ;;
    *) usage ;;
  esac
done
[ "$all" -eq 0 ] || [ -z "$repo$project" ] || usage

command -v sqlite3 >/dev/null 2>&1 || die "sqlite3 not found"
[ -f "$db" ] || die "no brain database at $db"   # sqlite3 would create it
[ -f "$CLOSES" ] || die "brief_closes.sh is missing beside this script"
if [ "$all" -eq 0 ]; then
  repo="${repo:-$PWD}"
  git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || die "not a git repository: $repo"
fi
W="$(mktemp -d "${TMPDIR:-/tmp}/brief_integration.XXXXXX")" || die "no temp folder"
trap 'rm -rf "$W"' EXIT

# db_read <sql> <file>: the rows of <sql>, tab-separated, into <file>.
# A WAL database that no process has open has no -shm file, and Apple's sqlite3
# cannot open it with -readonly. The retry opens it read-write with query_only
# set, which refuses every write through that handle. `immutable=1` would open
# it too, but reads stale rows while a -wal file exists.
db_read() {
  sqlite3 -readonly -list -noheader -separator "$TAB" -cmd '.timeout 2000' \
    "$db" "$1" > "$2" 2>"$W/dberr" && return 0
  sqlite3 -list -noheader -separator "$TAB" -cmd '.timeout 2000' -cmd 'PRAGMA query_only=1;' \
    "$db" "$1" > "$2" 2>"$W/dberr" && return 0   # [[ QUERY_ONLY RETRY ]]
  return 1
}
db_die() { die "cannot read $db: $(head -1 "$W/dberr")"; }

# flat <column>: NULL as '', and no tab or line break that would split a row.
flat() { printf "replace(replace(replace(COALESCE(%s,''),char(9),' '),char(10),' '),char(13),' ')" "$1"; }
FOLD="replace(replace(replace(lower($(flat s.status)),' ',''),'-',''),'_','')"

db_read "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='brief_files';" "$W/has_files" || db_die
NO_COMMIT_SQL="0" FILES_JOIN=""
if [ "$(cat "$W/has_files")" = "1" ]; then
  FILES_JOIN="LEFT JOIN brief_files f ON f.project = s.project AND f.brief_id = s.brief_id"
  NO_COMMIT_SQL="CASE WHEN f.content IS NULL THEN 0
    WHEN instr(char(10)||f.content, char(10)||'**Commit:** none — ') > 0 THEN 1
    WHEN instr(char(10)||f.content, char(10)||'DONE-verified:') > 0 THEN 1 ELSE 0 END"
fi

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

# read_siblings <repo>: closing commits of the declared siblings into $W/sib.
# A sibling that cannot be read is named on stderr, since its briefs then fall
# through to WEAK or NONE.
read_siblings() {
  local path rc
  : > "$W/sib"
  git -C "$1" config --path --get-all igris.siblingRepo > "$W/siblings" 2>/dev/null; rc=$?
  [ "$rc" -le 1 ] || echo "brief_integration: cannot read igris.siblingRepo in $1" >&2
  while IFS= read -r path; do
    path="${path%/}"
    case "$path" in
      /*) ;;
      *) echo "brief_integration: sibling skipped, not an absolute path: $path" >&2; continue ;;
    esac
    if "${BASH:-bash}" "$CLOSES" scan --repo "$path" > "$W/one_sib" 2>"$W/err"; then
      # Through the environment: `awk -v` would decode a backslash in the name.
      name="${path##*/}" awk -F'\t' -v OFS='\t' \
        '$1 == "close" { print $2, $3, $4, ENVIRON["name"] }' "$W/one_sib" >> "$W/sib"
    else
      echo "brief_integration: sibling skipped: $(sed 's/^brief_closes: //' "$W/err")" >&2
    fi
  done < "$W/siblings"
}

# landed_or_not <repo>: reads $W/scan. Writes `<sha> on`, `<sha> off` or
# `<sha> err` into $W/state for each commit. classify reads a commit without a
# row as `err`, so a step that fails here cannot make a commit look landed.
# One rev-list clears the landed commits, so merge-base runs on the rest only.
landed_or_not() {
  local sha ref rc answer
  cut -f3 "$W/scan" | sort -u > "$W/shas"
  : > "$W/landed"
  if [ -n "$IB_REFS" ]; then
    # shellcheck disable=SC2086 # two full ref names at most
    git -C "$1" rev-list $IB_REFS > "$W/revs" 2>/dev/null || IB_REFS=""
    [ -z "$IB_REFS" ] || sort "$W/revs" > "$W/landed"
  fi
  comm -23 "$W/shas" "$W/landed" > "$W/left"
  comm -12 "$W/shas" "$W/landed" | awk '{ print $0 "\ton" }' > "$W/state"
  while IFS= read -r sha; do
    answer=off
    [ -n "$IB_REFS" ] || answer=err
    for ref in $IB_REFS; do
      git -C "$1" merge-base --is-ancestor "$sha" "$ref" 2>/dev/null; rc=$?
      if [ "$rc" -eq 0 ]; then answer=on; break; fi
      [ "$rc" -eq 1 ] || answer=err
    done
    printf '%s\t%s\n' "$sha" "$answer"
  done < "$W/left" >> "$W/state"
}

# name_branches <repo>: TSV on stdin. A row whose branch was recorded says so;
# a NOT_INTEGRATED row without one gets the first branch that holds its commit,
# local branches first, and says how many more do.
name_branches() {
  local class id status sha epoch branch how detail last="" first="" more=0 rc=0
  while IFS="$TAB" read -r class id status sha epoch branch how detail; do
    if [ "$branch" != "-" ]; then
      how=recorded
    elif [ "$class" = NOT_INTEGRATED ]; then
      if [ "$sha" != "$last" ]; then
        last="$sha"
        git -C "$1" for-each-ref --contains "$sha" --format='%(refname:short)' \
          refs/heads refs/remotes > "$W/holders" 2>/dev/null; rc=$?
        first="$(head -1 "$W/holders")"
        more=$(($(awk 'END { print NR }' "$W/holders") - 1))
      fi
      if [ -n "$first" ]; then
        branch="$first" how=inferred
        [ "$more" -le 0 ] || detail="+$more more"
      elif [ "$rc" -eq 0 ]; then
        detail="on no branch"
      else
        detail="branch not known"
      fi
    fi
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
      "$class" "$id" "$status" "$sha" "$epoch" "$branch" "$how" "$detail"
  done
}

# classify <slug> <repo>: one TSV row per brief of <slug> into $W/out. Returns
# 1 with the reason in WHY when the repository cannot be read.
classify() {
  local slug="$1" r="$2" slug_sql unknown
  slug_sql=${slug//\'/\'\'}
  db_read "SELECT $(flat s.brief_id), $FOLD, $NO_COMMIT_SQL FROM brief_status s $FILES_JOIN
           WHERE s.project = '$slug_sql' ORDER BY s.brief_id;" "$W/briefs" || db_die
  : > "$W/out"
  if [ -z "$r" ]; then WHY="no absolute path"; return 1; fi   # `git -C ""` would read the current folder
  if ! "${BASH:-bash}" "$CLOSES" scan --repo "$r" > "$W/scan" 2>"$W/err"; then
    WHY="$(sed 's/^brief_closes: //' "$W/err")"; return 1
  fi
  find_branch "$r"
  unknown="git could not answer"
  [ -n "$IB_REFS" ] || unknown="no integration branch"
  IB_HOW="$IB_FROM"
  if [ "$IB_FROM" = declared ] && [ -z "$IB_REFS" ]; then
    IB_HOW="declared, not found" unknown="declared branch not found"
  fi
  landed_or_not "$r"
  read_siblings "$r"

  # The scan lists the newest commit first, so the first row kept for an id and
  # a state is the latest such commit.
  awk -F'\t' -v OFS='\t' -v unknown="$unknown" '
    function row(class, commit, detail) {
      print class, ($1 == "" ? "-" : $1), ($2 == "" ? "-" : $2), commit, "-", (detail == "" ? "-" : detail)
    }
    FILENAME == ARGV[1] { state[$1] = $2; next }
    FILENAME == ARGV[2] {
      key = $2 SUBSEP ($3 in state ? state[$3] : "err")
      if ($1 == "close") { if (!(key in closed)) closed[key] = $3 OFS $4 OFS $5 }
      else if (!(key in named)) named[key] = $3 OFS $4 OFS $5
      next
    }
    FILENAME == ARGV[3] {
      if (!($1 in sibling)) { sibling[$1] = $2 OFS $3 OFS "-"; where[$1] = $4 }
      next
    }
    {
      on = $1 SUBSEP "on"; off = $1 SUBSEP "off"; err = $1 SUBSEP "err"
      terminal = ($2 == "done" || $2 == "archived" || $2 == "completed" || $2 == "complete")
      if (on in closed)                    row("INTEGRATED", closed[on], (off in closed ? "also closed off the branch" : "-"))
      else if (err in closed)              row("UNCHECKED", closed[err], unknown)
      else if (off in closed)              row("NOT_INTEGRATED", closed[off], "-")
      else if ($3 == 1)                    row("NO_COMMIT", "-" OFS "-" OFS "-", "-")
      else if ($1 in sibling)              row("SIBLING", sibling[$1], where[$1])
      else if (terminal && (on in named))  row("WEAK", named[on], "-")
      else if (terminal && (err in named)) row("WEAK", named[err], unknown)
      else if (terminal && (off in named)) row("WEAK", named[off], "off the branch")
      else                                 row("NONE", "-" OFS "-" OFS "-", "-")
    }' "$W/state" "$W/scan" "$W/sib" "$W/briefs" > "$W/classes" || die "awk failed"
  name_branches "$r" < "$W/classes" > "$W/out"
  return 0
}

# tally: the nine Done counts of $W/out, separated by spaces: all, INTEGRATED,
# NOT_INTEGRATED, UNCHECKED, NO_COMMIT, SIBLING, WEAK, WEAK off the branch, NONE.
tally() {
  awk -F'\t' '
    $3 == "done" || $3 == "completed" || $3 == "complete" {
      n++; c[$1]++
      if ($1 == "WEAK" && $8 == "off the branch") off++
    }
    END { print n + 0, c["INTEGRATED"] + 0, c["NOT_INTEGRATED"] + 0, c["UNCHECKED"] + 0,
                c["NO_COMMIT"] + 0, c["SIBLING"] + 0, c["WEAK"] + 0, off + 0, c["NONE"] + 0 }' "$W/out"
}
say_counts() { # the nine counts
  printf 'Done %s: integrated %s, not integrated %s, unchecked %s, no commit by design %s, sibling %s, weak %s (%s off the branch), none %s' "$@"
}

# print_human <slug> <repo> <nine counts>
print_human() {
  local slug="$1" r="$2" now n=0 total class id status sha epoch branch how detail day place
  shift 2
  echo "project $slug  branch $IB ($IB_HOW)  $(say_counts "$@")"
  total="$3" now="$(date +%s)"
  awk -F'\t' '$1 == "NOT_INTEGRATED" && ($3 == "done" || $3 == "completed" || $3 == "complete")' "$W/out" \
    | sort -t "$TAB" -k5,5n -k2,2 > "$W/rows"
  # shellcheck disable=SC2034 # class and status are named to keep the columns in order
  while IFS="$TAB" read -r class id status sha epoch branch how detail; do
    n=$((n + 1))
    [ "$limit" -eq 0 ] || [ "$n" -le "$limit" ] || break
    day="$(git -C "$r" show -s --no-show-signature --format=%cs "$sha" 2>/dev/null)"
    case "$how" in
      recorded) place="$branch (recorded)" ;;
      inferred) place="$branch (inferred)"; [ "$detail" = "-" ] || place="$branch (inferred, $detail)" ;;
      *) place="$detail" ;;
    esac
    printf '  %s  %.9s  %s  %sd  %s\n' "$id" "$sha" "$day" "$(((now - epoch) / 86400))" "$place"
  done < "$W/rows"
  [ "$limit" -eq 0 ] || [ "$total" -le "$limit" ] || echo "  +$((total - limit)) more"
}

if [ "$all" -eq 1 ]; then
  db_read "SELECT $(flat slug), $(flat path) FROM projects ORDER BY slug;" "$W/projects" || db_die
  note=""
  [ "$tsv" -eq 0 ] || note="# "
  sums="0 0 0 0 0 0 0 0 0" skipped=0 skipped_done=0
  while IFS="$TAB" read -r slug path; do
    case "$path" in /*) ;; *) path="" ;; esac   # a relative path means another folder in each caller
    if ! classify "$slug" "$path"; then
      n="$(awk -F'\t' '$2 == "done" || $2 == "completed" || $2 == "complete" { n++ } END { print n + 0 }' "$W/briefs")"
      echo "${note}SKIPPED $slug: Done $n, $WHY"
      skipped=$((skipped + 1)) skipped_done=$((skipped_done + n))
      continue
    fi
    counts="$(tally)"
    sums="$(printf '%s\n%s\n' "$sums" "$counts" \
      | awk '{ for (i = 1; i <= 9; i++) s[i] += $i } END { for (i = 1; i <= 9; i++) printf "%s%d", (i > 1 ? " " : ""), s[i] }')"
    if [ "$tsv" -eq 1 ]; then
      echo "# project=$slug branch=$IB $IB_FROM"
      slug="$slug" awk '{ print ENVIRON["slug"] "\t" $0 }' "$W/out"
    else
      # shellcheck disable=SC2086 # nine numbers
      print_human "$slug" "$path" $counts
    fi
  done < "$W/projects"
  # shellcheck disable=SC2086 # nine numbers
  echo "${note}TOTAL $(say_counts $sums); skipped projects $skipped, with Done $skipped_done"
  exit 0
fi

if [ -z "$project" ]; then
  for gate in "$HERE/../hooks/shared/_gate.sh" "$HOME/.igris/core/hooks/shared/_gate.sh"; do
    [ -f "$gate" ] || continue
    # shellcheck source=/dev/null
    . "$gate" >/dev/null 2>&1 || true
    type igris_resolve_project >/dev/null 2>&1 || continue
    igris_resolve_project "$repo"
    project="${_IGRIS_RES_SLUG:-}"
    break
  done
  [ -n "$project" ] || die "could not resolve the project of $repo; pass --project"
fi
classify "$project" "$repo" || die "$WHY"
if [ "$tsv" -eq 1 ]; then
  echo "# project=$project branch=$IB $IB_FROM"
  cat "$W/out"
else
  # shellcheck disable=SC2046 # nine numbers
  print_human "$project" "$repo" $(tally)
fi
exit 0
