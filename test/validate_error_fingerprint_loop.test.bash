#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# validate_error_fingerprint_loop.test.bash — TD-240, TD-502. Tests for
# scripts/validate_error_fingerprint_loop.sh over the diagnosis rules in /hunt.
#
# Why these rules need a guard: until TD-502 the mender agent carried them. Now
# /hunt is their only home, so an edit there can drop a rule for every harness.
#
# Every RED case mutates a scratch copy of the real skill and first asserts that
# the mutation landed. Run with `bats`, never `bash`.

load test_helper

GUARD="$IGRIS_ROOT/scripts/validate_error_fingerprint_loop.sh"
SKILL="$IGRIS_ROOT/core/skills/hunt/SKILL.md"

setup() {
  [ -f "$GUARD" ] || { echo "guard not found at $GUARD"; return 1; }
  COPY="$TEST_TEMP_DIR/SKILL.md"
}

# reds <perl substitution> <description printed by the guard> — mutate the skill
# as one string (its sentences wrap over lines), then expect exactly that rule.
reds() {
  perl -0pe "$1" "$SKILL" > "$COPY"
  ! cmp -s "$SKILL" "$COPY" || { echo "the mutation changed nothing: $1"; return 1; }
  run /bin/bash "$GUARD" "$COPY"
  [ "$status" -eq 1 ] || { echo "status $status: $output"; return 1; }
  [ "$(grep -c 'MISSING:' <<<"$output")" -eq 1 ] || { echo "$output"; return 1; }
  [[ "$output" == *"MISSING: $2"* ]] || { echo "$output"; return 1; }
}

@test "(G) the real hunt skill passes" {
  run /bin/bash "$GUARD"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
  [ "$output" = "[error-loop] PASS" ] || { echo "$output"; return 1; }
}

@test "(R1) the lookup is no longer the first action -> FAIL" {
  reds 's/first\s+diagnostic\s+action\s+MUST\s+be/last diagnostic action may be/' \
    "/hunt must make the lookup the first diagnostic action"
}

@test "(R2) no diagnosis without a mender agent -> FAIL" {
  reds 's/Otherwise\s+follow\s+them\s+yourself/Otherwise skip the diagnosis/' \
    "/hunt must diagnose by the same rules when the harness has no mender agent"
}

@test "(R3) no Error Memory Handoff at the end of the diagnosis -> FAIL" {
  reds 's/`Error\s+Memory\s+Handoff`\s+block/short summary/' \
    "/hunt must require the full handoff fields"
}

@test "(R4) the storage step after a PASS is gone -> FAIL" {
  reds 's/If\s+this\s+PASS\s+follows\s+a\s+retry\s+that\s+had\s+an\s+Error\s+Memory\s+Handoff/If you like/' \
    "/hunt must store a verified recovery after a passing retry"
}

@test "(R5) the ban on storing a hypothesis is gone -> FAIL" {
  reds 's/Do\s+not\s+store\s+a\s+solution\s+for\s+a\s+hypothesis/Store every solution/' \
    "/hunt must not store unverified hypotheses"
}

@test "(R6) other work is allowed before the lookup completes -> FAIL" {
  reds 's/Do\s+not\s+parse,\s+grep,\s+hypothesize\s+or\s+inspect\s+files\s+until\s+that\s+lookup\s+completes/Start with the files/' \
    "/hunt must not diagnose before the lookup completes"
}

@test "(R7) a listed mender agent is no longer used -> FAIL" {
  reds 's/If\s+your\s+harness\s+lists\s+a\s+mender\s+agent,\s+delegate\s+to\s+it/Never delegate the diagnosis/' \
    "/hunt must delegate the diagnosis when the harness has a mender agent"
}

@test "(R8) the skill may no longer call the lookup tool -> FAIL" {
  reds 's/mcp__igris-brain__igris_error_lookup/mcp__igris-brain__other/g' \
    "/hunt must allow the error lookup/store tool"
}

@test "(R9) storage no longer belongs to the orchestrator -> FAIL" {
  reds 's/This\s+storage\s+step\s+is\s+orchestrator-owned/Any agent may store/' \
    "/hunt must own storage only after sentinel PASS"
}

