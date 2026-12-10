import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function resolveServerLaunch(entry, args) {
  if (isAbsolute(entry)) {
    return { command: process.execPath, spawnArgs: [entry, ...args], shell: false };
  }
  if (entry === 'chrome-devtools-mcp') {
    const pkgDirs = [
      join(dirname(process.execPath), 'node_modules', 'chrome-devtools-mcp'),
      process.env.APPDATA ? join(process.env.APPDATA, 'npm', 'node_modules', 'chrome-devtools-mcp') : null,
    ].filter(Boolean);
    for (const pkgDir of pkgDirs) {
      const pkgPath = join(pkgDir, 'package.json');
      if (!existsSync(pkgPath)) continue;
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['chrome-devtools-mcp'];
        if (binRel) {
          const resolvedJs = resolve(pkgDir, binRel);
          if (existsSync(resolvedJs)) {
            return { command: process.execPath, spawnArgs: [resolvedJs, ...args], shell: false };
          }
        }
      } catch {
        // Ignore unreadable package.json and continue fallback search.
      }
    }
    return { command: 'npx', spawnArgs: ['-y', 'chrome-devtools-mcp@latest', ...args], shell: true };
  }
  if (entry === 'npx') {
    return { command: 'npx', spawnArgs: args, shell: true };
  }
  return null;
}

const [entry, ...args] = process.argv.slice(2);
const hasAutoConnect = args.includes('--autoConnect') || args.includes('--auto-connect');
const launch = entry ? resolveServerLaunch(entry, args) : null;
if (process.platform !== 'win32' || !launch || !hasAutoConnect) {
  console.error('Expected a Windows Chrome DevTools MCP entry (absolute path, chrome-devtools-mcp, or npx) and --autoConnect.');
  process.exit(2);
}

const started = Date.now();
const server = spawn(launch.command, launch.spawnArgs, {
  stdio: ['pipe', 'pipe', 'inherit'],
  shell: launch.shell,
  windowsHide: true
});
const input = createInterface({ input: process.stdin });
const output = createInterface({ input: server.stdout });
const helper = fileURLToPath(new URL('./allow-chrome-debugging.ps1', import.meta.url));
const stateDir = process.env.HSTACK_HELPSCOUT_STATE_DIR ??
  join(process.env.LOCALAPPDATA ?? homedir(), 'hstack-helpscout', 'state');
const runsDir = process.env.HSTACK_BENNY_RUNS_DIR && isAbsolute(process.env.HSTACK_BENNY_RUNS_DIR)
  ? process.env.HSTACK_BENNY_RUNS_DIR
  : join(stateDir, 'runs');
const key = process.env.HSTACK_BENNY_REQUEST_KEY;
const isTicketRun = /^[1-9]\d*-[1-9]\d*$/.test(key ?? '');
const runDir = isTicketRun
  ? (process.env.HSTACK_BENNY_RUN_DIR && isAbsolute(process.env.HSTACK_BENNY_RUN_DIR)
    ? process.env.HSTACK_BENNY_RUN_DIR
    : join(runsDir, key))
  : null;
const logDir = runDir ? join(runDir, 'chrome-consent') : join(stateDir, 'chrome-consent');
const consentLockPath = join(stateDir, 'chrome-consent.lock');
const prefix = isTicketRun ? key : 'session';
const logPath = join(logDir, `${prefix}-${started}-${process.pid}.jsonl`);
const waiting = [];
const startupRequests = new Map();
let phase = 'idle';
let consent;
let consentTimer;
let lockTimer;
let holdsConsentLock = false;
let timeout;
let probe;
let attempt = 0;
const internalProbeIds = new Set();
let dialogFound = false;
let allowInvoked = false;
let logging = true;

function log(event, data = {}) {
  if (!logging) return;
  try {
    mkdirSync(logDir, { recursive: true });
    appendFileSync(logPath, JSON.stringify({ at: new Date().toISOString(), elapsedMs: Date.now() - started,
      event, ...data }) + '\n', { mode: 0o600 });
  } catch (error) {
    logging = false;
    console.error('Chrome consent logging:', error.message);
  }
}

