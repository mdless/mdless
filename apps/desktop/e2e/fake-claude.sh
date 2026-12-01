#!/bin/sh
# Stands in for Claude Code in the e2e tests: answers right away and costs
# nothing. It logs each call to $FAKE_CLAUDE_LOG, one line per call, so tests
# can check it ran.

# The agents run through the Agent SDK, which talks JSON on stdin and stdout.
case "$*" in
  *"--input-format stream-json"*)
    exec node "$(dirname "$0")/fake-claude.mjs" "$@"
    ;;
esac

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
