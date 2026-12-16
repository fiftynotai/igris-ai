#!/bin/bash
set -e

# Description: Brief-state reconciliation validator (TD-257). Read-only check
#   that flags contradictions between the canonical build-state source
#   (brief_status.status in the brain DB), the supporting phase field
#   (brief_status.phase), and physical ground truth (a closing commit in git
#   history). Surfaces the status<->phase<->git invariant violations C1/C2/C3.
#
#   Modeled on scripts/validate_brain_stewardship_enums.sh (header convention,
#   env overrides, exit-code contract) and on the phase-guard's brain-DB read
#   idiom in scripts/git-hooks/pre-commit (single-quote-escape interpolated
#   SQL, fail-open when sqlite3/DB absent).
#
#   The canonical source of truth is brief_status.status. Plan docs describe
#   INTENT, never build-state — this validator never reads plan docs.
#   See docs/architecture/brief-state-source-of-truth.md.
#
# The invariant (per TD-257 Goal #2):
#   status IN ('Done','Archived')  <=>  phase = 'COMPLETE'  <=>  a commit
#   closes the brief with a `closes #<ID>` footer.
#
# The git half is not decided here. core/scripts/brief_integration.sh in this
# same checkout gives every brief one class (its header defines them), and C2
# and C3 read that class. The runtime copy under ~/.igris is never used, so this
# file and the check it reads are always one version. When the check is missing
# or cannot run, only C1 is evaluated and the output says so.
#
# Contradiction classes flagged:
#   C1 Done-but-not-COMPLETE: status='Done' (or 'Archived') AND phase != 'COMPLETE'.
#   C2 Done-but-no-commit:    status='Done' (or 'Archived') AND class NONE: no
#                             commit closes the brief in this repository or in
#                             a declared sibling, no commit names it as the
#                             weak rule requires, and the brief does not say
#                             that it has no commit by design.
#   C3 committed-but-open:    this repository holds a closing commit, on any
#                             branch, AND status IN ('Ready','Draft') (the #811
#                             inverse — committed work the store still calls
#                             unbuilt). A commit that only names the brief, as
#                             in "tracked in TD-9", is never a C3.
# The other classes of terminal briefs are counted on one `Not contradictions`
# line, which never changes the exit code.
#
# In-flight briefs satisfy the invariant vacuously and are NOT flagged: a
# brief mid-hunt is correctly 'In Progress'/phase='BUILDING' with no commit
# yet. The invariant only fires for TERMINAL states.
#
# TD-333 — WHAT COUNTS AS A TERMINAL STATUS HERE:
#   The `case` below folds NOTATION (case, space, hyphen, underscore — the same
#   fold TD-340 applied in portable SQL at the five gate sites) and names the
#   two retained VOCABULARY synonyms `completed`/`complete`. Before TD-333 it
#   matched three bare literals, so 26 terminal rows spelled `Completed` /
#   `Complete` / `Done(Resolvedbydec8d1f)` fell to the default arm — commented
#   "other in-flight states", which was FALSE for every one of them — and were
#   exempt from this invariant for their entire lifetime.
#
#   EXPECT THE C1/C2 COUNTS TO RISE the first time this runs against a corpus
#   that still holds those spellings. That is the exemption closing, not a
#   regression: every contradiction it surfaces was already true. The rows are
#   then handed to a human, which is what TD-311 requires — this validator
#   never edits brief state, and neither did the TD-333 fold that made the
#   spellings uniform.
#
# Usage: scripts/validate_brief_state_reconciliation.sh
# Env overrides (test injection):
#   BRAIN_DB   override brain DB path (default: ~/.igris/memory/knowledge.db)
#   REPO_DIR   override the git repo whose history is read (default: the repo
#              containing this script). Its git config declares the sibling
#              repos, whose closing commits count too.
#   PROJECT    override the project slug to query (default: the project
#              REPO_DIR resolves to via _gate.sh, else its basename; TD-510)
# Exit codes:
#   0 - No contradictions among the classes evaluated, OR fail-open
#       (sqlite3/DB absent, no rows). A DB that is there but cannot be read is
#       also 0, with one line that says nothing was evaluated.
#   1 - One or more contradictions (C1/C2/C3) detected. The pre-commit hook
#       block decides WARN vs block — TD-257 ships it as WARN.

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# Env overrides for test injection. BRAIN_DB / REPO_DIR / PROJECT mirror the
# phase-guard's brain-DB read inputs so a bats fixture can point this at a
# throwaway DB + git repo.
BRAIN_DB="${BRAIN_DB:-$HOME/.igris/memory/knowledge.db}"
REPO_DIR="${REPO_DIR:-$REPO_ROOT}"
PROJECT="${PROJECT:-}"

