import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [entry, ...args] = process.argv.slice(2);
if (process.platform !== 'win32' || !entry || !isAbsolute(entry) || !args.includes('--autoConnect')) {
  console.error('Expected an absolute Windows Chrome DevTools MCP entry and --autoConnect.');
  process.exit(2);
}

const started = Date.now();
const server = spawn(process.execPath, [entry, ...args], {
  stdio: ['pipe', 'pipe', 'inherit'],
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
const prefix = isTicketRun ? key : 'session';
const logPath = join(logDir, `${prefix}-${started}-${process.pid}.jsonl`);
const waiting = [];
const startupRequests = new Map();
let phase = 'idle';
let consent;
let consentTimer;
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

function fail(stage, summary, originalResponse) {
  clearTimeout(timeout);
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

function startConsent() {
  phase = 'waiting';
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
  if (phase === 'idle') startConsent();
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
  log('mcp_exit', { code, signal, pendingMethods: [...startupRequests.values()] });
  stopConsent();
  input.close();
  process.stdin.pause();
  process.exitCode = code ?? 1;
});
