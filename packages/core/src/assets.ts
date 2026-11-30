import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { mdlessHome } from "./home.ts";

export const ASSET_PROTOCOL = "asset://";

export type AssetInput = {
  name?: string;
  mimeType: string;
  data: Uint8Array;
};

export type StoredAsset = {
  key: string;
  ref: string;
  path: string;
  mimeType: string;
  byteSize: number;
  checksum: string;
};

export type AssetData = {
  key: string;
  mimeType: string;
  data: Uint8Array;
  byteSize: number;
};

export function assetsDir(home = mdlessHome()): string {
  return join(home, "assets");
}

export function extensionForMime(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/svg+xml":
      return "svg";
    case "image/png":
      return "png";
    default:
      return "bin";
  }
}

export function mimeForExtension(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    default:
      return "application/octet-stream";
  }
}

const VALID_KEY = /^[a-z0-9][a-z0-9_-]*\.[a-z0-9]+$/i;

export function parseAssetKey(refOrKey: string): string | null {
  const key = refOrKey.startsWith(ASSET_PROTOCOL) ? refOrKey.slice(ASSET_PROTOCOL.length) : refOrKey;
  return VALID_KEY.test(key) ? key : null;
}

export function resolveAssetPath(refOrKey: string, home = mdlessHome()): string | null {
  const key = parseAssetKey(refOrKey);
  if (!key) return null;
  return join(assetsDir(home), key);
}

// Content-addressed generic blob store at ~/.mdless/assets/<checksum>.<ext>,
// inspired by Active Storage. Identical blobs deduplicate automatically.
export async function saveAsset(input: AssetInput, home = mdlessHome()): Promise<StoredAsset> {
  const checksum = createHash("sha256").update(input.data).digest("hex");
  const ext = extensionForMime(input.mimeType);
  const key = `${checksum.slice(0, 16)}.${ext}`;
  const dir = assetsDir(home);
  const filePath = join(dir, key);

  await mkdir(dir, { recursive: true });
  try {
    await stat(filePath);
  } catch {
    await writeFile(filePath, input.data);
  }

  return {
    key,
    ref: `${ASSET_PROTOCOL}${key}`,
    path: filePath,
    mimeType: input.mimeType,
    byteSize: input.data.byteLength,
    checksum,
  };
}

export async function readAsset(refOrKey: string, home = mdlessHome()): Promise<AssetData | null> {
  const key = parseAssetKey(refOrKey);
  if (!key) return null;
  const filePath = join(assetsDir(home), key);
  try {
    const buf = await readFile(filePath);
    const data = new Uint8Array(buf);
    return { key, mimeType: mimeForExtension(filePath), data, byteSize: data.byteLength };
  } catch {
    return null;
  }
}
