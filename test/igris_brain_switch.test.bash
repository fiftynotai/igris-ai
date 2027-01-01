#!/usr/bin/env bats
source "${BATS_TEST_DIRNAME:-$(dirname "${BASH_SOURCE[0]}")}/require_bats.bash" || exit 2
# igris_brain_switch.test.bash — TD-512: the switch knows a local brain whose
# command is an absolute Node path, and writes that path back.

load test_helper

setup() {
  require_python3
  export HOME="$TEST_TEMP_DIR/home"
  mkdir -p "$HOME/.igris"
  echo '{"remote_brain":{"url":"https://brain.example.com","api_key":"test-key"}}' > "$HOME/.igris/config.json"
  echo '// brain' > "$HOME/index.js"
}

entry() {
  printf '{"mcpServers":{"igris-brain":{"command":"%s","args":["%s"]}}}\n' "$1" "$HOME/index.js" > "$HOME/.claude.json"
}

command_now() {
  python3 -c "import json; print(json.load(open('$HOME/.claude.json'))['mcpServers']['igris-brain']['command'])"
}

@test "a local entry is found by its Node name, and dual keeps its command" {
  for node in /opt/node-22/bin/node node /usr/bin/nodejs /x/node.exe; do
    entry "$node"
    run bash "$IGRIS_ROOT/scripts/igris_brain_switch.sh" status
    [[ "$output" == *"Current mode: local"* ]]
    run bash "$IGRIS_ROOT/scripts/igris_brain_switch.sh" dual
    [ "$status" -eq 0 ]
    [ "$(command_now)" = "$node" ]
  done
}

@test "an entry that does not start a Node is still refused (control)" {
  entry /usr/bin/python3
  run bash "$IGRIS_ROOT/scripts/igris_brain_switch.sh" dual
  [ "$status" -eq 1 ]
  [[ "$output" == *"Local brain MCP server not found"* ]]
}
