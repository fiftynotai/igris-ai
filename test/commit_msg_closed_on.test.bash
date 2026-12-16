#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# commit_msg_closed_on.test.bash: FR-278. Section 5 of core/git-hooks/commit-msg
# adds `Closed-on: <branch>` to the message of a closing commit.
#
# Most cases are a real `git commit` in a temp repository with the hook linked
# in, and compare the WHOLE landed message with the expected text. That one
# comparison covers the trailer's value, its place, how many there are, and
# every author line around it.
#
# SANDBOX: HOME is a temp folder whose brain database has an empty
# `brief_files` table. Without a database the hook exits before section 5 and
# every "no trailer" case would pass for the wrong reason; CO20 pins that exit.
# The system and user git configs are fenced off, so a developer's `trailer.*`
# settings cannot change a verdict.
#
# NOT COVERED: a real git older than 2.20 (CO19 uses a stand-in that rejects the
# option).
#
# The unterminated-message cases (CO11, CO12) only go red without the hook's
# `awk 1` step on a git that glues the trailer to such a footer. Git 2.39 does;
# git 2.50 does not.

load test_helper

HOOK_SRC="$IGRIS_ROOT/scripts/git-hooks/commit-msg"
CLOSES="$IGRIS_ROOT/core/scripts/brief_closes.sh"
SCOPED="$IGRIS_ROOT/core/scripts/scoped_commit.sh"
BRANCH="fix/one"

setup() {
  [ -f "$HOOK_SRC" ] || { echo "hook not found at $HOOK_SRC"; return 1; }
  command -v git >/dev/null 2>&1 || skip "git not available"
  command -v sqlite3 >/dev/null 2>&1 || skip "sqlite3 not available"

  SANDBOX="$(cd "$(mktemp -d "${BATS_TMPDIR:-/tmp}/closedon.XXXXXX")" && pwd -P)"
  [ -n "$SANDBOX" ] || return 1
  export HOME="$SANDBOX/home"
  export IGRIS_BRAIN_DIR="$HOME/.igris/memory"
  mkdir -p "$IGRIS_BRAIN_DIR"
  sqlite3 "$IGRIS_BRAIN_DIR/knowledge.db" \
    "CREATE TABLE brief_files(project TEXT, brief_id TEXT, content TEXT);"

  # A run started from a git hook, or a developer's settings, must not leak in.
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_PREFIX \
        GIT_CONFIG_GLOBAL GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS \
        GIT_SEQUENCE_EDITOR XDG_CONFIG_HOME
  export GIT_CONFIG_NOSYSTEM=1 GIT_EDITOR=true
  git config --global user.name t
  git config --global user.email t@t.t
  git config --global init.defaultBranch develop
  git config --global advice.detachedHead false

  new_repo "$SANDBOX/repo"
  git checkout -q -b "$BRANCH"
}

teardown() {
  cd "${BATS_TEST_DIRNAME:?}" || true
  [ -n "${SANDBOX:-}" ] && rm -rf "$SANDBOX"
  cleanup_test_temp_dir
}

# --- helpers -----------------------------------------------------------------

# new_repo <dir>: a repository with the real hook linked in and one commit;
# leaves the shell inside it.
new_repo() {
  git init -q "$1" && cd "$1" || return 1
  mkdir -p .git/hooks
  ln -sf "$HOOK_SRC" .git/hooks/commit-msg
  echo 0 > f && git add f && git commit -q -m 'chore: init'
}

# change [text]: stage one new line in `f`.
change() {
  echo "${1:-line $RANDOM$RANDOM}" >> f && git add f
}

# landed: the last commit's message as git stored it.
landed() {
  git cat-file commit HEAD | sed '1,/^$/d'
}

# expect_msg <line>...: the landed message is exactly these lines.
expect_msg() {
  local want got
  want="$(printf '%s\n' "$@")"
  got="$(landed)"
  if [ "$got" != "$want" ]; then
    echo "--- want"; printf '%s\n' "$want"
    echo "--- got";  printf '%s\n' "$got"
    return 1
  fi
}

