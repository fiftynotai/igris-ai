#!/bin/bash
# changelog_fragments.sh: check a project's changelog fragments, and collate
# them into its changelogs at a release.
#
# A fragment is one brief's changelog text for one changelog, in its own file,
# so two branches that each add one never edit the same lines. A project keeps
# fragments when it has one `changelog.d/` folder, at any depth, that holds a
# TARGETS file:
#   <folder>/TARGETS                   one `<subfolder> <changelog path>` per
#                                      line; the path is from the repository
#                                      root; blank lines and `#` lines are
#                                      skipped
#   <folder>/<subfolder>/<BRIEF_ID>.md one fragment
#   <folder>/README.md                 optional, never read
# TARGETS and the fragments are the files git tracks or would track, so an
# uncommitted fragment is checked and an ignored file never counts.
#
# Usage:
#   changelog_fragments.sh check   [--repo DIR]
#   changelog_fragments.sh collate --version X.Y.Z --date YYYY-MM-DD [--repo DIR] [--dry-run]
#
# check reads every fragment and prints what is wrong with it. It writes
# nothing. A fragment is valid when:
#   1. its name is `<BRIEF_ID>.md` (brief_closes.sh is-id decides), in a
#      subfolder that TARGETS lists, and it is a regular file;
#   2. its first non-blank line is `### <Section>`;
#   3. each section is one of SECTIONS below, and none repeats;
#   4. the first non-blank line under each section starts with `- `;
#   5. outside a code fence no line is a `#` or `##` heading, a rule (---, ***,
#      ___) or a heading underline (===); every code fence is closed; no line
#      ends in CR; there is no byte order mark and no NUL byte;
#   6. the text names its own brief id as a whole word.
#
# collate moves everything under `## [Unreleased]` into `## [X.Y.Z] - DATE`,
# adds the fragments there, and removes them. Text already under [Unreleased]
# keeps its bytes and its order. A fragment entry goes at the end of its
# section (the last one, when a heading repeats); a section the changelog does
# not have yet is added after the others, in SECTIONS order. Fragments are
# taken by id prefix, then number, then letter. It refuses, writing nothing,
# when a fragment is malformed, when anything in the folder differs from HEAD
# (so every removed fragment is still in history), when a changelog has no
# `## [Unreleased]` line, already has the version or holds a NUL byte, or when
# the new text would change or drop an existing line. If a write fails part way,
# the changelogs and fragments are put back. It never stages or commits: the
# caller commits every CHANGED and REMOVED path. --dry-run prints each diff and
# then the same report, and writes nothing.
#
# Output (stdout, one line each; every other message goes to stderr):
#   MALFORMED <path>: <what is wrong and what to change>
#   CHANGED <path>               collate: this changelog has the new version
#   REMOVED <path>               collate: this fragment was collated and deleted
#   SKIPPED <path>: no entries   collate: nothing to release, file not touched
#
# Exit codes:
#   0  ok
#   1  malformed or refused; nothing was written
#   2  usage error
#   3  not a git work tree, or the project keeps no fragments
#
# What check misses: the wrong section; untrue text; text meant for the other
# changelog; a brief that wrote no fragment; an HTML comment or tag left open.
# A project whose brief ids do not fit the is-id shape cannot name a fragment.
#
# bash 3.2 and BSD tools; also bash 5, GNU tools and mawk. No `set -e` and no
# `pipefail`: a grep that finds nothing is an answer here.

set -u
export LC_ALL=C GIT_OPTIONAL_LOCKS=0
# git exports these to a hook, and `git -C` does not override them. The
# pathspec ones would change what the lookups below match.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR \
      GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_PREFIX \
      GIT_LITERAL_PATHSPECS GIT_GLOB_PATHSPECS GIT_NOGLOB_PATHSPECS GIT_ICASE_PATHSPECS

SECTIONS='Added|Changed|Deprecated|Removed|Fixed|Security|Breaking Changes'
CLOSES="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/brief_closes.sh"
TAB="$(printf '\t')"

