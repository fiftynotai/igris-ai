#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# do_shape_skills.test.bash — FR-279. Guards for the skills /do and /shape, the
# shared verdict policy, and the routing words of /hunt.
#
# A check on a new file that is missing proves nothing, so every check is a
# function over file paths, and each case runs it twice: on the real file, where
# it must pass, and on a changed copy (the mutant), where it must fail. Each
# mutant case first shows that the copy really changed.
#
#   S1  each SKILL.md is at most 6,144 bytes
#   S2  the descriptions route: the words are in the part that a harness shows
#   S3  the trigger lists of /do and /hunt
#   S4  /shape never sets current_brief and never commits
#   S5  every orchestrator mark is a start
#   S6  the close order of /do
#   S7  the two log rows name no reviewer role
#   S8  the two log rows carry the text that the weekly audit searches for
#   S9  no harness-specific text in the two files that are not a SKILL.md
#   S10 every core path that the new files name exists
#   S11 the snapshot recipe of the policy gives the fix and nothing else
#   S12 /shape keeps the rules that a shorter text loses: one question at a
#       time, a release on every way out, the ledger's columns, the whole brief
#       text at approval, and the plan's copy for /hunt
#
#   S13 /do keeps the rules that a cut or resumed run needs: the session file,
#       the phase before a fix, the final text of the brief, a title that the
#       shell cannot run, and a reviewer that does not see the log
#   S14 the hard rules: no lighter tag and no known rest for a mechanism, in
#       the policy and twice in /hunt; and /do's never-rules on the close
#
# Needles are literals (grep -F) unless stated. Every `[[ ]]` carries
# `|| return 1` (TD-341). Run with `bats`, never `bash`.

load test_helper

DO="$IGRIS_ROOT/core/skills/do/SKILL.md"
DO_REVIEW="$IGRIS_ROOT/core/skills/do/review-and-land.md"
SHAPE="$IGRIS_ROOT/core/skills/shape/SKILL.md"
HUNT="$IGRIS_ROOT/core/skills/hunt/SKILL.md"
POLICY="$IGRIS_ROOT/core/docs/verdict-policy.md"
AUDIT="$IGRIS_ROOT/brain-mcp-server/scripts/td499_weekly_audit.ts"
ROLES="$IGRIS_ROOT/core/scripts/brief_agent_log_roles.sh"
LEAK="$IGRIS_ROOT/scripts/validate_skill_os_harness_leak.py"
MAX_BYTES=6144
SHOWN=90

setup() {
  export HOME="$TEST_TEMP_DIR/home"
  mkdir -p "$HOME"
  M="$TEST_TEMP_DIR/mutant.md"
}

# changed <original> <copy> — the mutation landed.
changed() {
  [ -s "$2" ] || { echo "the mutant is empty" >&2; return 1; }
  if cmp -s "$1" "$2"; then echo "the mutation did not land" >&2; return 1; fi
}

# red <reason> <check> <args...> — the check fails, and for the named reason.
red() {
  local why="$1"; shift
  run "$@"
  [ "$status" -ne 0 ] || { echo "the mutant passed: $*" >&2; return 1; }
  [[ "$output" == *"$why"* ]] || { echo "failed for another reason: $output" >&2; return 1; }
}

desc() { sed -n 's/^description: "\(.*\)"$/\1/p' "$1" | head -1; }

# triggers <file> — the list under `triggers:`, joined with `|`.
triggers() {
  awk '/^triggers:/ { on = 1; next } on && /^  - / { gsub(/^  - "|"$/, ""); printf "%s%s", sep, $0; sep = "|"; next } on { exit }' "$1"
}

check_size() {
  local n
  n="$(wc -c < "$1" | tr -d ' ')"
  [ "$n" -gt 0 ] && [ "$n" -le "$MAX_BYTES" ] || { echo "$1 has $n bytes" >&2; return 1; }
}

# check_desc <do> <hunt> <shape>
check_desc() {
  local d h s
  d="$(desc "$1")"; h="$(desc "$2")"; s="$(desc "$3")"
  [[ "${d:0:$SHOWN}" == *"Only when asked for by name"* ]] || { echo "do: $d" >&2; return 1; }
  [[ "${h:0:$SHOWN}" == *"Implement, fix or build"* ]] || { echo "hunt: $h" >&2; return 1; }
  [[ "${h:0:$SHOWN}" == *"start working on"* ]] || { echo "hunt: $h" >&2; return 1; }
  [[ "${s:0:$SHOWN}" == *"shape or plan a brief"* ]] || { echo "shape: $s" >&2; return 1; }
  ! grep -Eiq 'implement|fix|build|start working' <<<"$d" || { echo "do takes /hunt's words: $d" >&2; return 1; }
}

