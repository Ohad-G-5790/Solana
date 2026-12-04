import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const eslint = join(dirname(require.resolve("eslint/package.json")), "bin", "eslint.js");
const modules = fileURLToPath(new URL("../node_modules", import.meta.url));
// The shared Next ESLint config loads Next's parser via CommonJS.
// npm can nest the web app's copy of Next when other workspaces use older React.
const env = { ...process.env, NODE_PATH: [modules, process.env.NODE_PATH].filter(Boolean).join(delimiter) };
const result = spawnSync(process.execPath, [eslint, ".", ...process.argv.slice(2)], { env, stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