# --- Canonical phase enum (the SHARED CONSTANT) ------------------------------
# This is the single definition of the valid brief phase set. TD-257 defines it
# here for READING (the reconciliation invariant); TD-238 will source it for
# WRITING (write-time phase validation at the igris_brief_sync boundary). The
# terminal phase is COMPLETE; the invariant pivots on it.
# Source of truth confirmed in core/skills/hunt/SKILL.md (state-machine table).
CANONICAL_PHASES=(INIT PLANNING APPROVAL BUILDING TESTING REVIEWING DOCUMENTING COMMITTING COMPLETE BLOCKED)
TERMINAL_PHASE="COMPLETE"
# (CANONICAL_PHASES is exported as documentation of the shared constant; it is
# referenced in the literal-pin test. Mark it used for shellcheck.)
export CANONICAL_PHASES TERMINAL_PHASE

# --- Fail-open: never break commits in projects that don't use the workflow --
# Matches the phase-guard posture exactly: missing sqlite3, missing DB, or no
# rows => exit 0 silently.
if ! command -v sqlite3 >/dev/null 2>&1; then
  exit 0
fi
if [ ! -f "$BRAIN_DB" ]; then
  exit 0
fi

# --- Resolve the project (TD-510) --------------------------------------------
# With PROJECT unset (the pre-commit hook passes none) the slug is the project
# REPO_DIR resolves to, through the one resolver (_gate.sh; MAINTAINING "project
# identity resolver"), so a worktree whose directory name is not the slug
# reconciles its project instead of a phantom one with no rows. _gate.sh is
# this checkout's own copy, else the runtime mirror; with neither, basename.
# The resolver reads the registry at $HOME/.igris/memory/knowledge.db, as every
# hook does; BRAIN_DB overrides only the brief rows. Runs after the fail-open
# exits, so a machine without the workflow spawns no git.
if [ -z "$PROJECT" ]; then
  # [[ TD-510 RESOLVE BEGIN ]]
  for _gate in "$REPO_ROOT/core/hooks/shared/_gate.sh" "$HOME/.igris/core/hooks/shared/_gate.sh"; do
    [ -f "$_gate" ] || continue
    # shellcheck source=/dev/null
    . "$_gate" >/dev/null 2>&1 || true
    if type igris_resolve_project >/dev/null 2>&1; then
      igris_resolve_project "$REPO_DIR"
      PROJECT="${_IGRIS_RES_SLUG:-}"
      break
    fi
  done
  # [[ TD-510 RESOLVE END ]]
  [ -n "$PROJECT" ] || PROJECT="$(basename "$REPO_DIR")"  # TD-359 last-resort: the resolver is unavailable
fi