usage() {
  {
    echo "changelog_fragments: $1"
    echo "usage: changelog_fragments.sh check   [--repo DIR]"
    echo "       changelog_fragments.sh collate --version X.Y.Z --date YYYY-MM-DD [--repo DIR] [--dry-run]"
  } >&2
  exit 2
}
refuse() { echo "changelog_fragments: refused, nothing written: $1" >&2; exit 1; }

# --- Arguments ---------------------------------------------------------------
cmd="${1:-}"
[ $# -gt 0 ] && shift
case "$cmd" in check|collate) ;; *) usage "expected check or collate" ;; esac
repo="."; version=""; date=""; dry=0
while [ $# -gt 0 ]; do
  case "$cmd:$1" in
    *:--repo|collate:--version|collate:--date)
      [ $# -ge 2 ] || usage "$1 needs a value"
      case "$1" in --repo) repo="$2" ;; --version) version="$2" ;; --date) date="$2" ;; esac
      shift 2 ;;
    collate:--dry-run) dry=1; shift ;;
    *) usage "$cmd does not take '$1'" ;;
  esac
done
if [ "$cmd" = collate ]; then
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || usage "--version must be X.Y.Z, got '$version'"
  [[ "$date" =~ ^[0-9][0-9][0-9][0-9]-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$ ]] || usage "--date must be YYYY-MM-DD, got '$date'"
fi

# --- The folder and its TARGETS ----------------------------------------------
top="$(git -C "$repo" rev-parse --show-toplevel 2>/dev/null)"
if [ -z "$top" ] || ! cd -- "$top"; then
  echo "changelog_fragments: not a git work tree: $repo" >&2
  exit 3
fi

# Paths git tracks or would track, one per line. A newline inside a name
# becomes `?`; such a file is reported below. Fails when git cannot answer, so
# an unreadable index is not taken for a project without fragments.
listed() {
  git ls-files -z -co --exclude-standard -- "$1" | tr '\n\000' '?\012' | sort -u
  [ "${PIPESTATUS[*]}" = "0 0 0" ]
}

map="$(listed ':(top,glob)**/changelog.d/TARGETS')" || refuse "could not list the files of this repository"
if [ -z "$map" ]; then
  echo "changelog_fragments: no changelog.d/TARGETS, so this project keeps no fragments" >&2
  exit 3
fi
case "$map" in *$'\n'*) refuse "more than one changelog.d/TARGETS: $(printf '%s\n' "$map" | tr '\n' ' ')" ;; esac
[ -f "$map" ] || refuse "$map is tracked but missing from disk"
[ -f "$CLOSES" ] || refuse "brief_closes.sh is missing beside this script"
dir="${map%/TARGETS}"

