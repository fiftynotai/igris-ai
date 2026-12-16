#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# changelog_fragments.test.bash: FR-278 AC1 to AC4. Tests for
# core/scripts/changelog_fragments.sh, and the sweep that finds instructions to
# edit a changelog directly.
#
# Every case builds its own repository under TEST_TEMP_DIR with HOME there too,
# and runs the script under /bin/bash (3.2 on macOS). The (M*) cases run a
# mutated copy of the script and show that the guard each one removes is what
# the matching test relies on.

load test_helper

CF="$IGRIS_ROOT/core/scripts/changelog_fragments.sh"
CLOSES="$IGRIS_ROOT/core/scripts/brief_closes.sh"
DAY=2026-12-20

setup() {
  export HOME="$TEST_TEMP_DIR/home" GIT_CONFIG_NOSYSTEM=1
  export GIT_CONFIG_GLOBAL="$HOME/.gitconfig"
  mkdir -p "$HOME"
  git config --file "$HOME/.gitconfig" user.email t@t
  git config --file "$HOME/.gitconfig" user.name t
  git config --file "$HOME/.gitconfig" commit.gpgsign false
  git config --file "$HOME/.gitconfig" init.defaultBranch base
  R="$TEST_TEMP_DIR/repo"
  F="$R/docs/changelog.d"
  mkdir -p "$F/root" "$F/cli" "$R/cli"
  git -C "${R:?}" init -q
  printf 'root CHANGELOG.md\ncli cli/CHANGELOG.md\n' > "$F/TARGETS"
  printf '# Changelog\n\n## [Unreleased]\n\n### Added\n\n- old added\n\n### Fixed\n\n- old fixed\n\n---\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n- first\n' > "$R/CHANGELOG.md"
  printf '# Cli\n\n## [Unreleased]\n\n---\n\n## [1.0.0] - 2026-01-01\n' > "$R/cli/CHANGELOG.md"
}

save() { git -C "${R:?}" add -A && git -C "${R:?}" commit -qm "${1:-base}"; }
# frag <subfolder> <id> <section>: one well-formed fragment.
frag() { mkdir -p "$F/$1"; printf '### %s\n\n- %s text (%s).\n' "$3" "$1" "$2" > "$F/$1/$2.md"; }
check() { run /bin/bash "$CF" check --repo "$R"; }
SHIM=""
collate() { run env PATH="$SHIM$PATH" /bin/bash "$CF" collate --version 2.0.0 --date "$DAY" --repo "$R" "$@"; }
# Every file of the work tree with its checksum.
state() { (cd "${R:?}" && find . -path ./.git -prune -o -type f -print | sort | while IFS= read -r f; do cksum "$f"; done); }
has() { printf '%s\n' "$output" | grep -F -e "$1" >/dev/null || { echo "missing: $1"; echo "got: $output"; return 1; }; }
code() { [ "$status" -eq "$1" ] || { echo "exit $status, want $1: $output"; return 1; }; }
# A copy of the script with one sed edit, which must change it.
mutant() {
  mkdir -p "$TEST_TEMP_DIR/mut"
  cp "$CLOSES" "$TEST_TEMP_DIR/mut/"
  sed "$1" "$CF" > "$TEST_TEMP_DIR/mut/changelog_fragments.sh"
  ! cmp -s "$CF" "$TEST_TEMP_DIR/mut/changelog_fragments.sh" || { echo "the mutation changed nothing"; return 1; }
  CF="$TEST_TEMP_DIR/mut/changelog_fragments.sh"
}

# --- AC1: the convention -----------------------------------------------------
@test "(AC1) this repository's fragments pass check, and TARGETS names both changelogs" {
  run /bin/bash "$CF" check --repo "$IGRIS_ROOT"
  code 0
  grep -x 'root CHANGELOG.md' "$IGRIS_ROOT/docs/changelog.d/TARGETS"
  grep -x 'cli cli/CHANGELOG.md' "$IGRIS_ROOT/docs/changelog.d/TARGETS"
}

@test "(AC1) no npm files entry of the cli reaches outside cli/, where the fragment folder is" {
  command -v node >/dev/null 2>&1 || skip "node not available"
  run node -e '
    const f = require(process.argv[1]).files;
    if (!f.includes("CHANGELOG.md")) throw new Error("files no longer lists CHANGELOG.md");
    console.log(f.filter((p) => p.startsWith("/") || p.split("/").includes("..")).length);
  ' "$IGRIS_ROOT/cli/package.json"
  code 0
  [ "$output" = 0 ] || { echo "$output"; return 1; }
  [ -f "$IGRIS_ROOT/docs/changelog.d/TARGETS" ]
}

# --- The format rules --------------------------------------------------------
# broken <what> <text> <message part>: check must refuse and say so.
broken() {
  printf '%b' "$2" > "$F/root/FR-1.md"
  check
  [ "$status" -eq 1 ] || { echo "$1: exit $status"; return 1; }
  printf '%s\n' "$output" | grep -F -e "MALFORMED docs/changelog.d/root/FR-1.md: $3" >/dev/null || { echo "$1: want '$3', got: $output"; return 1; }
}
good() {
  printf '%b' "$2" > "$F/root/FR-1.md"
  check
  [ "$status" -eq 0 ] || { echo "$1 was refused: $output"; return 1; }
}
E='### Added\n\n- X (FR-1).\n'

