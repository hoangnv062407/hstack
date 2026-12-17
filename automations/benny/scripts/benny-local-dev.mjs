#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultStateDir = process.env.HSTACK_HELPSCOUT_STATE_DIR ??
  join(process.env.LOCALAPPDATA ?? homedir(), 'hstack-helpscout', 'state');

const DEFAULT_READY_PATTERNS = [
  /Using URL:/i,
  /Preview URL/i,
  /The theme app extension development server is ready/i,
  /Local:\s+https?:\/\//i,
  /\bReady\b/i,
];

const FATAL_PATTERNS = [
  /EADDRINUSE/i,
  /address already in use/i,
  /Could not find a store/i,
  /Command failed with exit code/i,
];

const CLOUDFLARE_TUNNEL_ERROR = /Could not start Cloudflare tunnel/i;
const TUNNEL_URL_PATTERN = /Using URL:\s+(https:\/\/[^\s│|[\]]+)/gi;

export function extractTunnelUrl(logContent) {
  if (!logContent) return null;
  let lastUrl = null;
  for (const match of String(logContent).matchAll(TUNNEL_URL_PATTERN)) {
    const cleaned = match[1].replace(/[.,;:)\]]+$/, '');
    if (cleaned) lastUrl = cleaned;
  }
  return lastUrl;
}

export function buildDevArgs(localDev = {}, { useLocalhost = false } = {}) {
  const args = Array.isArray(localDev.devArgs) ? [...localDev.devArgs] : ['shopify', 'app', 'dev'];
  if (!useLocalhost) return args;
  if (!args.includes('--use-localhost')) args.push('--use-localhost');
  if (Number.isInteger(localDev.localhostPort) && !args.some(a => a === '--localhost-port' || String(a).startsWith('--localhost-port='))) {
    args.push('--localhost-port', String(localDev.localhostPort));
  }
  return args;
}

function appSlugFromConfig(configPath) {
  return basename(configPath, '.json');
}

function stateFilePath(app, stateDir = defaultStateDir) {
  return join(stateDir, 'local-dev', `${app}.json`);
}

