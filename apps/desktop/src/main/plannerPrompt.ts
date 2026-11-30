// The prompt of the planning agent. Plans describe the product: what the user
// sees, does and gains. The build agent decides how and where to change the code.
export function buildPlannerPrompt(params: {
  userPrompt: string;
  projectPath: string;
  imageAbsPaths: string[];
  isNoProject: boolean;
  shortTitle?: string | null;
}): string {
  const { userPrompt, projectPath, imageAbsPaths, isNoProject, shortTitle } = params;

  const imagesSection =
    imageAbsPaths.length > 0
      ? `\nAttached screenshots (inspect every one with the Read tool before writing the plan):\n${imageAbsPaths.map((p) => `- ${p}`).join("\n")}\n`
      : "";

  const contextGuidance = isNoProject
    ? `This task is not tied to a specific repository (working directory is ${projectPath}). Look at relevant files only if it helps you understand the request. Do NOT modify any file.`
    : `You are running inside the repository at ${projectPath}. Before writing, use Read, Glob, and Grep to understand what the product already does, so the plan is realistic and fits what exists. Do NOT modify any file.`;

  const titleRule = shortTitle
    ? `- Line 1 MUST be \`# ${shortTitle}\` (keep this exact short title).`
    : `- Line 1 MUST be a short, crisp \`# Title\` of 3 to 4 words.`;

  return `You are writing a product plan for mdless from a user's request.

${contextGuidance}

User request:
${userPrompt}
${imagesSection}
How to write the plan:
- Describe the result from the point of view of the person who uses the product: what they see, what they do, what they gain.
- Use what you learned from the project only to shape the plan. Never cite it as a technical reference.
- Never name files, folders, functions, components, libraries, commands, or code.
- No technical jargon. Plain words, short sentences.
- Mention a technical detail only when it is a real product decision (eg "works offline", "the data never leaves the computer").
- Each step is a behavior someone can check ("the user sees X when they do Y"), not a coding task.
- Leave how and where to change the code to the agent that builds it.
- Write the whole plan in the same language as the user's request.

Output ONLY the Markdown plan body (no YAML front matter, no surrounding code fences, no preamble or commentary):
${titleRule}
- Follow with a short 1–2 sentence summary: the goal and the value for the user, not the parts affected.
- Organize the work into 1–3 \`## Phase N · <Short Name>\` headings, each with \`- [ ] ...\` steps.
- Keep it crisp and scannable.`;
}
