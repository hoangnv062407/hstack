#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const dist = join(root, "dist");
const benny = "automations/benny";
const marker = ".hstack-generated";
const claudeMarketplace = "hstack-local";
const claudePluginId = "hstack@" + claudeMarketplace;
const claudeManifest = ".claude-plugin/plugin.json";
const targets = {
  cursor: { skills: "skills", agents: "agents", docs: "hstack", modelRule: "~/.cursor/rules/hstack-models.mdc" },
  "claude-code": { skills: "skills", agents: "agents", docs: "hstack", modelRule: "~/.claude/rules/hstack-models.md" },
  codex: { skills: ".agents/skills", agents: ".codex/agents", docs: ".agents/hstack", modelRule: ".agents/hstack/hstack-models.md" },
  antigravity: { skills: ".agents/skills", agents: ".agents/agents", docs: ".agents/hstack", modelRule: ".agents/hstack/hstack-models.md" },
  "command-code": { skills: ".commandcode/skills", agents: ".commandcode/agents", docs: ".commandcode/hstack", modelRule: "~/.commandcode/hstack/hstack-models.md" },
};
const installs = {
  cursor: "From the hstack source, run `node scripts/setup.mjs`, or copy this plugin directory to `~/.cursor/plugins/local/hstack/` and enable hstack in Customize.",
  "claude-code": "From the hstack source, run `node scripts/setup.mjs` to build and install `hstack@hstack-local` at user scope. To test this folder without installing, start a session with `claude --plugin-dir <path-to-this-directory>`.",
  codex: "From the hstack source, run `node scripts/setup.mjs`. To install by hand, copy `.agents/` and `.codex/agents/` into the target workspace and merge the provided guidance into the workspace's `AGENTS.md`.",
  antigravity: "From the hstack source, run `node scripts/setup.mjs`. To install by hand, copy `.agents/` into the target workspace and merge the provided `.agents/AGENTS.md` guidance. Start a new session in that workspace.",
  "command-code": "From the hstack source, run `node scripts/setup.mjs` to sync `hstack-*` skills and agents into `~/.commandcode/skills/` and `~/.commandcode/agents/`, with docs in `~/.commandcode/hstack/`. To install in one workspace instead, copy this folder's `.commandcode/` into the workspace root and merge the provided `.commandcode/AGENTS.md` guidance.",
};

function walk(directory, source = false) {
  return readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    if (source && [".DS_Store", "node_modules"].includes(entry.name)) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return walk(path, source);
    if (entry.isFile()) return [path];
    throw new Error("Unsupported filesystem entry: " + path);
  });
}

function portableRelative(from, to) {
  return relative(from, to).split(sep).join("/");
}

function splitDocument(text, file) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!match) throw new Error("Missing frontmatter in " + file);
  const name = /^name:\s*["']?([a-z0-9-]+)["']?\s*$/m.exec(match[1])?.[1];
  const description = /^description:[ \t]*(.+)$/m.exec(match[1])?.[1]?.trim();
  if (!name || !description) throw new Error("Missing name or description in " + file);
  return { name, description, metadata: match[1].replaceAll("\r\n", "\n"), body: match[2] };
}

function readText(file) {
  return readFileSync(join(root, file), "utf8");
}

function installedName(name) {
  return { "hoang-mode": "hstack-mode", "hoang-help": "hstack-help", "setup-hstack": "hstack-setup" }[name]
    ?? "hstack-" + name;
}

function scanSkills(directory, support) {
  return readdirSync(join(root, directory), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => {
    const name = entry.name;
    const file = posix.join(directory, name, "SKILL.md");
    const document = splitDocument(readText(file), file);
    if (document.name !== name || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || installedName(name).length > 64) {
      throw new Error("Invalid skill name in " + file);
    }
    return { name, support, directory: join(root, directory, name) };
  });
}

const skills = [...scanSkills("core/skills", false), ...scanSkills(benny + "/skills", true)];
const names = new Map(skills.map(({ name }) => [name, installedName(name)]));
if (names.size !== skills.length || new Set(names.values()).size !== skills.length) throw new Error("Duplicate skill name");