# typing_editor <message file>: an editor that types the message above the text
# git put in the file, and keeps what it saw in $SANDBOX/seen.
typing_editor() {
  cat > "$SANDBOX/editor" <<ED
#!/bin/bash
cat "$1" "\$1" > "$SANDBOX/seen" && cat "$SANDBOX/seen" > "\$1"
ED
  chmod +x "$SANDBOX/editor"
  export GIT_EDITOR="$SANDBOX/editor"
}

# no_leftovers: the hook left no temp file beside a message file.
no_leftovers() {
  local left
  left="$(find "$SANDBOX" -name '*MSG.??????')"
  [ -z "$left" ] || { echo "temp file left: $left"; return 1; }
}

# --- the trailer -------------------------------------------------------------

@test "(CO1) a closing commit gets one Closed-on trailer, git parses it, and the hook prints nothing" {
  change
  run git commit -q -m 'fix(x): s' -m 'Tracked in TD-9.' -m 'closes #TD-1, #FR-3e'
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [ -z "$output" ] || { echo "the hook printed: $output"; return 1; }
  expect_msg 'fix(x): s' '' 'Tracked in TD-9.' '' 'closes #TD-1, #FR-3e' '' "Closed-on: $BRANCH"
  [ "$(landed | git interpret-trailers --parse)" = "Closed-on: $BRANCH" ] || return 1
  no_leftovers
}

@test "(CO2) CONTROL: a commit that closes nothing keeps its message" {
  change
  git commit -q -m 'fix(x): mentions TD-1' -m 'refs #TD-2'
  expect_msg 'fix(x): mentions TD-1' '' 'refs #TD-2'
  # The same repository does write one when the message closes a brief.
  change
  git commit -q -m 'fix(x): closes #TD-1'
  expect_msg 'fix(x): closes #TD-1' '' "Closed-on: $BRANCH"
}

@test "(CO3) an amend keeps one trailer, and on another branch replaces it" {
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  git commit -q --amend --no-edit
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
  git checkout -q -b other/two
  git commit -q --amend --no-edit
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' 'Closed-on: other/two'
}

@test "(CO4) a detached HEAD gets no trailer, and an amend there keeps the recorded one" {
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  git checkout -q --detach
  git commit -q --amend --no-edit
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
  change
  git commit -q -m 'fix(x): t' -m 'closes #TD-2'
  expect_msg 'fix(x): t' '' 'closes #TD-2'
  # A HEAD on a ref that is not a branch has no branch name to record either.
  git update-ref refs/other/x HEAD
  git symbolic-ref HEAD refs/other/x
  change
  git commit -q -m 'fix(x): u' -m 'closes #TD-3'
  expect_msg 'fix(x): u' '' 'closes #TD-3'
}

@test "(CO5) brief_closes.sh scan reads the recorded branch back, and the last one after a late edit" {
  local sha tab
  tab="$(printf '\t')"
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  sha="$(git rev-parse HEAD)"
  run bash "$CLOSES" scan --repo "$SANDBOX/repo"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  printf '%s\n' "$output" | grep -q "^close${tab}TD-1${tab}${sha}${tab}.*${tab}${BRANCH}\$" \
    || { echo "no row for TD-1 on $BRANCH: $output"; return 1; }

  # Text typed below the trailer makes git add a second one.
  git checkout -q -b other/two
  git commit -q --amend -m "$(landed)" -m 'A late note.'
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH" '' 'A late note.' '' 'Closed-on: other/two'
  sha="$(git rev-parse HEAD)"
  run bash "$CLOSES" scan --repo "$SANDBOX/repo"
  printf '%s\n' "$output" | grep -q "^close${tab}TD-1${tab}${sha}${tab}.*${tab}other/two\$" \
    || { echo "the last trailer was not read: $output"; return 1; }
}

# --- editor and verbose mode -------------------------------------------------

@test "(CO6) editor and git commit -v: the trailer lands above git's comments and the diff" {
  printf 'fix(x): s\n\ncloses #TD-1\n' > "$SANDBOX/typed"
  typing_editor "$SANDBOX/typed"
  change
  git commit -q
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
  change 'closes #TD-8'
  git commit -q -v
  grep -q '^+closes #TD-8' "$SANDBOX/seen" || { echo "control: the editor saw no diff"; return 1; }
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
}

