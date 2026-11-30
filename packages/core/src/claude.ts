// The Claude Code command that agents run. MDLESS_CLAUDE replaces it, so
// tests can point to a fake `claude` and never spend tokens.
export function claudeCommand(env: NodeJS.ProcessEnv = process.env): string {
  return env.MDLESS_CLAUDE || "claude";
}