@test "(F1) each broken rule is named with its line" {
  broken "empty file" '' 'line 1: the file is empty'
  broken "text before the section" 'Hello\n\n### Added\n\n- X (FR-1)\n' 'line 1: the first line must be'
  broken "indented section heading" ' ### Added\n\n- X (FR-1)\n' 'line 1: write the heading'
  broken "unknown section" '### added\n\n- X (FR-1)\n' 'line 1: section "added" is not known'
  broken "repeated section" "$E\n### Added\n\n- Y\n" 'line 5: section "Added" repeats'
  broken "section with no entry" '### Added\n\n### Fixed\n\n- X (FR-1)\n' 'line 1: section "Added" has no entry'
  broken "last section with no entry" "$E\n### Fixed\n" 'line 5: section "Fixed" has no entry'
  broken "star bullet" '### Added\n\n* X (FR-1)\n' 'line 3: the first line under "Added" must start'
  broken "level 2 heading" "$E\n## [9.9.9]\n" 'line 5: a # or ## heading'
  broken "level 2 heading, indented" "$E\n   ## x\n" 'line 5: a # or ## heading'
  broken "level 2 heading, tab" "$E\n##\tx\n" 'line 5: a # or ## heading'
  broken "level 1 heading" "$E\n# x\n" 'line 5: a # or ## heading'
  broken "rule ---" "$E\n---\n" 'line 5: a rule'
  broken "rule --- with a space after it" "$E\n--- \n" 'line 5: a rule'
  broken "rule ***" "$E\n***\n" 'line 5: a rule'
  broken "rule ___" "$E\n ___\n" 'line 5: a rule'
  broken "underline ===" "$E\nNotes\n===\n" 'line 6: a rule'
  broken "fence never closed" "$E\n"'```bash\nls\n' 'line 5: this code fence is never closed'
  broken "fence closed with the other mark" "$E\n"'```bash\n~~~\n' 'line 5: this code fence is never closed'
  broken "CR line endings" '### Added\r\n\r\n- X (FR-1)\r\n' 'line 1: ends in CR'
  broken "byte order mark" '\0357\0273\0277### Added\n\n- X (FR-1)\n' 'line 1: starts with a byte order mark'
  broken "NUL byte" "$E\n- a\0000 b\n" 'line 5: holds a NUL byte'
  broken "never names its id" '### Added\n\n- X\n' 'line 1: the text never names FR-1'
  broken "names only a longer id" '### Added\n\n- X (FR-12, FR-1a)\n' 'line 1: the text never names FR-1'
}

@test "(F2) shapes that render correctly are accepted" {
  good "plain" "$E"
  good "no blank line after the heading" '### Added\n- X (FR-1)\n'
  good "no final newline" '### Added\n\n- X (FR-1)'
  good "blank lines first, spaces after the section name" '\n\n### Added  \n\n- X (FR-1)\n'
  good "two sections" "$E\n### Breaking Changes\n\n- Y\n"
  good "paragraph, nested list, table, level 4 heading" "$E\n  More.\n\n  - a\n\n  | a |\n  |---|\n\n#### Note\n"
  good "comment and rule inside a code block" "$E\n"'```bash\n# note\n---\n## x\n```\n'
  good "code block inside a list item" "$E\n"'  ```bash\n  # note\n  ```\n'
  good "code block on the bullet line" "$E\n"'- ```bash\n  ls\n  ```\n'
  good "longer fence around a shorter one" "$E\n"'````\n```\n# x\n````\n'
  good "inline code that starts a line" "$E\n"'```x``` is inline\n'
  good "a longer id before the right one" '### Added\n\n- X (FR-1a, FR-1)\n'
}

@test "(F3) a file in the wrong place or with the wrong name is named" {
  local p
  for p in FR-1.md web/FR-1.md root/fr-1.md root/FR-1.txt root/x/FR-1.md root/notes.md root/README.md; do
    mkdir -p "$(dirname "$F/$p")"
    printf '%b' "$E" > "$F/$p"
    check
    [ "$status" -eq 1 ] || { echo "$p: exit $status"; return 1; }
    has "MALFORMED docs/changelog.d/$p: "
    rm -f -- "${F:?}/${p:?}"
  done
  for p in fr-1.md notes.md FR-1.txt FR-1; do
    printf '### Added\n\n- X (FR-1, fr-1, notes).\n' > "$F/root/$p"
    check
    code 1
    has "MALFORMED docs/changelog.d/root/$p: the file name must be <BRIEF_ID>.md"
    rm -f -- "${F:?}/root/${p:?}"
  done
  ln -s ../../../CHANGELOG.md "$F/root/FR-1.md"
  check
  code 1
  has 'regular file'
  [ "$(id -u)" != 0 ] || return 0   # root can read every file
  frag root FR-2 Added
  chmod 000 "$F/root/FR-2.md"
  check
  code 1
  has 'MALFORMED docs/changelog.d/root/FR-2.md: it must be a regular file that can be read'
}

@test "(F3b) a newline in a file name is reported, not skipped" {
  printf '%b' "$E" > "$F/root/FR-1"$'\n'".md"
  check
  code 1
  has 'the file name holds a newline'
}

@test "(F4) a TARGETS line that cannot be used is named" {
  local line
  frag root FR-1 Added
  save
  for line in 'root nope.md' 'root' 'a/b CHANGELOG.md' 'root ../repo/CHANGELOG.md' "root $R/CHANGELOG.md" 'root ./CHANGELOG.md'; do
    printf '%s\n' "$line" > "$F/TARGETS"
    check
    [ "$status" -eq 1 ] || { echo "'$line': exit $status"; return 1; }
    has 'MALFORMED docs/changelog.d/TARGETS: '
  done
  printf 'root CHANGELOG.md\ncli CHANGELOG.md\n' > "$F/TARGETS"
  check
  code 1
  has 'listed twice: CHANGELOG.md'
  printf 'root CHANGELOG.md\nroot cli/CHANGELOG.md\n' > "$F/TARGETS"
  check
  code 1
  has 'listed twice: root'
  ln -s CHANGELOG.md "$R/link.md"
  printf 'root link.md\n' > "$F/TARGETS"
  check
  code 1
  has "'root' must map to a changelog file in this repository"
  mv "$R/CHANGELOG.md" "$TEST_TEMP_DIR/kept.md"   # still tracked
  printf 'root CHANGELOG.md\n' > "$F/TARGETS"
  check
  code 1
  has "'root' must map to a changelog file in this repository"
  mv "$TEST_TEMP_DIR/kept.md" "$R/CHANGELOG.md"
  printf '# only a comment\n\n' > "$F/TARGETS"
  rm -f -- "${F:?}/root/FR-1.md"
  check
  code 1
  has 'lists no changelog'
  printf '# a comment\n\nroot CHANGELOG.md' > "$F/TARGETS"
  check
  code 0
}

