#!/bin/sh
# Stands in for Claude Code in the e2e tests: answers right away and costs
# nothing. It logs each call to $FAKE_CLAUDE_LOG, one line per call, so tests
# can check it ran.
echo "$*" | tr '\n' ' ' >> "$FAKE_CLAUDE_LOG"
echo >> "$FAKE_CLAUDE_LOG"

case "$*" in
  # The quick title call of the planner.
  *"--output-format text"*)
    echo "Add dark mode"
    exit 0
    ;;
esac

# The planner and builder calls read a stream of JSON events.
cat <<'JSON'
{"type":"system","subtype":"init","session_id":"e2e","tools":[]}
{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{}}]}}
{"type":"result","num_turns":1,"duration_ms":10,"total_cost_usd":0,"result":"# Add dark mode\n\nA dark theme for the app.\n\n## Phase 1 · Theme\n- [ ] Add a dark palette\n- [ ] Save the choice\n\n## Phase 2 · Verify\n- [ ] Screenshots in both themes\n"}
JSON
