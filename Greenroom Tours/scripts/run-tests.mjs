#!/usr/bin/env node
import { readdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
const files = ["tests", "client", "private-payments"].flatMap(directory => existsSync(directory) ? readdirSync(directory).filter(name => name.endsWith(".test.mjs")).map(name => `${directory}/${name}`) : []);
const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
