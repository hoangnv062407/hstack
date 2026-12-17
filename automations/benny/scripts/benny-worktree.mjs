#!/usr/bin/env node

import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateConfig } from './preflight.mjs';

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

function runShell(cmd, cwd, step) {
  const result = spawnSync(cmd, {
    cwd,
    shell: true,
    encoding: 'utf8',
    windowsHide: true
  });
  if (result.error) {
    throw new Error(`step: ${step} failed to start (${result.error.message})`);
  }
  if (result.status !== 0) {
    const combined = [result.stderr, result.stdout].filter(Boolean).join('\n').trim();
    const tail = combined.length > 1500 ? combined.slice(-1500) : combined;
    throw new Error(`step: ${step} exited with code ${result.status}${tail ? `\n${tail}` : ''}`);
  }
}

function isInside(root, target) {
  const tail = relative(root, target);
  return Boolean(tail) && tail !== '..' && !tail.startsWith(`..${sep}`) && !isAbsolute(tail);
}

function loadContext(configPath, workspace) {
  validateConfig(configPath, { cwd: workspace });
  const data = JSON.parse(readFileSync(configPath, 'utf8'));
  const repoRel = data.repository.localPath ?? data.repository.github.split('/')[1];
  const repoPath = resolve(workspace, repoRel);
  const topLevel = git(repoPath, ['rev-parse', '--path-format=absolute', '--show-toplevel']);
  if (relative(realpathSync(repoPath), realpathSync(topLevel)) !== '') {
    throw new Error(`Repository path ${repoPath} is not a Git repository root.`);
  }
  const worktreeRoot = resolve(workspace, data.worktree?.root ?? '.benny-worktrees');
  return { data, repoPath, worktreeRoot };
}

