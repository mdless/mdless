#!/bin/sh
# Stands in for Claude Code in the e2e tests: answers right away and costs
# nothing. It logs each call to $FAKE_CLAUDE_LOG, one line per call, so tests
# can check it ran.
echo "$*" | tr '\n' ' ' >> "$FAKE_CLAUDE_LOG"
echo >> "$FAKE_CLAUDE_LOG"

case "$*" in
  # The quick title call of the planner and Regenerate title.
  *"--output-format text"*)
    echo "Add dark mode"
    exit 0
    ;;
  # External source sync (returns structured JSON).
  *"--json-schema"*)
    cat <<'JSON'
{"type":"result","structured_output":{"items":[{"source":"github","sourceId":"github:acme/shop#42","sourceUrl":"https://github.com/acme/shop/issues/42","title":"Fix checkout button on mobile","body":"Imported from GitHub issue #42."}],"staleSourceIds":[],"errors":[]}}
JSON
    exit 0
    ;;
esac

# The planner and builder calls read a stream of JSON events.
cat <<'JSON'
{"type":"system","subtype":"init","session_id":"e2e","tools":[]}
{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{}}]}}
{"type":"result","num_turns":1,"duration_ms":10,"total_cost_usd":0,"result":"# Add dark mode\n\nA dark theme for the app.\n\n## Phase 1 · Theme\n- [ ] Add a dark palette\n- [ ] Save the choice\n\n## Phase 2 · Verify\n- [ ] Screenshots in both themes\n"}
JSON
