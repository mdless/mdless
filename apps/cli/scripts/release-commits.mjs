// semantic-release plugin: picks the version and writes the notes from the
// commits that change the CLI. The CLI bundles packages/core, so a change
// there is a change of the CLI too.
import { execFileSync } from "node:child_process";
import { analyzeCommits as analyze } from "@semantic-release/commit-analyzer";
import { generateNotes as notes } from "@semantic-release/release-notes-generator";

const PATHS = ["apps/cli/", "packages/core/"];
const OPTIONS = { preset: "conventionalcommits" };

function changesCli(hash, cwd) {
  const files = execFileSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", hash], {
    cwd,
    encoding: "utf8",
  });
  return files.split("\n").some((file) => PATHS.some((path) => file.startsWith(path)));
}

function onlyCli(context) {
  const commits = context.commits.filter((commit) => changesCli(commit.hash, context.cwd));
  context.logger.log("Found %s commits that change the CLI since the last release", commits.length);
  return { ...context, commits };
}

export const analyzeCommits = (_config, context) => analyze(OPTIONS, onlyCli(context));
export const generateNotes = (_config, context) => notes(OPTIONS, onlyCli(context));
