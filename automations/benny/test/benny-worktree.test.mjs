import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildWorktree, cleanupUnusedWorktree, prepareWorktree, removeWorktree } from '../scripts/benny-worktree.mjs';

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  GIT_AUTHOR_NAME: 'Test User',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test User',
  GIT_COMMITTER_EMAIL: 'test@example.com'
};

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    env: gitEnv,
    encoding: 'utf8',
    windowsHide: true
  }).trim();
}

function setupFixture() {
  const workspace = mkdtempSync(join(tmpdir(), 'hstack-wt-ws-'));
  const repoDir = join(workspace, 'demo-app');
  mkdirSync(join(repoDir, 'extensions', 'assets'), { recursive: true });
  writeFileSync(join(repoDir, 'README.md'), 'demo\n');
  mkdirSync(join(workspace, 'docs'), { recursive: true });
  writeFileSync(join(workspace, 'docs', 'map.md'), '# map\n');

  git(workspace, ['init', '-b', 'main', 'demo-app']);
  git(repoDir, ['add', '.']);
  git(repoDir, ['commit', '-m', 'init']);
  const headSha = git(repoDir, ['rev-parse', 'HEAD']);

  const configPath = join(workspace, 'demo-app.json');
  writeFileSync(configPath, JSON.stringify({
    repository: { github: 'owner/demo-app', baseBranch: 'main', localPath: 'demo-app' },
    worktree: {
      root: '.benny-worktrees',
      packageManager: 'npm',
      installCommand: 'node -e "require(\'fs\').mkdirSync(\'node_modules\', { recursive: true })"',
      buildCommand: 'node -e "require(\'fs\').mkdirSync(\'extensions/assets\', { recursive: true }); require(\'fs\').writeFileSync(\'extensions/assets/app.min.js\', \'built\')"',
      overrideAssets: ['extensions/assets/app.min.js']
    },
    helpScout: { origin: 'https://secure.helpscout.net', mailbox: 'Team' },
    staging: {
      origin: 'https://staging.example.com',
      marker: { selector: '[data-env]', attribute: 'data-env', value: 'staging' },
      featureMap: 'docs/map.md'
    }
  }));

  return { workspace, repoDir, configPath, headSha };
}

test('prepareWorktree creates, reuses, builds, and removes linked worktree safely', () => {
  const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = gitEnv.GIT_CONFIG_GLOBAL;
  try {
    const { workspace, configPath, headSha } = setupFixture();

    const first = prepareWorktree(configPath, '10-22', { workspace, install: true, build: false });
    assert.equal(first.reused, false);
    assert.equal(first.installed, true);
    assert.equal(first.built, false);
    assert.equal(first.baselineSha, headSha);
    assert.equal(first.overrideAssets[0].exists, false);
    assert.ok(existsSync(join(first.worktreePath, 'node_modules')));

    const second = prepareWorktree(configPath, '10-22', { workspace, install: true, build: false });
    assert.equal(second.reused, true);
    assert.equal(second.installed, false);
    assert.equal(second.installSkipped, 'already_installed');

    const built = buildWorktree(configPath, first.worktreePath, { workspace });
    assert.equal(built.overrideAssets[0].exists, true);
    assert.equal(readFileSync(built.overrideAssets[0].absolutePath, 'utf8'), 'built');

    assert.throws(() => removeWorktree(configPath, workspace, { workspace }), /outside worktree root/);

    const removed = removeWorktree(configPath, first.worktreePath, { workspace });
    assert.equal(removed.removed, true);
    assert.equal(existsSync(first.worktreePath), false);
  } finally {
    if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  }
});

test('prepareWorktree rejects symlinked node_modules in existing worktree', t => {
  const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = gitEnv.GIT_CONFIG_GLOBAL;
  try {
    const { workspace, configPath } = setupFixture();
    const sharedMods = join(workspace, 'shared-nm');
    mkdirSync(sharedMods, { recursive: true });

    const created = prepareWorktree(configPath, '10-99', { workspace, install: false, build: false });
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    try {
      symlinkSync(sharedMods, join(created.worktreePath, 'node_modules'), linkType);
    } catch (error) {
      if (error.code === 'EPERM') {
        t.skip('symlink/junction creation is not permitted in this environment');
        return;
      }
      throw error;
    }

    assert.throws(() => prepareWorktree(configPath, '10-99', { workspace, install: true }), /symlinked node_modules/);
  } finally {
    if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  }
});