const invocationNames = new Map();
for (const [source, installed] of names) {
  invocationNames.set(source, installed);
  invocationNames.set(installed, installed);
}
const skillReferences = new RegExp(
  "(^|[\\s`('\"\\[])[/$]("
    + [...invocationNames.keys()].sort((a, b) => b.length - a.length).join("|")
    + ")(?![\\w-])",
  "g",
);
const linkPattern = /\]\(([^)\s]+)\)/g;

function skillInvocation(platform, name) {
  return { "claude-code": "/hstack:" + name, codex: "$" + name }[platform] ?? "/" + name;
}

function qualifyClaudeNames(text) {
  return text.replace(/(?<!hstack:)\bhstack-(hoang-agent|comment-sicko|helpscout-agent)\b/g, "hstack:hstack-$1");
}

function rewriteMarkdown(text, target, markdownPath) {
  const rewritten = text
    .replaceAll("~/.cursor/rules/hstack-models.mdc", target.modelRule)
    .replaceAll(".cursor/skills/", target.workspaceSkills ?? ".cursor/skills/")
    .replace(skillReferences, (_, prefix, token) => prefix + skillInvocation(target.platform, invocationNames.get(token)))
    .replace(/\b(?:hoang-mode|hoang-help|setup-hstack|hoang-agent|comment-sicko)\b/g, (name, offset, input) => {
      if (input.slice(Math.max(0, offset - 7), offset) === "hstack-") return name;
      return installedName(name);
    })
    .replaceAll("principle-<title>", "hstack-principle-<title>");
  return (target.platform === "claude-code" ? qualifyClaudeNames(rewritten) : rewritten)
    .replace(linkPattern, (link, href) => {
      if (href === "hstack-harness") return "](" + posix.relative(posix.dirname(markdownPath), target.docs + "/harness.md") + ")";
      const sharedPlaybook = /^\.\.\/\.\.\/\.\.\/\.\.\/core\/skills\/hstack-mode\/(playbooks\/.+)$/.exec(href)?.[1];
      if (sharedPlaybook) {
        const destination = posix.join(target.skills, names.get("hoang-mode"), sharedPlaybook);
        return "](" + posix.relative(posix.dirname(markdownPath), destination) + ")";
      }
      const guide = /^(?:\.\.\/){2,4}(docs\/.+)$/.exec(href)?.[1];
      if (guide) {
        return "](" + posix.relative(posix.dirname(markdownPath), posix.join(target.docs, guide)) + ")";
      }
      if (!href.startsWith("../")) return link;
      return "](" + href.replace(/^((?:\.\.\/)+)([^/]+)(?=\/)/, (_, prefix, name) => prefix + (names.get(name) ?? name)) + ")";
    });
}

