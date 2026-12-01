# Features

This file lists what mdless does today in plain English. It covers what you can do and see, not how the code works.

## Installation

- `npx @mdless/cli@latest` runs mdless without installing anything, and it always runs the latest version.
- You can also install it with `npm install -g @mdless/cli`.
- mdless needs Node.js 20.17 or newer.
- When a fix or a new feature is merged, a new version goes to npm right away.

## Setup

- `mdless init` copies the default `orchestrator` agent into `.mdless/agents/`.
- The `orchestrator` agent works through your GitHub issues and pull requests: it implements, reviews and fixes the work, and it leaves the merge to you.
- `mdless init` does not replace a file that already exists, so your edits stay.
- `mdless init` tells git to ignore the worktrees and the `.mdless-evidence/` folder.

## Agents

- An agent is a markdown file in `.mdless/agents/`, and its file name is the agent name.
- `mdless agent <name>` runs the agent once.
- `mdless agent <name> --loop` runs the agent forever, with a 60-second wait between runs.
- `mdless agent <name> --loop <n>` runs the agent `<n>` times, with the same wait.
- `mdless agent <name> --every 10m` runs the agent forever, with a 10-minute wait between runs. You can use seconds, minutes, hours or days, eg `30s`, `2h`, `1d` or `1h30m`.
- `--every` and `--loop <n>` work together: `--every 1h --loop 3` runs the agent three times, one hour apart.
- Between runs, mdless shows the time of the next run.
- If a run fails, the loop continues with the next run.
- `mdless agent` with no name shows a list of your agents, and you pick one.
- If the agent name does not exist, mdless shows the agents that you have.
- mdless runs Claude Code with permission prompts turned off, so an agent can run commands and change files without asking you.
- mdless tells every agent that no human is watching. The agent does not stop to ask questions, and it picks a reasonable default.
- If an agent is blocked, it writes what it needs in `.mdless/learnings/` and exits.

## Learnings

- When an agent starts, mdless tells it to read the notes in `.mdless/learnings/`.
- mdless tells every agent to save useful findings in that folder before it finishes.
- mdless also tells every agent to update or delete notes that are old or wrong.
- You can also write notes in that folder yourself.

## Terminal output

- You see the work of the agent live: its messages, its tool calls, short tool results, and its thinking.
- Each type of tool has its own color.
- Each line starts with the time.
- Each run ends with a summary of the turns, the duration, and the cost.
- mdless does not save this output to a file. When you close the terminal, it is gone.

## Evidence

- PRs opened by an agent include screenshots or a diagram, and the output of the checks.
- `mdless evidence render <html> <png>` turns an HTML page into a PNG, with Chrome in the background.
- `mdless evidence publish <png...>` uploads the images to a separate `mdless-evidence` branch and prints the lines to paste in the PR. Your PR stays clean.
- If an agent cannot make an image, it says why in the PR.
- `mdless init` tells git to ignore `.mdless-evidence/`, where agents keep the images.

## Other

- `mdless` with no command shows a menu with `init` and `exit`.
- `mdless --version` shows the version, and `mdless --help` shows the commands.
- When an agent starts, mdless plays a short random sound. It plays once per command, not before each run of a loop.

## Desktop app

The desktop app is in development and not released yet.

