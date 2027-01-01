#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# perception_wrapper_node.test.bash — TD-512: which Node runs the learning
# extractor, and the perception.run_failed event when it does not run.
#
# The brain folder is a fake: `tsx` is an empty loader, and the extractor is a
# script that logs its Node and then does what EXTRACTOR_JS says. A `node` stub
# sets NODE_ABI_STUB, and the fake better-sqlite3 throws the text of a real ABI
# mismatch for the value "bad". So one real Node plays both parts.

load test_helper

setup() {
  require_python3
  command -v sqlite3 > /dev/null 2>&1 || skip "sqlite3 not installed"
  REAL_NODE="$(command -v node)" || skip "node not installed"
  SANDBOX="$(mkdir -p "$TEST_TEMP_DIR/pw_$BATS_TEST_NUMBER" && cd "$TEST_TEMP_DIR/pw_$BATS_TEST_NUMBER" && pwd -P)"
  export HOME="$SANDBOX/home"
  unset IGRIS_BRAIN_MCP_DIR IGRIS_BRAIN_DIR NODE_OPTIONS
  DB="$HOME/.igris/memory/knowledge.db"
  LOG="$HOME/.igris/projects/proj/session/perception_extract.log"
  RAN="$SANDBOX/ran"
  export RAN DB
  BRAIN="$SANDBOX/repo/brain-mcp-server"
  mkdir -p "$HOME/.igris/memory" "$HOME/.igris/projects/proj/session" "$BRAIN/scripts" "$BRAIN/node_modules/tsx" \
    "$BRAIN/node_modules/better-sqlite3" "$SANDBOX/good" "$SANDBOX/bad" "$SANDBOX/tools"
  sqlite3 "$DB" "CREATE TABLE event_log (id INTEGER PRIMARY KEY AUTOINCREMENT, event_name TEXT NOT NULL, component TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}', machine_hostname TEXT, project_slug TEXT, instance_id TEXT, created_at TEXT NOT NULL);"

  : > "$BRAIN/node_modules/tsx/index.js"
  cat > "$BRAIN/node_modules/better-sqlite3/index.js" <<'EOF'
module.exports = function () {
  if (process.env.NODE_ABI_STUB === "bad")
    throw new Error("was compiled against a different Node.js version using\nNODE_MODULE_VERSION 901. This version of Node.js requires\nNODE_MODULE_VERSION 902.");
  return { close() {} };
};
EOF
  # Plain JavaScript in a .ts file: the wrapper must name this exact file.
  cat > "$BRAIN/scripts/perception_extract_cli.ts" <<'EOF'
require("node:fs").appendFileSync(process.env.RAN, process.env.NODE_ABI_STUB + "\n");
const sql = (name, { reason = null, host = require("node:os").hostname(), project = "proj" } = {}) =>
  require("node:child_process").execFileSync("sqlite3", [process.env.DB,
    `INSERT INTO event_log (event_name, component, payload, machine_hostname, project_slug, created_at)
     VALUES ('${name}', 'perception', '{"reason":${JSON.stringify(reason)}}', '${host}', '${project}', datetime('now'))`]);
eval(process.env.EXTRACTOR_JS || "");
EOF
  for kind in good bad; do
    printf '#!/bin/sh\nNODE_ABI_STUB=%s exec "%s" "$@"\n' "$kind" "$REAL_NODE" > "$SANDBOX/$kind/node"
    # An `npx` that, like the real one, takes `node` from PATH. The wrapper must not use it.
    printf '#!/bin/sh\nshift\nexec node "$@"\n' > "$SANDBOX/$kind/npx"
    chmod +x "$SANDBOX/$kind/node" "$SANDBOX/$kind/npx"
  done
  # Every tool that the wrapper needs, and no `node` or `npx`.
  for t in mktemp sleep bash sh python3 sqlite3 hostname date mkdir dirname basename cat tr sed stat mv rm wc find sort head tail cut ls touch grep awk; do
    p="$(command -v "$t")" && [ -x "$p" ] && ln -s "$p" "$SANDBOX/tools/$t"
  done
  echo '{"type":"user"}' > "$SANDBOX/transcript.jsonl"
  config "{\"source_repo\":\"$SANDBOX/repo\"}"
}

teardown() {
  cleanup_test_temp_dir
}

config() {
  printf '%s\n' "$1" > "$HOME/.igris/config.json"
}

# wrapper <PATH prefix> — run it under the system bash, the macOS 3.2 one.
wrapper() {
  printf '{"transcript_path":"%s"}' "$SANDBOX/transcript.jsonl" |
    PATH="${1:+$1:}$SANDBOX/tools" /bin/bash "$IGRIS_ROOT/core/hooks/shared/perception_extract_and_persist.sh" proj session_end
}

events() {
  sqlite3 "$DB" "SELECT event_name || ' ' || COALESCE(json_extract(payload, '$.reason'), '-') FROM event_log ORDER BY id;"
}

detail() {
  sqlite3 "$DB" "SELECT json_extract(payload, '$.detail') FROM event_log WHERE event_name = 'perception.run_failed';"
}

@test "a wrong first node on PATH: the next node that loads the module runs the extractor" {
  run wrapper "$SANDBOX/bad:$SANDBOX/good"
  [ "$status" -eq 0 ]
  [ "$(cat "$RAN")" = "good" ]
  [ -z "$(events)" ]
}

@test "brain_node from config.json comes before PATH" {
  config "{\"source_repo\":\"$SANDBOX/repo\",\"brain_node\":\"$SANDBOX/good/node\"}"
  run wrapper "$SANDBOX/bad"
  [ "$status" -eq 0 ]
  [ "$(cat "$RAN")" = "good" ]
}

