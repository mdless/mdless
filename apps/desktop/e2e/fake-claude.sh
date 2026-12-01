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
  # A session Claude cannot find, as the real one answers.
  *"--resume missing"*)
    echo '{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"missing","errors":["No conversation found with session ID: missing"]}'
    exit 1
    ;;
  # A comment on a plan line resumes the planning session: answer with a
  # revised plan.
  *"--resume"*)
    cat <<'JSON'
{"type":"system","subtype":"init","session_id":"e2e","tools":[]}
{"type":"result","num_turns":1,"duration_ms":10,"total_cost_usd":0,"result":"# Add dark mode\n\nA dark theme for the app.\n\n## Phase 1 · Theme\n- [ ] Add a dark palette\n- [ ] Follow the system setting\n- [ ] Save the choice\n\n## Phase 2 · Verify\n- [ ] Screenshots in both themes\n"}
JSON
    exit 0
    ;;
  # A build that never ends, until the app stops it. The plan of the task asks
  # for it with SLOW_BUILD.
  *"SLOW_BUILD"*)
    echo '{"type":"system","subtype":"init","session_id":"slow","tools":[]}'
    exec sleep 60
    ;;
esac

# The planner and builder calls read a stream of JSON events: a message, a
# tool that works, a tool that fails, then the result.
cat <<'JSON'
{"type":"system","subtype":"init","session_id":"e2e","tools":[]}
{"type":"assistant","message":{"content":[{"type":"text","text":"Let me look at **the styles** first.\n\n- Find the colors\n- Check the settings"}]}}
{"type":"assistant","message":{"content":[{"type":"tool_use","id":"tool_1","name":"Bash","input":{"command":"ls src","description":"List the source files"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool_1","content":"App.tsx\nstyles.css"}]}}
{"type":"assistant","message":{"content":[{"type":"tool_use","id":"tool_2","name":"Read","input":{"file_path":"src/theme.ts"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool_2","is_error":true,"content":"File does not exist."}]}}
{"type":"result","num_turns":1,"duration_ms":10,"total_cost_usd":0,"result":"# Add dark mode\n\nA dark theme for the app.\n\n## Phase 1 · Theme\n- [ ] Add a dark palette\n- [ ] Save the choice\n\n## Phase 2 · Verify\n- [ ] Screenshots in both themes\n"}
JSON