log('wrapper_started');
server.once('spawn', () => log('mcp_spawned', { mcpPid: server.pid }));

function parse(line) {
  try { return JSON.parse(line); } catch { return undefined; }
}

function forward(line) {
  if (!server.stdin.destroyed && !server.stdin.writableEnded) server.stdin.write(line + '\n');
}

function reply(line) { process.stdout.write(line + '\n'); }

function refuse(message, summary) {
  if (message.id === undefined) return;
  reply(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {
    isError: true, content: [{ type: 'text', text: summary }]
  } }));
}

function stopConsent() {
  clearTimeout(consentTimer);
  const active = consent;
  consent = undefined;
  if (active && active.exitCode === null && active.signalCode === null) active.kill();
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function tryAcquireConsentLock() {
  mkdirSync(stateDir, { recursive: true });
  for (let pass = 0; pass < 2; pass++) {
    try {
      const fd = openSync(consentLockPath, 'wx');
      try {
        writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), key: key ?? null }));
      } finally {
        closeSync(fd);
      }
      holdsConsentLock = true;
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (pass === 1) return false;
      let stale = false;
      try {
        const owner = JSON.parse(readFileSync(consentLockPath, 'utf8'));
        stale = !isPidAlive(owner?.pid) || Date.now() - Number(owner?.at) > 65000;
      } catch {
        stale = true;
      }
      if (!stale) return false;
      try { unlinkSync(consentLockPath); } catch {}
    }
  }
  return false;
}

function releaseConsentLock() {
  clearTimeout(lockTimer);
  lockTimer = undefined;
  if (!holdsConsentLock) return;
  holdsConsentLock = false;
  try { unlinkSync(consentLockPath); } catch {}
}

function fail(stage, summary, originalResponse) {
  clearTimeout(timeout);
  releaseConsentLock();
  log(stage, { summary, dialogFound, allowInvoked });
  const failedProbe = probe;
  phase = 'idle';
  probe = undefined;
  dialogFound = false;
  allowInvoked = false;
  if (originalResponse) reply(originalResponse);
  else if (failedProbe?.original) refuse(failedProbe.original, summary);
  for (const item of waiting.splice(0)) refuse(item.message, summary);
  stopConsent();
}

function connect() {
  clearTimeout(timeout);
  phase = 'connecting';
  const first = waiting[0];
  if (first.message.id !== undefined && first.message.params?.name === 'list_pages') {
    waiting.shift();
    probe = { id: first.message.id, original: first.message, line: first.line };
  } else {
    const id = `hstack-chrome-preflight-${process.pid}-${++attempt}`;
    internalProbeIds.add(id);
    probe = { id, line: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call',
      params: { name: 'list_pages', arguments: {} } }) };
  }
  log('list_pages_sent', { internal: !probe.original });
  timeout = setTimeout(() => fail('list_pages_timeout', 'Chrome DevTools MCP list_pages timed out.'), 50000);
  forward(probe.line);
}

function acquireConsentLockAndStart() {
  phase = 'waiting';
  if (tryAcquireConsentLock()) {
    spawnConsentHelper();
    return;
  }
  log('consent_lock_waiting');
  const lockDeadline = Date.now() + 70000;
  const poll = () => {
    if (phase !== 'waiting') return;
    if (tryAcquireConsentLock()) {
      spawnConsentHelper();
      return;
    }
    if (Date.now() >= lockDeadline) {
      fail('consent_lock_timeout', 'Timed out waiting for another Chrome remote-debugging consent handshake to finish.');
      return;
    }
    lockTimer = setTimeout(poll, 200);
  };
  lockTimer = setTimeout(poll, 200);
}