@test "(CO7) git commit -v: a footer only in the DIFF marks nothing, whatever the comment character" {
  local ch
  printf 'docs: s\n\nBody.\n' > "$SANDBOX/typed"
  typing_editor "$SANDBOX/typed"
  for ch in '#' ';'; do
    git config core.commentChar "$ch"
    change 'closes #TD-8'
    git commit -q -v
    grep -q '^+closes #TD-8' "$SANDBOX/seen" || { echo "control: the diff lacks the footer"; return 1; }
    grep -q "^$ch -* >8 -*\$" "$SANDBOX/seen" || { echo "control: no scissors line with $ch"; return 1; }
    expect_msg 'docs: s' '' 'Body.' || return 1
  done
}

# --- the author's lines ------------------------------------------------------

@test "(CO8) sign-off and co-author trailers stay, and Closed-on joins their paragraph" {
  local co='Co-Authored-By: A B <a@b.c>'
  change
  git commit -q -s -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' 'Signed-off-by: t <t@t.t>' "Closed-on: $BRANCH"
  change
  IGRIS_BYPASS_SIGNATURE_GATE=1 git commit -q -m 'fix(x): s' -m 'closes #TD-1' -m "$co"
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "$co" "Closed-on: $BRANCH"
  # One paragraph with the footer: whether git calls that a trailer block
  # decides only where a blank line goes, so compare the other lines.
  change
  IGRIS_BYPASS_SIGNATURE_GATE=1 git commit -q -m 'fix(x): s' -m "closes #TD-1
$co"
  [ "$(landed | grep .)" = "$(printf '%s\n' 'fix(x): s' 'closes #TD-1' "$co" "Closed-on: $BRANCH")" ] \
    || { landed; return 1; }
}

@test "(CO9) a markdown rule in the body does not move the trailer up, also after an amend" {
  change
  git commit -q -m 'fix(x): s' -m 'One' -m '---' -m 'Two' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'One' '' '---' '' 'Two' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
  git commit -q --amend --no-edit
  expect_msg 'fix(x): s' '' 'One' '' '---' '' 'Two' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
}

@test "(CO10) a last-paragraph key that is a prefix of Closed-on is never deleted: no trailer instead" {
  local line
  for line in 'Closed: 14 tickets' 'C: the third option was dropped'; do
    change
    git commit -q -m 'fix(x): closes #TD-1' -m "$line"
    expect_msg 'fix(x): closes #TD-1' '' "$line" || return 1
  done
  # CONTROL: any other key in the same place does get the trailer.
  change
  git commit -q -m 'fix(x): closes #TD-1' -m 'Tested: by hand'
  expect_msg 'fix(x): closes #TD-1' '' 'Tested: by hand' "Closed-on: $BRANCH"
}

@test "(CO11) git merge --no-ff -m records the branch merged into; a merge without a footer is untouched" {
  local name
  for name in one two; do
    git checkout -q -b "feat/$name" develop
    echo 1 > "$name" && git add "$name" && git commit -q -m "chore: $name"
  done
  git checkout -q develop
  git merge -q --no-ff feat/one -m 'Merge feat/one'
  expect_msg 'Merge feat/one'
  git merge -q --no-ff feat/two -m 'Merge feat/two

closes #TD-5'
  expect_msg 'Merge feat/two' '' 'closes #TD-5' '' 'Closed-on: develop'
  no_leftovers
}

@test "(CO12) odd line ends: no final newline, CRLF, and trailing blanks under --cleanup=verbatim" {
  printf 'fix(x): s\n\ncloses #TD-1' > "$SANDBOX/m"
  change
  git commit -q -F "$SANDBOX/m"
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"

  # `git commit` ends the file itself; a caller of the hook may not.
  bash "$HOOK_SRC" "$SANDBOX/m"
  [ "$(cat "$SANDBOX/m")" = "$(printf '%s\n' 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH")" ] \
    || { cat "$SANDBOX/m"; return 1; }

  # git drops the CRs when it cleans the message, so look at the hook's file too.
  printf 'fix(x): s\r\n\r\ncloses #TD-1\r\n' > "$SANDBOX/m"
  change
  git commit -q -F "$SANDBOX/m"
  [ "$(landed | grep .)" = "$(printf '%s\n' 'fix(x): s' 'closes #TD-1' "Closed-on: $BRANCH")" ] \
    || { landed; return 1; }
  bash "$HOOK_SRC" "$SANDBOX/m"
  grep -qxF "closes #TD-1$(printf '\r')" "$SANDBOX/m" || { echo "the hook dropped a CR"; return 1; }
  grep -qxF "Closed-on: $BRANCH" "$SANDBOX/m" || { cat "$SANDBOX/m"; return 1; }

  change
  git commit -q --cleanup=verbatim -m 'fix(x): s

closes #TD-1


'
  [ "$(landed | grep .)" = "$(printf '%s\n' 'fix(x): s' 'closes #TD-1' "Closed-on: $BRANCH")" ] \
    || { landed; return 1; }
}