# --- Query the canonical store -----------------------------------------------
# Pull every brief's id/status/phase for the project. $PROJECT is a slug
# (the resolved project or an env override) — single-quote-escaped (doubled) with
# an UNQUOTED assignment: under /bin/bash 3.2 the quoted form keeps its
# backslashes and the query fails OPEN (TD-453 idiom; BR-104 fixed this site).
PROJECT_SQL=${PROJECT//\'/\'\'}
if ! rows="$(sqlite3 -separator '|' "$BRAIN_DB" \
  "SELECT brief_id, status, COALESCE(phase, '') FROM brief_status
     WHERE project='$PROJECT_SQL'
     ORDER BY brief_id;" \
  2>&1)"; then
  echo "Brief-state reconciliation was NOT evaluated (project '$PROJECT'): cannot read $BRAIN_DB: $(printf '%s\n' "$rows" | tail -1)"
  exit 0
fi

# Fail-open on no rows (empty DB / unmigrated project / wrong project slug).
if [ -z "$rows" ]; then
  exit 0
fi

# --- Ask the check for each brief's class ------------------------------------
# Its stderr is merged in: a line without a tab that starts with the script's
# name is the reason for a failure, or a declared sibling it could not read.
# no_commit_ids and closed_ids hold one id per line; the loop below looks an id
# up in them without starting a process.
CHECK="$REPO_ROOT/core/scripts/brief_integration.sh"
git_unknown="" git_warnings="" no_commit_ids="" closed_ids="" other_classes=""
if [ ! -f "$CHECK" ]; then
  git_unknown="core/scripts/brief_integration.sh is missing from this checkout"
elif ! classes="$("${BASH:-bash}" "$CHECK" --repo "$REPO_DIR" --project "$PROJECT" --db "$BRAIN_DB" --tsv 2>&1)"; then
  git_unknown="$(printf '%s\n' "$classes" | awk '{ sub(/^brief_integration: /, ""); last = $0 } END { print last }')"
else
  git_warnings="$(printf '%s\n' "$classes" | awk '/^brief_integration: /')"
  no_commit_ids="$(printf '%s\n' "$classes" | awk -F'\t' '$1 == "NONE" { print $2 }')"
  closed_ids="$(printf '%s\n' "$classes" | awk -F'\t' \
    '$1 == "INTEGRATED" || $1 == "NOT_INTEGRATED" || $1 == "UNCHECKED" { print $2 }')"
  other_classes="$(printf '%s\n' "$classes" | awk -F'\t' '
    $3 == "done" || $3 == "archived" || $3 == "completed" || $3 == "complete" {
      n[$1]++; if ($1 == "WEAK" && $8 == "off the branch") off++
    }
    END { printf "not integrated %d, unchecked %d, no commit by design %d, sibling %d, weak %d (%d off the branch)",
            n["NOT_INTEGRATED"], n["UNCHECKED"], n["NO_COMMIT"], n["SIBLING"], n["WEAK"], off }')"
fi

# listed <id> <ids> — 0 when <id> is one of the lines of <ids>.
listed() {
  case $'\n'"$2"$'\n' in *$'\n'"$1"$'\n'*) return 0 ;; esac
  return 1
}

# --- Evaluate the invariant per row ------------------------------------------
contradictions=0
report=""

