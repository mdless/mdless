# @mdless/cli

![mdless cli screenshot](https://raw.githubusercontent.com/mdless/mdless/main/apps/cli/assets/screenshot.png)

**Mind less, ship more.**

Run custom Claude Code agent loops from plain markdown prompts in your repo.

## 📦 Installation

#### Run with npx (recommended)

Nothing to install. This command always runs the latest version:

```bash
npx @mdless/cli@latest
```

Pass any command after it, for example:

```bash
npx @mdless/cli@latest init
npx @mdless/cli@latest agent orchestrator --loop
```

Keep `@latest` in the command. Without it, npx can reuse an old copy that it saved before.

#### Install globally with npm

```bash
npm install -g @mdless/cli
```

Then run `mdless` from any folder. Run the same command again to update.

#### Requirements

- Node.js 20.17 or newer
- [Claude Code](https://code.claude.com/docs/en/overview) (the `claude` command), to run agents

The examples below use `mdless`. With npx, write `npx @mdless/cli@latest` instead.

## 🧠 The idea

An **agent is just a markdown file**. Drop your prompts into `.mdless/agents/` and
each file becomes a Claude Code agent you can run once or on a loop.

```
.mdless/
├── agents/
│   └── orchestrator.md   →  agent "orchestrator"
└── learnings/
    └── connect-to-sentry.md   →  persisted know-how
```

- One markdown file = one agent.
- The **file name is the agent name** (`orchestrator.md` → `orchestrator`).
- The file contents are the agent's prompt — write whatever instructions you want.

### Learnings

Every agent automatically reads `.mdless/learnings/` at the start of each session
and is prompted to save new findings there before finishing. This lets the agent
accumulate codebase-specific knowledge across sessions — workarounds, environment
quirks, scripts that work around broken MCP servers, and anything else it discovers.

Create a learning manually or let the agent write its own:

```
.mdless/learnings/connect-to-sentry.md
.mdless/learnings/run-migrations.md
```

Get started with the bundled default:

```bash
mdless init
```

This copies the default `orchestrator` prompt into `.mdless/agents/` — a single
coordinator that drains a GitHub-backed pipeline (file issues, implement, review,
fix, remediate) by spawning ephemeral workers. Edit it, rename it, or add your
own files — anything in that folder counts as an agent.

## 🚀 Running agents

#### Run an agent once

```bash
mdless agent <name>
```

Runs the agent in `.mdless/agents/<name>.md` a single time. For example,
`mdless agent reviewer` runs `.mdless/agents/reviewer.md` once and exits.

#### Run an agent on a loop

```bash
mdless agent <name> --loop
```

Runs the agent on repeat: it executes Claude Code, waits, then runs again,
indefinitely. Stop with `Ctrl-C`.

Pass a count to cap the number of runs:

```bash
mdless agent <name> --loop 2   # run twice, then exit
```

#### Run an agent on a schedule

```bash
mdless agent <name> --every 10m
```

Runs the agent on repeat and waits the given time between runs. The wait starts
when a run ends. Use `s`, `m`, `h` or `d`, or combine them: `30s`, `10m`, `2h`,
`1d`, `1h30m`. Stop with `Ctrl-C`.

Add `--loop <n>` to cap the number of runs:

```bash
mdless agent <name> --every 1h --loop 3   # three runs, one hour apart
```

The startup sound plays once when the command starts, not before each run.

## 🖼️ Evidence for pull requests

Agents that open a PR show proof that the work is done: screenshots for UI changes, a diagram for the rest, and the output of the checks.

```bash
mdless evidence render .mdless-evidence/flow.html .mdless-evidence/flow.png   # HTML → PNG, headless Chrome
mdless evidence publish .mdless-evidence/*.png                               # prints ![flow](https://github.com/...)
```

- `render` needs Chrome or Chromium. Set `MDLESS_CHROME` to use another Chromium-based browser. `--width` and `--height` set the size (default 1200×800).
- `publish` commits the images to `<branch>/` on an orphan `mdless-evidence` branch and pushes it. The PR diff stays clean. `--branch` overrides the current branch.
- `.mdless-evidence/` is kept out of git: `mdless init` adds it to `.gitignore`, and `render` adds it to `.git/info/exclude`.

## 📋 Command reference

| Command                        | What it does                                            |
| ------------------------------ | ------------------------------------------------------- |
| `mdless`                       | Interactive menu                                        |
| `mdless init`                  | Copy the default agent prompts into `.mdless/agents/`   |
| `mdless agent <name>`          | Run a single agent once from `.mdless/agents/<name>.md` |
| `mdless agent <name> --loop`   | Run the agent on repeat, forever                        |
| `mdless agent <name> --loop <n>` | Run the agent `<n>` times, then exit                  |
| `mdless agent <name> --every <interval>` | Run the agent on repeat, waiting `<interval>` between runs (eg `10m`) |
| `mdless evidence render <html> <png>` | Render an HTML file to a PNG with headless Chrome |
| `mdless evidence publish <png...>` | Push images to the `mdless-evidence` branch and print Markdown links |

## 📄 License

MIT — go wild.