@test "(CO13) body lines that look special stay: Closed-on prose, a # line, a typed scissors line" {
  local cut='# ------------------------ >8 ------------------------'
  change
  git commit -q -m 'docs(x): s' -m 'Closed-on: example
is what the hook writes.' -m 'closes #TD-1'
  expect_msg 'docs(x): s' '' 'Closed-on: example' 'is what the hook writes.' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1
# a note that -m keeps'
  landed | grep -qxF '# a note that -m keeps' || { landed; return 1; }
  landed | grep -qxF "Closed-on: $BRANCH" || { landed; return 1; }
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1' -m "$cut
after the line"
  landed | grep -qxF 'after the line' || { landed; return 1; }
  landed | grep -qxF "Closed-on: $BRANCH" || { landed; return 1; }
  # The stated miss: a footer only BELOW a typed scissors line.
  change
  git commit -q -m 'fix(x): s' -m "$cut
closes #TD-1"
  expect_msg 'fix(x): s' '' "$cut" 'closes #TD-1'
}

# --- how the commit was made -------------------------------------------------

@test "(CO14) a cherry-pick keeps the branch it was closed on; an amend after it records the new one" {
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  git checkout -q -b rel develop
  echo y > y && git add y && git commit -q -m 'chore: y'
  git cherry-pick "$BRANCH" >/dev/null 2>&1
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
  git commit -q --amend --no-edit
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' 'Closed-on: rel'
}

@test "(CO15) a squash merge records the branch it lands on; a rebase squash keeps both and adds none" {
  change
  git commit -q -m 'fix: one' -m 'closes #TD-1'
  change
  git commit -q -m 'fix: two' -m 'closes #TD-2'
  git checkout -q -b land develop
  git merge --squash "$BRANCH" >/dev/null 2>&1
  git commit -q --no-edit
  # The squashed messages are indented, so only the new trailer is at column 0.
  [ "$(landed | grep '^Closed-on: ')" = 'Closed-on: land' ] || { landed; return 1; }
  [ "$(landed | grep -c "^    Closed-on: $BRANCH\$")" = 2 ] || { landed; return 1; }

  git checkout -q "$BRANCH"
  GIT_SEQUENCE_EDITOR="sed -i.bak -e '2s/^pick/squash/'" git rebase -i develop >/dev/null 2>&1
  [ "$(git rev-list --count develop..HEAD)" = 1 ] || { echo "control: the rebase did not squash"; return 1; }
  [ "$(landed | grep '^Closed-on: ')" = "$(printf '%s\n' "Closed-on: $BRANCH" "Closed-on: $BRANCH")" ] \
    || { landed; return 1; }
}

@test "(CO16) the first commit of a repository and a linked worktree record their own branch" {
  git worktree add -q "$SANDBOX/wt" -b wt/branch
  cd "$SANDBOX/wt"
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' 'Closed-on: wt/branch'

  git init -q "$SANDBOX/unborn" && cd "$SANDBOX/unborn"
  mkdir -p .git/hooks && ln -sf "$HOOK_SRC" .git/hooks/commit-msg
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' 'Closed-on: develop'
}

@test "(CO17) scoped_commit.sh -F: the commit gets the trailer, the caller's message file does not" {
  printf 'fix(x): s\n\ncloses #TD-1\n' > "$SANDBOX/m"
  cp "$SANDBOX/m" "$SANDBOX/m.before"
  echo new > 'new file.txt'
  run bash "$SCOPED" -F "$SANDBOX/m" -- 'new file.txt'
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
  cmp "$SANDBOX/m" "$SANDBOX/m.before"
}