# check_triggers <do> <hunt>
check_triggers() {
  [ "$(triggers "$1")" = "/do" ] || { triggers "$1" >&2; return 1; }
  [ "$(triggers "$2")" = "HUNT|full hunt|implement|implement brief|fix brief|build brief|start working on|ENGAGE" ] || { triggers "$2" >&2; return 1; }
}

# check_no_state <shape> — only the sentence that forbids it may name the flag.
check_no_state() {
  local hits
  hits="$(grep -nF -e '--current-brief' -e 'igris_instance_state' "$1")"
  [ "$(grep -c . <<<"$hits")" -eq 1 ] || { echo "$hits" >&2; return 1; }
  grep -Fq 'Never run `igris instance state` with `--current-brief`' <<<"$hits" || { echo "$hits" >&2; return 1; }
  ! grep -Fq 'scoped_commit' "$1" || { echo "it names scoped_commit" >&2; return 1; }
}

# check_marks <do> <review>
check_marks() {
  local line n=0
  while IFS= read -r line; do
    n=$((n + 1))
    [[ "$line" == *'event_type: start'* ]] || { echo "not a start: $line" >&2; return 1; }
  done < <(cat "$1" "$2" | grep -F 'agent: orchestrator')
  [ "$n" -ge 1 ] || { echo "no mark found" >&2; return 1; }
}

# check_close_order <do> — the first line of each step in the close section.
check_close_order() {
  local sec needle n last=0
  sec="$(awk '/^## 6\. Close/ { on = 1 } on && /^## / && !/^## 6\./ { exit } on { print }' "$1")"
  for needle in 'scoped_commit.sh' 'land_commit.sh' 'Mark COMPLETE' 'status: Done' 'igris_brief_release'; do
    n="$(grep -nF -- "$needle" <<<"$sec" | head -1 | cut -d: -f1)"
    [ -n "$n" ] || { echo "missing in the close: $needle" >&2; return 1; }
    [ "$n" -gt "$last" ] || { echo "out of order: $needle" >&2; return 1; }
    last="$n"
  done
}

# log_rows <review> — the two rows as written, without their backticks.
log_rows() { sed -n 's/^`\(| {time} |.*|\)`$/\1/p' "$1"; }

check_rows_no_role() {
  local rows
  rows="$(log_rows "$1")"
  [ "$(grep -c . <<<"$rows")" -eq 2 ] || { echo "expected 2 rows: $rows" >&2; return 1; }
  run bash "$ROLES" --roles - <<<"$(printf '## Agent Log\n\n| Time | Agent | Event |\n|---|---|---|\n%s\n' "$rows")"
  [ "$status" -eq 0 ] && [ -z "$output" ] || { echo "roles: $output" >&2; return 1; }
}

# audit_text <CONST> — the literal that the audit script searches for.
audit_text() { sed -n "s/^const $1 = \"'\(.*\)'\";\$/\1/p" "$AUDIT"; }

check_rows_audit() {
  local rows solo none
  none="$(audit_text NO_REVIEW_RECORD)"; solo="$(audit_text SOLO_RECORD)"
  [ -n "$none" ] && [ -n "$solo" ] || { echo "the audit's texts were not found" >&2; return 1; }
  rows="$(log_rows "$1" | tr '[:upper:]' '[:lower:]')"
  [ "$(grep -cF -- "$solo" <<<"$rows")" -eq 1 ] || { echo "solo: $rows" >&2; return 1; }
  [ "$(grep -cF -- "$none" <<<"$rows")" -eq 1 ] || { echo "no-review: $rows" >&2; return 1; }
}

# check_leak <file> <file> — the count matters: a glob that matches nothing
# passes the validator without reading the file.
check_leak() {
  run env LEAK_SCAN_GLOB="$1:$2" python3 "$LEAK"
  [ "$status" -eq 0 ] || { echo "$output" >&2; return 1; }
  [[ "$output" == *"scanned 2 skill/OS files"* ]] || { echo "$output" >&2; return 1; }
}

# check_paths <file>... — `{S}` is the short form that /do defines.
check_paths() {
  local p n=0
  while IFS= read -r p; do
    n=$((n + 1))
    [ -e "$IGRIS_ROOT/core/${p#*/.igris/core/}" ] || { echo "no such file: $p" >&2; return 1; }
  done < <(cat "$@" | sed 's#{S}/#~/.igris/core/scripts/#g' | grep -oE '~/\.igris/core/[A-Za-z0-9_./-]*[A-Za-z0-9_-]' | sort -u)
  [ "$n" -ge 6 ] || { echo "only $n paths found" >&2; return 1; }
}

