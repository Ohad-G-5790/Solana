import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
if (!existsSync(new URL("packages/web/out/capstone/index.html", root))) {
  const build = spawnSync("npm", ["run", "build:static", "-w", "@greenroom/web"], {
    cwd: fileURLToPath(root),
    shell: process.platform === "win32",
    stdio: "inherit",
  });
  if (build.error) throw build.error;
  process.exitCode = build.status ?? 1;
}
