# mdless

Mind less, ship more. Agent loops and plans from Markdown files.

## Product philosophy

- **Opinionated, minimal configuration:** pick strong defaults instead of exposing knobs or settings.
- **Built for builders, not engineers:** hide git plumbing, file paths, and agent wiring behind clear actions (`New task`, `Launch`).
- **Maximize autonomous agent runtime:** once a builder approves a plan and clicks `Launch`, the agent runs end-to-end autonomously in an isolated git worktree (`~/.mdless/worktrees/<project>/<task>`), checks off plan steps, verifies tests/builds, and opens a PR by default, with visual evidence (screenshots or a diagram) and the output of the checks.
- **Learn from open-source references:** when unsure how to solve a desktop, Electron, or agent-orchestration problem, check well-crafted open-source projects like T3 Code for proven patterns and UX conventions.

## Layout

One repository with three parts, as Bun workspaces:

- `apps/cli`: the `@mdless/cli` package on npm. Runs agents written as Markdown files.
- `apps/desktop`: the desktop app (Electron, React). Lists your projects and their tasks.
- `packages/core`: `@mdless/core`, the code both apps share: finding git repositories, the projects in `~/.mdless`, and reading tasks. Not published. The desktop app bundles it.

Tool versions are in `mise.toml`. Run `mise run setup` at the root: it installs Bun and Node, then the dependencies. T3 Code runs it on every new worktree.

From the root, `bun run typecheck`, `bun run test` and `bun run build` run in every part. `bun run e2e` runs the end-to-end tests of the desktop app. CI runs all four on every pull request and every push to `main`. Merging a pull request stops the run of the pull request.

## Desktop app

`bun run desktop` at the root starts the app with hot reload. On macOS it runs a copy of Electron.app named `mdless` (made once, in `apps/desktop/node_modules/.cache`), so the menu bar and the Dock show `mdless`, not `Electron`.

- Several worktrees can run the app at once. Vite picks the next free port.
- They all share your real data in `~/.mdless`. To keep a copy apart, run `MDLESS_HOME=/some/folder bun run desktop`.

The local file system is the source of truth. The app has no server and no database:

- `~/.mdless/projects/<slug>/project.json`: a project, which is a git repository on this computer that the user added.
- `~/.mdless/projects/<slug>/tasks/*.md`: the tasks of that project, one file each. They live outside the repository, so planning never touches the code. On startup, the app renames an old `plans/` folder to `tasks/`.
- `~/.mdless/assets/<checksum>.<ext>`: generic content-addressed blob store (like Active Storage) referenced via `asset://<key>` from any entity.
- `~/.mdless/worktrees/<project>/<task>`: isolated git worktrees created only when launching a build agent (never during planning).
- `~/.mdless/runs/<project>/<task>.jsonl`: append-only agent activity log shown in a collapsed drawer inside the task view, as the agent's thread. Each line has `at`, `kind` (`status`, `text`, `tool`, `tool_result`, `error` or `comment`) and `text`. A `tool` line also has `id`, `tool` and `input` (what it works on); a `tool_result` line has the same `id`, the output (cut to 4 KB) as `text`, and `isError`. Older lines with only `kind` and `text` still show.
- `~/.mdless/threads/<project>/<task>/<id>.json`: the agent threads of a task, one file each: `id` (the Claude session id), `agent` (`claude`), `kind` (`plan`, `build` or `merge`), `cwd` (where the session ran; `claude --resume` only finds it from there), `createdAt`, `updatedAt`. The planner saves its session as a thread. A comment on a plan line resumes the latest `plan` thread (the `resume` option of the Agent SDK). The build and merge agents save theirs on their first event, so `Resume` can continue a task they left in `Build` or `Shipping` (eg the app was closed).
- `~/.mdless/settings.json`: app-wide preferences, today only `theme` (`light` or `dark`). Missing or broken file means `{ "theme": "light" }`. The main process sets `nativeTheme.themeSource`, and `styles.css` follows `prefers-color-scheme`.
- `MDLESS_HOME` replaces `~/.mdless`, for tests and demos.
- `MDLESS_CLAUDE` replaces the `claude` command that agents run, for tests.
- `MDLESS_HEADLESS=1` keeps the window hidden and out of the Dock, for tests.

A task is the main entity. It is a Markdown file: the front matter holds the task fields, and the body is its plan. The first `#` heading is the title, each `##` heading starts a phase, and each `- [ ]` or `- [x]` line is a step. The front matter holds `status` (`backlog`, `plan`, `build`, `review`, `shipping` or `done`) and `source` (where the request came from). The app watches `~/.mdless` and updates when a file changes.