function spawnConsentHelper() {
  log('helper_started', { mcpPid: server.pid });
  const currentConsent = spawn('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper,
    '-WaitSeconds', '45', '-RequestProcessId', String(server.pid), '-SignalReady'
  ], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  consent = currentConsent;
  timeout = setTimeout(() => fail('helper_ready_timeout', 'Chrome consent helper did not report READY.'), 10000);
  createInterface({ input: currentConsent.stdout }).on('line', line => {
    if (consent !== currentConsent) return;
    const event = parse(line);
    if (!event?.code) return;
    if (event.code === 'CONSENT_DIALOG_FOUND') dialogFound = true;
    if (event.code === 'CONSENT_ALLOW_INVOKED') allowInvoked = true;
    log('helper_report', { code: event.code, summary: event.summary,
      sessionId: event.sessionId ?? event.diagnostics?.helperSessionId,
      visibleWindows: event.visibleWindowCount ?? event.diagnostics?.visibleWindowCount });
    if (phase === 'waiting' && event.code === 'CONSENT_READY') connect();
    else if (phase === 'waiting' && event.status === 'error') fail('helper_failed_before_ready', event.summary);
  });
  currentConsent.once('error', error => {
    if (consent !== currentConsent) return;
    if (phase === 'waiting') fail('helper_spawn_failed', error.message);
    else log('helper_error', { message: error.message });
  });
  currentConsent.once('close', (code, signal) => {
    log('helper_exit', { code, signal });
    if (consent === currentConsent && phase === 'waiting') {
      fail('helper_exited_before_ready', 'Chrome consent helper exited before READY.');
    }
  });
}

input.on('line', line => {
  const message = parse(line);
  if (isTicketRun && message?.method === 'tools/call' && message.params?.name === 'new_page' &&
      message.params.arguments?.isolatedContext !== undefined) {
    log('isolated_context_refused');
    refuse(message, 'Benny ticket runs use the existing Chrome profile. Select an existing signed-in tab or call new_page without isolatedContext. If the test needs a separate shopper identity, use an already open authorized session or report the blocker.');
    return;
  }
  if (message?.id !== undefined && (message.method === 'initialize' || message.method === 'tools/list')) {
    startupRequests.set(message.id, message.method);
    log('mcp_request_sent', { method: message.method });
  }
  if (message?.method !== 'tools/call' || phase === 'ready') {
    forward(line);
    return;
  }
  waiting.push({ message, line });
  if (phase === 'idle') acquireConsentLockAndStart();
});
output.on('line', line => {
  const message = parse(line);
  if (message?.method === undefined && startupRequests.has(message?.id)) {
    const method = startupRequests.get(message.id);
    startupRequests.delete(message.id);
    log('mcp_response_received', { method, errorCode: message.error?.code });
  }
  if (phase !== 'connecting' || !probe || message?.id !== probe.id) {
    if (internalProbeIds.has(message?.id)) return;
    if (!probe || message?.id !== probe.id || (probe.original && phase === 'ready')) reply(line);
    return;
  }
  if (message.error || message.result?.isError || !message.result) {
    const raw = message.error?.message ?? message.result?.content?.map(block => block.text).filter(Boolean).join('\n') ??
      'Chrome DevTools MCP returned an invalid list_pages response.';
    const summary = raw.replace(/(?:https?|wss?):\/\/[^\s"'<>]+/gi, '[endpoint]').slice(0, 1200);
    fail('list_pages_failed', summary, probe.original ? line : undefined);
    return;
  }
  clearTimeout(timeout);
  releaseConsentLock();
  phase = 'ready';
  log('list_pages_ok', { dialogFound, allowInvoked });
  if (probe.original) reply(line);
  for (const item of waiting.splice(0)) forward(item.line);
  consentTimer = setTimeout(stopConsent, dialogFound ? 4000 : 250);
});
input.on('close', () => {
  log('client_input_closed', { pendingMethods: [...startupRequests.values()] });
  server.stdin.end();
});
server.stdin.on('error', error => {
  if (error.code !== 'EPIPE') console.error(error.message);
});
server.on('error', error => {
  log('mcp_spawn_failed', { message: error.message });
  console.error(error.message);
  input.close();
  process.stdin.pause();
  process.exitCode = 1;
});
server.on('close', (code, signal) => {
  clearTimeout(timeout);
  releaseConsentLock();
  log('mcp_exit', { code, signal, pendingMethods: [...startupRequests.values()] });
  stopConsent();
  input.close();
  process.stdin.pause();
  process.exitCode = code ?? 1;
});
process.once('exit', releaseConsentLock);
