#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const minimumNode = 22;

const flags = { check: false, skipBuild: false, noEnv: false, help: false };
for (const arg of process.argv.slice(2)) {
  if (arg === "--check") flags.check = true;
  else if (arg === "--skip-build") flags.skipBuild = true;
  else if (arg === "--no-env") flags.noEnv = true;
  else if (arg === "--help" || arg === "-h") flags.help = true;
  else {
    console.error("Unknown option: " + arg);
    process.exit(2);
  }
}

if (flags.help) {
  console.log([
    "Usage: node scripts/setup.mjs [options]",
    "",
    "Checks Node.js, creates .env when missing, builds dist/, and installs hstack",
    "into every harness detected on this machine.",
    "",
    "Options:",
    "  --check       Verify dist/ matches the source; do not build or install.",
    "  --skip-build  Skip the build step and print the setup summary.",
    "  --no-env      Do not create .env from .env.example.",
    "  -h, --help    Show this help.",
  ].join("\n"));
  process.exit(0);
}

const major = Number.parseInt(process.versions.node.split(".")[0], 10);
if (!Number.isFinite(major) || major < minimumNode) {
  console.error("hstack needs Node.js " + minimumNode + " or later. This session runs Node.js " + process.versions.node + ".");
  process.exit(1);
}

const isDirectory = path => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
const hasCommand = name => spawnSync(process.platform === "win32" ? "where" : "which", [name], {
  stdio: "ignore", windowsHide: true,
}).status === 0;

const harnesses = [
  {
    label: "Claude Code",
    present: isDirectory(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")) || hasCommand("claude"),
    help: "/hstack:hstack-help",
  },
  {
    label: "Cursor",
    present: isDirectory(join(homedir(), ".cursor")) || hasCommand("cursor"),
    help: "/hstack-help",
  },
  {
    label: "Codex CLI",
    present: isDirectory(process.env.CODEX_HOME ?? join(homedir(), ".codex")) || hasCommand("codex"),
    help: "$hstack-help",
  },
  {
    label: "Antigravity",
    present: isDirectory(join(homedir(), ".gemini", "config")) || hasCommand("agy"),
    help: "/hstack-help",
  },
  {
    label: "Command Code",
    present: isDirectory(join(homedir(), ".commandcode")) || hasCommand(process.platform === "win32" ? "cmdc" : "cmd"),
    help: "/hstack-help",
  },
];
const detected = harnesses.filter(harness => harness.present);

if (!flags.noEnv && !flags.check) {
  const envFile = join(root, ".env");
  const example = join(root, ".env.example");
  if (!existsSync(envFile) && existsSync(example)) {
    copyFileSync(example, envFile);
    console.log("Created .env from .env.example. Fill in the secret values before running Benny.");
  }
}

if (!flags.skipBuild) {
  const args = [join(root, "scripts", "build-harnesses.mjs")];
  if (flags.check) args.push("--check");
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", windowsHide: true });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log("\nhstack setup summary");
if (flags.check) {
  console.log("Verified dist/ against the source. No harness was changed.");
} else {
  console.log(detected.length
    ? "Detected harnesses: " + detected.map(harness => harness.label).join(", ") + "."
    : "No harness detected. Install one of Claude Code, Cursor, Codex CLI, Antigravity, or Command Code, then rerun this command.");
}

console.log("\nInvocation cheat sheet (the generator writes the matching form into every bundled skill):");
for (const [harness, form] of [
  ["Claude Code", "/hstack:<skill>    e.g. /hstack:hstack-help"],
  ["Cursor", "/hstack-<skill>   e.g. /hstack-help"],
  ["Codex CLI", "$hstack-<skill>   e.g. $hstack-help"],
  ["Antigravity", "/hstack-<skill>   e.g. /hstack-help"],
  ["Command Code", "/hstack-<skill>   e.g. /hstack-help"],
]) console.log("  " + harness.padEnd(12) + form);

if (!flags.check && detected.length) {
  console.log("\nNext steps:");
  console.log("  1. Open a new session in the harness.");
  console.log("  2. Invoke " + detected[0].help + " to confirm the skills loaded.");
  console.log("  3. Invoke the hstack-setup skill to choose per-role models.");
  console.log("  4. For Benny, fill .env and create benny-config/<app>.json (docs/guide/04-benny.md).");
}
