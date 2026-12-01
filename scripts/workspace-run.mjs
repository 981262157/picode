import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const scriptName = process.argv[2];
if (!scriptName) {
  console.error("Usage: node scripts/workspace-run.mjs <script-name>");
  process.exit(1);
}

const roots = ["packages", "apps"];
const hasWorkspaces = roots.some((root) => {
  if (!existsSync(root)) return false;
  return readdirSync(root, { withFileTypes: true }).some(
    (entry) => entry.isDirectory() && existsSync(join(root, entry.name, "package.json")),
  );
});

if (!hasWorkspaces) {
  console.log(`No workspace packages found yet; skipping "${scriptName}".`);
  process.exit(0);
}

const result = spawnSync("npm", ["run", scriptName, "--workspaces", "--if-present"], {
  stdio: "inherit",
  shell: process.platform === "win32",
});

process.exit(result.status ?? 1);