while IFS='|' read -r brief_id status phase; do
  [ -n "$brief_id" ] || continue

  # Only evaluate well-formed brief ids ([A-Z]+-[0-9]+[a-z]?); skip anything
  # else, since no closing footer can name it. Defense-in-depth.
  # The optional letter is TD-468: a lettered sub-brief (FR-212a) is a brief,
  # and the digits-only shape had EXEMPTED every one of them from C1/C2/C3.
  if ! [[ "$brief_id" =~ ^[A-Z]+-[0-9]+[a-z]?$ ]]; then
    continue
  fi

  # --- TD-333: fold NOTATION before matching -------------------------------
  # Byte-identical in effect to TD-340's portable SQL fold at the five gate
  # sites: replace(replace(replace(lower(status),' ',''),'-',''),'_','').
  # bash 3.2 has no ${var,,}, so `tr` does the case half.
  #
  # WHY THIS ARM EXISTS AT ALL. Before TD-333 the `case` matched three literal
  # spellings and everything else fell to a SILENT no-op arm commented "other
  # in-flight states". `Completed` and `Complete` are not in-flight — they are
  # TERMINAL, and they had therefore been EXEMPT from the
  # Done<->COMPLETE<->commit invariant for their entire lifetime. That is 25
  # rows the canonical build-state validator never once evaluated. Widening the
  # arm does not create contradictions; it stops a spelling from hiding them.
  #
  # `Done(Resolvedbydec8d1f)` is a 26th terminal row that this widening does
  # NOT recover: the notation fold yields `done(resolvedbydec8d1f)`, which
  # still falls to `*)`. That is deliberate — see the `*)` arm below, which
  # names it as vacuous BY DESIGN because a welded commit sha is an operator
  # note in the wrong field, not a spelling. Do not "fix" it with a prefix
  # match; v25 has a test asserting that row survives byte-identical.
  status_folded="$(printf '%s' "$status" | tr '[:upper:]' '[:lower:]')"
  status_folded="${status_folded// /}"
  status_folded="${status_folded//-/}"
  status_folded="${status_folded//_/}"

  case "$status_folded" in
    done|archived|completed|complete)
      # RETAINED SYNONYMS, deliberately (TD-289's rule, applied to `status`).
      # After schema v25 `completed`/`complete` match ZERO rows in the local
      # brain — the fold emptied them. They stay as DEFENSE IN DEPTH, because a
      # fold only folds what the fold table DECLARES and the column is still
      # reachable by paths outside it: `igris import` (FR-230) is a deliberate
      # NON-consumer of the sync-ingress fold, an older direct writer can still
      # write any string, and the write boundary never hard-rejects. Deleting
      # these two entries would silently re-open the exemption above.
      # DO NOT "CLEAN UP" THIS LIST.

      # C1 Done-but-not-COMPLETE: terminal status, non-terminal phase.
      if [ "$phase" != "$TERMINAL_PHASE" ]; then
        report+="  CONTRADICTION C1 (Done-but-not-COMPLETE): $brief_id status='$status' phase='${phase:-<none>}' — expected phase='$TERMINAL_PHASE'"$'\n'
        contradictions=$((contradictions + 1))
      fi
      # C2 Done-but-no-commit: terminal status, class NONE.
      if listed "$brief_id" "$no_commit_ids"; then
        report+="  CONTRADICTION C2 (Done-but-no-commit): $brief_id status='$status' — no commit closes the brief, and it does not say that this is by design"$'\n'
        contradictions=$((contradictions + 1))
      fi
      ;;
    ready|draft)
      # NOT WIDENED — and that is a decision. Only the NOTATION of `Ready` and
      # `Draft` is folded here; no third state was added. Adding one (say
      # `Deferred`) would change what C3 MEANS, which is a lifecycle question
      # and not a normalisation one. C3's count must be identical before and
      # after the v25 fold — it is the cheapest tripwire TD-333 has.

      # C3 committed-but-open: a commit here closes it, store still calls it open.
      if listed "$brief_id" "$closed_ids"; then
        report+="  CONTRADICTION C3 (committed-but-open): $brief_id status='$status' — a closing commit exists but the canonical status is not terminal (#811 inverse)"$'\n'
        contradictions=$((contradictions + 1))
      fi
      ;;
    *)
      # GENUINELY in-flight or genuinely undecided — the invariant is vacuous
      # and the row is not flagged. Since TD-333 this arm holds ONLY:
      #   - `In Progress` / `InProgress` / `Blocked` — in flight;
      #   - `Cancelled` / `Superseded` / `Deferred` — the three MISSING STATES
      #     (scripts/validate_brief_status_vocabulary.sh reports them by name;
      #     whether they are terminal for C1/C2 is the follow-up brief's
      #     question, not this validator's to assume);
      #   - a value carrying an operator PAYLOAD (a commit sha, a split
      #     lineage). Those are named by the vocabulary validator too.
      # It no longer holds a terminal status wearing a different spelling.
      :
      ;;
  esac
done <<< "$rows"

[ -z "$git_warnings" ] || printf '%s\n' "$git_warnings"

if [ "$contradictions" -gt 0 ]; then
  echo "Brief-state reconciliation: $contradictions contradiction(s) found (project '$PROJECT')"
  printf '%s' "$report"
  if [ -n "$git_unknown" ]; then
    echo "  C2 and C3 were NOT evaluated: $git_unknown"
  else
    echo "  Not contradictions (terminal briefs): $other_classes"
  fi
  echo ""
  echo "The canonical build-state source is brief_status.status. Resolve each row:"
  echo "  C1 -> sync the terminal phase: igris_brief_sync with phase='$TERMINAL_PHASE'"
  echo "  C2 -> the brief is not actually done (re-open it), its commit has no closes #<ID> footer, or that commit"
  echo "        is in a repository not declared here (git config --add igris.siblingRepo <absolute path>)."
  echo "        If the work of this brief makes no commit in any repository, put this line at the start of a"
  echo "        line in the brief: **Commit:** none — <reason>"
  echo "  C3 -> the work is committed; advance the canonical status to a terminal state"
  echo "See docs/architecture/brief-state-source-of-truth.md for the invariant."
  exit 1
fi

if [ -n "$git_unknown" ]; then
  echo "OK: brief-state reconciliation clean (project '$PROJECT') for C1 only. C2 and C3 were NOT evaluated: $git_unknown"
  exit 0
fi
echo "OK: brief-state reconciliation clean (project '$PROJECT') — status<->phase<->git invariant holds"
echo "  Not contradictions (terminal briefs): $other_classes"
exit 0