The window never reads files itself. It calls the main process through `window.mdless` (`src/preload/index.ts`, typed in `src/shared/api.ts`). Code that the CLI could use too goes in `packages/core`, with tests.

The agents (plan, build, merge, revise) run Claude Code through the Agent SDK (`@anthropic-ai/claude-agent-sdk`), in `src/main/planner.ts`. Each run keeps its session open while the agent works, so `sendToRun` can add a message to it. The SDK runs the `claude` on your `PATH` (or `MDLESS_CLAUDE`), not its own bundled copy.

### End-to-end tests

`bun run e2e` builds the app and runs the tests in `apps/desktop/e2e/` with Playwright. Each test starts the real app in Electron and uses it like a user.

- Tests run headless: the window stays hidden and never takes focus, so you can keep working.
- Each test gets its own temp folder: `HOME`, `MDLESS_HOME` and a log of the agent calls. Your files and `~/.mdless` are never touched.
- `MDLESS_CLAUDE` points to `e2e/fake-claude.sh`, which answers right away with a fixed plan. Agent runs go to `e2e/fake-claude.mjs`, which speaks the protocol of the Agent SDK. The tests spend no tokens. The setup refuses to start the app without it.
- Seed projects and tasks with the `sandbox` fixture in `e2e/fixtures.ts`, then call `launch()`.
- Name test files `*.e2e.ts`, so `bun test` skips them.
- Each test saves a screenshot of the app at its end, in `.mdless-evidence/e2e/` (ignored by git).
- CI runs them on Linux, with `xvfb-run` as the screen. It uploads the screenshots, and the Playwright report on failure.
- Add a test when you add or change a flow in the app.

### Pull requests

Every PR that changes the desktop app shows the e2e screenshots of the flows it touches:

- Run `bun run e2e`, then `mdless evidence publish .mdless-evidence/e2e/<file>.png ...` (or `node apps/cli/bin.mjs evidence publish ...`).
- Paste the printed `![alt](url)` lines in a `## Evidence` section of the PR body, with one short caption each.
- Show the same screenshots in your chat reply too, as Markdown images with the absolute path of each PNG (eg `![Create a task](/abs/path/.mdless-evidence/e2e/<file>.png)`), so the user sees them without opening the PR.
- No test covers the change yet? Add one first, so the screenshot comes from it.
- Also add a `## Checks` section with the results of typecheck, test, build and e2e.

No tool or agent attribution in PR descriptions or commit messages: no "🤖 Generated with Claude Code" footer, no `Co-Authored-By:` trailer for an agent.

## CLI

The CLI lives in `apps/cli`. Run its checks from that folder.

In development, `bin.mjs` runs the TypeScript in `src/` directly with `tsx`, so there is no build step. The published package is different: `bun run build` bundles `src/` and all dependencies into one file, `dist/index.js`, and the package `bin` points to it. The package has no runtime dependencies, so `npx @mdless/cli@latest` starts fast.

Files that the CLI reads at runtime (`assets/*.mp3`, `src/agents/prompts/`) are found from `PACKAGE_ROOT` in `src/paths.ts`. Keep `src/paths.ts` directly in `src/`, and add new runtime files to `files` in `package.json`.

### Setup

Symlink the CLI into a directory on your `PATH` that is **not** tied to a Node version. `npm link` installs into the *current* Node version's global bin, so with `nvm`/`.nvmrc` the `mdless` command vanishes the moment you `cd` into a project pinned to a different Node version. A plain symlink avoids that:

```bash
mkdir -p ~/.local/bin              # ensure the dir exists and is on your PATH
ln -sf "$(pwd)/apps/cli/bin.mjs" ~/.local/bin/mdless
```

`bin.mjs` runs under whatever Node is active and resolves `tsx` + `src/` by its own path, so `mdless` works from any folder under any Node version.

### Testing

After making changes, test by running `mdless` in any terminal - changes are reflected immediately.

Checks of the CLI, run in `apps/cli` (CI runs all of them on every pull request and before every release):

```bash
bun run typecheck   # tsc --noEmit
bun run test        # bun test
bun run build       # bundle src/ into dist/index.js
bun run smoke       # npm pack, install the tarball in a temp folder, run mdless --version, init and agent
```

`bun run smoke` uses a fake `claude` command, so it costs nothing.

Unit tests use `bun test`. Test files sit next to the code they test, as `*.test.ts`.

### Documentation

Always update `README.md` after changing the code, so the docs and behavior stay in sync.

Always update `FEATURES.md` when you add, change, or remove a feature. It lists all features in plain English.

Whenever you change the data model (files/folders in `~/.mdless`, front matter fields, `project.json` schema, or core entity types), draw a clean ERD highlighting the diff (added, changed, and removed entities/fields) and show it to the user.