# --- Finding the folder ------------------------------------------------------
@test "(D1) the folder is found before the first commit, at any depth, from a subfolder" {
  frag root FR-1 Added
  check
  code 0
  has 'checked 1 fragment(s)'
  run /bin/bash -c "cd '$R/cli' && '$CF' check"
  code 0
  has 'checked 1 fragment(s)'
  mv "$F" "$R/changelog.d"
  check
  code 0
  has 'checked 1 fragment(s) in changelog.d'
}

@test "(D1) no folder exits 3, a name that only ends in changelog.d is not the folder, two are refused" {
  mkdir -p "$R/a/changelog.d"
  cp "$F/TARGETS" "$R/a/changelog.d/TARGETS"
  check
  code 1
  has 'more than one'
  rm -rf -- "${R:?}/a"
  mv "$F" "$R/docs/not-changelog.d"
  save
  local before; before="$(state)"
  check
  code 3
  collate
  code 3
  [ "$before" = "$(state)" ]
  mkdir -p "$TEST_TEMP_DIR/plain"
  run /bin/bash "$CF" check --repo "$TEST_TEMP_DIR/plain"
  code 3
}

@test "(D1) an ignored file never counts, and a missing subfolder means no fragments" {
  printf '.DS_Store\n' > "$R/.gitignore"
  : > "$F/root/.DS_Store"
  check
  code 0
  rm -rf -- "${F:?}/root" "${F:?}/cli"
  check
  code 0
  has 'checked 0 fragment(s)'
}

@test "(D1) git variables exported to a hook do not redirect it to another repository" {
  frag root FR-1 Added
  git init -q "$TEST_TEMP_DIR/other"
  run env GIT_DIR="$TEST_TEMP_DIR/other/.git" GIT_WORK_TREE="$TEST_TEMP_DIR/other" /bin/bash "$CF" check --repo "$R"
  code 0
  has 'checked 1 fragment(s)'
}

@test "(D2) git that cannot list its files is not a project without fragments" {
  frag root FR-1 Added
  save
  echo junk > "$R/.git/index"
  check
  code 1
  has 'could not list the files of this repository'
}

@test "(D3) TARGETS missing from disk, or brief_closes.sh missing beside the script, is refused" {
  frag root FR-1 Added
  save
  mkdir "$TEST_TEMP_DIR/alone"
  cp "$CF" "$TEST_TEMP_DIR/alone/"
  run /bin/bash "$TEST_TEMP_DIR/alone/changelog_fragments.sh" check --repo "$R"
  code 1
  has 'brief_closes.sh is missing beside this script'
  mv "$F/TARGETS" "$TEST_TEMP_DIR/TARGETS"
  check
  code 1
  has 'docs/changelog.d/TARGETS is tracked but missing from disk'
}

@test "(D4) git's pathspec variables do not change which files are found" {
  local v
  frag root FR-1 Added
  save
  for v in GIT_LITERAL_PATHSPECS GIT_NOGLOB_PATHSPECS; do
    run env "$v=1" /bin/bash "$CF" check --repo "$R"
    code 0
    has 'checked 1 fragment(s)'
  done
}

@test "(M1) a lookup that reads only tracked files misses an uncommitted folder" {
  frag root FR-1 Added
  mutant 's/ls-files -z -co --exclude-standard/ls-files -z -c/'
  check
  code 3
}

# --- AC2: collation ----------------------------------------------------------
golden_input() {
  frag root TD-100a Fixed
  frag root TD-99 Fixed
  frag root TD-100 Fixed
  frag root FR-7 Security
  printf '### Changed\n\n- FR-8 changed.\n\n  ```md\n  ### Added\n  ```\n\n### Added\n\n- FR-8 added.\n' > "$F/root/FR-8.md"
  frag cli FR-8 Changed
  save
}

