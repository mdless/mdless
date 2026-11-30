// Runs electron-vite with a copy of Electron.app named "mdless" on macOS.
//
// macOS takes the name in the menu bar and the Dock from the app bundle, so
// the stock Electron.app always shows "Electron". The copy is made once per
// Electron version, as an APFS clone when possible, in node_modules/.cache.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "mdless";
const BUNDLE_ID = "io.mdless.desktop.dev";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));

function devApp() {
  const electronDir = dirname(require.resolve("electron/package.json"));
  const version = JSON.parse(readFileSync(join(electronDir, "package.json"), "utf8")).version;
  const cache = join(root, "node_modules", ".cache", "mdless-electron");
  const app = join(cache, `${NAME}.app`);
  const exe = join(app, "Contents", "MacOS", "Electron");
  const stamp = join(cache, "version");
  if (existsSync(exe) && existsSync(stamp) && readFileSync(stamp, "utf8") === version) return exe;

  rmSync(cache, { recursive: true, force: true });
  mkdirSync(cache, { recursive: true });
  const source = join(electronDir, "dist", "Electron.app");
  try {
    execFileSync("cp", ["-Rc", source, app]);
  } catch {
    execFileSync("cp", ["-R", source, app]);
  }

  const plist = join(app, "Contents", "Info.plist");
  const set = (key, value) => execFileSync("plutil", ["-replace", key, "-string", value, plist]);
  set("CFBundleName", NAME);
  set("CFBundleDisplayName", NAME);
  set("CFBundleIdentifier", BUNDLE_ID);
  try {
    writeIcon(join(app, "Contents", "Resources", "electron.icns"), cache);
  } catch {
    // The Dock icon is also set at runtime, so a missing .icns is fine.
  }
  // Info.plist is part of the signature, so sign the copy again.
  execFileSync("codesign", ["--force", "--sign", "-", app], { stdio: "ignore" });
  writeFileSync(stamp, version);
  return exe;
}

function writeIcon(icns, cache) {
  const iconset = join(cache, "icon.iconset");
  mkdirSync(iconset);
  const png = join(root, "resources", "icon.png");
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = String(size * scale);
      const out = join(iconset, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`);
      execFileSync("sips", ["-z", px, px, png, "--out", out], { stdio: "ignore" });
    }
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", icns]);
  rmSync(iconset, { recursive: true, force: true });
}

const env = { ...process.env };
if (process.platform === "darwin" && !env.ELECTRON_EXEC_PATH) env.ELECTRON_EXEC_PATH = devApp();

const child = spawn("electron-vite", process.argv.slice(2), { cwd: root, env, stdio: "inherit" });
child.on("exit", (code, signal) => (signal ? process.kill(process.pid, signal) : process.exit(code ?? 0)));