- On the first start, mdless finds the git repositories in your home folder, the most recent first, and you pick the projects to add.
- You can search the repositories by name, folder or GitHub repository.
- You can add more projects later with the + next to "Projects".
- Right-click a project in the sidebar to open its folder, pick which external trackers to sync (`Sources…`), or remove it from mdless (your repository on disk is never touched).
- Click `Sync` (or `Save & sync` inside `Sources`) to run a read-only Claude session that pulls open, available items (unassigned or assigned to you) from the toggled sources (GitHub Issues, Sentry, Linear, Jira — using whatever CLIs or MCP servers Claude already has access to, with zero API keys or URLs to configure in mdless) straight into `Backlog`, and cleans up untouched `Backlog` items that were closed, deleted, or assigned to someone else remotely.
- Imported tasks keep a clickable source pill (`GitHub #42`, `Sentry`, `Linear ENG-42`, `Jira APP-123`) linking back to the original item, are deduplicated automatically, and deleting an imported task dismisses it so future syncs won't bring it back.
- Tasks in `Backlog` show a `Plan` button (in the list and inside the task page) that runs the planner agent on the request/issue and moves it to `Plan` ready to `Launch`.
- mdless keeps your projects and their tasks in `~/.mdless`, one Markdown file per task: the front matter holds the task fields, the body is its plan. Tasks saved in the old `plans/` folder move to `tasks/` on startup. It never writes in your repositories.
- A built-in "No project" workspace (`~/`) is always available in the sidebar for general machine tasks not tied to a repository.
- The tasks page shows the tasks of all projects, or of one project, grouped by stage: Backlog, Plan, Build, Review, Shipping and Done.
- Each task shows its project, its title, its number of phases, how many steps are done, where the request came from and when the file last changed.
- Done is folded by default. Click a stage to fold or unfold it.
- "New task" takes your prompt (and pasted or dropped images, stored in the shared `~/.mdless/assets/` store), first runs a fast Claude Haiku call that reads both your text and attached images to set a 5–6 word verb-first title right away, then runs a read-only Claude planner agent to inspect the codebase, images, and request and write the implementation plan while showing a live loading indicator.
- In the "New task" dialog, the "Create task" button shows its shortcut (`⌘↵` on macOS, `Ctrl+↵` elsewhere).
- Clicking a task opens its read-only implementation plan inside mdless (with embedded images), where you can follow progress, change its stage, or ask the planner agent to regenerate it.
- In the `Plan` stage, hover a line of the plan (the title, a phase, a step or a paragraph) and click the `+` on its left to comment on it. Write what should change and press `Send` (or `⌘↵`). The agent that wrote the plan gets your comment right away, in the same Claude session, so it keeps its context. It rewrites the plan while the page shows "Revising your plan". One comment per send.
- Comments also show in `Agent activity`, as history. Older tasks with no planning session start a new one, with the current plan as context.
- Long plans and long task lists scroll, while the header with `← Tasks`, `Plan`/`Launch`/`Merge` and the stage select stays fixed.
- Tasks in the `Plan` stage with a ready plan show a `Launch` button (in the list, in the task page header, and at the end of the plan) that creates an isolated git worktree in `~/.mdless/worktrees/`, runs an autonomous Claude build agent end-to-end, checks off steps live, opens a pull request by default with screenshots or a diagram and the output of the checks, and moves the task to `Review`.
- Inside a task view, a collapsed-by-default `Agent activity` drawer lets you inspect what the agent did or is doing live whenever you want, without cluttering the normal view.
- `Agent activity` shows the real thread of the agent, as a conversation: its full messages in Markdown, each tool call on one line with what it works on (the command, the file, the pattern), and the output of each tool one click away. Failed tools and errors stand out in red, with the error open. While the agent runs, it follows the end. Works the same for plan, build and merge runs. The banner above keeps the friendly status.
- Closing the app stops the agents still running and notes `Interrupted: the app was closed` in their activity. A task left in `Build` or `Shipping` with no agent shows `Agent stopped` in the list and `The agent stopped` in the task, with `Resume` (continues the same Claude session where it stopped, or starts over when the session is gone) and `Back to Plan` (`Back to Review` for a merge).
- Right-click a task in the list to regenerate its 5–6 word title (re-reading the task text and attached images, with a live loading indicator) or delete it. mdless asks before deleting, removes the task file, its agent activity and its agent threads from `~/.mdless`, and stops the agent if one is running. Your repository, branch and worktree are never touched.
- Clicking a PR pill opens the PR description right inside mdless (use `⌘+click` / `Ctrl+click` to open it in your browser). Evidence images show there too, even for private repositories.
- Tasks in `Review` with an open PR show a `Merge` button (in the list, inside the task page, and inside the PR description view) that instructs the agent to check CI, fix conflicts if needed, merge the PR, update your local default branch automatically (cleaning up the task's worktree), and move the task to `Done`.
- When a task file changes, the page updates on its own.
- One button at the bottom of the sidebar toggles between light and dark. Light is the default. The change applies right away and is kept in `~/.mdless/settings.json`.