tmp="$(mktemp -d)" || refuse "could not make a temp folder"
# While `writing` is 1, any exit puts the changelogs and fragments back.
writing=0
# shellcheck disable=SC2329  # cleanup calls it
put_back() {
  local i path sub id failed=0
  while IFS="$TAB" read -r i path; do
    if [ -f "$tmp/orig.$i" ] && ! cmp -s -- "$tmp/orig.$i" "$path"; then
      cat "$tmp/orig.$i" > "$path" || failed=1
    fi
  done < "$tmp/plan"
  while read -r sub id; do
    if [ -f "$tmp/gone.$sub.$id" ] && [ ! -f "$dir/$sub/$id.md" ]; then
      mkdir -p -- "$dir/$sub" && cp -p -- "$tmp/gone.$sub.$id" "$dir/$sub/$id.md" || failed=1
    fi
  done < "$tmp/list"
  [ "$failed" = 0 ] || echo "changelog_fragments: could not put every file back; run git status, then restore from HEAD" >&2
}
# shellcheck disable=SC2329  # the EXIT trap calls it
cleanup() {
  local i path
  [ "$writing" = 0 ] || put_back
  if [ -f "$tmp/plan" ]; then
    while IFS="$TAB" read -r i path; do rm -f -- "${path:?}.collate.$$"; done < "$tmp/plan"
  fi
  rm -rf -- "${tmp:?}"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

bad=0
malformed() { echo "MALFORMED $1: $2"; bad=1; }

: > "$tmp/targets"   # <subfolder> TAB <changelog path>
# shellcheck disable=SC2094  # malformed only prints the name of $map
while read -r sub path || [ -n "$sub" ]; do
  case "$sub" in
    ''|'#'*) continue ;;
    */*|.*) malformed "$map" "'$sub' must be a plain subfolder name"; continue ;;
  esac
  # git lists a path only in the form it stores it, so this also refuses `..`,
  # an absolute path, and a path through a link to somewhere else.
  if [ ! -f "$path" ] || [ -L "$path" ] || [ "$(listed ":(top,literal)$path" 2>/dev/null)" != "$path" ]; then
    malformed "$map" "'$sub' must map to a changelog file in this repository, written from its root, got '$path'"
    continue
  fi
  printf '%s\t%s\n' "$sub" "$path" >> "$tmp/targets"
done < "$map"
for col in 1 2; do
  dup="$(cut -f "$col" "$tmp/targets" | sort | uniq -d | tr '\n' ' ')"
  [ -z "$dup" ] || malformed "$map" "listed twice: $dup"
done
[ -s "$tmp/targets" ] || [ "$bad" = 1 ] || malformed "$map" "it lists no changelog"

# --- The fragments -----------------------------------------------------------
# in_fence(line) is true for a line that opens, closes or sits inside a code
# fence. check and collate share it, so they agree on which `###` is a section.
# An opening fence may follow a list marker; a closing one may be indented by
# any amount, as it is inside a list item.
# shellcheck disable=SC2016
FENCE='
  function run_of(s, c,   n) { n = 0; while (substr(s, n + 1, 1) == c) n++; return n }
  function in_fence(l,   n) {
    if (fence_len) {
      sub(/^[ \t]+/, "", l); n = run_of(l, fence_chr)
      if (n >= fence_len && substr(l, n + 1) ~ /^[ \t]*$/) fence_len = 0
      return 1
    }
    sub(/^ ? ? ?([-*+]|[0-9]+[.)])[ \t]+/, "", l)
    if (l !~ /^ ? ? ?(```|~~~)/) return 0
    sub(/^ +/, "", l); fence_chr = substr(l, 1, 1); n = run_of(l, fence_chr)
    if (fence_chr == "`" && index(substr(l, n + 1), "`")) return 0
    fence_len = n
    return 1
  }
  function section_of(l) { sub(/^###[ \t]+/, "", l); sub(/[ \t]+$/, "", l); return l }
'

# True when awk gives back every byte of <file>; if not, prints what is wrong.
# awk does both the collation and the check on its result, so a loss both share
# is looked for here, with cmp. `tr` drops every NUL first, so a file that holds
# one fails under each awk, not only those that cut a line there. The line
# number is counted here: the message of cmp differs between systems, and at the
# end of a file it can lack one. The last command of each pipe can stop early,
# and where SIGPIPE is ignored the others would print a write error.
whole() {   # <file>
  local nul
  { cat -- "$1" && echo; } > "$tmp/whole" || { echo "it could not be read"; return 1; }
  # shellcheck disable=SC2094  # both ends only read it
  { tr -d '\000' < "$tmp/whole" | awk '{ print }' | cmp -s - "$tmp/whole"; } 2>/dev/null && return 0
  nul="$({ tr -cd '\000\n' < "$tmp/whole" | tr '\000' x | grep -n x | head -1; } 2>/dev/null)"
  if [ -n "$nul" ]; then
    echo "line ${nul%%:*}: holds a NUL byte; remove it"
  else
    echo "awk on this machine does not give back its whole text, and the line is not known"
  fi
  return 1
}

# Print one message per broken rule, 2 to 6.
faults() {   # <file> <brief id>
  whole "$1" || return
  # shellcheck disable=SC2016
  awk -v names="$SECTIONS" "$FENCE"'
    function need_entry() { if (want) print "line " want ": section \"" sec "\" has no entry; add one that starts with \"- \", or remove the heading" }
    BEGIN { n = split(names, a, "|"); for (i = 1; i <= n; i++) { ok[a[i]] = 1; list = list (i > 1 ? ", " : "") a[i] } }
    NR == 1 && /^\357\273\277/ { print "line 1: starts with a byte order mark; save the file without one"; sub(/^\357\273\277/, "") }
    /\r$/ { if (!cr) print "line " NR ": ends in CR; use LF line endings in the whole file"; cr = 1; sub(/\r$/, "") }
    { was = fence_len; code = in_fence($0); if (!was && fence_len) opened = NR }
    /^[ \t]*$/ { next }
    !code && /^ ? ? ?##?([ \t]|$)/ { print "line " NR ": a # or ## heading would end the version section; use ### <Section> or plain text"; first = 1; next }
    !code && /^ ? ? ?(-[ \t]*-[ \t]*-[- \t]*|\*[ \t]*\*[ \t]*\*[* \t]*|_[ \t]*_[ \t]*_[_ \t]*|=+[ \t]*)$/ {
      print "line " NR ": a rule or a heading underline would break the version section; remove it"; first = 1; next }
    !code && /^###[ \t]+[^ \t]/ {
      need_entry(); sec = section_of($0); want = NR; first = 1
      if (!(sec in ok)) print "line " NR ": section \"" sec "\" is not known; use one of " list
      if (seen[sec]++) print "line " NR ": section \"" sec "\" repeats; put its entries under the first one"
      next
    }
    !code && /^ ? ? ?###([ \t]|$)/ { print "line " NR ": write the heading as \"### <Section>\" at the start of the line"; first = 1; next }
    !first { print "line " NR ": the first line must be \"### <Section>\""; first = 1; next }
    want { want = 0; if ($0 !~ /^- /) print "line " NR ": the first line under \"" sec "\" must start with \"- \"" }
    END {
      need_entry()
      if (!first) print "line 1: the file is empty; start it with \"### <Section>\""
      if (fence_len) print "line " opened ": this code fence is never closed; close it"
    }
  ' < "$1"
  grep -qwF -e "$2" -- "$1" || echo "line 1: the text never names $2; name it in the entry, or rename the file"
}

: > "$tmp/list"   # <subfolder> <brief id>
listed ":(top,literal)$dir" > "$tmp/files" || refuse "could not list the files in $dir"
while IFS= read -r f; do
  rel="${f#"$dir"/}"
  case "$rel" in TARGETS|README.md) continue ;; esac
  if [ ! -e "$f" ] && [ ! -L "$f" ]; then
    # Deleted and not committed: collate refuses below. A `?` can be a newline
    # in the name, see listed().
    case "$f" in *'?'*) malformed "$f" "the file name holds a newline or a '?'; the file name must be <BRIEF_ID>.md" ;; esac
    continue
  fi
  sub="${rel%%/*}"; name="${rel#*/}"; id="${name%.md}"
  if [ "$sub" = "$rel" ] || ! cut -f 1 "$tmp/targets" | grep -xF -e "$sub" >/dev/null; then
    malformed "$f" "move it into a subfolder that $map lists: $(cut -f 1 "$tmp/targets" | tr '\n' ' ')"
  elif [ "$name" = "$id" ] || ! bash "$CLOSES" is-id "$id"; then
    malformed "$f" "the file name must be <BRIEF_ID>.md"
  elif [ ! -f "$f" ] || [ -L "$f" ] || [ ! -r "$f" ]; then
    malformed "$f" "it must be a regular file that can be read"
  else
    faults "$f" "$id" > "$tmp/faults"
    while IFS= read -r line; do malformed "$f" "$line"; done < "$tmp/faults"
    printf '%s %s\n' "$sub" "$id" >> "$tmp/list"
  fi