# --- fail-open ---------------------------------------------------------------

@test "(CO18) a user's trailer.* settings never add, rename or move a line" {
  # These change nothing: the trailer is still last in its paragraph.
  git config trailer.where start
  git config trailer.ifexists doNothing
  git config trailer.ifmissing doNothing
  git config trailer.separators '%#'
  change
  git commit -q -m 'fix(x): closes #TD-1' -m 'Tested: by hand'
  expect_msg 'fix(x): closes #TD-1' '' 'Tested: by hand' "Closed-on: $BRANCH"
  git config --remove-section trailer

  # These would add or rename a line, or record another value, so the message
  # stays as typed.
  git config trailer.sign.key 'Signed-off-by: '
  git config trailer.sign.ifmissing add
  git config trailer.sign.command 'echo "Robot <r@x.y>"'
  printf 'x\n' | git interpret-trailers | grep -q Robot \
    || { echo "control: the setting adds no line"; return 1; }
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1'
  git config --remove-section trailer.sign

  git config trailer.closed-on.key 'Landed-by'
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1'
  git config trailer.closed-on.key 'Closed-on'
  git config trailer.closed-on.command 'echo elsewhere'
  printf 'x\n' | git interpret-trailers --trailer 'Closed-on: here' | grep -qxF 'Closed-on: elsewhere' \
    || { echo "control: the setting does not replace the value"; return 1; }
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1'
  no_leftovers
}

@test "(CO19) a git without --no-divider, no temp file, or a failed rename: same message, exit 0, no output, nothing left" {
  local real="" tool
  printf 'fix(x): s\n\ncloses #TD-1\n' > "$SANDBOX/M_MSG"
  cp "$SANDBOX/M_MSG" "$SANDBOX/before"
  real="$(command -v git)"
  mkdir "$SANDBOX/oldgit" "$SANDBOX/nomktemp" "$SANDBOX/nomv"
  cat > "$SANDBOX/oldgit/git" <<GIT
#!/bin/bash
for a in "\$@"; do
  [ "\$a" != --no-divider ] || { echo called >> "$SANDBOX/rejected"; echo "error: unknown option" >&2; exit 129; }
done
exec "$real" "\$@"
GIT
  printf '#!/bin/bash\necho "mktemp: no" >&2\nexit 1\n' > "$SANDBOX/nomktemp/mktemp"
  printf '#!/bin/bash\necho called >> "%s"\nexit 1\n' "$SANDBOX/no-rename" > "$SANDBOX/nomv/mv"
  chmod +x "$SANDBOX/oldgit/git" "$SANDBOX/nomktemp/mktemp" "$SANDBOX/nomv/mv"
  for tool in oldgit nomktemp nomv; do
    run env PATH="$SANDBOX/$tool:$PATH" bash "$HOOK_SRC" "$SANDBOX/M_MSG"
    [ "$status" -eq 0 ] && [ -z "$output" ] || { echo "$tool: rc=$status $output"; return 1; }
    cmp "$SANDBOX/M_MSG" "$SANDBOX/before" || return 1
  done
  [ -s "$SANDBOX/rejected" ] || { echo "control: the stand-in git was not asked"; return 1; }
  [ -s "$SANDBOX/no-rename" ] || { echo "control: the stand-in mv was not asked"; return 1; }
  no_leftovers || return 1
  # CONTROL: the same call with the real tools writes the trailer, and the
  # message file keeps its mode.
  chmod 644 "$SANDBOX/M_MSG"
  bash "$HOOK_SRC" "$SANDBOX/M_MSG"
  grep -qxF "Closed-on: $BRANCH" "$SANDBOX/M_MSG" || return 1
  [ "$(find "$SANDBOX/M_MSG" -perm 644)" = "$SANDBOX/M_MSG" ] || { ls -l "$SANDBOX/M_MSG"; return 1; }
}

@test "(CO20) the stated miss: without a brain database the hook exits early and writes no trailer" {
  mv "$IGRIS_BRAIN_DIR/knowledge.db" "$SANDBOX/db"
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1'
  mv "$SANDBOX/db" "$IGRIS_BRAIN_DIR/knowledge.db"
  git commit -q --amend --no-edit
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
}