test('prepareWorktree and buildWorktree support worktree.targets sub-projects', () => {
  const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = gitEnv.GIT_CONFIG_GLOBAL;
  try {
    const workspace = mkdtempSync(join(tmpdir(), 'hstack-wt-targets-'));
    const repoDir = join(workspace, 'b2b-app');
    mkdirSync(join(repoDir, 'theme-extensions', 'sub-pkg'), { recursive: true });
    mkdirSync(join(repoDir, 'extensions', 'theme-extension', 'assets'), { recursive: true });
    writeFileSync(join(repoDir, 'theme-extensions', 'sub-pkg', 'package.json'), '{"name":"sub-pkg"}\n');
    mkdirSync(join(workspace, 'docs'), { recursive: true });
    writeFileSync(join(workspace, 'docs', 'map.md'), '# map\n');

    git(workspace, ['init', '-b', 'main', 'b2b-app']);
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'init']);

    const configPath = join(workspace, 'b2b-app.json');
    writeFileSync(configPath, JSON.stringify({
      repository: { github: 'owner/b2b-app', baseBranch: 'main', localPath: 'b2b-app' },
      worktree: {
        root: '.benny-worktrees',
        packageManager: 'npm',
        targets: {
          'sub-pkg': {
            cwd: 'theme-extensions/sub-pkg',
            installCommand: 'node -e "require(\'fs\').mkdirSync(\'node_modules\', { recursive: true })"',
            buildCommand: 'node -e "const fs=require(\'fs\'); fs.mkdirSync(\'../../extensions/theme-extension/assets\', { recursive: true }); fs.writeFileSync(\'../../extensions/theme-extension/assets/sub.js\', \'ok\')"',
            overrideAssets: ['extensions/theme-extension/assets/sub.js']
          }
        }
      },
      helpScout: { origin: 'https://secure.helpscout.net', mailbox: 'Team' },
      staging: {
        origin: 'https://staging.example.com',
        marker: { selector: '[data-env]', attribute: 'data-env', value: 'staging' },
        featureMap: 'docs/map.md'
      }
    }));

    assert.throws(
      () => prepareWorktree(configPath, '10-55', { workspace, target: 'missing' }),
      /Available targets: sub-pkg/
    );

    const prepared = prepareWorktree(configPath, '10-56', { workspace, install: true, build: false, target: 'sub-pkg' });
    assert.equal(prepared.target, 'sub-pkg');
    assert.deepEqual(prepared.availableTargets, ['sub-pkg']);
    assert.equal(prepared.installed, true);
    assert.ok(existsSync(join(prepared.targetDir, 'node_modules')));
    assert.equal(existsSync(join(prepared.worktreePath, 'node_modules')), false);
    assert.equal(prepared.overrideAssets[0].exists, false);

    const built = buildWorktree(configPath, prepared.worktreePath, { workspace, target: 'sub-pkg' });
    assert.equal(built.target, 'sub-pkg');
    assert.equal(built.overrideAssets[0].exists, true);
    assert.equal(readFileSync(built.overrideAssets[0].absolutePath, 'utf8'), 'ok');
  } finally {
    if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  }
});

test('prepareWorktree copies untracked local dev config without overwriting existing files', () => {
  const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = gitEnv.GIT_CONFIG_GLOBAL;
  try {
    const { workspace, repoDir, configPath } = setupFixture();
    writeFileSync(join(repoDir, '.env'), 'DATABASE_URL=postgres://local\n');
    writeFileSync(join(repoDir, 'shopify.app.toml'), 'client_id = "dev"\n');
    mkdirSync(join(repoDir, '.shopify'), { recursive: true });
    writeFileSync(join(repoDir, '.shopify', 'project.json'), '{"dev_store_url":"hoang2nd.myshopify.com"}\n');

    const first = prepareWorktree(configPath, 'local-cfg', { workspace, install: false, build: false });
    assert.deepEqual(first.copiedLocalConfig, ['.env', 'shopify.app.toml', '.shopify/project.json']);
    assert.equal(readFileSync(join(first.worktreePath, '.env'), 'utf8'), 'DATABASE_URL=postgres://local\n');
    assert.equal(readFileSync(join(first.worktreePath, 'shopify.app.toml'), 'utf8'), 'client_id = "dev"\n');
    assert.equal(
      readFileSync(join(first.worktreePath, '.shopify', 'project.json'), 'utf8'),
      '{"dev_store_url":"hoang2nd.myshopify.com"}\n'
    );

    writeFileSync(join(first.worktreePath, '.env'), 'DATABASE_URL=postgres://custom\n');
    const second = prepareWorktree(configPath, 'local-cfg', { workspace, install: false, build: false });
    assert.deepEqual(second.copiedLocalConfig, []);
    assert.equal(readFileSync(join(second.worktreePath, '.env'), 'utf8'), 'DATABASE_URL=postgres://custom\n');
  } finally {
    if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  }
});

