#!/bin/bash

# Description: Detached perception-extract wrapper (TD-066).
#              Spawned (DETACHED via nohup) by session_end / pre_compact hooks.
#              Resolves brain MCP location, locates transcript file, enforces
#              60s min-window guard, then invokes the TS CLI which writes
#              pending learnings directly to the brain DB.
#
# Triggers:    session_end.sh, pre_compact.sh (via nohup ... & disown)
#
# Input contract:
#   stdin: same JSON the parent hook received (project_dir, transcript_path,
#          payload, etc.)
#   args:  $1 = project slug (required — the caller's resolved slug: the
#               TD-359 `igris_resolve_project` answer from _gate.sh)
#          $2 = trigger label (optional, default 'detached'; e.g. 'session_end',
#               'pre_compact'). Threaded to the CLI as --source for log/audit.
#
# Min-window guard:
#   ~/.igris/projects/{slug}/session/perception_extract_watermark.txt
#   Records epoch seconds of last invocation. If <60s elapsed, exits 0
#   without invoking the CLI. Prevents thrash from rapid hook fires.
#
# Brain MCP resolution (in order):
#   1. $IGRIS_BRAIN_MCP_DIR env var (testing / explicit override)
#   2. source_repo from ~/.igris/config.json + /brain-mcp-server
#   3. Neither is set: one log line, no event (a setup without the extractor)
#
# Node choice (TD-512): `brain_node` from ~/.igris/config.json, then each `node`
# on PATH; the first that loads better-sqlite3 from the brain folder runs the CLI.
#
# Failure event (TD-512): a missing brain folder, no usable Node, or a nonzero exit
# of the CLI without a result gets a `perception.run_failed` row, unless
# cognition.perception.enabled is false. An exit code of 0 is never checked.
#
# Dependencies: python3, sqlite3 (events), node, tsx (provided by brain-mcp-server deps)
# Exit codes:   0 — always (hooks must never fail).

set -e
set -u
set -o pipefail

HOOK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DB_PATH="$HOME/.igris/memory/knowledge.db"

# ---------------------------------------------------------------------------
# Argument validation
# ---------------------------------------------------------------------------

PROJECT_SLUG="${1:-}"
if [ -z "$PROJECT_SLUG" ]; then
  echo "perception_extract_and_persist: project slug arg is required" >&2
  exit 0
fi

# Trigger label threaded from the parent hook ($2). Default 'detached' so a
# direct invocation (or older caller without the 2nd arg) still labels its
# events. Safe under set -u via ${2:-default}.
#
# Note on TRIGGER_LABEL ($2):
# Default 'detached' matches the CLI's internal default for direct invocations
# (e.g., manual perception_extract_cli runs). Parent hooks pass explicit labels:
# 'session_end' from session_end.sh, 'pre_compact' from pre_compact.sh. If a
# future hook regression drops the arg, label will fall back to 'detached' and
# remain diagnostically clear in event_log queries.
TRIGGER_LABEL="${2:-detached}"

# ---------------------------------------------------------------------------
# Read stdin (the JSON payload the parent hook received)
# ---------------------------------------------------------------------------

INPUT=$(cat 2>/dev/null || true)

# ---------------------------------------------------------------------------
# Resolve session paths
# ---------------------------------------------------------------------------

SESSION_DIR="$HOME/.igris/projects/$PROJECT_SLUG/session"
WATERMARK_FILE="$SESSION_DIR/perception_extract_watermark.txt"
LOG_FILE="$SESSION_DIR/perception_extract.log"

if [ ! -d "$SESSION_DIR" ]; then
  # Project not registered with Igris — nothing to do.
  exit 0
fi

# ---------------------------------------------------------------------------
# 60s min-window guard — prevents thrash from rapid hook fires
# ---------------------------------------------------------------------------