function renderDocs(files, target) {
  const sourceRoot = join(root, "docs");
  const outputRoot = posix.join(target.docs, "docs");
  copyTree(files, sourceRoot, outputRoot, (local, output, bytes) => {
    if (!local.endsWith(".md")) return bytes;
    const segments = local.split("/");
    const candidates = [...new Set([local, segments[0] === "vi" ? segments.slice(1).join("/") : local])];
    return bytes.toString("utf8").replace(linkPattern, (link, href) => {
      if (!href.startsWith("../")) return link;
      const [, file, suffix] = /^(.*?)([?#].*)?$/.exec(href);
      for (const candidate of candidates) {
        const source = posix.join("docs", posix.dirname(candidate), file);
        const [first, second, third, ...rest] = source.split("/");
        let destination;
        if (first === "adapters") destination = posix.join(target.docs, second);
        if (first === "automations" && second === "benny") destination = posix.join(target.docs, "benny", third, ...rest);
        if (first === "core" && second === "skills" && names.has(third)) {
          destination = posix.join(target.skills, names.get(third), ...rest);
        }
        if (destination) return "](" + posix.relative(posix.dirname(output), destination) + (suffix ?? "") + ")";
      }
      return link;
    });
  });
}

function append(files, path, contents, executable = false) {
  if (files.has(path)) throw new Error("Duplicate generated file: " + path);
  files.set(path, { bytes: Buffer.isBuffer(contents) ? contents : Buffer.from(contents), executable });
}

function copyTree(files, source, destination, transform) {
  for (const path of walk(source, true)) {
    const local = portableRelative(source, path);
    const output = posix.join(destination, local);
    const bytes = readFileSync(path);
    const contents = transform ? transform(local, output, bytes) : bytes;
    const executable = (lstatSync(path).mode & 0o111) !== 0 || bytes.subarray(0, 2).toString() === "#!";
    append(files, output, contents, executable);
  }
}

function renderSkill(files, skill, target) {
  const name = names.get(skill.name);
  copyTree(files, skill.directory, posix.join(target.skills, name), (local, path, bytes) => {
    if (!path.endsWith(".md")) return bytes;
    const text = bytes.toString("utf8");
    if (local !== "SKILL.md") return rewriteMarkdown(text, target, path);
    const { metadata, body } = splitDocument(text, path);
    let metadataText = metadata.replace(/^name:.*$/m, "name: " + name);
    if (target.platform === "command-code" && skill.support) {
      metadataText = metadataText.split("\n")
        .filter(line => !/^disable-model-invocation:[ \t]*true[ \t]*$/.test(line)).join("\n")
        .replace(/\n+$/, "");
    }
    const frontmatter = rewriteMarkdown(metadataText, target, path);
    const docs = posix.relative(posix.dirname(path), target.docs);
    const guide = "Read the [harness adapter](" + docs + "/harness.md) before following this skill.";
    const policy = skill.support ? "\n\nRead the [Benny policy](" + docs + "/benny/policy.md) and [workflow setup](" + docs + "/benny/README.md)." : "";
    const workspaceHint = target.platform === "command-code"
      ? "\n\nIf `read_file` rejects `~/.commandcode/hstack/...` as outside the workspace and `hstack/` exists in the workspace, read the same files from `hstack/dist/command-code/.commandcode/hstack/...` directly."
      : "";
    return "---\n" + frontmatter + "\n---\n\n" + guide + policy + workspaceHint + "\n\n" + rewriteMarkdown(body.trimStart(), target, path);
  });
}

function renderAgents(files, platform, target) {
  for (const file of walk(join(root, "core/agents"), true)) {
    const { name, description, metadata, body } = splitDocument(readFileSync(file, "utf8"), file);
    const agent = installedName(name);
    const path = posix.join(target.agents, agent + (platform === "codex" ? ".toml" : ".md"));
    const instructions = rewriteMarkdown(body.trim(), target, path);
    const summary = rewriteMarkdown(description, target, path);
    if (platform === "codex") {
      const permissions = name === "comment-sicko" ? 'sandbox_mode = "read-only"\n' : "";
      append(files, path, "name = " + JSON.stringify(agent) + "\ndescription = " + JSON.stringify(summary)
        + "\n" + permissions + "developer_instructions = " + JSON.stringify(instructions) + "\n");
    } else {
      const fields = platform === "cursor" ? metadata.split("\n").filter(line => /^(?:model|is_background):/.test(line))
        : platform === "antigravity" ? ["subagent: true", "mainAgent: false"]
        : platform === "command-code" ? [
          "tools: " + JSON.stringify(name === "hoang-agent" ? "*" : "read_file, read_directory, grep, glob"),
          ...(name === "hoang-agent" ? ["background: true"] : []),
        ] : [];
      append(files, path, ["---", "name: " + agent, "description: " + JSON.stringify(summary), ...fields, "---", "", instructions, ""].join("\n"));
    }
  }
}

function manifest(file) {
  const text = readText("manifests/" + file);
  JSON.parse(text);
  return text;
}

function render(platform, layout) {
  const target = { ...layout, platform, workspaceSkills: platform === "claude-code" ? ".claude/skills/" : layout.skills.startsWith(".") ? layout.skills + "/" : ".cursor/skills/" };
  const files = new Map();
  for (const skill of skills) renderSkill(files, skill, target);
  renderAgents(files, platform, target);
  for (const name of ["shared", "cursor", "claude-code", "codex", "antigravity", "command-code"]) {
    append(files, posix.join(target.docs, name + ".md"), readText("adapters/" + name + ".md"));
  }
  const sharedWorkspace = platform === "codex" || platform === "antigravity";
  const adapter = sharedWorkspace
    ? "Select the [Codex](codex.md) or [Antigravity](antigravity.md) adapter for the active host."
    : "Read the [" + platform + " adapter](" + platform + ".md).";
  append(files, posix.join(target.docs, "harness.md"), "# Active harness\n\n" + adapter + "\n");
  for (const folder of ["templates", "scripts"]) {
    copyTree(files, join(root, benny, folder), posix.join(target.docs, "benny", folder));
  }
  for (const name of ["README.md", "FOR_AGENTS.md", "policy.md"]) {
    const destination = posix.join(target.docs, "benny", name);
    append(files, destination, rewriteMarkdown(readText(benny + "/" + name), target, destination));
  }
  renderDocs(files, target);
  append(files, "README.md", "# hstack for " + platform + "\n\n"
    + installs[platform] + "\n\n"
    + "Read the [English user guide](" + target.docs + "/docs/README.md), [Vietnamese guide](" + target.docs + "/docs/vi/README.md), [harness adapter](" + target.docs + "/harness.md), and [Benny workflow](" + target.docs + "/benny/README.md).\n"
    + "Run the engineering router to choose a playbook for code changes, reviews, or verification. Start with Benny setup to connect your existing Chrome session and identify the staging preview for support requests.\n"
    + "From the hstack source, `node scripts/setup.mjs` (or `npm run setup`) checks Node.js, creates `.env`, builds, and installs into every detected harness.\n"
    + "This distribution is generated by `node scripts/build-harnesses.mjs` from the hstack source.\n");
  append(files, "LICENSE", readText("LICENSE"));
  if (platform === "cursor") append(files, ".cursor-plugin/plugin.json", manifest("cursor-plugin.json"));
  if (platform === "claude-code") {
    append(files, ".claude-plugin/plugin.json", manifest("claude-plugin.json"));
    append(files, ".claude-plugin/marketplace.json", manifest("claude-marketplace.json"));
  }
  if (platform === "codex" || platform === "antigravity") {
    append(files, platform === "codex" ? "AGENTS.md" : ".agents/AGENTS.md",
      "# hstack\n\nRead the [harness adapter](" + (platform === "codex" ? target.docs : "hstack") + "/harness.md) when using a bundled hstack skill.\n");
  }
  if (platform === "command-code") {
    append(files, ".commandcode/AGENTS.md",
      "# hstack\n\nRead the [harness adapter](hstack/harness.md) when using a bundled hstack skill.\n");
  }
  return files;
}

function stampClaudeBuild(tree) {
  const hash = createHash("sha256");
  for (const path of [...tree.keys()].sort()) {
    const { bytes, executable } = tree.get(path);
    hash.update(JSON.stringify([path, bytes.length, executable]) + "\n").update(bytes);
  }
  const file = tree.get(claudeManifest);
  const plugin = JSON.parse(file.bytes);
  const separator = plugin.version.includes("+") ? "." : "+";
  plugin.version += separator + "build." + hash.digest("hex").slice(0, 12);
  tree.set(claudeManifest, { ...file, bytes: Buffer.from(JSON.stringify(plugin, null, 2) + "\n") });
}

function collect(release) {
  const files = new Map([[marker, { bytes: Buffer.from("Generated by scripts/build-harnesses.mjs\n"), executable: false }]]);
  for (const [platform, target] of Object.entries(targets)) {
    const tree = render(platform, target);
    if (platform === "claude-code" && !release) stampClaudeBuild(tree);
    const directories = new Set();
    for (const path of tree.keys()) {
      for (let directory = posix.dirname(path); directory !== "."; directory = posix.dirname(directory)) {
        directories.add(directory);
      }
    }
    for (const [path, file] of tree) {
      if (path.endsWith(".md")) {
        for (const [, href] of file.bytes.toString("utf8").matchAll(linkPattern)) {
          if (/^(?:[a-z][a-z0-9+.-]*:|[#/])/i.test(href)) continue;
          const destination = posix.join(posix.dirname(path), href.split(/[?#]/, 1)[0]).replace(/\/$/, "");
          if (!tree.has(destination) && !directories.has(destination)) {
            throw new Error(platform + "/" + path + " links to missing " + href);
          }
        }
      }
      files.set(posix.join(platform, path), file);
    }
  }
  return files;
}

function optionalJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
}

function quoteArg(arg) {
  return /[\s"]/.test(arg) ? '"' + arg.replaceAll('"', '\\"') + '"' : arg;
}

function runClaude(args, options) {
  const windows = process.platform === "win32";
  let result = spawnSync(windows ? "claude.exe" : "claude", args, options);
  if (windows && result.error?.code === "ENOENT") {
    result = spawnSync("claude.cmd " + args.map(quoteArg).join(" "), { ...options, shell: true });
  }
  if (result.error?.code === "ENOENT") return undefined;
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Claude Code command failed: claude " + args.join(" "));
  return result;
}

function syncClaudeCode() {
  const home = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
  const plugins = join(home, "plugins");
  const output = join(dist, "claude-code");
  const marketplace = optionalJson(join(plugins, "known_marketplaces.json"))?.[claudeMarketplace];
  const source = marketplace?.source?.path;
  if (marketplace && (marketplace.source?.source !== "directory" || typeof source !== "string" ||
      !lstatSync(source, { throwIfNoEntry: false }) || realpathSync(source) !== realpathSync(output))) {
    console.log("Claude Code: marketplace " + claudeMarketplace + " points elsewhere; skipped.");
    return;
  }
  const installed = () => optionalJson(join(plugins, "installed_plugins.json"))?.plugins?.[claudePluginId]
    ?.find(entry => entry.scope === "user");
  const manifestBytes = readFileSync(join(output, claudeManifest));
  const { version } = JSON.parse(manifestBytes);
  const matches = entry => entry?.version === version && typeof entry.installPath === "string" &&
    lstatSync(join(entry.installPath, claudeManifest), { throwIfNoEntry: false })?.isFile() &&
    readFileSync(join(entry.installPath, claudeManifest)).equals(manifestBytes);
  const options = { cwd: root, stdio: "inherit", windowsHide: true, timeout: 120000 };
  const current = installed();
  if (current && matches(current)) {
    console.log("Claude Code already has HStack " + version + ".");
    return version;
  }
  if (!marketplace) {
    const result = runClaude(
      ["plugin", "install", "hstack", "--marketplace", output, "--scope", "user", "-y"], options);
    if (!result) {
      console.log("Claude Code: `claude` CLI not found; skipped. Enable it in Claude Code or copy "
        + output + " manually.");
      return;
    }
  } else if (!current) {
    runClaude(["plugin", "install", claudePluginId, "--scope", "user", "-y"], options);
  } else {
    runClaude(["plugin", "marketplace", "update", claudeMarketplace], options);
    runClaude(["plugin", "update", claudePluginId, "--scope", "user"], options);
  }
  if (!matches(installed())) throw new Error("Claude Code did not install HStack " + version + ".");
  console.log("Claude Code will load HStack " + version + " in new sessions.");
  return version;
}

function scheduleWatcherUpdate(version) {
  if (process.platform !== "win32" || !process.env.LOCALAPPDATA || !version) return;
  const runDir = join(process.env.LOCALAPPDATA, "hstack-helpscout");
  const receipt = optionalJson(join(runDir, "watch-process.json"));
  if (!receipt || receipt.Build === version) return;

  const launcher = join(dist, "claude-code", "hstack", "benny", "scripts", "watch-helpscout.ps1");
  const updater = spawnSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", launcher, "schedule"
  ], { cwd: root, windowsHide: true, stdio: "inherit", timeout: 30000 });
  if (updater.error) throw updater.error;
  if (updater.status !== 0) throw new Error("Could not schedule the Benny watcher update.");
}

function syncDirectory(sourceDir, targetDir) {
  mkdirSync(targetDir, { recursive: true });
  const existing = new Set(walk(targetDir).map(path => portableRelative(targetDir, path)));
  for (const sourceFile of walk(sourceDir)) {
    const rel = portableRelative(sourceDir, sourceFile);
    existing.delete(rel);
    const bytes = readFileSync(sourceFile);
    const dest = join(targetDir, rel);
    if (lstatSync(dest, { throwIfNoEntry: false })?.isFile() && readFileSync(dest).equals(bytes)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
  for (const stale of existing) {
    rmSync(join(targetDir, stale), { force: true });
  }
}

function syncPrefixedEntries(sourceDir, targetDir, prefix) {
  mkdirSync(targetDir, { recursive: true });
  const expected = new Set();
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    if (!entry.name.startsWith(prefix)) continue;
    expected.add(entry.name);
    const src = join(sourceDir, entry.name);
    const dest = join(targetDir, entry.name);
    if (entry.isDirectory()) {
      syncDirectory(src, dest);
    } else if (entry.isFile()) {
      const bytes = readFileSync(src);
      if (!lstatSync(dest, { throwIfNoEntry: false })?.isFile() || !readFileSync(dest).equals(bytes)) {
        writeFileSync(dest, bytes);
      }
    }
  }
  for (const entry of readdirSync(targetDir, { withFileTypes: true })) {
    if (entry.name.startsWith(prefix) && !expected.has(entry.name)) {
      rmSync(join(targetDir, entry.name), { recursive: true, force: true });
    }
  }
}

function syncCursor() {
  const cursorRoot = join(homedir(), ".cursor");
  if (!lstatSync(cursorRoot, { throwIfNoEntry: false })?.isDirectory()) return;
  const targetDir = join(cursorRoot, "plugins", "local", "hstack");
  syncDirectory(join(dist, "cursor"), targetDir);
  console.log("Synced Cursor plugin to " + targetDir + ".");
}

function syncCodex() {
  const codexRoot = process.env.CODEX_HOME ?? join(homedir(), ".codex");
  if (!lstatSync(codexRoot, { throwIfNoEntry: false })?.isDirectory()) return;
  const agentsRoot = join(homedir(), ".agents");
  const source = join(dist, "codex");
  syncPrefixedEntries(join(source, ".agents", "skills"), join(agentsRoot, "skills"), "hstack-");
  syncDirectory(join(source, ".agents", "hstack"), join(agentsRoot, "hstack"));
  syncPrefixedEntries(join(source, ".codex", "agents"), join(codexRoot, "agents"), "hstack-");
  console.log("Synced Codex skills and agents to " + agentsRoot + " and " + join(codexRoot, "agents") + ".");
}

function syncAntigravity() {
  const agyRoot = join(homedir(), ".gemini", "config");
  if (!lstatSync(agyRoot, { throwIfNoEntry: false })?.isDirectory()) return;
  const source = join(dist, "antigravity", ".agents");
  syncPrefixedEntries(join(source, "skills"), join(agyRoot, "skills"), "hstack-");
  syncDirectory(join(source, "hstack"), join(agyRoot, "hstack"));
  syncPrefixedEntries(join(source, "agents"), join(agyRoot, "agents"), "hstack-");
  console.log("Synced Antigravity skills and agents to " + agyRoot + ".");
}

function syncCommandCode() {
  const commandCodeRoot = join(homedir(), ".commandcode");
  if (!lstatSync(commandCodeRoot, { throwIfNoEntry: false })?.isDirectory()) return;
  const source = join(dist, "command-code", ".commandcode");
  syncPrefixedEntries(join(source, "skills"), join(commandCodeRoot, "skills"), "hstack-");
  syncDirectory(join(source, "hstack"), join(commandCodeRoot, "hstack"));
  syncPrefixedEntries(join(source, "agents"), join(commandCodeRoot, "agents"), "hstack-");
  console.log("Synced Command Code skills and agents to " + commandCodeRoot + ".");
}

function verifyExistingDist() {
  const info = lstatSync(dist, { throwIfNoEntry: false });
  if (!info) return false;
  if (!info.isDirectory() || !lstatSync(join(dist, marker), { throwIfNoEntry: false })?.isFile()) {
    throw new Error("Refusing to replace a directory without the hstack build marker: " + dist);
  }
  return true;
}

function check(files) {
  const diskFiles = new Set(verifyExistingDist() ? walk(dist).map(path => portableRelative(dist, path)) : []);
  const drift = [];
  for (const [path, expected] of files) {
    if (!diskFiles.delete(path) || !readFileSync(join(dist, path)).equals(expected.bytes)
      || (process.platform !== "win32" && ((lstatSync(join(dist, path)).mode & 0o111) !== 0) !== expected.executable)) {
      drift.push(path);
    }
  }
  drift.push(...diskFiles);
  if (drift.length) throw new Error("dist is out of date:\n" + drift.join("\n"));
}

async function moveOutput(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const transient = process.platform === "win32" && ["EACCES", "EBUSY", "EPERM"].includes(error.code);
      if (!transient || attempt === 5) throw error;
      await delay(100 * 2 ** attempt);
    }
  }
}

function syncInPlace(files) {
  const existing = new Set(walk(dist).map(path => portableRelative(dist, path)));
  for (const [path, { bytes, executable }] of files) {
    existing.delete(path);
    const output = join(dist, path);
    if (lstatSync(output, { throwIfNoEntry: false })?.isFile() && readFileSync(output).equals(bytes)) continue;
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, bytes);
    if (executable && process.platform !== "win32") chmodSync(output, 0o755);
  }
  for (const stale of existing) {
    rmSync(join(dist, stale), { force: true });
  }
}

async function publish(files) {
  const previous = verifyExistingDist();
  const workspace = mkdtempSync(join(root, ".hstack-build-"));
  const staging = join(workspace, "next");
  const backup = join(workspace, "previous");
  let preserveBackup = false;
  try {
    for (const [path, { bytes, executable }] of files) {
      const output = join(staging, path);
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(output, bytes);
      if (executable && process.platform !== "win32") chmodSync(output, 0o755);
    }
    if (previous) {
      try {
        await moveOutput(dist, backup);
      } catch (error) {
        if (process.platform === "win32" && ["EACCES", "EBUSY", "EPERM"].includes(error.code)) {
          syncInPlace(files);
          return;
        }
        throw error;
      }
    }
    try {
      await moveOutput(staging, dist);
    } catch (error) {
      if (previous) {
        preserveBackup = true;
        await moveOutput(backup, dist);
        preserveBackup = false;
      }
      throw error;
    }
  } finally {
    const resolved = realpathSync(workspace);
    if (!preserveBackup && dirname(resolved) === root && !isAbsolute(relative(root, resolved))) {
      rmSync(resolved, { recursive: true });
    }
  }
}

try {
  const args = process.argv.slice(2);
  if (new Set(args).size !== args.length || args.some(arg => !["--check", "--release", "--build-only"].includes(arg))) {
    throw new Error("Usage: node scripts/build-harnesses.mjs [--check] [--release] [--build-only]");
  }
  const verify = args.includes("--check");
  const release = args.includes("--release");
  const files = collect(release);
  if (verify) check(files);
  else await publish(files);
  console.log((verify ? "Verified" : "Built") + " " + skills.length + " skills across " + Object.keys(targets).join(", ") + ".");
  if (!verify && !release && !args.includes("--build-only")) {
    scheduleWatcherUpdate(syncClaudeCode());
    syncCursor();
    syncCodex();
    syncAntigravity();
    syncCommandCode();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
