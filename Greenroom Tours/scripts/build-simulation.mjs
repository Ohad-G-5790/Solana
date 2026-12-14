#!/usr/bin/env node
// Builds the tour simulation's program: the reviewed source plus simulation/simulation.patch, which sets
// 0.0001 USDC fees, a 50-60% sales target per show and a fast-forward for the clock, and lets any signer pay
// the SOL for purchases and scans. The capstone source is copied, never changed. The result has its own
// program ID and lands in target/simulation/.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."), out = join(root, "target", "simulation"), source = join(out, "source");
const env = { ...process.env, CARGO_INCREMENTAL: "0", CARGO_PROFILE_RELEASE_OPT_LEVEL: "s", CARGO_TARGET_DIR: join(out, "build"), GIT_CEILING_DIRECTORIES: out };
function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit", cwd: source, env, shell: process.platform === "win32" && command !== "git" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const unixLines = (path) => writeFileSync(path, readFileSync(path, "utf8").replaceAll("\r\n", "\n"));
const files = (path) => (statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => files(join(path, name))) : [path]);

rmSync(source, { recursive: true, force: true });
mkdirSync(source, { recursive: true });
for (const name of ["Anchor.toml", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "programs"]) cpSync(join(root, name), join(source, name), { recursive: true });
cpSync(join(root, "simulation", "simulation.patch"), join(out, "simulation.patch"));
for (const path of [...files(join(source, "programs")), join(out, "simulation.patch")]) unixLines(path);
// `npm run build:program` gives a fresh checkout its own program ID; the patch is written against the reviewed one
const reviewed = /^-(declare_id!\(".+"\);)$/m.exec(readFileSync(join(out, "simulation.patch"), "utf8"))[1], lib = join(source, "programs", "greenroom", "src", "lib.rs");
writeFileSync(lib, readFileSync(lib, "utf8").replace(/^declare_id!\(".+"\);$/m, reviewed));
run("git", ["apply", "../simulation.patch"]); // outside a repository, so it stops if the source has moved on

run(env.GREENROOM_CARGO_BUILD_SBF ?? "cargo-build-sbf", [
  "--tools-version", env.GREENROOM_TOOLS_VERSION ?? "v1.57", "--arch", env.GREENROOM_SBPF_ARCH ?? "v3", "--sbf-out-dir", out,
]);
run("cargo", ["test", "--locked", "--lib"]);
run(env.GREENROOM_ANCHOR ?? "anchor", ["idl", "build", "--out", join(out, "greenroom.json")]);