function defaultLogPath(app, stateDir = defaultStateDir) {
  if (process.env.HSTACK_BENNY_LOG_DIR) {
    return join(process.env.HSTACK_BENNY_LOG_DIR, 'dev.log');
  }
  return join(stateDir, 'local-dev', `${app}.dev.log`);
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function terminateProcessTree(pid) {
  if (!isProcessAlive(pid)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try { process.kill(pid, 'SIGTERM'); } catch {}
  }
  await delay(500);
  if (isProcessAlive(pid)) {
    try { process.kill(-pid, 'SIGKILL'); } catch {
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
  }
}

export function findDocker() {
  const candidates = [
    'docker',
    'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
  ];
  for (const bin of candidates) {
    const res = spawnSync(bin, ['--version'], { stdio: 'ignore', windowsHide: true });
    if (res.status === 0) return bin;
  }
  return null;
}

export function checkTcpPort(port, host = '127.0.0.1', timeoutMs = 1000) {
  return new Promise(resolvePort => {
    const socket = net.createConnection({ port, host });
    const done = ok => {
      socket.removeAllListeners();
      socket.destroy();
      resolvePort(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export async function waitForPorts(ports, { host = '127.0.0.1', timeoutMs = 30000 } = {}) {
  const pending = [...new Set((ports ?? []).filter(p => Number.isInteger(p) && p > 0))];
  if (!pending.length) return [];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const results = await Promise.all(pending.map(p => checkTcpPort(p, host, 800)));
    if (results.every(Boolean)) return pending;
    await delay(1000);
  }
  const finalResults = await Promise.all(pending.map(p => checkTcpPort(p, host, 800)));
  const failed = pending.filter((_, idx) => !finalResults[idx]);
  throw new Error(`Required local ports did not become ready within ${timeoutMs}ms: ${failed.join(', ')}`);
}

export async function ensureContainers(containers, requiredPorts = []) {
  const list = (containers ?? []).filter(Boolean);
  const started = [];
  if (list.length) {
    const docker = findDocker();
    if (!docker) {
      throw new Error('Docker CLI not found in PATH or C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe');
    }
    for (const name of list) {
      const inspect = spawnSync(docker, ['inspect', '-f', '{{.State.Running}}', name], {
        encoding: 'utf8',
        windowsHide: true,
      });
      if (inspect.status !== 0) {
        throw new Error(`Docker container '${name}' not found: ${(inspect.stderr || '').trim()}`);
      }
      if (inspect.stdout.trim() !== 'true') {
        const startRes = spawnSync(docker, ['start', name], { encoding: 'utf8', windowsHide: true });
        if (startRes.status !== 0) {
          throw new Error(`Failed to start container '${name}': ${(startRes.stderr || '').trim()}`);
        }
        started.push(name);
      }
    }
  }
  await waitForPorts(requiredPorts);
  return started;
}

export async function applyPortOverrides(cwd, localDev = {}) {
  const backups = [];
  const { webPort, hmrPort } = localDev;

  const tomlPath = join(cwd, 'shopify.web.toml');
  if (Number.isInteger(webPort) && existsSync(tomlPath)) {
    const original = await readFile(tomlPath, 'utf8');
    let next = original;
    if (/^\s*port\s*=\s*\d+/m.test(next)) {
      next = next.replace(/^(\s*port\s*=\s*)\d+/m, `$1${webPort}`);
    } else if (/^\[commands\]/m.test(next)) {
      next = next.replace(/^\[commands\]/m, `port = ${webPort}\n\n[commands]`);
    } else {
      next = `${next.trimEnd()}\nport = ${webPort}\n`;
    }
    if (next !== original) {
      backups.push({ path: tomlPath, content: original });
      await writeFile(tomlPath, next, 'utf8');
    }
  }

  for (const name of ['vite.config.ts', 'vite.config.js']) {
    const vitePath = join(cwd, name);
    if (!existsSync(vitePath)) continue;
    const original = await readFile(vitePath, 'utf8');
    let next = original;
    if (Number.isInteger(hmrPort)) {
      next = next
        .replace(/(\bport\s*:\s*)64999\b/g, `$1${hmrPort}`)
        .replace(/(\bclientPort\s*:\s*)64999\b/g, `$1${hmrPort}`);
    }
    if (Number.isInteger(webPort)) {
      next = next
        .replace(/(\|\|\s*)(?:3000|8002)\b/g, `$1${webPort}`);
    }
    if (next !== original) {
      backups.push({ path: vitePath, content: original });
      await writeFile(vitePath, next, 'utf8');
    }
  }

  return backups;
}

export async function restorePortOverrides(backups = []) {
  const restored = [];
  for (const entry of backups) {
    if (!entry?.path || typeof entry.content !== 'string') continue;
    await writeFile(entry.path, entry.content, 'utf8');
    restored.push(entry.path);
  }
  return restored;
}

function batchCommandLine(command, args) {
  const quote = arg => {
    const str = String(arg);
    if (!str || /[\s"&|<>^()]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  };
  return [quote(command), ...args.map(quote)].join(' ');
}

function compileReadyPatterns(patterns) {
  if (!Array.isArray(patterns) || !patterns.length) return DEFAULT_READY_PATTERNS;
  return patterns.map(p => (p instanceof RegExp ? p : new RegExp(p, 'i')));
}

export async function stopLocalDev(configPath, { stateDir = defaultStateDir } = {}) {
  const app = appSlugFromConfig(configPath);
  const sFile = stateFilePath(app, stateDir);
  if (!existsSync(sFile)) {
    return { ok: true, app, stopped: false, restoredFiles: [] };
  }
  const state = JSON.parse(await readFile(sFile, 'utf8'));
  if (state.pid) {
    await terminateProcessTree(state.pid);
  }
  const restoredFiles = await restorePortOverrides(state.backups ?? []);
  await rm(sFile, { force: true });
  return { ok: true, app, stopped: true, restoredFiles };
}

export async function statusLocalDev(configPath, { stateDir = defaultStateDir } = {}) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const app = appSlugFromConfig(configPath);
  const localDev = config.localDev ?? {};
  const sFile = stateFilePath(app, stateDir);
  const state = existsSync(sFile) ? JSON.parse(await readFile(sFile, 'utf8')) : null;
  const running = Boolean(state?.pid && isProcessAlive(state.pid));
  const webPort = state?.webPort ?? localDev.webPort ?? null;
  const webPortListening = webPort ? await checkTcpPort(webPort) : false;
  const requiredPorts = {};
  for (const p of localDev.requiredPorts ?? []) {
    requiredPorts[p] = await checkTcpPort(p);
  }
  return {
    ok: true,
    app,
    running,
    pid: state?.pid ?? null,
    cwd: state?.cwd ?? null,
    webPort,
    webPortListening,
    hmrPort: state?.hmrPort ?? localDev.hmrPort ?? null,
    themeExtensionPort: state?.themeExtensionPort ?? localDev.themeExtensionPort ?? null,
    networking: state?.networking ?? null,
    localhostPort: state?.localhostPort ?? localDev.localhostPort ?? null,
    tunnelUrl: state?.tunnelUrl ?? null,
    adminUrl: localDev.adminUrl ?? null,
    requiredPorts,
    logPath: state?.logPath ?? null,
  };
}

export async function startLocalDev(configPath, cwdArg, {
  stateDir = defaultStateDir,
  retries: retriesOverride,
  timeoutMs: timeoutOverride,
  skipDocker = false,
  useLocalhost = false,
  noLocalhostFallback = false,
} = {}) {
  const absConfig = resolve(configPath);
  const config = JSON.parse(await readFile(absConfig, 'utf8'));
  const app = appSlugFromConfig(absConfig);
  const localDev = config.localDev;
  if (!localDev || typeof localDev !== 'object') {
    throw new Error(`Missing 'localDev' configuration in ${absConfig}`);
  }
  const workspace = process.env.HSTACK_BENNY_WORKSPACE || process.cwd();
  const cwd = cwdArg
    ? resolve(cwdArg)
    : resolve(workspace, config.repository?.localPath ?? app);

  await stopLocalDev(absConfig, { stateDir });

  const containersStarted = skipDocker
    ? []
    : await ensureContainers(localDev.dockerContainers, localDev.requiredPorts);

  const backups = await applyPortOverrides(cwd, localDev);
  const retries = Number.isInteger(retriesOverride) && retriesOverride > 0
    ? retriesOverride
    : (localDev.retries ?? 2);
  const timeoutMs = Number.isInteger(timeoutOverride) && timeoutOverride > 0
    ? timeoutOverride
    : (localDev.timeoutMs ?? 240000);
  const hasCustomReadyPatterns = Array.isArray(localDev.readyPatterns) && localDev.readyPatterns.length > 0;
  const readyPatterns = hasCustomReadyPatterns
    ? compileReadyPatterns(localDev.readyPatterns)
    : localDev.webPort
      ? [/Local:\s+https?:\/\//i]
      : DEFAULT_READY_PATTERNS;

  await rm(join(cwd, 'node_modules', '.sidekick-intent.lock'), { force: true }).catch(() => {});

  const logPath = defaultLogPath(app, stateDir);
  await mkdir(join(stateDir, 'local-dev'), { recursive: true });
  await mkdir(resolve(logPath, '..'), { recursive: true });

  let lastError = 'Unknown startup failure';
  let attemptUseLocalhost = Boolean(useLocalhost);
  for (let attempt = 1; attempt <= retries; attempt++) {
    const fd = await open(logPath, attempt === 1 ? 'w' : 'a', 0o600);
    await fd.writeFile(`\n[${new Date().toISOString()}] benny-local-dev attempt ${attempt}/${retries} (${attemptUseLocalhost ? 'localhost' : 'tunnel'}) in ${cwd}\n`);

    const cmd = localDev.devCommand || 'npx';
    const args = buildDevArgs(localDev, { useLocalhost: attemptUseLocalhost });
    const useBatch = process.platform === 'win32' && (/\.(?:cmd|bat)$/i.test(cmd) || ['npm', 'npx'].includes(cmd.toLowerCase()));
    const env = {
      ...process.env,
      ...(localDev.webPort ? { PORT: String(localDev.webPort), FRONTEND_PORT: String(localDev.webPort) } : {}),
      ...(localDev.hmrPort ? { HMR_PORT: String(localDev.hmrPort) } : {}),
      ...(localDev.env ?? {}),
    };

    const child = spawn(
      useBatch ? 'cmd.exe' : cmd,
      useBatch ? ['/d', '/s', '/c', batchCommandLine(cmd, args)] : args,
      {
        cwd,
        env,
        stdio: ['ignore', fd.fd, fd.fd],
        detached: process.platform !== 'win32',
        windowsHide: true,
        windowsVerbatimArguments: useBatch,
      },
    );

    let exited = null;
    child.once('error', err => { exited = { error: err.message }; });
    child.once('exit', (code, signal) => { exited = { code, signal }; });

    const deadline = Date.now() + timeoutMs;
    const startedAt = Date.now();
    let ready = false;
    let detectedTunnelUrl = null;
    let attemptError = null;

    while (Date.now() < deadline) {
      await delay(1000);
      const logContent = await readFile(logPath, 'utf8').catch(() => '');
      const hasFatal = FATAL_PATTERNS.some(re => re.test(logContent));
      if (exited) {
        attemptError = exited.error
          ? `Process error: ${exited.error}`
          : `Process exited early (code=${exited.code}, signal=${exited.signal})`;
        break;
      }
      const tunnelUrl = extractTunnelUrl(logContent);
      const isPortReady = async () =>
        !hasFatal &&
        Boolean(localDev.webPort) &&
        Date.now() - startedAt >= 3000 &&
        (await checkTcpPort(localDev.webPort));
      const hasReadyLog = readyPatterns.some(re => re.test(logContent));

      if (hasCustomReadyPatterns || attemptUseLocalhost) {
        if (hasReadyLog || (await isPortReady())) {
          ready = true;
          detectedTunnelUrl = tunnelUrl;
          break;
        }
      } else if (
        tunnelUrl !== null &&
        (hasReadyLog || /Ready, watching for changes/i.test(logContent) || (await isPortReady()))
      ) {
        ready = true;
        detectedTunnelUrl = tunnelUrl;
        break;
      }
    }

    await fd.close().catch(() => {});

    if (ready && !exited) {
      const state = {
        app,
        cwd,
        pid: child.pid,
        webPort: localDev.webPort ?? null,
        hmrPort: localDev.hmrPort ?? null,
        themeExtensionPort: localDev.themeExtensionPort ?? null,
        networking: attemptUseLocalhost ? 'localhost' : 'tunnel',
        localhostPort: attemptUseLocalhost ? (localDev.localhostPort ?? null) : null,
        tunnelUrl: detectedTunnelUrl,
        logPath,
        backups,
        startedAt: new Date().toISOString(),
      };
      await writeFile(stateFilePath(app, stateDir), JSON.stringify(state, null, 2), 'utf8');
      child.unref?.();
      return {
        ok: true,
        app,
        cwd,
        pid: child.pid,
        webPort: state.webPort,
        hmrPort: state.hmrPort,
        themeExtensionPort: state.themeExtensionPort,
        networking: state.networking,
        localhostPort: state.localhostPort,
        tunnelUrl: state.tunnelUrl,
        adminUrl: localDev.adminUrl ?? null,
        logPath,
        attempt,
        containersStarted,
      };
    }

    lastError = attemptError ?? `Timed out after ${timeoutMs}ms waiting for local dev readiness`;
    if (child.pid) await terminateProcessTree(child.pid);
    const attemptLog = await readFile(logPath, 'utf8').catch(() => '');
    if (!attemptUseLocalhost && !noLocalhostFallback && CLOUDFLARE_TUNNEL_ERROR.test(attemptLog)) {
      attemptUseLocalhost = true;
    }
    if (attempt < retries) {
      await delay(3000);
    }
  }

  await restorePortOverrides(backups);
  const logContent = await readFile(logPath, 'utf8').catch(() => '');
  const logTail = logContent.split(/\r?\n/).slice(-30).join('\n');
  return {
    ok: false,
    app,
    cwd,
    error: lastError,
    attempts: retries,
    logPath,
    logTail,
  };
}

function parseCliArgs(argv) {
  const [action, configPath, ...rest] = argv;
  let cwd;
  let retries;
  let timeoutMs;
  let skipDocker = false;
  let useLocalhost = false;
  let noLocalhostFallback = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--retries') retries = Number(rest[++i]);
    else if (arg === '--timeout-ms') timeoutMs = Number(rest[++i]);
    else if (arg === '--skip-docker') skipDocker = true;
    else if (arg === '--use-localhost') useLocalhost = true;
    else if (arg === '--no-localhost-fallback') noLocalhostFallback = true;
    else if (!arg.startsWith('-') && !cwd) cwd = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { action, configPath, cwd, retries, timeoutMs, skipDocker, useLocalhost, noLocalhostFallback };
}

async function main() {
  const { action, configPath, cwd, retries, timeoutMs, skipDocker, useLocalhost, noLocalhostFallback } = parseCliArgs(process.argv.slice(2));
  if (!action || !configPath || !['start', 'stop', 'status'].includes(action)) {
    throw new Error('Usage: benny-local-dev.mjs <start|stop|status> <config-path> [cwd] [--retries N] [--timeout-ms MS] [--use-localhost] [--no-localhost-fallback]');
  }
  let result;
  if (action === 'start') {
    result = await startLocalDev(configPath, cwd, { retries, timeoutMs, skipDocker, useLocalhost, noLocalhostFallback });
  } else if (action === 'stop') {
    result = await stopLocalDev(configPath);
  } else {
    result = await statusLocalDev(configPath);
  }
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(JSON.stringify({ ok: false, error: error.message }));
    process.exit(1);
  });
}