### Releasing

Do not publish by hand. Only the CLI is published. Every push to `main` (eg a merged pull request) runs `.github/workflows/publish.yml`. It runs the checks of every part, so each commit shows its status. If they pass, semantic-release reads the commit messages since the last release and picks the next version:

| Commit                                               | Release                  |
| ---------------------------------------------------- | ------------------------ |
| `fix(cli): ...`, `perf(cli): ...`                    | patch (1.2.3 -> 1.2.4)   |
| `feat(cli): ...`                                     | minor (1.2.3 -> 1.3.0)   |
| `feat(cli)!: ...`, or a `BREAKING CHANGE:` footer    | major (1.2.3 -> 2.0.0)   |
| `chore`, `docs`, `refactor`, `test`, `build`, `ci`   | no release               |

Only commits that change a file in `apps/cli` or `packages/core` count, since the CLI bundles the core (`apps/cli/scripts/release-commits.mjs`, set in `apps/cli/.releaserc.json`). A merge that only changes the desktop app gives no release, whatever its title. Tags stay `vX.Y.Z`.

The highest one wins: a merge with one `feat` and three `fix` commits gives a minor. The type must be in lowercase: `Feat(cli):` gives no release. The type `revert` also gives no release.

Merge pull requests with squash merge. The pull-request title then becomes the commit message on `main`, so the title decides the release. `.github/workflows/pr-title.yml` checks the title on every pull request and shows the release it will give. Run the same check locally with `sh scripts/check-pr-title.sh "<title>"`. Its tests are in `apps/cli/scripts/release.test.ts`.

Every title has a scope: what the change touches. Several scopes are separated by a comma, eg `feat(cli,desktop): ...`. The allowed scopes (in `scripts/check-pr-title.sh`):

- `cli`: the CLI (`apps/cli`)
- `desktop`: the desktop app (`apps/desktop`)
- `core`: the shared code (`packages/core`)
- `ci`: GitHub workflows and release scripts, eg `chore(ci): ...`
- `deps`: dependencies
- `repo`: the rest, eg root files, docs and agent skills

The scope never decides the release, the changed files do. So a wrong scope can never skip or trigger one. The scope only trims the release notes: a commit whose scopes name neither `cli` nor `core` is left out of them, eg a `fix(desktop): ...` that also touched `packages/core`.

After it picks the version, semantic-release publishes to npm (trusted publishing, no token), and creates the git tag `vX.Y.Z` and a GitHub Release with the notes.

The version in `package.json` stays `0.0.0-development` in git. semantic-release writes the real version only into the published package, so it never commits to `main`. The last released version is the latest `v*` git tag.

### Undoing a bad release

npm lets you remove a version only in rare cases, and a version number can never be used again. So publish a new version instead.

- Fix it or revert it in a pull request titled `fix(cli): ...`, eg `fix(cli): revert "feat(cli): add --every"`. Do not keep the default GitHub title `Revert "..."`: it gives no release, and the title check fails. After the merge, CI publishes a new patch in a few minutes.
- If users must stop getting the bad version right now, point `latest` back to the last good version by hand (needs your npm login): `npm dist-tag add @mdless/cli@<good version> latest`. `npx @mdless/cli@latest` then runs that version. The next release moves `latest` forward again.

## Commands

- `mdless` - Interactive mode with command menu
- `mdless init` - Copy default agent prompts into `.mdless/agents/`
- `mdless agent <name>` - Run the agent in `.mdless/agents/<name>.md` once
- `mdless agent <name> --loop` - Run the agent on repeat forever (`--loop <n>` runs it `<n>` times)
- `mdless agent <name> --every <interval>` - Run the agent on repeat, waiting `<interval>` (eg `10m`) between runs
- `mdless evidence render <html> <png>` - Render an HTML file to a PNG with headless Chrome
- `mdless evidence publish <png...>` - Push images to the `mdless-evidence` branch and print `![alt](url)` lines for the PR body

## Agent skills

Skills live in `.agents/skills/` (Codex). `.claude/skills` is a symlink to it (Claude Code).

Copied from Theo's [t3dotgg/tstack](https://github.com/t3dotgg/tstack) at `11e37a7` (MIT, see `.agents/skills/LICENSE-tstack`):

- `sol-loop`: say "sol loop". Reviews the change with GPT Sol in rounds until both agree.
- `full-send`: say "full send". Proves, reviews, files, babysits and merges a PR unattended.
- `full-stop`: say "full stop". Same as `full-send`, but stops with the PR ready to merge.
- `file-pr`, `babysit-pr`, `leaving-pr-comments`: used by the ones above.

To update, copy the folders again from tstack. Keep local changes small, so updates stay easy.