now_epoch=$(date +%s)
if [ -f "$WATERMARK_FILE" ]; then
  last_epoch=$(cat "$WATERMARK_FILE" 2>/dev/null || echo "0")
  # Validate it's a number; treat non-numeric content as "never ran"
  if ! [[ "$last_epoch" =~ ^[0-9]+$ ]]; then
    last_epoch=0
  fi
  elapsed=$((now_epoch - last_epoch))
  if [ "$elapsed" -lt 60 ]; then
    # TD-074: emit a `perception.run_skipped` row so /scan can see the
    # guard fire. Defensive — every step is `|| true` so no failure mode
    # blocks the hook (`sqlite3` may be absent on minimal VPS, brain DB
    # may be missing pre-bootstrap, project slug is basename-derived but
    # we still escape single quotes to harden the SQL surface).
    if command -v sqlite3 >/dev/null 2>&1; then
      if [ -f "$DB_PATH" ]; then
        slug_escaped=$(printf '%s' "$PROJECT_SLUG" | sed "s/'/''/g")
        host=$(hostname 2>/dev/null || echo "unknown")
        host_escaped=$(printf '%s' "$host" | sed "s/'/''/g")
        payload=$(printf '{"project":"%s","reason":"min_window_guard","window_seconds":60,"elapsed_seconds":%d,"trigger":"detached"}' "$slug_escaped" "$elapsed")
        sqlite3 "$DB_PATH" \
          "INSERT INTO event_log (event_name, component, payload, machine_hostname, project_slug, instance_id, created_at) VALUES ('perception.run_skipped', 'perception', '$payload', '$host_escaped', '$slug_escaped', NULL, datetime('now'));" \
          2>/dev/null || true
      fi
    fi
    # Too soon — exit silently.
    exit 0
  fi
fi

# Watermark write deferred to immediately before the CLI invocation so a
# pre-flight failure (missing brain dir, no usable Node, no transcript) does not
# burn the next 60s window. See finding #5 in TD-068.

# ---------------------------------------------------------------------------
# Locate transcript path from stdin JSON
# ---------------------------------------------------------------------------

