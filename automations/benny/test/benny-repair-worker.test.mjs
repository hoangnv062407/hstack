import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const worker = fileURLToPath(new URL('../scripts/benny-repair-worker.mjs', import.meta.url));

test('Benny repair workers enforce their read and edit scope on tool calls', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'benny-worker-'));
  const root = join(folder, 'worktree');
  const outside = join(folder, 'outside');
  await mkdir(root);
  await mkdir(outside);
  await mkdir(join(root, '.claude'));
  await writeFile(join(root, 'inside.ts'), 'export {}');
  await symlink(outside, join(root, 'escape'), 'junction');

  function call(role, tool, input) {
    const response = spawnSync(process.execPath, [worker, 'check-scope'], {
      env: { ...process.env, HSTACK_BENNY_WORKER_ROOT: root, HSTACK_BENNY_WORKER_ROLE: role },
      input: JSON.stringify({ tool_name: tool, tool_input: input }), encoding: 'utf8'
    });
    assert.ifError(response.error);
    return response.status;
  }

  assert.equal(call('investigate', 'Read', { file_path: join(root, 'inside.ts') }), 0);
  assert.equal(call('investigate', 'Glob', { pattern: '../outside/**' }), 2);
  assert.equal(call('investigate', 'Write', { file_path: join(root, 'inside.ts') }), 2);
  assert.equal(call('implement', 'Write', { file_path: join(root, 'new', 'file.ts') }), 0);
  assert.equal(call('implement', 'Write', { file_path: join(root, 'escape', 'new.ts') }), 2);
  assert.equal(call('implement', 'Edit', { file_path: join(root, '.claude', 'settings.json') }), 2);
  assert.equal(call('implement', 'Read', { file_path: join(root, '.env.local') }), 2);
  assert.equal(call('implement', 'Bash', { command: 'git push' }), 2);
});