@test "a brain_node of the wrong ABI, or one that is gone, falls back to PATH" {
  for recorded in "$SANDBOX/bad/node" "$SANDBOX/gone/node"; do
    rm -f "$RAN" "$HOME/.igris/projects/proj/session/perception_extract_watermark.txt"
    config "{\"source_repo\":\"$SANDBOX/repo\",\"brain_node\":\"$recorded\"}"
    run wrapper "$SANDBOX/good"
    [ "$status" -eq 0 ]
    [ "$(cat "$RAN")" = "good" ]
  done
}

@test "no node loads the module: native_module_load, naming both ABIs and the fix" {
  run wrapper "$SANDBOX/bad"
  [ "$status" -eq 0 ]
  [ ! -e "$RAN" ]
  [ "$(events)" = "perception.run_failed native_module_load" ]
  [[ "$(detail)" == *"Node ABI 901, not for ABI 902"*"npm rebuild better-sqlite3"* ]]
  [ "$(sqlite3 "$DB" "SELECT machine_hostname = '$(hostname)' AND project_slug = 'proj' AND component = 'perception' FROM event_log")" = "1" ]
  grep -q "Node ABI 901" "$LOG"
}

@test "no node at all: extractor_not_started" {
  run wrapper ""
  [ "$status" -eq 0 ]
  [ "$(events)" = "perception.run_failed extractor_not_started" ]
}

@test "source_repo whose brain folder is missing: extractor_not_started, quotes in the path survive" {
  config "{\"source_repo\":\"$SANDBOX/it's gone\"}"
  run wrapper "$SANDBOX/good"
  [ "$status" -eq 0 ]
  [ "$(events)" = "perception.run_failed extractor_not_started" ]
  [[ "$(detail)" == *"$SANDBOX/it's gone/brain-mcp-server"* ]]
}

@test "no source_repo, or null: a log line and no event" {
  for c in '{}' '{"source_repo":null}'; do
    config "$c"
    run wrapper "$SANDBOX/good"
    [ "$status" -eq 0 ]
    [ -z "$(events)" ]
  done
  grep -q "cannot locate brain-mcp-server" "$LOG"
}

@test "perception switched off: the failure is logged and not recorded" {
  config "{\"source_repo\":\"$SANDBOX/repo\",\"cognition\":{\"perception\":{\"enabled\":false}}}"
  run wrapper "$SANDBOX/bad"
  [ "$status" -eq 0 ]
  [ -z "$(events)" ]
  grep -q "Node ABI 901" "$LOG"
}

@test "the extractor exits before run_started: extractor_not_started" {
  export EXTRACTOR_JS='process.exit(3)'
  run wrapper "$SANDBOX/good"
  [ "$status" -eq 0 ]
  [ "$(events)" = "perception.run_failed extractor_not_started" ]
  [[ "$(detail)" == *"code 3"* ]]
}

@test "the extractor exits after run_started without a result: unknown" {
  export EXTRACTOR_JS='sql("perception.run_started"); process.exit(3)'
  run wrapper "$SANDBOX/good"
  [ "$status" -eq 0 ]
  [ "$(events)" = "$(printf 'perception.run_started -\nperception.run_failed unknown')" ]
}

@test "a nonzero exit after a result adds no event, and neither does a clean exit" {
  export EXTRACTOR_JS='sql("perception.run_started"); sql("perception.run_succeeded"); process.exit(134)'
  run wrapper "$SANDBOX/good"
  [ "$status" -eq 0 ]
  ! events | grep -q run_failed
  rm -f "$HOME/.igris/projects/proj/session/perception_extract_watermark.txt"
  export EXTRACTOR_JS=''
  run wrapper "$SANDBOX/good"
  [ "$status" -eq 0 ]
  ! events | grep -q run_failed
}

@test "rows of earlier runs, other projects, other machines and the 60 s guard do not hide a failure" {
  sqlite3 "$DB" "INSERT INTO event_log (event_name, component, machine_hostname, project_slug, created_at)
    SELECT 'perception.' || value, 'perception', '$(hostname)', 'proj', datetime('now') FROM json_each('[\"run_started\",\"run_succeeded\"]');"
  export EXTRACTOR_JS='for (const o of [{ project: "other" }, { host: "elsewhere" }]) { sql("perception.run_started", o); sql("perception.run_succeeded", o); }
    sql("perception.run_skipped", { reason: "min_window_guard" }); process.exit(3)'
  run wrapper "$SANDBOX/good"
  [ "$status" -eq 0 ]
  [ "$(events | tail -n 1)" = "perception.run_failed extractor_not_started" ]
}

@test "a run that the extractor skipped is a result: no failure event" {
  export EXTRACTOR_JS='sql("perception.run_started"); sql("perception.run_skipped", { reason: "harness_refused" }); process.exit(1)'
  run wrapper "$SANDBOX/good"
  [ "$status" -eq 0 ]
  ! events | grep -q run_failed
}

@test "igris_node_check gives up on a Node that does not end" {
  # Its child outlives it and keeps the output open.
  printf '#!/bin/sh\nsleep 40 &\necho $! $$ > "$0.pid"\nwait\n' > "$SANDBOX/slow"
  chmod +x "$SANDBOX/slow"
  SECONDS=0
  run /bin/bash -c '. "$1"; igris_node_check "$2" "$3"' _ "$IGRIS_ROOT/core/hooks/shared/_node.sh" "$SANDBOX/slow" "$BRAIN/scripts/perception_extract_cli.ts"
  read -r child shell < "$SANDBOX/slow.pid"
  alive=no; kill -0 "$shell" 2>/dev/null && alive=yes
  kill "$child" || true
  [ "$alive" = "no" ]
  [ "$output" = "unknown" ]
  [ "$SECONDS" -lt 30 ]
}