TRANSCRIPT_PATH=""
if [ -n "$INPUT" ]; then
  if command -v jq >/dev/null 2>&1; then
    TRANSCRIPT_PATH=$(echo "$INPUT" | jq -r '.transcript_path // .payload.transcript_path // ""' 2>/dev/null || echo "")
  else
    TRANSCRIPT_PATH=$(echo "$INPUT" | python3 -c "
import json, sys
try:
    d = json.load(sys.stdin)
    p = d.get('payload') or {}
    print(d.get('transcript_path') or (p.get('transcript_path') if isinstance(p, dict) else '') or '')
except Exception:
    print('')
" 2>/dev/null || echo "")
  fi
fi

if [ -z "$TRANSCRIPT_PATH" ] || [ ! -f "$TRANSCRIPT_PATH" ]; then
  # No transcript to process — exit clean.
  exit 0
fi

# ---------------------------------------------------------------------------
# Read config.json: source_repo, brain_node, and whether perception is off
# ---------------------------------------------------------------------------

source_repo=""
brain_node=""
perception_off=""
{
  IFS= read -r source_repo || true
  IFS= read -r brain_node || true
  IFS= read -r perception_off || true
} < <(python3 -c "
import json, os
try:
    with open(os.path.expanduser('~/.igris/config.json')) as f:
        c = json.load(f)
    print(c.get('source_repo') or '')
    print(c.get('brain_node') or '')
    print('off' if ((c.get('cognition') or {}).get('perception') or {}).get('enabled') is False else '')
except Exception:
    pass
" 2>/dev/null)

# ---------------------------------------------------------------------------
# Failure event (TD-512)
# ---------------------------------------------------------------------------

log_line() {
  echo "perception_extract_and_persist: $1" >> "$LOG_FILE" 2>/dev/null || true
}

# sql_text <value> — a quoted SQL string, control characters replaced by spaces.
sql_text() {
  printf "'%s'" "$(printf '%s' "$1" | tr '[:cntrl:]' ' ' | sed "s/'/''/g")"
}

# run_failed <SQL for reason> <detail> [condition] — log it, and insert one
# perception.run_failed row when the SQL condition holds.
run_failed() {
  log_line "$2"
  [ "$perception_off" != "off" ] || return 0
  command -v sqlite3 >/dev/null 2>&1 && [ -f "$DB_PATH" ] || return 0
  local project host
  project=$(sql_text "$PROJECT_SLUG")
  host=$(sql_text "$(hostname 2>/dev/null || echo "unknown")")
  sqlite3 -cmd '.timeout 5000' "$DB_PATH" \
    "INSERT INTO event_log (event_name, component, payload, machine_hostname, project_slug, instance_id, created_at)
     SELECT 'perception.run_failed', 'perception',
            json_object('project', $project, 'reason', $1, 'detail', $(sql_text "$2"), 'trigger', $(sql_text "$TRIGGER_LABEL")),
            $host, $project, NULL, datetime('now')
      WHERE ${3:-1};" 2>/dev/null || log_line "could not record this failure as an event"
}

# ---------------------------------------------------------------------------
# Resolve brain MCP server directory
# ---------------------------------------------------------------------------

BRAIN_DIR="${IGRIS_BRAIN_MCP_DIR:-}"
if [ -z "$BRAIN_DIR" ] && [ -n "$source_repo" ]; then
  BRAIN_DIR="$source_repo/brain-mcp-server"
fi

if [ -z "$BRAIN_DIR" ]; then
  log_line "cannot locate brain-mcp-server. Set IGRIS_BRAIN_MCP_DIR or fix source_repo in ~/.igris/config.json"
  exit 0
fi
if ! cd "$BRAIN_DIR" 2>/dev/null; then
  run_failed "'extractor_not_started'" "The brain folder $BRAIN_DIR cannot be opened. Fix source_repo in ~/.igris/config.json."
  exit 0
fi

# ---------------------------------------------------------------------------
# Choose a Node that loads the brain's native module (TD-512)
# ---------------------------------------------------------------------------

EXTRACT_CLI="$PWD/scripts/perception_extract_cli.ts"
NODE_BIN=""
node_tried=""
node_mismatch=""
if [ -f "$HOOK_DIR/_node.sh" ]; then
  # shellcheck source=/dev/null
  . "$HOOK_DIR/_node.sh"
  while IFS= read -r candidate; do
    [ -x "$candidate" ] || continue
    node_tried="$node_tried $candidate"
    verdict=$(igris_node_check "$candidate" "$EXTRACT_CLI")
    if [ "$verdict" = "ok" ]; then
      NODE_BIN="$candidate"
      break
    fi
    if [ -z "$node_mismatch" ] && [ "$verdict" != "unknown" ]; then
      # shellcheck disable=SC2086 # "mismatch <module ABI> <node ABI>"
      set -- $verdict
      node_mismatch="better-sqlite3 was built for Node ABI $2, not for ABI $3 of $candidate."
    fi
  done < <([ -z "$brain_node" ] || printf '%s\n' "$brain_node"; type -aP node 2>/dev/null || true)
fi

if [ -z "$NODE_BIN" ]; then
  if [ -z "$node_tried" ]; then
    run_failed "'extractor_not_started'" "No Node to run the extractor was found. brain_node in ~/.igris/config.json and PATH name none, or _node.sh is missing in $HOOK_DIR."
  else
    log_line "tried:$node_tried"
    run_failed "'native_module_load'" "${node_mismatch:-No Node loads better-sqlite3 from $BRAIN_DIR.} To fix it, run \`npm rebuild better-sqlite3\` in $BRAIN_DIR."
  fi
  exit 0
fi

# ---------------------------------------------------------------------------
# Rotate log if it grows past 1 MB
# ---------------------------------------------------------------------------

if [ -f "$LOG_FILE" ]; then
  log_size=$(wc -c < "$LOG_FILE" 2>/dev/null | tr -d ' ' || echo "0")
  if [ "$log_size" -gt 1048576 ]; then
    tail -c 524288 "$LOG_FILE" > "$LOG_FILE.tmp" 2>/dev/null || true
    mv "$LOG_FILE.tmp" "$LOG_FILE" 2>/dev/null || true
  fi
fi

# ---------------------------------------------------------------------------
# Invoke the CLI
# ---------------------------------------------------------------------------

# Risk #1: give the parent hook's async fsync a beat before the child re-opens
# the transcript / log files. Cheap insurance against a half-flushed transcript
# being read at offset zero.
sleep 1

# Watermark only written here, after all dependency checks succeed and right
# before we hand off to the CLI. If the CLI is killed mid-run we still record
# this attempt to prevent thrash within the 60s window. See finding #5 / TD-068.
echo "$now_epoch" > "$WATERMARK_FILE" 2>/dev/null || true

{
  echo "---"
  echo "[$(date '+%Y-%m-%dT%H:%M:%S%z')] perception_extract_and_persist: starting (project=$PROJECT_SLUG transcript=$TRANSCRIPT_PATH source=$TRIGGER_LABEL)"
} >> "$LOG_FILE" 2>/dev/null || true

# BR-060: post-fix the CLI no longer aborts at process.exit() (was SIGABRT
# 134 from a race between the @huggingface/transformers ONNX worker pool
# teardown and V8 teardown). Fixed by routing the CLI through
# bootEngine + engine.shutdown() in a finally block AND switching from
# process.exit(code) to process.exitCode = code (let the loop drain
# naturally so worker threads join cleanly before V8 teardown).
#
# FR-120: the CLI now performs the brain-push inline as its final
# lifecycle phase (between inbox truncate and engine.shutdown). The push
# uses `handleBrainPush` from src/tools/sync.ts — same handler as the MCP
# tool — and reads remote_brain from ~/.igris/config.json. There is no
# separate `brain_push_async.sh` fan-out anymore; the producer (extract)
# and consumer (push) live in one detached process per L-72.
#
# The exit code is captured, so a non-zero CLI exit does not trip `set -e`.
# It is not proof of a failed run: the process can abort after it wrote its
# result (TD-526). So the event below also needs the result row to be absent.
# Push outcome is tagged onto the same summary line
# ("push=pushed|queued|failed|remote_not_configured") that
# operators tail in perception_extract.log.
# TD-077: pass --no-log so the CLI's internal tee does NOT duplicate every
# stdout/stderr line into the log file. The wrapper's `>> "$LOG_FILE" 2>&1`
# redirection already captures the same stream; without --no-log the file
# would contain each line twice.
#
# Node runs the CLI through the tsx loader and not through `npx`, which would
# look up `node` on PATH again (TD-512).
last_id=""
if command -v sqlite3 >/dev/null 2>&1 && [ -f "$DB_PATH" ]; then
  last_id=$(sqlite3 -cmd '.timeout 5000' "$DB_PATH" "SELECT COALESCE(MAX(id), 0) FROM event_log;" 2>/dev/null || true)
fi

exit_code=0
"$NODE_BIN" --import tsx scripts/perception_extract_cli.ts \
  --project "$PROJECT_SLUG" \
  --transcript-path "$TRANSCRIPT_PATH" \
  --source "$TRIGGER_LABEL" \
  --no-log \
  >> "$LOG_FILE" 2>&1 || exit_code=$?

if [ "$exit_code" -ne 0 ]; then
  # Rows that this run, or a parallel run of this project on this machine, wrote.
  new_rows="SELECT 1 FROM event_log WHERE id > ${last_id:-0} AND component = 'perception' AND project_slug = $(sql_text "$PROJECT_SLUG") AND machine_hostname = $(sql_text "$(hostname 2>/dev/null || echo "unknown")")"
  run_failed \
    "CASE WHEN EXISTS ($new_rows AND event_name = 'perception.run_started') THEN 'unknown' ELSE 'extractor_not_started' END" \
    "The extractor exited with code $exit_code and wrote no result. See $LOG_FILE." \
    "NOT EXISTS ($new_rows AND (event_name IN ('perception.run_succeeded', 'perception.run_failed') OR (event_name = 'perception.run_skipped' AND payload NOT LIKE '%min_window_guard%')))"
fi

exit 0
