// Stands in for Claude Code when the app runs an agent through the Agent SDK.
// It speaks the same protocol: JSON lines on stdin (control requests and user
// messages) and on stdout (events). It answers each user message right away
// with a fixed plan, logs it to $FAKE_CLAUDE_LOG (the arguments and the
// message, on one line) and exits when stdin closes.
// FAKE_CLAUDE_DELAY_MS waits that long before each answer, so a test can send
// a message while the agent works.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const args = process.argv.slice(2).join(" ");
const resume = /--resume[= ](\S+)/.exec(args)?.[1] ?? null;
const sessionId = resume ?? "e2e";
const delay = Number(process.env.FAKE_CLAUDE_DELAY_MS) || 0;

const PLAN =
  "# Add dark mode\n\nA dark theme for the app.\n\n## Phase 1 · Theme\n- [ ] Add a dark palette\n- [ ] Save the choice\n\n## Phase 2 · Verify\n- [ ] Screenshots in both themes\n";
// A comment on a plan line resumes the planning session: answer with a
// revised plan.
const REVISED_PLAN =
  "# Add dark mode\n\nA dark theme for the app.\n\n## Phase 1 · Theme\n- [ ] Add a dark palette\n- [ ] Follow the system setting\n- [ ] Save the choice\n\n## Phase 2 · Verify\n- [ ] Screenshots in both themes\n";

const send = (event) => process.stdout.write(JSON.stringify(event) + "\n");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function textOf(message) {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((block) => block.text ?? "").join("\n");
  return "";
}

let queue = Promise.resolve();
let turns = 0;

async function answer(text) {
  appendFileSync(process.env.FAKE_CLAUDE_LOG, `${args} ${text}`.replace(/\n/g, " ") + "\n");
  if (delay) await sleep(delay);
  // A session Claude cannot find, as the real one answers.
  if (resume === "missing") {
    send({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      session_id: "missing",
      errors: ["No conversation found with session ID: missing"],
    });
    process.exit(1);
  }
  // A build that never ends, until the app stops it. The plan of the task
  // asks for it with SLOW_BUILD.
  if (!resume && text.includes("SLOW_BUILD")) {
    send({ type: "system", subtype: "init", session_id: "slow", tools: [] });
    await new Promise(() => {});
  }
  if (turns++ === 0) send({ type: "system", subtype: "init", session_id: sessionId, tools: [] });
  // The planner and builder calls: a message, a tool that works, a tool that
  // fails, then the result.
  if (!resume) {
    const assistant = (content) => send({ type: "assistant", session_id: sessionId, message: { content } });
    const user = (content) => send({ type: "user", session_id: sessionId, message: { content } });
    assistant([{ type: "text", text: "Let me look at **the styles** first.\n\n- Find the colors\n- Check the settings" }]);
    assistant([
      { type: "tool_use", id: "tool_1", name: "Bash", input: { command: "ls src", description: "List the source files" } },
    ]);
    user([{ type: "tool_result", tool_use_id: "tool_1", content: "App.tsx\nstyles.css" }]);
    assistant([{ type: "tool_use", id: "tool_2", name: "Read", input: { file_path: "src/theme.ts" } }]);
    user([{ type: "tool_result", tool_use_id: "tool_2", is_error: true, content: "File does not exist." }]);
  }
  send({
    type: "result",
    subtype: "success",
    is_error: false,
    session_id: sessionId,
    num_turns: 1,
    duration_ms: 10,
    total_cost_usd: 0,
    result: resume ? REVISED_PLAN : PLAN,
  });
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.type === "control_request") {
    // Initialize, interrupt and the rest: say yes, with nothing to report.
    send({
      type: "control_response",
      response: { subtype: "success", request_id: message.request_id, response: {} },
    });
  } else if (message.type === "user") {
    queue = queue.then(() => answer(textOf(message.message)));
  }
});
lines.on("close", () => {
  queue.then(() => process.exit(0));
});