test('removeWorktree removes worktree with nested node_modules and orphaned directories without .git', () => {
  const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = gitEnv.GIT_CONFIG_GLOBAL;
  try {
    const { workspace, repoDir, configPath } = setupFixture();

    const wt = prepareWorktree(configPath, 'with-nm', { workspace, install: true, build: false });
    mkdirSync(join(wt.worktreePath, 'node_modules', 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(wt.worktreePath, 'node_modules', 'pkg', 'sub', 'index.js'), 'module.exports = 1;\n');

    const removedWt = removeWorktree(configPath, wt.worktreePath, { workspace });
    assert.equal(removedWt.removed, true);
    assert.equal(existsSync(wt.worktreePath), false);
    const worktreeList = git(repoDir, ['worktree', 'list', '--porcelain']);
    assert.equal(worktreeList.includes('with-nm'), false);

    const orphan = prepareWorktree(configPath, 'orphan-dir', { workspace, install: false, build: false });
    execFileSync('node', ['-e', `require('fs').rmSync(${JSON.stringify(join(orphan.worktreePath, '.git'))}, { force: true })`]);
    mkdirSync(join(orphan.worktreePath, 'node_modules', 'leftover'), { recursive: true });
    writeFileSync(join(orphan.worktreePath, 'node_modules', 'leftover', 'file.js'), 'x\n');

    const removedOrphan = removeWorktree(configPath, orphan.worktreePath, { workspace });
    assert.equal(removedOrphan.removed, true);
    assert.equal(existsSync(orphan.worktreePath), false);
    const listAfterOrphan = git(repoDir, ['worktree', 'list', '--porcelain']);
    assert.equal(listAfterOrphan.includes('orphan-dir'), false);
  } finally {
    if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  }
});

test('prepareWorktree waits for live prepare lock and clears stale dead-PID lock', async () => {
  const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = gitEnv.GIT_CONFIG_GLOBAL;
  try {
    const { workspace, configPath } = setupFixture();
    const worktreeRoot = join(workspace, '.benny-worktrees');
    mkdirSync(worktreeRoot, { recursive: true });

    const staleLock = join(worktreeRoot, '.demo-app-stale-lock.prepare.lock');
    writeFileSync(staleLock, '9999999');
    const staleResult = prepareWorktree(configPath, 'stale-lock', { workspace, install: false, build: false });
    assert.equal(staleResult.reused, false);
    assert.equal(existsSync(staleLock), false);

    const liveLock = join(worktreeRoot, '.demo-app-live-lock.prepare.lock');
    const holder = spawn(process.execPath, [
      '-e',
      `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(liveLock)}, String(process.pid)); setTimeout(() => { fs.rmSync(${JSON.stringify(liveLock)}, { force: true }); }, 800);`
    ], { stdio: 'ignore', windowsHide: true });
    while (!existsSync(liveLock)) {
      await new Promise(r => setTimeout(r, 20));
    }

    const startedAt = Date.now();
    const lockedResult = prepareWorktree(configPath, 'live-lock', { workspace, install: false, build: false, lockTimeoutMs: 10000 });
    assert.equal(lockedResult.reused, false);
    assert.ok(Date.now() - startedAt >= 500, 'expected prepareWorktree to wait for live lock release');
    assert.equal(existsSync(liveLock), false);
    await new Promise(resolve => holder.once('close', resolve));
  } finally {
    if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  }
});

test('cleanupUnusedWorktree removes clean worktree and preserves worktrees with uncommitted or unpushed changes', () => {
  const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = gitEnv.GIT_CONFIG_GLOBAL;
  try {
    const { workspace, configPath } = setupFixture();

    const cleanWt = prepareWorktree(configPath, 'clean-run', { workspace, install: false, build: false });
    const cleanRes = cleanupUnusedWorktree(configPath, 'clean-run', { workspace });
    assert.equal(cleanRes.removed, true);
    assert.equal(cleanRes.reason, 'clean');
    assert.equal(existsSync(cleanWt.worktreePath), false);

    const dirtyWt = prepareWorktree(configPath, 'dirty-run', { workspace, install: false, build: false });
    writeFileSync(join(dirtyWt.worktreePath, 'README.md'), 'modified\n');
    const dirtyRes = cleanupUnusedWorktree(configPath, 'dirty-run', { workspace });
    assert.equal(dirtyRes.removed, false);
    assert.equal(dirtyRes.reason, 'has_local_changes');
    assert.equal(existsSync(dirtyWt.worktreePath), true);

    const branchWt = prepareWorktree(configPath, 'branch-run', { workspace, install: false, build: false });
    git(branchWt.worktreePath, ['checkout', '-b', 'fix/test-branch']);
    writeFileSync(join(branchWt.worktreePath, 'new-file.txt'), 'committed\n');
    git(branchWt.worktreePath, ['add', 'new-file.txt']);
    git(branchWt.worktreePath, ['commit', '-m', 'local commit']);
    const branchRes = cleanupUnusedWorktree(configPath, 'branch-run', { workspace });
    assert.equal(branchRes.removed, false);
    assert.equal(branchRes.reason, 'has_local_changes');
    assert.equal(existsSync(branchWt.worktreePath), true);
  } finally {
    if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  }
});
