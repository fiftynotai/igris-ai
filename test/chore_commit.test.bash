#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# chore_commit.test.bash: FR-280. Section 1c of core/git-hooks/commit-msg judges
# a commit that declares itself a chore against `.igris-chores`.
#
# Every case is a real `git commit` in a temp repository with the hook linked
# in, because the amend check reads the real git process above the hook. HOME
# is a temp folder without a brain database, so no other gate can refuse, and
# the system and user git configs are fenced off.
#
# `make_repo` commits this list:   path docs/*.md, path README.md,
#                                  lock package-lock.json
#
# NOT COVERED: a shallow clone's cut-off parent, and no `ps` together with
# `--reset-author` or `--date`. Both are named in the hook's header as misses.

load test_helper

HOOK_SRC="$IGRIS_ROOT/scripts/git-hooks/commit-msg"
SCOPED="$IGRIS_ROOT/core/scripts/scoped_commit.sh"
TABLE="$IGRIS_ROOT/test/fixtures/chore-markers.tsv"

setup() {
  [ -f "$HOOK_SRC" ] || { echo "hook not found at $HOOK_SRC"; return 1; }
  command -v git >/dev/null 2>&1 || skip "git not available"

  # Two steps: `cd ""` stays where it is, so one line with a failed mktemp would
  # make the current folder the sandbox, and teardown would delete it.
  SANDBOX="$(mktemp -d "${BATS_TMPDIR:-/tmp}/chore.XXXXXX")" && [ -d "$SANDBOX" ] || return 1
  SANDBOX="$(cd "$SANDBOX" && pwd -P)"
  export HOME="$SANDBOX/home"
  export IGRIS_BRAIN_DIR="$HOME/.igris/memory"
  mkdir -p "$HOME"

  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_PREFIX \
        GIT_CONFIG_GLOBAL GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS \
        GIT_AUTHOR_DATE GIT_COMMITTER_DATE GIT_SEQUENCE_EDITOR XDG_CONFIG_HOME
  export GIT_CONFIG_NOSYSTEM=1 GIT_EDITOR=true
  git config --global user.name t
  git config --global user.email t@t.t
  git config --global init.defaultBranch develop
  git config --global advice.detachedHead false
  git config --global alias.fix 'commit --amend --no-edit'

  make_repo "$SANDBOX/repo"
}

teardown() {
  cd "${BATS_TEST_DIRNAME:?}" || true
  [ -n "${SANDBOX:-}" ] && rm -rf "$SANDBOX"
  cleanup_test_temp_dir
}

# --- helpers -----------------------------------------------------------------

LIST='# a comment

