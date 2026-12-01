# mdless

**Mind less, ship more.** Agent loops and plans from plain Markdown files.

- **[CLI](apps/cli)**: `npx @mdless/cli@latest` runs Claude Code agents written as Markdown files, once, on a loop or on a schedule.
- **[Desktop app](apps/desktop)**: finds the git repositories on your computer and shows the tasks of each project in one list, from the backlog to done. In development.

## Tasks are Markdown files

Each task is one Markdown file in `~/.mdless/projects/<project>/tasks/`, outside your repository. The front matter holds the task fields, and the body is its plan:

```markdown
---
status: build
source: zendesk
---

# Let investors download their yearly tax statement as a PDF

## Phase 1 · PDF
- [x] Generate the PDF
- [ ] Add the totals

## Phase 2 · Verify
- [ ] Tests
- [ ] Screenshots before and after
```

The title, the phases and the steps come from the Markdown. `status` puts the task in a stage: `backlog`, `plan`, `build`, `review`, `shipping` or `done`. Edit the file in any editor and the app updates.

Each project can toggle external sources (`GitHub Issues`, `Sentry`, `Linear`, `Jira`) under `Sources`. Clicking `Sync` runs a read-only Claude session that uses your existing Claude tools and MCP connections — no tokens needed in mdless — to pull open items into `Backlog` with one-click `Plan` → `Launch` → `Merge`.

To change a plan, hover one of its lines and click the `+` on its left. Write what should change and press `Send` (or `⌘↵`). The agent that wrote the plan gets your comment in the same Claude session, so it keeps its context, and rewrites the plan. mdless keeps that session as the thread of the task, in `~/.mdless/threads/<project>/<task>/<session id>.json`. Older tasks with no thread start a new session with the plan as context.

To see what the agent does, open `Agent activity` at the end of a task. It shows the agent's messages, each tool it calls (the command, the file) and what the tool returned, live. mdless keeps it in `~/.mdless/runs/<project>/<task>.jsonl`, one entry per line.

The build and merge agents save their session as a thread too, as soon as they start. Agents run inside the app, so closing it stops them, and their log says `Interrupted: the app was closed`. A task left in `Build` or `Shipping` with no agent shows `The agent stopped`, in the list and in the task. `Resume` continues the same Claude session in the worktree, where it stopped. With no session, or one Claude cannot find, it starts the build or merge over. `Back to Plan` (or `Back to Review` for a merge) moves the task back instead.

To delete a task, use `Delete` in the task view, or right-click it in the list. mdless stops its agent and removes the task file, its activity log and its threads from `~/.mdless`. Your repository, branch and worktree stay as they are.

## Pull requests with evidence

Every PR that an mdless agent opens shows that the work is done well:

- UI change: screenshots before and after.
- No UI change: a diagram, written as HTML and rendered to PNG with `mdless evidence render`.
- Always: the results of typecheck, tests and build.

`mdless evidence publish` pushes the images to an orphan `mdless-evidence` branch, so they never show up in the PR diff. The desktop app shows them in the PR view, even for private repositories.

## Development

```bash
mise run setup    # Bun and Node from mise.toml, then bun install
bun run desktop   # start the desktop app
bun run e2e       # end-to-end tests of the desktop app
```

See [AGENTS.md](AGENTS.md) for the layout of the repository and how to release.

## License

MIT
