import { currentBranch, excludeEvidenceDir, publishEvidence, renderHtmlToPng } from "@mdless/core";

function fail(err: unknown): never {
  console.error(`✗ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

export async function evidenceRenderCommand(html: string, png: string, options: { width?: number; height?: number }) {
  try {
    await excludeEvidenceDir(process.cwd()).catch(() => {});
    const out = await renderHtmlToPng(html, png, options);
    console.log(`✓ rendered ${out}`);
  } catch (err) {
    fail(err);
  }
}

export async function evidencePublishCommand(files: string[], options: { branch?: string }) {
  try {
    const cwd = process.cwd();
    const branch = options.branch ?? (await currentBranch(cwd));
    const urls = await publishEvidence(cwd, branch, files);
    // One Markdown image per line, ready to paste into the PR body.
    for (const url of urls) {
      const name = decodeURIComponent(url.split("/").pop() ?? "evidence").replace(/\.[^.]+$/, "");
      console.log(`![${name}](${url})`);
    }
  } catch (err) {
    fail(err);
  }
}
