import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(import.meta.url);
const readTools = ['Read', 'Glob', 'Grep'];
const editTools = ['Edit', 'Write'];

function inside(root, target) {
  const tail = relative(root, target);
  return !isAbsolute(tail) && tail !== '..' && !tail.startsWith(`..${sep}`);
}

function privatePath(root, target) {
  return relative(root, target).split(sep).some(part => /^(?:\.git|\.claude|\.mcp\.json|\.env(?:\..*)?)$/i.test(part));
}

function checkScope({ tool_name: tool, tool_input: input }, { HSTACK_BENNY_WORKER_ROOT: root, HSTACK_BENNY_WORKER_ROLE: role }) {
  if (!root || !['investigate', 'implement'].includes(role)) throw new Error('No verified Benny worker scope.');
  const tools = role === 'implement' ? [...readTools, ...editTools] : readTools;
  if (!tools.includes(tool)) throw new Error('This tool belongs to the Benny coordinator.');
  const suppliedPath = tool === 'Glob' || tool === 'Grep' ? input?.path ?? root : input?.file_path;
  if (typeof suppliedPath !== 'string' || !suppliedPath) throw new Error('The worker tool requires a file or folder path.');
  if (tool === 'Glob' && typeof input?.pattern === 'string' &&
      /(?:^[\\/]|^[a-z]:|(?:^|[\\/])\.\.(?:[\\/]|$))/i.test(input.pattern)) {
    throw new Error('The search pattern must be relative to the worktree.');
  }
  const target = resolve(root, suppliedPath);
  if (!inside(root, target) || privatePath(root, target)) throw new Error('The path is outside the worker scope.');

  let ancestor = target;
  while (!lstatSync(ancestor, { throwIfNoEntry: false })) ancestor = dirname(ancestor);
  const resolved = realpathSync(ancestor);
  if (!inside(root, resolved) || privatePath(root, resolved)) throw new Error('The path resolves outside the worker scope.');
}

function worktreeRoot(path) {
  if (!isAbsolute(path)) throw new Error('Provide the absolute path to the run-owned Git worktree.');
  const root = realpathSync(path);
  const [top, gitDir, sharedGitDir] = execFileSync('git', [
    'rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'
  ], { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/);
  if (relative(root, realpathSync(top)) || !relative(realpathSync(gitDir), realpathSync(sharedGitDir))) {
    throw new Error('Benny workers require the root of a linked Git worktree.');
  }
  return root;
}

async function runWorker(role, worktree, model) {
  const root = worktreeRoot(worktree);
  const brief = readFileSync(0, 'utf8').trim();
  if (!brief) throw new Error('Provide the sanitized worker brief on stdin.');
  const runner = process.env.HSTACK_BENNY_RUNNER ?? 'claude';
  if (!/^claude(?:\.exe)?$/i.test(basename(runner))) {
    throw new Error('The bounded Benny worker requires the Claude Code executable.');
  }
  const tools = (role === 'implement' ? [...readTools, ...editTools] : readTools).join(',');
  const settings = { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: process.execPath, args: [helper, 'check-scope'] }] }] } };
  const args = [
    '--print', '--output-format', 'json', '--setting-sources', 'user', '--disable-slash-commands',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', tools,
    '--allowedTools', tools, '--permission-mode', 'default', '--settings', JSON.stringify(settings)
  ];
  if (model) args.push('--model', model);
  const workerEffort = process.env.HSTACK_BENNY_WORKER_EFFORT?.trim().toLowerCase() || 'high';
  if (['low', 'medium', 'high'].includes(workerEffort)) args.push('--effort', workerEffort);
  const assignment = role === 'investigate' ? 'read-only investigation' : 'implementation';
  args.push('--', `You are Benny's ${assignment} delegate.\n\n${brief}`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:HELPSCOUT_|HSTACK_HELPSCOUT_)/i.test(key)));
  Object.assign(env, { HSTACK_BENNY_WORKER_ROOT: root, HSTACK_BENNY_WORKER_ROLE: role });
  const worker = spawn(runner, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  const output = [];
  worker.stdout.on('data', chunk => output.push(chunk));
  const status = await new Promise((done, fail) => {
    worker.once('error', fail);
    worker.once('close', done);
  });
  if (status !== 0) throw new Error(`The ${role} worker exited with status ${status}.`);
  const result = JSON.parse(Buffer.concat(output).toString('utf8'));
  if (result.is_error || !result.session_id || typeof result.result !== 'string' || !result.result.trim()) {
    throw new Error(`The ${role} worker did not return a usable result.`);
  }
  console.log(JSON.stringify({ role, sessionId: result.session_id, report: result.result }));
}

const [action, worktree, model] = process.argv.slice(2);
try {
  if (action === 'check-scope') checkScope(JSON.parse(readFileSync(0, 'utf8')), process.env);
  else if (['investigate', 'implement'].includes(action) && worktree) await runWorker(action, worktree, model);
  else throw new Error('Usage: benny-repair-worker.mjs investigate|implement WORKTREE [MODEL] (brief on stdin)');
} catch (error) {
  console.error(error.message);
  process.exitCode = action === 'check-scope' ? 2 : 1;
}
