# mdless

**Mind less, ship more.** Agent loops and plans from plain Markdown files.

- **[CLI](apps/cli)**: `npx @mdless/cli@latest` runs Claude Code agents written as Markdown files, once, on a loop or on a schedule.
- **[Desktop app](apps/desktop)**: finds the git repositories on your computer and shows the plans of each project in one list, from the backlog to done. In development.

## Plans are Markdown files

A plan lives in `~/.mdless/projects/<project>/plans/`, outside your repository:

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

The planner agent writes plans about the product, not the code: what the user sees, does and gains, with steps you can check. The build agent picks how to change the code.

The title, the phases and the tasks come from the Markdown. `status` puts the plan in a stage: `backlog`, `plan`, `build`, `review`, `shipping` or `done`. Edit the file in any editor and the app updates.

To delete a task, use `Delete` in the task view, or right-click it in the list. mdless stops its agent and removes the plan and its activity log from `~/.mdless`. Your repository, branch and worktree stay as they are.

## Development

```bash
mise install   # Bun and Node, from mise.toml
bun install
bun run desktop   # start the desktop app
```

See [AGENTS.md](AGENTS.md) for the layout of the repository and how to release.

## License

MIT
