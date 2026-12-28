#!/bin/bash
set -u

# validate_error_fingerprint_loop.sh
#
# TD-240 regression net: the "never debug twice" claim depends on /hunt looking
# up known errors before it diagnoses, and storing only verified recoveries.
# Since TD-502 these rules live in /hunt alone: a harness may have no mender
# agent, and then the session diagnoses by them itself.
#
# Usage:
#   scripts/validate_error_fingerprint_loop.sh [path]
#   path defaults to core/skills/hunt/SKILL.md. The bats twin points it at
#   mutated copies.
#
# Exit: 0 pass, 1 a rule is missing, 2 unreadable path.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HUNT="${1:-$REPO_ROOT/core/skills/hunt/SKILL.md}"

if [ ! -r "$HUNT" ]; then
  echo "error: cannot read $HUNT" >&2
  exit 2
fi

failed=0

# step <number> — one numbered step of /hunt's TESTING phase. The rules of the
# diagnosis are matched in their own step, so the same words elsewhere in the
# skill cannot stand in for them.
step() {
  awk -v n="$1" '
    /^### Phase / { on = 0; phase = index($0, "### Phase 4: TESTING") == 1 }
    phase && /^[0-9]+(\.[0-9]+)?\. / { on = index($0, n ". ") == 1 }
    on { print }
  ' "$HUNT"
}

require() {
  local file="$1"
  local pattern="$2"
  local description="$3"
  local number="${4:-}" # optional: look only in this TESTING step
  local normalized

  if [ -n "$number" ]; then normalized="$(step "$number")"; else normalized="$(cat "$file")"; fi
  normalized="$(printf '%s\n' "$normalized" | tr -s '[:space:]' ' ')"

  if ! printf '%s\n' "$normalized" | grep -Eq -- "$pattern"; then
    echo "[error-loop] MISSING: $description"
    echo "[error-loop]   file: ${file#$REPO_ROOT/}"
    echo "[error-loop]   pattern: $pattern"
    failed=1
  fi
}

require "$HUNT" 'mcp__igris-brain__igris_error_lookup' \
  "/hunt must allow the error lookup/store tool"
require "$HUNT" 'If this PASS follows a retry that had an Error Memory Handoff' \
  "/hunt must store a verified recovery after a passing retry"
require "$HUNT" 'This storage step is orchestrator-owned because only the orchestrator sees the post-fix sentinel PASS' \
  "/hunt must own storage only after sentinel PASS"
require "$HUNT" 'If your harness lists a mender agent, delegate to it' \
  "/hunt must delegate the diagnosis when the harness has a mender agent"
require "$HUNT" 'Otherwise follow them yourself' \
  "/hunt must diagnose by the same rules when the harness has no mender agent"
require "$HUNT" 'first diagnostic action MUST be `igris_error_lookup`' \
  "/hunt must make the lookup the first diagnostic action"
require "$HUNT" 'Do not parse, grep, hypothesize or inspect files until that lookup completes' \
  "/hunt must not diagnose before the lookup completes"
require "$HUNT" 'Do not store a solution for a hypothesis' \
  "/hunt must not store unverified hypotheses"
# The three lookup results and the file:line are part of the fields: the fix gets
# only this block.
require "$HUNT" 'Error Memory Handoff` block(:| (with|holding|containing):?) [^.]*`Lookup Source` \([^).]*brain match[^).]*no match[^).]*unavailable[^).]*\)[^.]*`Canonical Error Message`[^.]*`Root Cause`[^.]*`Proposed Solution` \(?(with|at|including) (its |the |a )?file:line' \
  "/hunt must require the full handoff fields"

# The patterns below hold the words that carry the rule, with the usual
# synonyms, so a reworded sentence passes and a reversed one does not.
require "$HUNT" 'call `igris_error_lookup` with[^.]*`message=\{[^}]*Canonical Error Message\}`[^.]*`solution=\{verified' \
  "/hunt must store the verified solution under the canonical message" 6
require "$HUNT" 'Without a `mechanism` finding, (skip|leave out) the diagnosis' \
  "/hunt must skip the diagnosis only without a mechanism finding" 7
require "$HUNT" '[:.] ([Ww]rite|[Ee]mit|[Rr]ecord) the start/stop pair (also|even) when you diagnose yourself' \
  "/hunt must write the event pair also for its own diagnosis" 7
require "$HUNT" 'Diagnose before (any|the|a|you) fix' \
  "/hunt must diagnose before it fixes" 7
require "$HUNT" 'with the sentinel [^.]* verbatim and (with )?these rules' \
  "/hunt must give the mender agent the failure output and the rules" 7
require "$HUNT" 'canonical error message: the shortest stable (text|message)' \
  "/hunt must define the canonical error message" 7
require "$HUNT" '(Keep|Include) [^.;]*exception names[^.;]*failed assertions[^.;]*command[^.;]*tool names' \
  "/hunt must say what the canonical error message keeps" 7
require "$HUNT" '([Dd]rop|[Ll]eave out|[Ww]ithout) [^.;]*paths[^.;]*line numbers[^.;]*timestamps' \
  "/hunt must say what the canonical error message drops" 7
require "$HUNT" 'If (it|the lookup) is unavailable,[^.]* (go on|continue|carry on)' \
  "/hunt must go on when the lookup is unavailable" 7
require "$HUNT" 'stored solution with a fingerprint match (is the first candidate|comes first|is tried first)' \
  "/hunt must try a stored solution with a fingerprint match first" 7
require "$HUNT" 'Without (one|a match|such a match), (find|identify|determine|look for) the (root|underlying) cause' \
  "/hunt must find the root cause when no stored solution matches" 7
# The sentence must end after the ban, so that an exception turns it red.
require "$HUNT" '((Change|Edit|Modify) no files?|(Do not|Never) (change|edit|modify) (a|any) files?)( yet| here| during the diagnosis| in this step)?[.]' \
  "/hunt must not change files during the diagnosis" 7
require "$HUNT" '(Copy|Write|Put) (it|the block) into the Agent Log' \
  "/hunt must keep the handoff in the Agent Log" 7
require "$HUNT" 'Return to BUILDING[^.]*every other finding[^.]*, and the handoff' \
  "/hunt must give the handoff to the fix" 7

if [ "$failed" -eq 0 ]; then
  echo "[error-loop] PASS"
fi

exit "$failed"