# recipe <policy> — the one bash block of the policy.
recipe() { awk '/^```bash/ { on = 1; next } on && /^```/ { exit } on { print }' "$1"; }

# check_recipe <policy> — runs the recipe in a scratch repository.
check_recipe() {
  local r="$TEST_TEMP_DIR/repo-$RANDOM" snap="$TEST_TEMP_DIR/snap.sh" a b idx
  recipe "$1" > "$snap"
  [ "$(grep -cF '<path>...' "$snap")" -eq 1 ] || { echo "no <path>... in the recipe" >&2; return 1; }
  sed 's/<path>\.\.\./"$@"/' "$snap" > "$snap.run"
  git init -q -b main "$r" && cd "$r" || return 1
  git config user.email t@t; git config user.name t; git config commit.gpgsign false
  printf 'one\n' > edited; printf 'gone\n' > deleted; printf 'same\n' > other
  git add -A && git commit -qm base
  printf 'one\nbuild\n' > edited; printf 'new\n' > 'new file'
  printf 'unrelated\n' > other
  idx="$(git ls-files -s | git hash-object --stdin)"
  a="$(bash "$snap.run" edited 'new file')" || return 1
  printf 'one\nbuild\nfix\n' > edited; printf 'new\nfix\n' > 'new file'; rm deleted
  b="$(bash "$snap.run" edited 'new file' deleted)" || return 1
  [[ "$a" =~ ^[0-9a-f]{40}$ ]] && [[ "$b" =~ ^[0-9a-f]{40}$ ]] || { echo "no tree id: '$a' '$b'" >&2; return 1; }
  [ "$(git diff --name-status "$a" "$b" | tr '\t\n' ' ;')" = 'D deleted;M edited;M new file;' ] \
    || { git diff --name-status "$a" "$b" >&2; return 1; }
  [ "$(git diff "$a" "$b" | grep -cE '^[+-](fix|build|unrelated|new)$')" -eq 2 ] || { git diff "$a" "$b" >&2; return 1; }
  [ "$(git ls-files -s | git hash-object --stdin)" = "$idx" ] || { echo "the index changed" >&2; return 1; }
}

# check_shape_keeps <shape>
check_shape_keeps() {
  local needle
  for needle in \
    'Put one question per message' \
    'Whenever you stop before step 7' \
    '| # | Date | Checkpoint | Question | Options (rec.) | Decision | By | Reason |' \
    'send the whole brief text' \
    '`**Status:** Ready`' \
    'copy the plan to `{ID}-shape.md`'; do
    grep -Fq -- "$needle" "$1" || { echo "missing: $needle" >&2; return 1; }
  done
}

# check_do_keeps <do> <review>
check_do_keeps() {
  local needle
  for needle in '`**Active Brief:** {ID}`' 'Active Brief `None`' '(Status Done, Phase COMPLETE)'; do
    grep -Fq -- "$needle" "$1" || { echo "missing in do: $needle" >&2; return 1; }
  done
  for needle in '--context "{safe title}"' 'Enter BUILDING before you change a file' \
    'Brief, without its Agent Log and Workflow State' 'Enter BLOCKED'; do
    grep -Fq -- "$needle" "$2" || { echo "missing in review: $needle" >&2; return 1; }
  done
}

# check_hard_rules <policy> <do> <hunt>
check_hard_rules() {
  local needle
  for needle in 'You never change a tag to a lighter one and never drop a finding.' \
    '`mechanism` and `behavior-claim` findings are never accepted as a known rest or moved to a later brief.'; do
    grep -Fq -- "$needle" "$1" || { echo "missing in policy: $needle" >&2; return 1; }
  done
  for needle in 'Never send a stop.' '(never `git stash`)' 'Never stage by hand.' 'Exit 0 only; else review file, part 5.' \
    'Never write the brief again.' 'needs a yes.'; do
    grep -Fq -- "$needle" "$2" || { echo "missing in do: $needle" >&2; return 1; }
  done
  [ "$(grep -cF 'change a tag to a lighter one.' "$3")" -eq 2 ] || { echo "hunt: the no-lighter-tag rule is not in both fix loops" >&2; return 1; }
}

# ---------------------------------------------------------------------------

@test "(S1) each SKILL.md is at most 6,144 bytes; a padded copy fails" {
  check_size "$DO"
  check_size "$SHAPE"
  { cat "$DO"; printf '%*s' "$MAX_BYTES" ''; } > "$M"
  changed "$DO" "$M"
  red 'bytes' check_size "$M"
}