path docs/*.md
path README.md
lock package-lock.json'

# make_repo <dir> [list text]: a repository with the hook, a few files and the
# list ("none" for no list), all in one commit. Leaves the shell inside it.
make_repo() {
  git init -q "$1" && cd "$1" || return 1
  mkdir -p .git/hooks docs
  ln -sf "$HOOK_SRC" .git/hooks/commit-msg
  [ "${2-$LIST}" = none ] || printf '%s\n' "${2-$LIST}" > .igris-chores
  text 20 doc > docs/a.md
  text 20 read > README.md
  text 20 code > code.sh
  text 5 lock > package-lock.json
  git add -A && git commit -q -m 'feat: init'
}

# text <n> <tag>: n different lines.
text() {
  awk -v n="$1" -v t="$2" 'BEGIN { for (i = 1; i <= n; i++) print t, i }'
}

# grow <file> <n> [tag]: add n lines to a file and stage it.
grow() {
  text "$2" "${3:-new}" >> "$1" && git add -- "$1"
}

# chore [git commit option]...: commit what is staged as a declared chore.
chore() {
  run git commit -q -m 'docs(x): s' -m 'Chore: docs' "$@"
}

# passes <lines> <paths> [lock]: the last run landed, with exactly this output.
passes() {
  local want="[commit-msg] chore: $1 of 10 lines, $2 path(s); no brief and no review needed"
  [ "${3:-}" != lock ] || want="$want
[commit-msg] chore: a lockfile changed; finished only when CI is green on a push that holds this commit"
  [ "$status" -eq 0 ] && [ "$output" = "$want" ] \
    || { echo "status=$status"; echo "--- want"; echo "$want"; echo "--- got"; echo "$output"; return 1; }
}

# refused <rule line>...: the last run was refused and its CHORE-RULE lines are
# exactly these.
refused() {
  local want got
  want="$(printf 'CHORE-RULE: %s\n' "$@")"
  got="$(printf '%s\n' "$output" | grep '^CHORE-RULE:')"
  [ "$status" -ne 0 ] && [ "$got" = "$want" ] \
    || { echo "status=$status"; echo "--- want"; echo "$want"; echo "--- got"; echo "$output"; return 1; }
  [[ "$output" == *"This change needs a brief."* ]] || { echo "no brief hint: $output"; return 1; }
}

# silent: the last run landed and printed nothing.
silent() {
  [ "$status" -eq 0 ] && [ -z "$output" ] || { echo "status=$status: $output"; return 1; }
}

OVER='changed lines, the limit is 10 (added plus deleted; a modified lockfile is not counted)'

# hook_without_rule: a hook copy with section 1c cut out by its markers.
hook_without_rule() {
  mkdir -p "$SANDBOX/cut"
  awk '/^# \[\[ FR-280 CHORE RULE BEGIN \]\]/ { cut = 1; b++ }
       !cut { print }
       /^# \[\[ FR-280 CHORE RULE END \]\]/ { cut = 0; e++ }
       END { exit !(b == 1 && e == 1) }' "$HOOK_SRC" > "$SANDBOX/cut/commit-msg" \
    || { echo "the section markers were not found"; return 1; }
  ! cmp -s "$HOOK_SRC" "$SANDBOX/cut/commit-msg" || return 1
  bash -n "$SANDBOX/cut/commit-msg" || return 1
  chmod +x "$SANDBOX/cut/commit-msg"
}

# no_ps: a `ps` that fails, first on PATH, as in a sandbox that blocks it.
no_ps() {
  mkdir -p "$SANDBOX/bin"
  printf '#!/bin/sh\necho called >> "%s"\nexit 1\n' "$SANDBOX/ps-called" > "$SANDBOX/bin/ps"
  chmod +x "$SANDBOX/bin/ps"
  export PATH="$SANDBOX/bin:$PATH"
}

# --- lines -------------------------------------------------------------------

@test "(CH1) 10 changed lines on a listed file pass and print one line" {
  grow docs/a.md 10
  chore
  passes 10 1
  # Five changed lines are five deleted plus five added.
  sed -i.bak '1,5s/doc/changed/' docs/a.md && rm docs/a.md.bak && git add docs/a.md
  chore
  passes 10 1
}

@test "(CH2) 11 changed lines are refused, also when only added plus deleted reach 11" {
  grow docs/a.md 11
  chore
  refused "lines: 11 $OVER"
  git reset -q --hard
  sed -i.bak '1,5s/doc/changed/' docs/a.md && rm docs/a.md.bak
  grow docs/a.md 1
  chore
  refused "lines: 11 $OVER"
  [ "$(git log --format=%s)" = 'feat: init' ]
}

@test "(CH3) a lockfile change of any size passes, alone and beside 10 lines of a doc" {
  grow package-lock.json 500
  chore
  passes 0 1 lock
  grow package-lock.json 500 more
  grow docs/a.md 10
  chore
  passes 10 2 lock
}

@test "(CH4) an added or a deleted lockfile counts like any file" {
  git rm -q package-lock.json && git commit -q -m 'x: remove'
  text 11 lock > package-lock.json && git add package-lock.json
  chore
  refused "lines: 11 $OVER"
  git commit -q -m 'x: add it back'
  git rm -q package-lock.json
  chore
  refused "lines: 11 $OVER"
}

# --- paths, footer -----------------------------------------------------------

@test "(CH5) one path outside the list refuses the commit and is named" {
  grow docs/a.md 1; grow code.sh 1; grow README.md 1
  chore
  refused 'path: code.sh is not on the list (.igris-chores)'
}

@test "(CH5b) every broken rule is named in one run" {
  grow code.sh 12
  run git commit -q -m 'docs(x): s' -m 'closes #TD-1, #TD-2' -m 'Chore: docs'
  refused 'footer: it closes TD-1 TD-2; a chore closes no brief' \
          'path: code.sh is not on the list (.igris-chores)' "lines: 12 $OVER"
}

@test "(CH6) a closing footer is refused without a brain, in its own paragraph and in the marker's" {
  [ ! -e "$HOME/.igris" ]
  grow docs/a.md 1
  run git commit -q -m 'docs(x): s' -m 'closes #TD-1' -m 'Chore: docs'
  refused 'footer: it closes TD-1; a chore closes no brief'
  run git commit -q -m 'docs(x): s' -m 'closes #TD-1
Chore: docs'
  refused 'footer: it closes TD-1; a chore closes no brief'
}

@test "(CH17) a star in the list does not cross a folder" {
  mkdir -p docs/deep && echo x > docs/deep/b.md && git add docs/deep/b.md
  chore
  refused 'path: docs/deep/b.md is not on the list (.igris-chores)'
}

# --- amend -------------------------------------------------------------------

@test "(CH7) an amend is measured as the whole new commit" {
  local base
  base="$(git rev-parse --short HEAD)"
  grow docs/a.md 6; chore; passes 6 1
  grow docs/a.md 5 more
  run git commit -q --amend --no-edit
  refused "lines: 11 $OVER"
  [[ "$output" == *"measured as an amend: the whole new commit against $base"* ]] || { echo "$output"; return 1; }
  git reset -q --hard
  grow code.sh 1
  run git commit -q --amend --no-edit
  refused 'path: code.sh is not on the list (.igris-chores)'
}

@test "(CH7b) a message-only amend cannot turn a 30-line commit into a chore" {
  grow docs/a.md 30
  git commit -q -m 'docs(x): s'
  chore --amend
  refused "lines: 30 $OVER"
}

@test "(CH8) an amend that stays inside passes, and so does the next chore on the same file" {
  grow docs/a.md 6; chore; passes 6 1
  grow docs/a.md 4 more
  run git commit -q --amend --no-edit
  passes 10 1
  grow docs/a.md 6 again; chore; passes 6 1
}

@test "(CH9) an amend with a new author date, and one behind an alias, are still amends" {
  grow docs/a.md 6
  GIT_AUTHOR_DATE='2020-01-01T00:00:00Z' chore
  passes 6 1
  grow docs/a.md 5 more
  run git commit -q --amend --reset-author --no-edit
  refused "lines: 11 $OVER"
  run git fix -q
  refused "lines: 11 $OVER"
  run git commit -q --am --reset-author --no-edit
  refused "lines: 11 $OVER"
}

@test "(CH10) without a readable ps, the author date still finds the amend" {
  no_ps
  grow docs/a.md 6
  GIT_AUTHOR_DATE='2020-01-01T00:00:00Z' chore
  passes 6 1
  grow docs/a.md 5 more
  run git commit -q --amend --no-edit
  refused "lines: 11 $OVER"
  chore
  passes 5 1
  [ -s "$SANDBOX/ps-called" ] || { echo "the stand-in was never used"; return 1; }
}

@test "(CH11) two chores in one second are two commits" {
  export GIT_AUTHOR_DATE='2020-01-01T00:00:00Z'
  grow docs/a.md 6; chore; passes 6 1
  grow docs/a.md 6 more; chore; passes 6 1
}

# as <name> [arg]...: run git under the process name <name>. A git found on PATH
# can show another name (Apple's wrapper starts the real one by its full path).
as() {
  local name="$1"
  shift
  ( exec -a "$name" "$(git --exec-path)/git" "$@" )
}

@test "(CH34) an amend is found under every form of the git commit command" {
  local form
  # An old author date, so that only the process shows the amend.
  grow docs/a.md 6; GIT_AUTHOR_DATE='2020-01-01T00:00:00Z' chore; passes 6 1
  grow docs/a.md 5 more
  for form in 'git commit' 'git -c core.abbrev=9 commit' '/x/git commit' '/x/git -c core.abbrev=9 commit' \
              'git-commit' '/x/git-commit'; do
    # shellcheck disable=SC2086  # the form is a list of words
    run as $form -q --amend --reset-author --no-edit
    refused "lines: 11 $OVER" || { echo "for: $form"; return 1; }
  done
}

@test "(CH35) an amend is found through a hook that runs this one" {
  # An old author date, so that only the process shows the amend.
  grow docs/a.md 6; GIT_AUTHOR_DATE='2020-01-01T00:00:00Z' chore; passes 6 1
  grow docs/a.md 5 more
  rm .git/hooks/commit-msg
  # The status is passed on by hand, so that no shell in between is replaced.
  printf '#!/bin/sh\n"%s" "$@"\nstatus=$?\nexit $status\n' "$HOOK_SRC" > "$SANDBOX/inner"
  printf '#!/bin/sh\n"%s" "$@"\nstatus=$?\nexit $status\n' "$SANDBOX/inner" > .git/hooks/commit-msg
  chmod +x "$SANDBOX/inner" .git/hooks/commit-msg
  run git commit -q --amend --reset-author --no-edit
  refused "lines: 11 $OVER"
}

@test "(CH38) the nearest git commit decides: an amend made by a post-commit hook" {
  printf '#!/bin/sh\n[ ! -e "%s" ] || exit 0\n: > "%s"\necho more >> README.md\n%s\n' "$SANDBOX/ran" "$SANDBOX/ran" \
    'git commit -q --amend --reset-author --no-edit README.md' > .git/hooks/post-commit
  chmod +x .git/hooks/post-commit
  grow docs/a.md 10
  GIT_AUTHOR_DATE='2020-01-01T00:00:00Z' chore
  [ -e "$SANDBOX/ran" ]
  [[ "$output" == *"lines: 11 $OVER"* ]] || { echo "$output"; return 1; }
  [ "$(git show --format= --name-only HEAD)" = docs/a.md ]
}

# --- the comment character ---------------------------------------------------

@test "(CH36) a chore written in the editor is judged with any comment character" {
  local setting verbose
  # The `# x` line makes `auto` choose another character than `#`.
  printf 'docs(x): s\n\n# x\n\nChore: docs\n' > "$SANDBOX/msg"
  grow code.sh 1
  for setting in commentChar=\; commentChar=auto commentChar=%; do
    for verbose in -q -v; do
      # -e opens the editor, so git adds its comment lines below the text.
      run git -c "core.$setting" commit -q "$verbose" -e -F "$SANDBOX/msg"
      refused 'path: code.sh is not on the list (.igris-chores)' || { echo "for: $setting $verbose"; return 1; }
      [ "$(tail -n 1 .git/COMMIT_EDITMSG)" != 'Chore: docs' ] || { echo "no comment lines: $setting"; return 1; }
    done
  done
}

@test "(CH37) CONTROL: another comment character declares nothing by itself" {
  git config core.commentChar ';'
  grow code.sh 30
  run git commit -q -m 'docs(x): s' -m 'Chore: docs' -m 'A later paragraph.'
  silent
  grow code.sh 30 more
  run git commit -q -m 'docs(x): s
Chore: docs' -m '; a line'
  silent
}

# --- the list ----------------------------------------------------------------

@test "(CH12) a project without a list behaves as with a hook that has no chore rule" {
  hook_without_rule
  local which
  for which in "$HOOK_SRC" "$SANDBOX/cut/commit-msg"; do
    make_repo "$SANDBOX/none" none
    ln -sf "$which" .git/hooks/commit-msg
    grow code.sh 30
    chore
    printf '%s\n%s\n' "$status" "$output" > "$SANDBOX/got.$(basename "$(dirname "$which")")"
    git log -1 --format=%B >> "$SANDBOX/got.$(basename "$(dirname "$which")")"
    cd "$SANDBOX" && rm -rf "$SANDBOX/none"
  done
  cmp "$SANDBOX/got.git-hooks" "$SANDBOX/got.cut"
  [ "$(sed -n 1p "$SANDBOX/got.cut")" = 0 ]
  [ "$(sed -n '2p' "$SANDBOX/got.cut")" = '' ]
  # The same commit with a list is refused, so the comparison can fail.
  cd "$SANDBOX/repo"
  grow code.sh 30
  chore
  [ "$status" -ne 0 ]
}

@test "(CH13) the list is read from the commit before the change" {
  make_repo "$SANDBOX/none" none
  # Only on disk, then also staged: no chore path yet.
  printf '%s\n' "$LIST" > .igris-chores
  grow code.sh 30; chore; silent
  git add .igris-chores
  grow code.sh 30 more; chore; silent
  # Widened in the same commit.
  cd "$SANDBOX/repo"
  echo 'path code.sh' >> .igris-chores && git add .igris-chores
  grow code.sh 1
  chore
  refused 'path: .igris-chores is not on the list (.igris-chores)' \
          'path: code.sh is not on the list (.igris-chores)'
}

@test "(CH14) the list itself is never a chore, even when a pattern matches it" {
  make_repo "$SANDBOX/star" 'path *'
  grow code.sh 1; chore; passes 1 1
  echo '# more' >> .igris-chores && git add .igris-chores
  chore
  refused 'path: .igris-chores is not on the list (.igris-chores)'
}

@test "(CH16) a list line that cannot be read, or an empty list, refuses the chore" {
  local line n=0
  for line in 'docs/a.md' 'paths docs/a.md' 'path' 'path docs/a.md docs/b.md' 'path /docs/a.md' \
              'path docs/../x.md' 'path docs/[a].md' 'path docs/?.md' 'path "docs/a.md"'; do
    n=$((n + 1))
    make_repo "$SANDBOX/bad$n" "path docs/*.md
$line"
    grow docs/a.md 1
    chore
    refused 'list: line 2 of .igris-chores cannot be read' || { echo "for: $line"; return 1; }
  done
  make_repo "$SANDBOX/crlf" "$(printf 'path docs/a.md\r')"
  grow docs/a.md 1; chore
  refused 'list: line 1 of .igris-chores cannot be read' 'path: docs/a.md is not on the list (.igris-chores)'
  make_repo "$SANDBOX/empty" ''
  grow docs/a.md 1; chore
  refused 'path: docs/a.md is not on the list (.igris-chores)'
}

@test "(CH16b) a chore that changes no file is refused" {
  chore --allow-empty
  refused 'empty: no changed file was found to check'
}

@test "(CH16c) a git that cannot list the change refuses the chore" {
  mkdir -p "$SANDBOX/bin"
  local real which
  real="$(command -v git)"
  for which in --raw --numstat; do
    # git puts its own folder first on a hook's PATH, so the hook copy names the
    # stand-in by its full path.
    printf '#!/bin/sh\ncase " $* " in *" %s "*) exit 1 ;; esac\nexec "%s" "$@"\n' "$which" "$real" > "$SANDBOX/bin/git"
    chmod +x "$SANDBOX/bin/git"
    sed "s#^\\(.*done < <(\\)git diff-index#\\1\"$SANDBOX/bin/git\" diff-index#" "$HOOK_SRC" > "$SANDBOX/hook"
    [ "$(grep -c "$SANDBOX/bin/git" "$SANDBOX/hook")" -eq 2 ]
    chmod +x "$SANDBOX/hook" && ln -sf "$SANDBOX/hook" .git/hooks/commit-msg
    grow docs/a.md 1
    chore
    refused 'read: git could not list the change' || { echo "for: $which"; return 1; }
  done
}

# --- kinds of change ---------------------------------------------------------

@test "(CH15a) a rename is a delete plus an add, and both names must be listed" {
  text 5 five > docs/five.md && git add docs/five.md && git commit -q -m 'x: five'
  git mv docs/five.md docs/moved.md
  chore; passes 10 2
  git mv docs/moved.md other.txt
  chore
  refused 'path: other.txt is not on the list (.igris-chores)'
}

@test "(CH15b) a symlink, an executable file, a mode change and a submodule are refused" {
  local sub
  ln -s a.md docs/link.md && git add docs/link.md
  chore; refused 'file: docs/link.md is not a plain file, or its mode changes'
  git reset -q --hard
  echo x > docs/run.md && chmod +x docs/run.md && git add docs/run.md
  chore; refused 'file: docs/run.md is not a plain file, or its mode changes'
  git reset -q --hard
  git update-index --chmod=+x docs/a.md
  chore; refused 'file: docs/a.md is not a plain file, or its mode changes'
  git reset -q --hard
  sub="$(git rev-parse HEAD)"
  git update-index --add --cacheinfo "160000,$sub,docs/sub.md"
  chore; refused 'file: docs/sub.md is not a plain file, or its mode changes'
}

@test "(CH39) an old mode counts too, and a submodule that git is told to ignore is still seen" {
  echo x > docs/run.md && chmod +x docs/run.md && git add docs/run.md && git commit -q -m 'x: run'
  git update-index --chmod=-x docs/run.md
  chore; refused 'file: docs/run.md is not a plain file, or its mode changes'
  git rm -q -f docs/run.md
  chore; refused 'file: docs/run.md is not a plain file, or its mode changes'
  git reset -q --hard

  printf '[submodule "s"]\n\tpath = sub\n\turl = ./x\n\tignore = all\n' > .gitmodules && git add .gitmodules
  git update-index --add --cacheinfo "160000,$(git rev-parse HEAD),sub" && git commit -q -m 'x: sub'
  git update-index --cacheinfo "160000,$(git rev-parse HEAD),sub"
  grow docs/a.md 1
  chore
  refused 'file: sub is not a plain file, or its mode changes' 'path: sub is not on the list (.igris-chores)'
}

@test "(CH15c) a binary file is refused, a binary lockfile is not" {
  printf 'a\0b' > docs/b.md && git add docs/b.md
  chore; refused 'binary: docs/b.md has no lines to count'
  git reset -q --hard
  printf 'a\0b' > package-lock.json && git add package-lock.json
  chore; passes 0 1 lock
}

@test "(CH15d) adding the last newline counts as two lines" {
  printf 'one' > docs/n.md && git add docs/n.md && git commit -q -m 'x: n'
  printf 'one\n' > docs/n.md && git add docs/n.md
  chore; passes 2 1
}

@test "(CH15e) names with a space, a tab, a newline or non-ASCII letters are read as they are" {
  local odd
  odd="$(printf 'docs/t\tab\nx.md')"
  grow 'docs/a b.md' 1; grow 'docs/café.md' 1; grow "$odd" 1
  chore; passes 3 3
  odd="$(printf 't\nCHORE-RULE: x')"
  grow "$odd" 1
  chore
  refused 'path: t?CHORE-RULE: x is not on the list (.igris-chores)'
}

@test "(CH15f) a deleted listed file counts its lines" {
  text 11 z > docs/z.md && git add docs/z.md && git commit -q -m 'x: z'
  git rm -q docs/z.md
  chore; refused "lines: 11 $OVER"
}

# --- how the commit is made --------------------------------------------------

# full_pipe <message file>: run the hook with an output pipe that is already
# full, so that its first echo has to wait, and with a git reader that ends
# during that wait. The exported printf keeps the reader alive until then: it
# knows it by the text `done\0`, the last thing chore_rule's second read prints.
full_pipe() {
  run bash -c '
    printf() { builtin printf "$@"; if [ "$1" = "done\\0" ]; then exec >/dev/null 2>&1; sleep 0.6; fi; }
    export -f printf
    { head -c 65536 /dev/zero | tr "\0" "\001"; /bin/bash "$0" "$1" 2>&1; echo "exit=$?"; } | { sleep 1; tr -d "\001"; }
  ' "$HOOK_SRC" "$1"
}

@test "(CH40) a git reader that ends while the hook prints does not break its messages" {
  # Only bash 3.2 (macOS) breaks the echo; elsewhere this case cannot fail for it.
  printf 'docs(x): s\n\nChore: docs\n' > "$SANDBOX/msg"
  grow docs/a.md 4
  grow package-lock.json 30
  full_pipe "$SANDBOX/msg"
  [ "${lines[2]}" = "exit=0" ] || { echo "$output"; return 1; }
  output="${output%$'\n'exit=0}"
  passes 4 2 lock
  grow docs/a.md 7
  full_pipe "$SANDBOX/msg"
  [[ "$output" == *$'\n'exit=1 ]] || { echo "$output"; return 1; }
  [[ "$output" != *"Interrupted"* ]] || { echo "$output"; return 1; }
  status=1
  refused "lines: 11 $OVER"
}

@test "(CH18) a merge and an amended merge are refused, a first commit has no list" {
  git checkout -q -b side
  grow docs/a.md 1; git commit -q -m 'x: side'
  git checkout -q develop
  grow README.md 1; git commit -q -m 'x: main'
  run git merge -q --no-ff side -m 'Merge side' -m 'Chore: docs'
  refused 'merge: a merge commit cannot be a chore'
  git merge --abort 2>/dev/null || git reset -q --hard
  git merge -q --no-ff side -m 'Merge side'
  chore --amend
  refused 'merge: a merge commit cannot be a chore'

  git init -q "$SANDBOX/first" && cd "$SANDBOX/first"
  mkdir -p .git/hooks && ln -sf "$HOOK_SRC" .git/hooks/commit-msg
  printf '%s\n' "$LIST" > .igris-chores && git add -A
  grow code.sh 30
  chore; silent
}

@test "(CH19) only the commit's own paths count: scoped_commit.sh and a linked worktree" {
  grow code.sh 30
  echo one >> docs/a.md
  printf 'docs(x): s\n\nChore: docs\n' > "$SANDBOX/msg"
  run bash "$SCOPED" -F "$SANDBOX/msg" -- docs/a.md
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [[ "$output" == *"chore: 1 of 10 lines, 1 path(s);"* ]] || { echo "$output"; return 1; }
  [ "$(git diff --cached --name-only)" = code.sh ]

  git worktree add -q "$SANDBOX/wt" -b wt && cd "$SANDBOX/wt"
  grow docs/a.md 10 wt; chore; passes 10 1
  grow docs/a.md 1 more
  run git commit -q --amend --no-edit
  refused "lines: 11 $OVER"
}

@test "(CH20) CONTROL: the type chore: without the line declares nothing" {
  grow code.sh 30
  run git commit -q -m 'chore: x' -m 'A body.'
  silent
}

@test "(CH21) a rebase reword is measured as an amend" {
  grow docs/a.md 30; git commit -q -m 'docs(x): thirty'
  printf '#!/bin/sh\nprintf "docs(x): s\\n\\nChore: docs\\n" > "$1"\n' > "$SANDBOX/ed"
  chmod +x "$SANDBOX/ed"
  GIT_SEQUENCE_EDITOR="sed -i.bak 1s/pick/reword/" GIT_EDITOR="$SANDBOX/ed" run git rebase -q -i HEAD~1
  [[ "$output" == *"lines: 30 $OVER"* ]] || { echo "$output"; return 1; }
  [ "$(git log -1 --format=%s)" = 'docs(x): thirty' ]
}

# --- the shipped list, the marker table --------------------------------------

@test "(CH22) the igris-ai list holds docs for people and the root lockfile, and no code" {
  local p
  make_repo "$SANDBOX/real" "$(cat "$IGRIS_ROOT/.igris-chores")"
  for p in README.md CONTRIBUTING.md docs/COGNITION.md docs/architecture/goals.md docs/reference/weekly-audit.md package-lock.json; do
    mkdir -p "$(dirname "$p")"
    grow "$p" 1; chore
    [ "$status" -eq 0 ] && [[ "$output" == *'1 path(s)'* ]] || { echo "$p: $output"; return 1; }
  done
  for p in core/os/standards.md core/git-hooks/commit-msg CHANGELOG.md MAINTAINING.md cli/README.md package.json \
           docs/reference/sync-egress-manifest.md docs/changelog.d/root/X.md CLAUDE.md \
           brain-mcp-server/src/db.ts brain-mcp-server/package-lock.json .igris-chores; do
    mkdir -p "$(dirname "$p")"
    grow "$p" 1; chore
    refused "path: $p is not on the list (.igris-chores)" || { echo "for: $p"; return 1; }
    git reset -q --hard
  done
}

@test "(CH22b) every path of the igris-ai list names a tracked file" {
  local key pattern n=0
  while read -r key pattern; do
    case "$key" in path|lock) ;; *) continue ;; esac
    n=$((n + 1))
    [ -n "$(git -C "${IGRIS_ROOT:?}" ls-files -- ":(top,glob)$pattern")" ] || { echo "dead: $pattern"; return 1; }
  done < "$IGRIS_ROOT/.igris-chores"
  [ "$n" -eq 10 ]
}

@test "(CH23) the shared marker table: the hook takes the same messages for chores" {
  local kind message want got n=0
  while IFS=$'\t' read -r kind message; do
    case "$kind" in ''|'#'*) continue ;; esac
    n=$((n + 1))
    printf '%b\n' "$message" > "$SANDBOX/msg"
    # An unlisted path: a declared chore is refused, anything else lands.
    grow code.sh 1 "row $n"
    run git commit -q --cleanup=verbatim -F "$SANDBOX/msg"
    want=chore; [ "$kind" != '-' ] || want=plain
    got=plain; [ "$status" -eq 0 ] || got=chore
    [ "$got" = "$want" ] || { echo "want=$want got=$got: $message"; echo "$output"; return 1; }
    if [ "$got" = chore ]; then
      refused 'path: code.sh is not on the list (.igris-chores)'
      git reset -q --hard
    fi
  done < "$TABLE"
  [ "$n" -eq 29 ]
}