# Each row: a perl substitution, `~`, the rule that must be reported. The rows
# hold losses and reversals of the rules that /hunt took over from mender.
@test "(R10) a lost or reversed diagnosis rule -> FAIL naming exactly that rule" {
  local mutation rule n=0
  while IFS='~' read -r mutation rule; do
    [ -n "$mutation" ] || continue
    reds "$mutation" "/hunt must $rule" || { echo "row: $mutation"; return 1; }
    n=$((n + 1))
  done <<'ROWS'
s/,\s+and\s+`solution=[^`]*`//~store the verified solution under the canonical message
s/its Canonical Error Message\}/any text}/~store the verified solution under the canonical message
s/Without( a `mechanism`\s+finding, skip the diagnosis)/With$1/~skip the diagnosis only without a mechanism finding
s/: write the start\/stop pair also when you diagnose yourself//~write the event pair also for its own diagnosis
s/write( the start\/stop pair) also( when you diagnose yourself)/skip$1$2/~write the event pair also for its own diagnosis
s/Diagnose before any fix\.//~diagnose before it fixes
s/Diagnose before any fix/Fix first, diagnose if it fails/~diagnose before it fixes
s/ verbatim and these rules//~give the mender agent the failure output and the rules
s/the canonical error message: the shortest stable text that\s+names the failure/the error/~define the canonical error message
s/Keep exception names.*?tool names; drop/Drop/s~say what the canonical error message keeps
s/; drop paths, line numbers and timestamps//~say what the canonical error message drops
s/drop( paths, line numbers and timestamps)/with$1/~say what the canonical error message drops
s/If it is unavailable, go on\.//~go on when the lookup is unavailable
s/(If it is unavailable,) go on/$1 stop/~go on when the lookup is unavailable
s/A stored solution with a fingerprint match is the first candidate for the\s+fix\.//~try a stored solution with a fingerprint match first
s/A( stored solution with a fingerprint match is) the first candidate/A$1 only a hint/~try a stored solution with a fingerprint match first
s/ with a fingerprint match//~try a stored solution with a fingerprint match first
s/ Change no file\.//~not change files during the diagnosis
s/Change no file/Change the files you need/~not change files during the diagnosis
s/Change no file/Change no file except the failing source/~not change files during the diagnosis
s/Change no file\./Change no file; the failing source is the exception./~not change files during the diagnosis
s/find the root cause/guess a fix/~find the root cause when no stored solution matches
s/ Copy it into the Agent Log\.//~keep the handoff in the Agent Log
s/, and the handoff when there is one//~give the handoff to the fix
s/`Lookup Source` \(brain match, no\s+match or unavailable\), //~require the full handoff fields
s/`Canonical Error Message`, //~require the full handoff fields
s/ and\s+`Proposed Solution` \(with file:line\)//~require the full handoff fields
s/ \(with file:line\)//~require the full handoff fields
s/ \(brain match, no\s+match or unavailable\)//~require the full handoff fields
ROWS
  [ "$n" -eq 29 ] || { echo "$n rows ran"; return 1; }
}

@test "(R11) a rule that only stands outside its step -> FAIL" {
  reds 's/ Change no file\.//; s/\z/\nChange no file.\n/' "/hunt must not change files during the diagnosis"
}

@test "(C2) reworded rules still pass" {
  perl -0pe 's/Change no file/Do not edit any file/ or die; s/Diagnose before any fix/Diagnose before you fix/ or die;
    s/; drop paths/, but leave out temporary paths/ or die; s/is the first candidate for the\s+fix/comes first/ or die;
    s/Copy it into/Write it into/ or die; s/unavailable, go on/unavailable, note that and continue/ or die' "$SKILL" > "$COPY"
  [ "$(grep -c 'Do not edit any file' "$COPY")" -eq 1 ] || { echo "the rewording did not land"; return 1; }
  run /bin/bash "$GUARD" "$COPY"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
}

@test "(C3) other harmless wordings of the handoff, the root cause and the ban still pass" {
  perl -0pe 's/Handoff` block:/Handoff` block holding:/ or die; s/\(brain match, no\s+match or unavailable\)/(a brain match, no match, or unavailable)/ or die;
    s/\(with file:line\)/with its file:line/ or die; s/find the root cause/identify the underlying cause/ or die;
    s/Change no file\./Change no file during the diagnosis./ or die' "$SKILL" > "$COPY"
  [ "$(grep -c 'Change no file during the diagnosis' "$COPY")" -eq 1 ] || { echo "the rewording did not land"; return 1; }
  run /bin/bash "$GUARD" "$COPY"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
}

@test "(C) an unrelated edit and a re-wrapped rule still pass" {
  perl -0pe 's/Otherwise\s+follow\s+them\s+yourself/Otherwise\n     follow them\n     yourself/; s/\z/\nAn unrelated line.\n/' "$SKILL" > "$COPY"
  [ "$(tail -n 1 "$COPY")" = "An unrelated line." ] || return 1
  grep -qx '     yourself.*' "$COPY" || { echo "the re-wrap did not land"; return 1; }
  run /bin/bash "$GUARD" "$COPY"
  [ "$status" -eq 0 ] || { echo "$output"; return 1; }
}

@test "(E) unreadable path -> exit 2" {
  run /bin/bash "$GUARD" "$TEST_TEMP_DIR/does-not-exist.md"
  [ "$status" -eq 2 ] || { echo "status $status: $output"; return 1; }
}

@test "(T) the pre-commit trigger: the hunt skill, nothing else" {
  local hook="$IGRIS_ROOT/core/git-hooks/pre-commit" block="$TEST_TEMP_DIR/trigger.sh" f
  sed -n '/^if \[ -f "\$REPO_ROOT\/scripts\/validate_error_fingerprint_loop\.sh" \]; then$/,/^fi$/p' "$hook" > "$block"
  [ "$(grep -c 'needs_error_loop_check=1' "$block")" -eq 1 ] || { echo "trigger block not found"; return 1; }
  triggers() { REPO_ROOT="$IGRIS_ROOT" staged="$1" bash -c '. "$1"; [ "${needs_error_loop_check:-0}" = 1 ]' x "$block"; }
  triggers "README.md"$'\n'"core/skills/hunt/SKILL.md" || { echo "does not trigger on the hunt skill"; return 1; }
  for f in README.md core/agents/mender.md core/skills/hunt/workflow-template.md; do
    ! triggers "$f" || { echo "triggers: $f"; return 1; }
  done
}