@test "(S2) a bare \"implement X\" is /hunt's in the first 90 characters (TD-537); the texts of the D1 trial fail" {
  check_desc "$DO" "$HUNT" "$SHAPE"
  sed 's/^description: .*/description: "Full hunt: plan, build, test, review for L\/XL, release, schema or security briefs. Usage: \/hunt BR-008"/' "$HUNT" > "$M"
  changed "$HUNT" "$M"
  red 'hunt: Full hunt' check_desc "$DO" "$M" "$SHAPE"
  sed 's/^description: "/&Build one brief, have it reviewed by a fresh reviewer on another model, then merge it locally. /' "$DO" > "$M"
  changed "$DO" "$M"
  red 'do: Build one brief' check_desc "$M" "$HUNT" "$SHAPE"
  local word
  for word in Implement Fix Build 'Start working on'; do
    sed "s/^description: \"[^\"]*/& $word a brief./" "$DO" > "$M"
    changed "$DO" "$M"
    red "do takes /hunt's words" check_desc "$M" "$HUNT" "$SHAPE"
  done
}

@test "(S3) the trigger lists (TD-537); the lists of the D1 trial fail" {
  check_triggers "$DO" "$HUNT"
  grep -vE '^  - "(implement|implement brief|fix brief|build brief|start working on)"$' "$HUNT" > "$M"
  changed "$HUNT" "$M"
  red 'HUNT|full hunt|ENGAGE' check_triggers "$DO" "$M"
  awk '{ print } /^triggers:$/ { print "  - \"implement\"" }' "$DO" > "$M"
  changed "$DO" "$M"
  red 'implement|/do' check_triggers "$M" "$HUNT"
}

# check_next <shape> <register> — both name /hunt as the next command.
check_next() {
  grep -Fxq -- '- **Route:** `/hunt`. `/do` only when the operator asks for it, and never for L and XL, a release, a schema change, or security work' "$1" || { grep -F '**Route:**' "$1" >&2; return 1; }
  grep -Fq 'To implement: /hunt {PREFIX}-{XXX}' "$2" || { grep -F 'To implement:' "$2" >&2; return 1; }
}

@test "(S3b) /shape and /register send the operator to /hunt (TD-537); the texts of the D1 trial fail" {
  local register="$IGRIS_ROOT/core/skills/register/SKILL.md"
  check_next "$SHAPE" "$register"
  sed 's/^- \*\*Route:\*\* .*/- **Route:** `\/do` for XS, S and M./' "$SHAPE" > "$M"
  changed "$SHAPE" "$M"
  red '`/do` for XS' check_next "$M" "$register"
  sed 's/, and never for L and XL, .*//' "$SHAPE" > "$M"
  changed "$SHAPE" "$M"
  red 'only when the operator asks for it' check_next "$M" "$register"
  sed 's/^To implement: .*/To implement: \/do {PREFIX}-{XXX}/' "$register" > "$M"
  changed "$register" "$M"
  red 'To implement: /do' check_next "$SHAPE" "$M"
}

@test "(S4) /shape never sets current_brief and never commits; a planted command fails" {
  check_no_state "$SHAPE"
  { cat "$SHAPE"; echo '`igris instance state --project {project} --instance-id {instance_id} --current-brief {ID}`'; } > "$M"
  changed "$SHAPE" "$M"
  red '--current-brief {ID}' check_no_state "$M"
  { cat "$SHAPE"; echo '`bash {S}/scoped_commit.sh -F <file> -- <path>`'; } > "$M"
  red 'it names scoped_commit' check_no_state "$M"
}

@test "(S5) every orchestrator mark is a start; a planted stop fails" {
  check_marks "$DO" "$DO_REVIEW"
  { cat "$DO"; echo 'Call `igris_agent_event` with `agent: orchestrator`, `event_type: stop`.'; } > "$M"
  changed "$DO" "$M"
  red 'not a start' check_marks "$M" "$DO_REVIEW"
}

@test "(S6) the close order; Done before the merge fails" {
  check_close_order "$DO"
  awk '/^2\. `bash \{S\}\/land_commit\.sh/ { held = $0; next } { print } /`status: Done`/ && held { print held; held = "" }' "$DO" > "$M"
  changed "$DO" "$M"
  [ "$(grep -c '^2\. `bash {S}/land_commit.sh' "$M")" -eq 1 ] || return 1
  red 'out of order: Mark COMPLETE' check_close_order "$M"
}