@test "(AC2) the collated changelogs equal the golden text, and the fragments are gone" {
  golden_input
  collate
  code 0
  [ "$output" = "CHANGED CHANGELOG.md
CHANGED cli/CHANGELOG.md
REMOVED docs/changelog.d/cli/FR-8.md
REMOVED docs/changelog.d/root/FR-7.md
REMOVED docs/changelog.d/root/FR-8.md
REMOVED docs/changelog.d/root/TD-100.md
REMOVED docs/changelog.d/root/TD-100a.md
REMOVED docs/changelog.d/root/TD-99.md" ] || { echo "$output"; return 1; }
  diff - "$R/CHANGELOG.md" <<'GOLD'
# Changelog

## [Unreleased]

---

## [2.0.0] - 2026-12-20

### Added

- old added

- FR-8 added.

### Fixed

- old fixed

- root text (TD-99).

- root text (TD-100).

- root text (TD-100a).

### Changed

- FR-8 changed.

  ```md
  ### Added
  ```

### Security

- root text (FR-7).

---

## [1.0.0] - 2026-01-01

### Added

- first
GOLD
  diff - "$R/cli/CHANGELOG.md" <<'GOLD'
# Cli

## [Unreleased]

---

## [2.0.0] - 2026-12-20

### Changed

- cli text (FR-8).

---

## [1.0.0] - 2026-01-01
GOLD
  run find "$F" -type f
  [ "$output" = "$F/TARGETS" ] || { echo "$output"; return 1; }
}

@test "(AC2) it only adds lines, keeps the file mode, and gives the same result twice" {
  golden_input
  chmod 755 "$R/CHANGELOG.md"
  save mode
  cp -Rp "$R" "$TEST_TEMP_DIR/copy"
  collate
  code 0
  [ -x "$R/CHANGELOG.md" ]
  [ ! -x "$R/cli/CHANGELOG.md" ]
  run git -C "${R:?}" diff --numstat -- CHANGELOG.md cli/CHANGELOG.md
  [ "$(printf '%s\n' "$output" | awk '{ d += $2; n++ } END { print n, d }')" = "2 0" ] || { echo "$output"; return 1; }
  local first; first="$(state)"
  R="$TEST_TEMP_DIR/copy"
  collate
  code 0
  [ "$first" = "$(state)" ]
}

@test "(AC2) one malformed fragment: exit 1 and every file is byte-identical" {
  golden_input
  # Only check refuses this one; collation itself could place it.
  printf '### Fixed\n\n* FR-9 text.\n' > "$F/cli/FR-9.md"
  save bad
  local before; before="$(state)"
  collate
  code 1
  has 'MALFORMED docs/changelog.d/cli/FR-9.md'
  if printf '%s\n' "$output" | grep -E '^(CHANGED|REMOVED)' >/dev/null; then echo "$output"; return 1; fi
  [ "$before" = "$(state)" ]
}

@test "(AC2) the release commit holds exactly the CHANGED and REMOVED paths" {
  golden_input
  collate
  code 0
  local want p; want="$(printf '%s\n' "$output" | sed 's/^[A-Z]* //' | sort)"
  local -a set=()
  while IFS= read -r p; do set+=("$p"); done < <(printf '%s\n' "$want")
  run bash -c 'cd "$1" && shift && /bin/bash "$@"' _ "$R" "$IGRIS_ROOT/core/scripts/scoped_commit.sh" -m 'chore(release): v2.0.0' -- "${set[@]}"
  code 0
  [ "$(git -C "${R:?}" show --format= --name-only HEAD | sort)" = "$want" ] || { git -C "${R:?}" show --stat HEAD; return 1; }
  [ -z "$(git -C "${R:?}" status --porcelain)" ]
}

# shape <before> <after>: collate one root fragment into this changelog.
shape() {
  printf '%b' "$1" > "$R/CHANGELOG.md"
  frag root FR-1 Added
  save
  collate
  code 0 || return 1
  diff <(printf '%b' "$2") "$R/CHANGELOG.md"
}
NEW='\n---\n\n## [2.0.0] - 2026-12-20\n\n'

@test "(G1) an empty [Unreleased], and a first release" {
  shape '# C\n\n## [Unreleased]\n\n---\n\n## [1.0.0]\n' "# C\n\n## [Unreleased]\n$NEW### Added\n\n- root text (FR-1).\n\n---\n\n## [1.0.0]\n"
  shape '# C\n\n## [Unreleased]\n' "# C\n\n## [Unreleased]\n$NEW### Added\n\n- root text (FR-1).\n"
}

@test "(G2) a repeated section: the last one gets the entry" {
  shape '## [Unreleased]\n\n### Added\n\n- one\n\n### Fixed\n\n- f\n\n### Added\n\n- two\n\n## [1.0.0]\n' \
    "## [Unreleased]\n$NEW### Added\n\n- one\n\n### Fixed\n\n- f\n\n### Added\n\n- two\n\n- root text (FR-1).\n\n## [1.0.0]\n"
}

@test "(G3) an intro, an unknown section and a link list stay in place" {
  shape '## [Unreleased]\n\nIntro.\n\n### Improved\n\n- i\n\n[Unreleased]: https://e.x/a\n' \
    "## [Unreleased]\n${NEW}Intro.\n\n### Improved\n\n- i\n\n### Added\n\n- root text (FR-1).\n\n[Unreleased]: https://e.x/a\n"
}

@test "(G4) headings inside a code block in [Unreleased] are text" {
  shape '## [Unreleased]\n\n### Added\n\n- one\n\n```md\n### Added\n## x\n```\n\n- two\n\n## [1.0.0]\n' \
    "## [Unreleased]\n$NEW### Added\n\n- one\n\n"'```md\n### Added\n## x\n```\n\n- two\n\n- root text (FR-1).\n\n## [1.0.0]\n'
}

@test "(G5) a changelog with no entries is skipped and not touched" {
  frag root FR-1 Added
  save
  collate
  code 0
  has 'SKIPPED cli/CHANGELOG.md: no entries'
  [ -z "$(git -C "${R:?}" status --porcelain -- cli)" ]
}

@test "(G6) --dry-run prints the diff and the report, and writes nothing" {
  golden_input
  local before; before="$(state)"
  collate --dry-run
  code 0
  has '+## [2.0.0] - 2026-12-20'
  has 'CHANGED CHANGELOG.md'
  [ "$before" = "$(state)" ]
}

@test "(G7) a code block above [Unreleased] that quotes a changelog is text" {
  shape '# C\n\n```md\n## [Unreleased]\n\n## [0.1.0]\n```\n\n## [Unreleased]\n\n---\n\n## [1.0.0]\n' \
    "# C\n\n"'```md\n## [Unreleased]\n\n## [0.1.0]\n```'"\n\n## [Unreleased]\n$NEW### Added\n\n- root text (FR-1).\n\n---\n\n## [1.0.0]\n"
}

@test "(G8) subfolder names that awk would decode, or compare as numbers, keep their own fragments" {
  mkdir -p "$R/b" "$R/c" "$F/a\\tb"
  cp "$R/cli/CHANGELOG.md" "$R/b/CHANGELOG.md"
  cp "$R/cli/CHANGELOG.md" "$R/c/CHANGELOG.md"
  printf '%s\n' 'a\tb CHANGELOG.md' '7.1 b/CHANGELOG.md' '7.10 c/CHANGELOG.md' > "$F/TARGETS"
  printf '### Added\n\n- one (FR-1).\n' > "$F/a\\tb/FR-1.md"
  frag 7.1 FR-2 Added
  frag 7.10 FR-3 Added
  save
  collate
  code 0
  [ "$(grep -oE 'FR-[0-9]' "$R/CHANGELOG.md")" = FR-1 ]
  [ "$(grep -oE 'FR-[0-9]' "$R/b/CHANGELOG.md")" = FR-2 ]
  [ "$(grep -oE 'FR-[0-9]' "$R/c/CHANGELOG.md")" = FR-3 ]
}

@test "(G9) a path that looks like an awk assignment or an option is read as a file" {
  mkdir -p "$R/a=b" "$R/-x"
  cp "$R/CHANGELOG.md" "$R/a=b/CHANGELOG.md"
  cp "$R/CHANGELOG.md" "$R/-x/CHANGELOG.md"
  mv "$F" "$R/a=b/changelog.d"
  F="$R/a=b/changelog.d"
  printf 'one a=b/CHANGELOG.md\ntwo -x/CHANGELOG.md\n' > "$F/TARGETS"
  frag one FR-1 Added
  frag two FR-2 Added
  # A broken fragment in that folder is still seen.
  printf 'FR-3 has no section\n' > "$F/one/FR-3.md"
  check
  code 1
  has 'MALFORMED a=b/changelog.d/one/FR-3.md: line 1: the first line must be'
  mv "$F/one/FR-3.md" "$TEST_TEMP_DIR/FR-3.md"
  save
  collate --dry-run
  code 0
  has '+- two text (FR-2).'
  collate
  code 0
  grep -qF '(FR-1)' "$R/a=b/CHANGELOG.md"
  grep -qF '(FR-2)' "$R/-x/CHANGELOG.md"
}

# refused <message part>: collate exits 1, says why and leaves every file alone.
refused() {
  local before; before="$(state)"
  collate
  code 1 || return 1
  has "$1" || return 1
  [ "$before" = "$(state)" ] || { echo "a file changed"; return 1; }
}

@test "(R1) it refuses a fragment that is untracked, edited, staged only, or missing from disk" {
  golden_input
  frag root FR-50 Added
  refused 'differs from HEAD'
  git -C "${R:?}" add -A
  refused 'differs from HEAD'
  save more
  echo '  more' >> "$F/root/FR-50.md"
  refused 'differs from HEAD'
  git -C "${R:?}" checkout -q -- .
  rm -f -- "${F:?}/root/FR-50.md"
  refused 'differs from HEAD'
  git -C "${R:?}" checkout -q -- .
  collate
  code 0
}

@test "(M2) without the HEAD check, a fragment missing from disk is left out in silence" {
  golden_input
  rm -f -- "${F:?}/root/TD-99.md"
  mutant 's/^if \[ -n "\$dirty" \]; then$/if false; then/'
  collate
  code 0
  if grep TD-99 "$R/CHANGELOG.md"; then return 1; fi
}

@test "(R2) it refuses a version that exists, a missing [Unreleased], an open code block, and no commit" {
  local h
  refused 'no commit yet'
  for h in '## [2.0.0] - 2026-02-02' '## 2.0.0' '## [v2.0.0]'; do
    printf '## [Unreleased]\n\n- x\n\n%s\n' "$h" > "$R/CHANGELOG.md"
    save "$h"
    refused 'already has version 2.0.0'
  done
  # Control: a version that only starts the same way is another version.
  printf '## [Unreleased]\n\n- x\n\n## [2.0.0-rc.1]\n' > "$R/CHANGELOG.md"
  save rc
  collate --dry-run
  code 0
  printf '# C\n\n## Unreleased\n\n- x\n' > "$R/CHANGELOG.md"
  save none
  refused "no '## [Unreleased]' line"
  printf '## [Unreleased]\r\n\r\n- x\r\n' > "$R/CHANGELOG.md"
  save crlf
  refused 'ends in CR'
  printf '## [Unreleased]\n\n- x\n\n```\n\n## [1.0.0]\n\n```\n' > "$R/CHANGELOG.md"
  save fence
  refused 'code fence'
  printf '## [Unreleased]\n\n- x\n\n```\nls\n' > "$R/CHANGELOG.md"
  save 'fence open to the end'
  refused 'code fence'
}

@test "(R6) it refuses a changelog that holds a NUL byte and names the line, also after the last line" {
  local row
  frag root FR-1 Added
  for row in '3 ## [Unreleased]\n\n- old\0000 tail\n' '5 ## [Unreleased]\n\n## [1.0.0]\n\n- old\0000 tail\n' \
             '3 ## [Unreleased]\n\n- old tail\0000' '4 ## [Unreleased]\n\n- old tail\n\0000'; do
    printf '%b' "${row#* }" > "$R/CHANGELOG.md"
    save nul
    refused "CHANGELOG.md: line ${row%% *}: holds a NUL byte"
  done
  # Control: the same text without the NUL is collated.
  printf '## [Unreleased]\n\n- old tail\n' > "$R/CHANGELOG.md"
  save clean
  collate
  code 0
}

@test "(R6b) that refusal is one line also where SIGPIPE is ignored and the text is longer than a pipe holds" {
  frag root FR-1 Added
  { printf '## [Unreleased]\n\n'
    awk 'BEGIN { for (i = 0; i < 40000; i++) print "- old entry " i "@" }' | tr '@' '\000'; } > "$R/CHANGELOG.md"
  save nul
  run bash -c 'trap "" PIPE; exec "$@"' x /bin/bash "$CF" collate --version 2.0.0 --date "$DAY" --repo "$R"
  code 1
  [ "$output" = "changelog_fragments: refused, nothing written: CHANGELOG.md: line 3: holds a NUL byte; remove it" ] || { echo "$output"; return 1; }
}

# A correct render never reaches the only_adds guard, so these break render.
DROP='s/^    { print }$/    $0 != "- first" { print }/'
CHANGE='s/^    { print }$/    { sub(\/^- first$\/, "- First"); print }/'
EMPTY='s/^  render "\$path" .*$/&; : > "$tmp\/out.$n"/'

@test "(R7) it refuses when the built text drops a line, changes one, or is empty" {
  local edit real="$CF"
  golden_input
  for edit in "$DROP" "$CHANGE" "$EMPTY"; do
    CF="$real"
    mutant "$edit"
    refused 'building CHANGELOG.md would change or drop an existing line'
  done
}

@test "(R7b) the same guard reads a changelog whose path looks like an awk assignment" {
  mkdir "$R/a=b"
  mv "$R/CHANGELOG.md" "$R/a=b/CHANGELOG.md"
  printf 'root a=b/CHANGELOG.md\n' > "$F/TARGETS"
  frag root FR-1 Added
  save
  mutant "$DROP"
  refused 'building a=b/CHANGELOG.md would change or drop an existing line'
}

@test "(M4) without that guard, the same broken build is released" {
  golden_input
  mutant "$DROP"
  CLEAN="$CF"
  sed 's/^  only_adds "\$path".*$/  :/' "$CLEAN" > "$CLEAN.2"
  ! cmp -s "$CLEAN" "$CLEAN.2"
  CF="$CLEAN.2"
  collate
  code 0
  if grep -x -e '- first' "$R/CHANGELOG.md"; then return 1; fi
}

@test "(R8) it refuses text that awk does not read whole, and then claims no line number" {
  local long; long="$(printf 'x%.0s' $(seq 1 200))"
  mkdir -p "$TEST_TEMP_DIR/bin"
  # An awk that cuts each line it reads from stdin at 100 bytes.
  printf '#!/bin/bash\ncase "$*" in "{ print }"|*ver=*) cut -c1-100 | %s "$@" ;; *) exec %s "$@" ;; esac\n' \
    "$(command -v awk)" "$(command -v awk)" > "$TEST_TEMP_DIR/bin/awk"
  chmod +x "$TEST_TEMP_DIR/bin/awk"
  frag root FR-1 Added
  printf '## [Unreleased]\n\n- %s\n' "$long" > "$R/CHANGELOG.md"
  save long
  SHIM="$TEST_TEMP_DIR/bin:"
  refused 'CHANGELOG.md: awk on this machine does not give back its whole text, and the line is not known'
  # Control: the real awk keeps the long line.
  SHIM=""
  collate
  code 0
  grep -qxF -e "- $long" "$R/CHANGELOG.md"

  printf '### Added\n\n- FR-2 %s\n' "$long" > "$F/root/FR-2.md"
  save fragment
  SHIM="$TEST_TEMP_DIR/bin:"
  collate
  code 1
  has 'MALFORMED docs/changelog.d/root/FR-2.md: awk on this machine does not give back its whole text'
}

@test "(R8b) a NUL byte is refused also where awk keeps it" {
  mkdir -p "$TEST_TEMP_DIR/bin"
  printf '#!/bin/bash\n[ "$*" != "{ print }" ] || exec cat\nexec %s "$@"\n' "$(command -v awk)" > "$TEST_TEMP_DIR/bin/awk"
  chmod +x "$TEST_TEMP_DIR/bin/awk"
  SHIM="$TEST_TEMP_DIR/bin:"
  frag root FR-1 Added
  printf '## [Unreleased]\n\n- old\0 tail\n' > "$R/CHANGELOG.md"
  save nul
  refused 'CHANGELOG.md: line 3: holds a NUL byte'
}

@test "(R8c) a changelog, or the list of fragments, that cannot be read is a refusal" {
  golden_input
  # awk decodes the backslash in this temp folder's name, so it cannot open the
  # list. Without a refusal, the fragments would be deleted unread.
  mkdir -p "$TEST_TEMP_DIR/bin"
  printf '#!/bin/bash\nd="%s/t\\\\tmp.$$"\nmkdir "$d" && printf "%%s\\n" "$d"\n' "$TEST_TEMP_DIR" > "$TEST_TEMP_DIR/bin/mktemp"
  chmod +x "$TEST_TEMP_DIR/bin/mktemp"
  SHIM="$TEST_TEMP_DIR/bin:"
  refused 'could not build the new CHANGELOG.md'
  SHIM=""
  [ "$(id -u)" != 0 ] || return 0   # root can read every file
  chmod 000 "$R/CHANGELOG.md"
  collate
  code 1
  has 'CHANGELOG.md: it could not be read'
  chmod 644 "$R/CHANGELOG.md"
  collate
  code 0
}

# shim <command> <path end>: inside collate, that command fails when an
# argument ends so. Each call replaces the one before it.
shim() {
  local real bin; real="$(command -v "$1")"
  bin="$(mktemp -d "$TEST_TEMP_DIR/shim.XXXXXX")"
  printf '#!/bin/bash\nfor a; do case "$a" in *"%s") exit 1 ;; esac; done\nexec %s "$@"\n' "$2" "$real" > "$bin/$1"
  chmod +x "$bin/$1"
  SHIM="$bin:"
}

@test "(R3) when the second changelog cannot be replaced, the first is put back" {
  golden_input
  shim mv cli/CHANGELOG.md
  refused 'cannot replace cli/CHANGELOG.md'
}

@test "(R4) when a fragment cannot be removed, every file is put back" {
  golden_input
  shim rm root/TD-100.md
  refused 'cannot remove docs/changelog.d/root/TD-100.md'
}

@test "(R5) a TERM signal between the two renames puts the first changelog back" {
  golden_input
  mkdir -p "$TEST_TEMP_DIR/bin"
  printf '#!/bin/bash\n%s "$@" && echo moved >> "%s" && kill -TERM "$PPID"\n' "$(command -v mv)" "$TEST_TEMP_DIR/moved" > "$TEST_TEMP_DIR/bin/mv"
  chmod +x "$TEST_TEMP_DIR/bin/mv"
  SHIM="$TEST_TEMP_DIR/bin:"
  local before; before="$(state)"
  collate
  code 1
  # Control: one rename did happen before the signal.
  [ "$(cat "$TEST_TEMP_DIR/moved")" = moved ] || { echo "no rename, or more than one"; return 1; }
  [ "$before" = "$(state)" ] || { echo "a file changed"; return 1; }
}

@test "(R9) a fragment that would be deleted without being built in stops the release" {
  golden_input
  shim sort 2n   # the sort that orders the fragments of one subfolder
  refused 'not every fragment went into a changelog'
}

@test "(M5) without that count, the same run deletes fragments whose text is nowhere" {
  golden_input
  shim sort 2n
  mutant '/^\[ "\$(cat "\$tmp"\/in/d'
  collate
  code 0
  has 'REMOVED docs/changelog.d/root/FR-7.md'
  if grep FR-7 "$R/CHANGELOG.md"; then return 1; fi
}

@test "(R10) git, cp or mktemp failing at any step before a fragment is deleted is a refusal" {
  golden_input
  local tool end want
  while IFS='|' read -r tool end want; do
    shim "$tool" "$end"
    refused "$want" || { echo "row: $tool $end"; return 1; }
  done <<'ROWS'
git|:(top,literal)docs/changelog.d|could not list the files in docs/changelog.d
git|--porcelain=v1|git status failed
cp|cli/CHANGELOG.md|cannot write beside cli/CHANGELOG.md
cp|/orig.2|cannot copy cli/CHANGELOG.md
cp|root/TD-100.md|cannot remove docs/changelog.d/root/TD-100.md
mktemp|-d|could not make a temp folder
ROWS
  # Control: with the real tools, the same input is released.
  SHIM=""
  collate
  code 0
}

@test "(M3) without the put-back step, the same failure leaves a half-written release" {
  golden_input
  shim mv cli/CHANGELOG.md
  mutant 's/\[ "\$writing" = 0 \] || put_back/:/'
  local before; before="$(state)"
  collate
  code 1
  [ "$before" != "$(state)" ]
}

@test "(U1) usage errors exit 2 and write nothing" {
  golden_input
  local before; before="$(state)"
  run /bin/bash "$CF"; code 2
  run /bin/bash "$CF" release; code 2
  run /bin/bash "$CF" check --dry-run; code 2
  run /bin/bash "$CF" check --repo; code 2
  run /bin/bash "$CF" collate --repo "$R"; code 2
  run /bin/bash "$CF" collate --repo "$R" --version v2.0.0 --date "$DAY"; code 2
  run /bin/bash "$CF" collate --repo "$R" --version 2.0.0 --date 2026-13-01; code 2
  [ "$before" = "$(state)" ]
}

# Skips where the release commits are not in the clone, as on a shallow CI
# checkout. The golden text above runs everywhere.
@test "(AC2) the last four releases replay: only the hand-written intro differs" {
  local row sha ver f d rows=0
  for row in "774e9bdf 7.3.0" "6faeff59 7.3.1" "8ae9819b 7.3.2" "c5c523f0 7.4.0"; do
    git -C "${IGRIS_ROOT:?}" cat-file -e "${row%% *}^" 2>/dev/null || skip "release commit ${row%% *} is not in this clone"
  done
  for row in "774e9bdf 7.3.0" "6faeff59 7.3.1" "8ae9819b 7.3.2" "c5c523f0 7.4.0"; do
    sha="${row%% *}"; ver="${row#* }"
    for f in CHANGELOG.md cli/CHANGELOG.md; do git -C "${IGRIS_ROOT:?}" show "$sha^:$f" > "$R/$f"; done
    save "before $ver"
    git -C "${IGRIS_ROOT:?}" show "$sha:CHANGELOG.md" > "$TEST_TEMP_DIR/real"
    d="$(sed -n "s/^## \[$ver\] - //p" "$TEST_TEMP_DIR/real")"
    run /bin/bash "$CF" collate --version "$ver" --date "$d" --repo "$R"
    code 0
    for f in CHANGELOG.md cli/CHANGELOG.md; do
      [ -z "$(git -C "${R:?}" diff --name-only -- "$f")" ] && { echo "$ver: $f was not collated"; return 1; }
      git -C "${IGRIS_ROOT:?}" show "$sha:$f" > "$TEST_TEMP_DIR/real"
      # The intro is what stands between the version heading and its first
      # section. Without it, the released file is byte for byte ours.
      awk -v h="## [$ver] - $d" '$0 == h { print; print ""; skip = 1; next } skip && /^### / { skip = 0 } !skip' "$TEST_TEMP_DIR/real" > "$TEST_TEMP_DIR/no_intro"
      diff "$TEST_TEMP_DIR/no_intro" "$R/$f" || { echo "$ver $f differs"; return 1; }
      rows=$((rows + 1))
    done
  done
  [ "$rows" = 8 ]
}

# --- AC4: two branches -------------------------------------------------------
two_branches() {   # <function that writes the changelog text of one brief>
  save
  git -C "${R:?}" checkout -q -b a; "$1" FR-901; save 'fix: a'
  git -C "${R:?}" checkout -q -b b base; "$1" TD-902; save 'fix: b'
}
by_fragment() { frag root "$1" Fixed; frag cli "$1" Fixed; }
by_hand() {
  awk -v id="$1" '{ print } /^## \[Unreleased\]/ { print ""; print "- " id }' "$R/CHANGELOG.md" > "$R/t"
  mv "$R/t" "$R/CHANGELOG.md"
}

@test "(AC4) two branches with fragments merge in either order, with the same collated text" {
  local order first=""
  two_branches by_fragment
  for order in "a b" "b a"; do
    git -C "${R:?}" checkout -q -B merged base
    run git -C "${R:?}" merge -q --no-ff --no-edit "${order% *}"; code 0
    run git -C "${R:?}" merge -q --no-ff --no-edit "${order#* }"; code 0
    [ -z "$(git -C "${R:?}" diff --name-only --diff-filter=U)" ]
    collate
    code 0
    [ "$(grep -cE 'text \((FR-901|TD-902)\)' "$R/CHANGELOG.md")" = 2 ]
    [ "$(grep -cE 'text \((FR-901|TD-902)\)' "$R/cli/CHANGELOG.md")" = 2 ]
    if [ -z "$first" ]; then first="$(state)"; else [ "$first" = "$(state)" ] || { echo "the order changed the result"; return 1; }; fi
    git -C "${R:?}" checkout -q -f .
  done
}

@test "(AC4 control) the same two branches conflict when they edit the changelog" {
  two_branches by_hand
  git -C "${R:?}" checkout -q -B merged base
  git -C "${R:?}" merge -q --no-ff --no-edit a
  run git -C "${R:?}" merge -q --no-ff --no-edit b
  code 1
  [ "$(git -C "${R:?}" diff --name-only --diff-filter=U)" = CHANGELOG.md ]
}

@test "(L1) a fragment merged after a release cut waits for the next release" {
  two_branches by_fragment
  git -C "${R:?}" checkout -q a
  collate
  code 0
  save 'chore(release): v2.0.0'
  run git -C "${R:?}" merge -q --no-edit b; code 0
  [ -f "$F/root/TD-902.md" ]
  if grep TD-902 "$R/CHANGELOG.md"; then return 1; fi
}

# --- AC3: no instruction to edit a changelog directly ------------------------
# narrow and wide are two patterns for such an instruction. A line that says
# "fragment" is the new instruction. Both miss an instruction split over two
# lines and one in words neither pattern has. The context docs are outside the
# repository, so this test does not read them.
NARROW='changelog (line|entry|entries|note|`###)|changelog\.md: \[add|(in|and) the changelog( |\.|$)|changelog.{0,12}unreleased'
WIDE='(^|[^a-z])(add|adds|write|writes|update|updates|put|record|document|note|list|append)[^|]{0,60}(changelog|\[unreleased\])|changelog(\.md)?[`*]{0,3} (line|entry|entries|note|bullet|`###)|changelog\.md: \[add'
sweep() {   # <root> <pattern>: `path:match` lines
  ( cd "$1" && grep -roiIE ".{0,60}($2).{0,60}" core CONTRIBUTING.md MAINTAINING.md docs/operations | grep -vi fragment ) || true
}
# Lines the sweep finds that tell no builder to edit a changelog: the release
# skill's own record of a bypass, and descriptions of past or shipped text.
ALLOWED='DURABLE CHANGELOG audit record
Log the bypass durably** in the CHANGELOG entry
logged CHANGELOG line is a Constraint violation
### Step 3: Generate Changelog Entry
bypassed-id list written to CHANGELOG is DB-derived
bypass line in this branch
the FR-244 entry added to `cli/CHANGELOG.md` SHIPS
one `cli/CHANGELOG.md` entry
Correct a SHIPPED changelog by appending a note'

@test "(AC3) no instruction in core, CONTRIBUTING, MAINTAINING or docs/operations says to edit a changelog" {
  local p
  for p in core/skills/release/SKILL.md core/agents core/skills/register/templates CONTRIBUTING.md MAINTAINING.md docs/operations; do
    [ -e "$IGRIS_ROOT/$p" ] || { echo "missing scope path: $p"; return 1; }
  done
  run sweep "$IGRIS_ROOT" "$NARROW"
  output="$(printf '%s\n' "$output" | grep -v '^core/skills/release/' || true)"
  [ -z "$output" ] || { echo "$output"; return 1; }
  run sweep "$IGRIS_ROOT" "$WIDE"
  [ -n "$output" ] || { echo "the sweep found none of the allowed lines, so it read nothing"; return 1; }
  output="$(printf '%s\n' "$output" | grep -vF -e "$ALLOWED" || true)"
  [ -z "$output" ] || { echo "$output"; return 1; }
}

@test "(AC3 control) the sweep finds each plain instruction, and not the new wording" {
  local s n=0
  mkdir -p "$R/core" "$R/docs/operations"
  : > "$R/CONTRIBUTING.md"; : > "$R/MAINTAINING.md"
  while IFS= read -r s; do
    printf '%s\n' "$s" > "$R/core/x.md"
    run sweep "$R" "$WIDE"
    printf '%s\n' "$output" | grep -vF -e "$ALLOWED" | grep . >/dev/null || { echo "not found: $s"; return 1; }
    n=$((n + 1))
  done <<'SENTENCES'
Add an entry under `## [Unreleased]`.
Add your change to the changelog.
Update CHANGELOG.md with the fix.
Update the changelog before you commit.
Write a CHANGELOG bullet for the change.
Record the change under [Unreleased].
SENTENCES
  [ "$n" = 6 ]
  printf 'the changelog fragment, or the project changelog where it keeps no fragments\n' > "$R/core/x.md"
  run sweep "$R" "$WIDE"
  [ -z "$output" ] || { echo "$output"; return 1; }
}