@test "(CO21) a close the criteria gate refuses gets no trailer; ticking the box lets it land with one" {
  local set_box="INSERT INTO brief_files VALUES('repo','TD-1','## Acceptance Criteria' || char(10) || '- [ ] one');"
  # The gate looks for its parser in the repository, then in the installed core.
  mkdir -p "$HOME/.igris/core/scripts"
  cp "$IGRIS_ROOT/core/scripts/brief_ac_check.sh" "$HOME/.igris/core/scripts/"
  sqlite3 "$IGRIS_BRAIN_DIR/knowledge.db" "$set_box"
  change
  run git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  [ "$status" -ne 0 ] || { echo "the gate did not refuse"; return 1; }
  [[ "$output" == *"TD-325 AC gate"* ]] || { echo "$output"; return 1; }
  [ "$(cat .git/COMMIT_EDITMSG)" = "$(printf '%s\n' 'fix(x): s' '' 'closes #TD-1')" ] \
    || { cat .git/COMMIT_EDITMSG; return 1; }
  sqlite3 "$IGRIS_BRAIN_DIR/knowledge.db" "UPDATE brief_files SET content=replace(content,'[ ]','[x]');"
  git commit -q -F .git/COMMIT_EDITMSG
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $BRANCH"
}

# --- branch names ------------------------------------------------------------

@test "(CO22) odd branch names are recorded exactly, also when a tag has the same name" {
  local b long
  long="long-$(printf 'x%.0s' $(seq 1 180))"
  for b in 'fix/a/b/c' "it's-br" 'a"b' 'a`id`b' 'a$(id)b' 'x;y&z|w' 'x<y>(z)' 'feat/ünï-日本' \
           'a=b' 'a%sb%n' '@' '#hash' 'refs/heads/x' 'fixes#TD-1' "$long"; do
    git branch -q -- "$b" develop
    git symbolic-ref HEAD "refs/heads/$b"
    change
    git commit -q -m 'fix(x): s' -m 'closes #TD-1'
    expect_msg 'fix(x): s' '' 'closes #TD-1' '' "Closed-on: $b" || { echo "branch: $b"; return 1; }
  done
  git checkout -q -b v1 develop
  git tag v1
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1' '' 'Closed-on: v1'
}

@test "(CO23) a branch name that holds a footer for another brief never adds a closed id: no trailer" {
  git checkout -q -b 'fixes#TD-2'
  change
  git commit -q -m 'fix(x): s' -m 'closes #TD-1'
  expect_msg 'fix(x): s' '' 'closes #TD-1'
}

@test "(CO24) a message that holds a NUL byte stays as it is, so git still refuses it" {
  # `grep` calls a file with an early NUL binary and finds no footer in it, so
  # the NUL stands far down a long message, where the footer has been read.
  local before
  { printf 'fix(x): s\n\ncloses #TD-1\n\n'
    awk 'BEGIN { for (i = 0; i < 12000; i++) print "line " i " of a long message" }'
    printf 'kept\0 and this too\n'; } > "$SANDBOX/nul"
  cp "$SANDBOX/nul" "$SANDBOX/N_MSG"
  # stderr is left out: GNU grep and bash from 4.4 warn there about the NUL, in
  # the length and the signature check.
  run bash -c 'bash "$1" "$2" 2>/dev/null' x "$HOOK_SRC" "$SANDBOX/N_MSG"
  [ "$status" -eq 0 ] && [ -z "$output" ] || { echo "rc=$status $output"; return 1; }
  cmp "$SANDBOX/nul" "$SANDBOX/N_MSG" || { echo "the hook changed the message"; return 1; }
  change
  before="$(git rev-parse HEAD)"
  run git commit -q -F "$SANDBOX/nul"
  [ "$status" -ne 0 ] || { echo "a commit landed: $(landed | tail -3)"; return 1; }
  [ "$(git rev-parse HEAD)" = "$before" ] || return 1
  no_leftovers || return 1
  # Control: the same message without the NUL is committed whole, with the trailer.
  tr -d '\000' < "$SANDBOX/nul" > "$SANDBOX/clean"
  git commit -q -F "$SANDBOX/clean"
  [ "$(landed | tail -3)" = "$(printf '%s\n' 'kept and this too' '' "Closed-on: $BRANCH")" ] || { landed | tail -5; return 1; }
}