@test "(S7) the two log rows name no reviewer role; warden in the Agent cell fails" {
  check_rows_no_role "$DO_REVIEW"
  sed 's/^`| {time} | operator | independence: none/`| {time} | warden | independence: none/' "$DO_REVIEW" > "$M"
  changed "$DO_REVIEW" "$M"
  red 'roles: warden' check_rows_no_role "$M"
}

@test "(S8) the weekly audit finds both log rows; a changed word fails" {
  check_rows_audit "$DO_REVIEW"
  sed 's/independence: none (operator accepted)/independence: none (accepted by the operator)/' "$DO_REVIEW" > "$M"
  changed "$DO_REVIEW" "$M"
  red 'no-review:' check_rows_audit "$M"
}

@test "(S9) no harness-specific text in the two other files; a planted path fails" {
  check_leak "$DO_REVIEW" "$POLICY"
  { cat "$DO_REVIEW"; echo 'Write the model into ~/.codex/config.toml.'; } > "$M"
  changed "$DO_REVIEW" "$M"
  red 'Harness leak detected' check_leak "$M" "$POLICY"
  red 'scanned 1 skill/OS files' check_leak "$TEST_TEMP_DIR/not-there.md" "$POLICY"
}

@test "(S10) every core path in the new files exists; a wrong name fails" {
  check_paths "$DO" "$DO_REVIEW" "$SHAPE" "$POLICY"
  sed 's#{S}/land_commit.sh#{S}/land_commits.sh#' "$DO" > "$M"
  changed "$DO" "$M"
  red 'no such file: ~/.igris/core/scripts/land_commits.sh' check_paths "$M" "$DO_REVIEW" "$SHAPE" "$POLICY"
  sed 's#core/docs/verdict-policy.md#core/docs/verdicts-policy.md#' "$DO" > "$M"
  changed "$DO" "$M"
  red 'no such file: ~/.igris/core/docs/verdicts-policy.md' check_paths "$M" "$DO_REVIEW" "$SHAPE" "$POLICY"
}

@test "(S11) the snapshot recipe gives only the fix; without --remove it fails" {
  check_recipe "$POLICY"
  sed 's/ --remove//' "$POLICY" > "$M"
  changed "$POLICY" "$M"
  red 'deleted' check_recipe "$M"
  sed 's/^GIT_INDEX_FILE="$i" //; s/&& *GIT_INDEX_FILE="$i" //' "$POLICY" > "$M"
  changed "$POLICY" "$M"
  red 'the index changed' check_recipe "$M"
}

@test "(S12) /shape keeps the rules that a shorter text loses; without one it fails" {
  check_shape_keeps "$SHAPE"
  sed 's/send the whole brief text/send the criteria/' "$SHAPE" > "$M"
  changed "$SHAPE" "$M"
  red 'missing: send the whole brief text' check_shape_keeps "$M"
}

@test "(S13) /do keeps the rules that a cut or resumed run needs; without one it fails" {
  check_do_keeps "$DO" "$DO_REVIEW"
  sed 's/(Status Done, Phase COMPLETE)//' "$DO" > "$M"
  changed "$DO" "$M"
  red 'missing in do: (Status Done' check_do_keeps "$M" "$DO_REVIEW"
  sed 's/--context "{safe title}"/--context "{title}"/' "$DO_REVIEW" > "$M"
  changed "$DO_REVIEW" "$M"
  red 'missing in review: --context' check_do_keeps "$DO" "$M"
}

@test "(S14) the hard rules of the policy, /do and /hunt; without one it fails" {
  check_hard_rules "$POLICY" "$DO" "$HUNT"
  sed 's/ You never change a tag to a lighter one and never drop a finding\.//' "$POLICY" > "$M"
  changed "$POLICY" "$M"
  red 'missing in policy: You never change' check_hard_rules "$M" "$DO" "$HUNT"
  sed 's/Exit 0 only; else/Exit 0 or 4; else/' "$DO" > "$M"
  changed "$DO" "$M"
  red 'missing in do: Exit 0 only' check_hard_rules "$POLICY" "$M" "$HUNT"
  sed 's/ Never stage by hand\.//' "$DO" > "$M"
  changed "$DO" "$M"
  red 'missing in do: Never stage by hand' check_hard_rules "$POLICY" "$M" "$HUNT"
  awk '!done && /Never change a tag to a lighter one\./ { sub(/ Never change a tag to a lighter one\./, ""); done = 1 } { print }' "$HUNT" > "$M"
  changed "$HUNT" "$M"
  red 'hunt: the no-lighter-tag rule' check_hard_rules "$POLICY" "$DO" "$M"
}