function assertLinkedWorktree(worktreePath, expectedRepoPath) {
  if (!existsSync(worktreePath)) {
    throw new Error(`Worktree path does not exist: ${worktreePath}`);
  }
  const resolved = realpathSync(worktreePath);
  const [top, gitDir, commonDir] = git(resolved, [
    'rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'
  ]).split(/\r?\n/);
  if (relative(resolved, realpathSync(top)) !== '' || !relative(realpathSync(gitDir), realpathSync(commonDir))) {
    throw new Error(`Path is not a linked Git worktree: ${worktreePath}`);
  }
  if (expectedRepoPath) {
    const repoCommon = git(realpathSync(expectedRepoPath), ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (relative(realpathSync(commonDir), realpathSync(repoCommon)) !== '') {
      throw new Error(`Worktree ${worktreePath} does not belong to repository ${expectedRepoPath}.`);
    }
  }
  return resolved;
}

function assertRealNodeModules(worktreePath) {
  const nodeModulesPath = join(worktreePath, 'node_modules');
  const stats = lstatSync(nodeModulesPath, { throwIfNoEntry: false });
  if (!stats) return false;
  if (stats.isSymbolicLink()) {
    throw new Error(`Shared or symlinked node_modules is forbidden in worktree: ${nodeModulesPath}`);
  }
  return stats.isDirectory();
}

function inspectOverrideAssets(worktreePath, assets = []) {
  return assets.map(relativePath => {
    const absolutePath = join(worktreePath, relativePath);
    return { relativePath, absolutePath, exists: existsSync(absolutePath) };
  });
}

function resolveBaseRef(repoPath, baseBranch) {
  const remoteRef = `origin/${baseBranch}`;
  try {
    git(repoPath, ['rev-parse', '--verify', remoteRef]);
    return remoteRef;
  } catch {
    return baseBranch;
  }
}

function resolveTarget(data, worktreePath, targetName) {
  const defaultInstall = pm => (pm === 'pnpm' ? 'pnpm install --frozen-lockfile --prefer-offline' : 'npm ci --prefer-offline --no-audit --no-fund');
  const topInstall = data.worktree?.installCommand ?? defaultInstall(data.worktree?.packageManager);
  const topBuild = data.worktree?.buildCommand ?? null;
  const topAssets = data.worktree?.overrideAssets ?? [];
  if (!targetName) {
    return { target: null, targetDir: worktreePath, installCommand: topInstall, buildCommand: topBuild, overrideAssets: topAssets };
  }
  const targets = data.worktree?.targets ?? {};
  const entry = Object.hasOwn(targets, targetName) ? targets[targetName] : null;
  if (!entry) {
    const available = Object.keys(targets).join(', ') || '(none)';
    throw new Error(`Unknown worktree target '${targetName}'. Available targets: ${available}`);
  }
  const targetDir = entry.cwd ? resolve(worktreePath, entry.cwd) : worktreePath;
  if (relative(worktreePath, targetDir) !== '' && !isInside(worktreePath, targetDir)) {
    throw new Error(`Worktree target '${targetName}' cwd escapes worktree root: ${targetDir}`);
  }
  const installCommand = entry.installCommand ?? (entry.packageManager ? defaultInstall(entry.packageManager) : topInstall);
  const buildCommand = entry.buildCommand !== undefined ? entry.buildCommand : topBuild;
  const overrideAssets = entry.overrideAssets ?? topAssets;
  return { target: targetName, targetDir, installCommand, buildCommand, overrideAssets };
}

export function buildWorktree(configPath, worktreePath, { workspace = process.cwd(), target } = {}) {
  const { data, repoPath } = loadContext(configPath, workspace);
  const resolved = assertLinkedWorktree(worktreePath, repoPath);
  const resolvedTarget = resolveTarget(data, resolved, target);
  if (typeof resolvedTarget.buildCommand !== 'string' || !resolvedTarget.buildCommand.trim()) {
    throw new Error('Configure worktree.buildCommand (or target.buildCommand) in benny-config before building.');
  }
  runShell(resolvedTarget.buildCommand, resolvedTarget.targetDir, 'build');
  const overrideAssets = inspectOverrideAssets(resolved, resolvedTarget.overrideAssets);
  return {
    worktreePath: resolved,
    target: resolvedTarget.target,
    targetDir: resolvedTarget.targetDir,
    buildCommand: resolvedTarget.buildCommand,
    overrideAssets
  };
}

function copyLocalDevConfig(repoPath, worktreePath) {
  const candidates = ['.env', 'shopify.app.toml', join('.shopify', 'project.json')];
  const copied = [];
  for (const rel of candidates) {
    const src = join(repoPath, rel);
    const dest = join(worktreePath, rel);
    if (!existsSync(src) || existsSync(dest)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    copied.push(rel.replace(/\\/g, '/'));
  }
  return copied;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function syncSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function prepareLockPath(worktreeRoot, repoPath, runName) {
  return join(worktreeRoot, `.${basename(repoPath)}-${runName}.prepare.lock`);
}

function acquirePrepareLock(lockPath, { timeoutMs = 15 * 60 * 1000, pollMs = 250 } = {}) {
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      const fd = openSync(lockPath, 'wx');
      try {
        writeSync(fd, String(process.pid));
      } finally {
        closeSync(fd);
      }
      return () => {
        rmSync(lockPath, { force: true });
      };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      let ownerPid = NaN;
      try {
        ownerPid = Number(readFileSync(lockPath, 'utf8').trim());
      } catch {
        ownerPid = NaN;
      }
      if (!isPidAlive(ownerPid)) {
        rmSync(lockPath, { force: true });
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for worktree prepare lock: ${lockPath}`);
      }
      syncSleep(pollMs);
    }
  }
}

export function prepareWorktree(configPath, runName, { workspace = process.cwd(), install = true, build = false, target, lockTimeoutMs } = {}) {
  if (!runName || !/^[a-zA-Z0-9._-]+$/.test(runName)) {
    throw new Error('Provide a valid runName matching /^[a-zA-Z0-9._-]+$/.');
  }
  const { data, repoPath, worktreeRoot } = loadContext(configPath, workspace);
  const worktreePath = join(worktreeRoot, `${basename(repoPath)}-${runName}`);
  const release = acquirePrepareLock(prepareLockPath(worktreeRoot, repoPath, runName), lockTimeoutMs ? { timeoutMs: lockTimeoutMs } : undefined);
  try {
    let reused = false;
    const baseRef = resolveBaseRef(repoPath, data.repository.baseBranch);

    if (existsSync(worktreePath)) {
      assertLinkedWorktree(worktreePath, repoPath);
      assertRealNodeModules(worktreePath);
      reused = true;
    } else {
      mkdirSync(worktreeRoot, { recursive: true });
      git(repoPath, ['worktree', 'add', '--detach', worktreePath, baseRef]);
    }

    const resolvedWorktree = realpathSync(worktreePath);
    const copiedLocalConfig = copyLocalDevConfig(repoPath, resolvedWorktree);
    const resolvedTarget = resolveTarget(data, resolvedWorktree, target);
    const baselineSha = git(resolvedWorktree, ['rev-parse', 'HEAD']);

    let installed = false;
    let installSkipped;
    if (install) {
      const hasRealNodeModules = assertRealNodeModules(resolvedTarget.targetDir);
      if (reused && hasRealNodeModules) {
        installSkipped = 'already_installed';
      } else {
        runShell(resolvedTarget.installCommand, resolvedTarget.targetDir, 'install');
        installed = true;
      }
    }

    let built = false;
    if (build && typeof resolvedTarget.buildCommand === 'string' && resolvedTarget.buildCommand.trim()) {
      runShell(resolvedTarget.buildCommand, resolvedTarget.targetDir, 'build');
      built = true;
    }
    const overrideAssets = inspectOverrideAssets(resolvedWorktree, resolvedTarget.overrideAssets);

    return {
      repoPath,
      worktreePath: resolvedWorktree,
      target: resolvedTarget.target,
      targetDir: resolvedTarget.targetDir,
      availableTargets: Object.keys(data.worktree?.targets ?? {}),
      baseRef,
      baselineSha,
      reused,
      installed,
      ...(installSkipped ? { installSkipped } : {}),
      built,
      copiedLocalConfig,
      overrideAssets
    };
  } finally {
    release();
  }
}

export function cleanupUnusedWorktree(configPath, runName, { workspace = process.cwd(), lockTimeoutMs } = {}) {
  if (!runName || !/^[a-zA-Z0-9._-]+$/.test(runName)) {
    throw new Error('Provide a valid runName matching /^[a-zA-Z0-9._-]+$/.');
  }
  const { data, repoPath, worktreeRoot } = loadContext(configPath, workspace);
  const worktreePath = join(worktreeRoot, `${basename(repoPath)}-${runName}`);
  const release = acquirePrepareLock(prepareLockPath(worktreeRoot, repoPath, runName), lockTimeoutMs ? { timeoutMs: lockTimeoutMs } : undefined);
  try {
    if (!existsSync(worktreePath)) {
      return { removed: false, reason: 'not_found', worktreePath };
    }
    if (!existsSync(join(worktreePath, '.git'))) {
      removeWorktree(configPath, worktreePath, { workspace });
      return { removed: true, reason: 'orphaned', worktreePath };
    }
    const status = git(worktreePath, ['status', '--porcelain']);
    if (status) {
      return { removed: false, reason: 'has_local_changes', worktreePath };
    }
    const branch = git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (branch === 'HEAD') {
      const headSha = git(worktreePath, ['rev-parse', 'HEAD']);
      const baseSha = git(repoPath, ['rev-parse', resolveBaseRef(repoPath, data.repository.baseBranch)]);
      if (headSha !== baseSha) {
        return { removed: false, reason: 'has_local_changes', worktreePath };
      }
    } else {
      let unpushedCount = 1;
      try {
        unpushedCount = Number(git(worktreePath, ['rev-list', '--count', '@{u}..HEAD']));
      } catch {
        unpushedCount = 1;
      }
      if (!Number.isFinite(unpushedCount) || unpushedCount > 0) {
        return { removed: false, reason: 'has_local_changes', worktreePath };
      }
    }
    removeWorktree(configPath, worktreePath, { workspace });
    return { removed: true, reason: 'clean', worktreePath };
  } finally {
    release();
  }
}

export function removeWorktree(configPath, worktreePath, { workspace = process.cwd() } = {}) {
  const { repoPath, worktreeRoot } = loadContext(configPath, workspace);
  const resolvedRoot = existsSync(worktreeRoot) ? realpathSync(worktreeRoot) : resolve(worktreeRoot);
  const resolvedTarget = existsSync(worktreePath) ? realpathSync(worktreePath) : resolve(worktreePath);
  if (!isInside(resolvedRoot, resolvedTarget)) {
    throw new Error(`Refusing to remove path outside worktree root (${resolvedRoot}): ${resolvedTarget}`);
  }
  try {
    git(repoPath, ['worktree', 'remove', '--force', resolvedTarget]);
  } catch {
    // On Windows, `git worktree remove --force` often deletes `.git` and fails with
    // "Directory not empty" when `node_modules` is present, or fails if `.git` is already gone.
  }
  if (existsSync(resolvedTarget)) {
    try {
      rmSync(resolvedTarget, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch {
      // Fallback below for Windows long paths / transient locks.
    }
    if (existsSync(resolvedTarget) && process.platform === 'win32') {
      try {
        execFileSync('cmd.exe', ['/d', '/s', '/c', `rmdir /s /q "${resolvedTarget}"`], {
          windowsHide: true,
          stdio: 'ignore'
        });
      } catch {
        // Checked below.
      }
    }
  }
  git(repoPath, ['worktree', 'prune']);
  if (existsSync(resolvedTarget)) {
    throw new Error(`Failed to remove worktree directory (files may be locked by another process): ${resolvedTarget}`);
  }
  return { removed: true, worktreePath: resolvedTarget };
}

function parseFlags(args) {
  let install = true;
  let build = false;
  let target;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--no-install') install = false;
    else if (arg === '--build') build = true;
    else if (arg === '--target' && args[i + 1]) target = args[++i];
    else if (arg.startsWith('--target=')) target = arg.slice(9);
    else throw new Error(`Unknown option: ${arg}`);
  }
  return { install, build, target };
}

function main([action, configPath, subject, ...rest]) {
  const workspace = process.env.HSTACK_BENNY_WORKSPACE || process.cwd();
  if (action === 'prepare' && configPath && subject) {
    const { install, build, target } = parseFlags(rest);
    console.log(JSON.stringify(prepareWorktree(configPath, subject, { workspace, install, build, target })));
    return;
  }
  if (action === 'build' && configPath && subject) {
    const { target } = parseFlags(rest);
    console.log(JSON.stringify(buildWorktree(configPath, subject, { workspace, target })));
    return;
  }
  if (action === 'remove' && configPath && subject && rest.length === 0) {
    console.log(JSON.stringify(removeWorktree(configPath, subject, { workspace })));
    return;
  }
  throw new Error('Usage: benny-worktree.mjs prepare <config> <name> [--target <name>] [--no-install] [--build] | build <config> <worktree> [--target <name>] | remove <config> <worktree>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