done < "$tmp/files"

if [ "$cmd" = check ]; then
  echo "changelog_fragments: checked $(grep -c . "$tmp/list") fragment(s) in $dir" >&2
  exit "$bad"
fi
[ "$bad" = 0 ] || refuse "fix the files named above and run it again"

# --- collate -----------------------------------------------------------------
git rev-parse -q --verify HEAD >/dev/null || refuse "the repository has no commit yet"
# Ask about the folder, not about each file found: a tracked fragment that is
# missing from disk must stop the release, not be left out of it.
dirty="$(git status --porcelain=v1 --untracked-files=all -- ":(top,literal)$dir")" || refuse "git status failed"
if [ -n "$dirty" ]; then
  printf '%s\n' "$dirty" >&2
  refuse "$dir differs from HEAD; commit or restore the paths above first"
fi

# Print the new changelog. Exit 0 ok; 11 no [Unreleased] line; 12 the version
# exists; 13 nothing to release; 14 a code fence runs into a released version;
# 15 a fragment could not be read or placed. The changelog comes in on stdin,
# here and in faults and only_adds: awk takes an argument such as
# `a=b/CHANGELOG.md` for an assignment, not for a file.
render() {   # <changelog> <file listing fragment paths in order>
  # shellcheck disable=SC2016
  awk -v ver="$version" -v date="$date" -v names="$SECTIONS" -v listf="$2" "$FENCE"'
    function blank(s) { return s ~ /^[ \t]*$/ }
    function keep() {
      sub(/^([ \t]*\n)+/, "", buf); sub(/\n+$/, "", buf)
      if (buf != "") add[sec] = (sec in add) ? add[sec] "\n\n" buf : buf
      buf = ""
    }
    BEGIN {
      total = split(names, order, "|")
      while ((got = (getline f < listf)) > 0) {
        sec = ""; buf = ""; fence_len = 0
        while ((got = (getline l < f)) > 0) {
          if (!in_fence(l) && l ~ /^###[ \t]/) { keep(); sec = section_of(l) } else buf = buf l "\n"
        }
        if (got < 0) rc = 15
        keep(); close(f)
      }
      if (got < 0) rc = 15
      fence_len = 0
    }
    {
      h = $0
      if (sub(/^## +\[?v?/, "", h) && index(h, ver) == 1 && substr(h, length(ver) + 1) ~ /^(\]|[ \t]|$)/) rc = 12
    }
    state == 0 { print; if (!in_fence($0) && $0 ~ /^## \[Unreleased\][ \t]*$/) state = 1; next }
    state == 1 {
      code = in_fence($0)
      if (code && $0 ~ /^## +\[?v?[0-9]/) rc = 14
      if (code || $0 !~ /^## /) { B[++m] = $0; next }
      release(); state = 2
    }
    { print }
    function release(   e, i, k, cur, last, at, ins, gap) {
      # e: the last line of real content. What follows it (blank lines, the
      # rule before the next version, link definitions) stays last.
      e = m
      while (e > 0 && (blank(B[e]) || B[e] ~ /^ ? ? ?\[[^]]+\]:[ \t]/ || (B[e] == "---" && (e == 1 || blank(B[e - 1]))))) e--
      for (k in add) gap = 1
      if (e == 0 && !gap) { if (!rc) rc = 13; return }
      print ""; print "---"; print ""; print "## [" ver "] - " date
      fence_len = 0; cur = ""; last = 0
      for (i = 1; i <= e; i++) {
        if (!in_fence(B[i]) && B[i] ~ /^###[ \t]/) { if (cur != "") at[cur] = last; cur = section_of(B[i]) }
        if (!blank(B[i])) last = i
      }
      if (cur != "") at[cur] = last
      for (k in at) if (k in add) ins[at[k]] = k
      for (i = 1; i <= e; i++) {
        print B[i]
        if (i in ins) { print ""; print add[ins[i]]; delete add[ins[i]] }
      }
      for (k = 1; k <= total; k++) if (order[k] in add) {
        print ""; print "### " order[k]; print ""; print add[order[k]]; delete add[order[k]]
      }
      for (k in add) if (!rc) rc = 15
      if (e == m && !at_end) print ""
      for (i = e + 1; i <= m; i++) print B[i]
    }
    END {
      if (state == 1 && fence_len) rc = 14
      else if (state == 1) { at_end = 1; release() }
      if (state == 0) rc = 11
      exit rc
    }
  ' < "$1"
}

# True when every line of <old> is in <new>, in order: <new> only adds lines.
only_adds() {   # <old> <new>
  awk 'FILENAME == ARGV[1] { line[++n] = $0; next }
       { while (i < n) if (line[++i] "" == $0 "") next
         lost = 1; exit }
       END { exit lost }' "$2" - < "$1"
}

: > "$tmp/plan"      # <n> TAB <changelog path>
: > "$tmp/report"
n=0
while IFS="$TAB" read -r sub path; do
  n=$((n + 1))
  # ENVIRON, because `awk -v` decodes a backslash; `""`, because awk calls 7.1
  # and 7.10 equal when it compares them as numbers.
  sub="$sub" awk '$1 "" == ENVIRON["sub"] "" { print $2 }' "$tmp/list" | sort -t - -k 1,1 -k 2,2n \
    | while IFS= read -r id; do printf '%s\n' "$dir/$sub/$id.md"; done > "$tmp/in.$n"
  fault="$(whole "$path")" || refuse "$path: $fault"
  render "$path" "$tmp/in.$n" > "$tmp/out.$n"
  case $? in
    0)  ;;
    11) refuse "$path has no '## [Unreleased]' line, or that line ends in CR" ;;
    12) refuse "$path already has version $version" ;;
    13) echo "SKIPPED $path: no entries" >> "$tmp/report"; continue ;;
    14) refuse "$path: a code fence under '## [Unreleased]' is not closed before the next version; fix it by hand" ;;
    *)  refuse "could not build the new $path" ;;
  esac
  only_adds "$path" "$tmp/out.$n" || refuse "building $path would change or drop an existing line"
  printf '%s\t%s\n' "$n" "$path" >> "$tmp/plan"
  echo "CHANGED $path" >> "$tmp/report"
done < "$tmp/targets"
# The last step deletes every fragment in the list, so each must have been built in.
[ "$(cat "$tmp"/in.* | grep -c .)" = "$(grep -c . "$tmp/list")" ] || refuse "not every fragment went into a changelog"
while read -r sub id; do echo "REMOVED $dir/$sub/$id.md"; done < "$tmp/list" | sort >> "$tmp/report"

if [ "$dry" = 1 ]; then
  while IFS="$TAB" read -r i path; do
    diff -u -L "a/$path" -L "b/$path" -- "$path" "$tmp/out.$i"
  done < "$tmp/plan"
  cat "$tmp/report"
  exit 0
fi

# Write every changelog beside its target first (same mode, same disk), then
# rename them all, then take the fragments away.
while IFS="$TAB" read -r i path; do
  { cp -p -- "$path" "$path.collate.$$" && cat "$tmp/out.$i" > "$path.collate.$$"; } 2>/dev/null \
    || refuse "cannot write beside $path"
  cp -p -- "$path" "$tmp/orig.$i" || refuse "cannot copy $path"
done < "$tmp/plan"
writing=1
while IFS="$TAB" read -r i path; do
  mv -f -- "$path.collate.$$" "$path" || refuse "cannot replace $path"
done < "$tmp/plan"
while read -r sub id; do
  { cp -p -- "$dir/$sub/$id.md" "$tmp/gone.$sub.$id" && rm -f -- "${dir:?}/${sub:?}/${id:?}.md"; } \
    || refuse "cannot remove $dir/$sub/$id.md"
done < "$tmp/list"
writing=0
cat "$tmp/report"
exit 0
