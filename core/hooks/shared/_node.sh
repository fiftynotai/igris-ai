#!/bin/bash

# Description: Defines igris_node_check (TD-512). Sourced by session_start.sh and
#              perception_extract_and_persist.sh; sourcing it runs nothing.
#              `probeNode` in cli/src/lib/brain-node.ts runs the same test.

# igris_node_check <node> <file>
# Can <node> construct the better-sqlite3 that <file> resolves? A plain require
# succeeds under a wrong ABI, so the test runs the constructor (L-2253). A <node>
# that has not ended after 10 seconds is killed. It writes to a file and not to a
# pipe, because a child that outlives it would keep the pipe open.
# Prints "ok", "mismatch <module ABI> <node ABI>" or "unknown". Always returns 0.
igris_node_check() {
  local file out
  file=$(mktemp "${TMPDIR:-/tmp}/igris_node.XXXXXX" 2>/dev/null) || { echo "unknown"; return 0; }
  (
    "$1" -e '
      try {
        const f = require("node:fs").realpathSync(process.argv[1]);
        const D = require("node:module").createRequire(f)("better-sqlite3");
        new D(":memory:").close();
        process.stdout.write("ok");
      } catch (e) {
        const abi = String(e && e.message).match(/NODE_MODULE_VERSION \d+/g) || [];
        if (abi.length > 1) process.stdout.write("mismatch " + abi.slice(0, 2).map((s) => s.slice(20)).join(" "));
      }
    ' "$2" >"$file" 2>/dev/null </dev/null &
    # macOS has no `timeout`, so poll.
    end=$((SECONDS + 10))
    while kill -0 $! 2>/dev/null; do
      if [ "$SECONDS" -ge "$end" ]; then
        kill -9 $! 2>/dev/null
        break
      fi
      sleep 0.05
    done
  ) 2>/dev/null || true
  out=$(cat "$file" 2>/dev/null) || out=""
  rm -f "$file"
  case "$out" in
    ok | "mismatch "*) printf '%s\n' "$out" ;;
    *) echo "unknown" ;;
  esac
}
