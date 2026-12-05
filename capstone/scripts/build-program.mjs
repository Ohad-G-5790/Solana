#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const env = { ...process.env, CARGO_INCREMENTAL: "0" };
const anchor = env.GREENROOM_ANCHOR ?? "anchor";
const buildSbf = env.GREENROOM_CARGO_BUILD_SBF ?? "cargo-build-sbf";
const toolsVersion = env.GREENROOM_TOOLS_VERSION ?? "v1.57";
// Devnet (Agave 4.x) deploys only SBPF v3 executables; v0 and v2 are rejected by the loader.
const sbpfArch = env.GREENROOM_SBPF_ARCH ?? "v3";
function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit", env, shell: process.platform === "win32" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// A fresh checkout creates a local program keypair. Sync it before generating IDL.
run(anchor, ["keys", "sync"]);
const buildArgs = ["--tools-version", toolsVersion, "--arch", sbpfArch];
if (process.platform === "win32") {
  const toolbin = join(homedir(), ".cache", "solana", toolsVersion, "platform-tools", "rust", "bin");
  if (existsSync(join(toolbin, "rustc.exe"))) {
    env.RUSTC = join(toolbin, "rustc.exe");
    env.PATH = `${toolbin};${env.PATH}`;
    buildArgs.push("--skip-tools-install", "--no-rustup-override");
  }
}
run(buildSbf, buildArgs);
mkdirSync("target/idl", { recursive: true });
run(anchor, ["idl", "build", "--out", "target/idl/greenroom.json"]);
