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
- Right-click a project in the sidebar to open its folder or remove it from mdless (your repository on disk is never touched).
- mdless keeps your projects and their plans in `~/.mdless`. It never writes in your repositories.
- A built-in "No project" workspace (`~/`) is always available in the sidebar for general machine tasks not tied to a repository.
- The tasks page shows the tasks of all projects, or of one project, grouped by stage: Backlog, Plan, Build, Review, Shipping and Done.
- Each task shows its project, its title, its number of phases, how many steps are done, where the request came from and when the file last changed.
- Done is folded by default. Click a stage to fold or unfold it.
- "New task" takes your prompt (and pasted or dropped images, stored in the shared `~/.mdless/assets/` store), first runs a fast Claude Haiku call to set a 3–4 word title right away, then runs a read-only Claude planner agent to inspect the codebase and write the implementation plan while showing a live loading indicator.
- In the "New task" dialog, the "Create task" button shows its shortcut (`⌘↵` on macOS, `Ctrl+↵` elsewhere).
- Clicking a task opens its read-only implementation plan inside mdless (with embedded images), where you can follow progress, change its stage, or ask the planner agent to regenerate it.
- Long plans and long task lists scroll, while the header with `← Tasks`, `Launch` and the stage select stays fixed.
- Tasks in the `Plan` stage with a ready plan show a `Launch` button (both in the list and inside the task view) that creates an isolated git worktree in `~/.mdless/worktrees/`, runs an autonomous Claude build agent end-to-end, checks off steps live, opens a pull request by default with screenshots or a diagram and the output of the checks, and moves the task to `Review`.
- Inside a task view, a collapsed-by-default `Agent activity` drawer lets you inspect what the agent did or is doing live whenever you want, without cluttering the normal view.
- Delete a task with `Delete` in the task view, or right-click it in the list and pick `Delete task`. mdless asks first. It removes the plan and its agent activity from `~/.mdless`, and stops the agent if one is running. Your repository, branch and worktree are never touched.
- Clicking a PR pill opens the PR description right inside mdless (use `⌘+click` / `Ctrl+click` to open it in your browser). Evidence images show there too, even for private repositories.
- When a plan file changes, the page updates on its own.
- The theme picker at the bottom of the sidebar switches between System, Light and Dark. The change applies right away and is kept in `~/.mdless/settings.json`. With System, the app follows macOS when it switches between light and dark.
