import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  applyPortOverrides,
  buildDevArgs,
  extractTunnelUrl,
  restorePortOverrides,
  startLocalDev,
  statusLocalDev,
  stopLocalDev,
} from '../scripts/benny-local-dev.mjs';

test('applyPortOverrides patches shopify.web.toml and vite.config.ts and restorePortOverrides restores exact bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'benny-local-dev-ports-'));
  const tomlPath = join(dir, 'shopify.web.toml');
  const vitePath = join(dir, 'vite.config.ts');

  const originalToml = 'name = "remix"\nport = 8002\n\n[commands]\npredev = "npx prisma generate"\n';
  const originalVite = [
    'server: {',
    '  port: Number(process.env.PORT || 3000),',
    '  hmr: { port: 64999, clientPort: 64999 }',
    '}',
  ].join('\n');

  await writeFile(tomlPath, originalToml, 'utf8');
  await writeFile(vitePath, originalVite, 'utf8');

  const backups = await applyPortOverrides(dir, { webPort: 3103, hmrPort: 4103 });
  assert.equal(backups.length, 2);

  const patchedToml = await readFile(tomlPath, 'utf8');
  const patchedVite = await readFile(vitePath, 'utf8');
  assert.match(patchedToml, /^port = 3103$/m);
  assert.match(patchedVite, /process\.env\.PORT \|\| 3103/);
  assert.match(patchedVite, /port: 4103, clientPort: 4103/);

  const restored = await restorePortOverrides(backups);
  assert.equal(restored.length, 2);
  assert.equal(await readFile(tomlPath, 'utf8'), originalToml);
  assert.equal(await readFile(vitePath, 'utf8'), originalVite);
});

test('startLocalDev retries after transient failure and stopLocalDev cleans up state and backups', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'benny-local-dev-run-'));
  const stateDir = await mkdtemp(join(tmpdir(), 'benny-local-dev-state-'));
  const markerFile = join(dir, 'attempts.txt');
  const mockScript = join(dir, 'mock-dev.mjs');
  const tomlPath = join(dir, 'shopify.web.toml');
  const configPath = join(dir, 'mock-app.json');

  const originalToml = 'name = "remix"\n[commands]\npredev = "echo ok"\n';
  await writeFile(tomlPath, originalToml, 'utf8');
  await writeFile(mockScript, [
    'import fs from "node:fs";',
    `const marker = ${JSON.stringify(markerFile)};`,
    'const count = fs.existsSync(marker) ? Number(fs.readFileSync(marker, "utf8")) + 1 : 1;',
    'fs.writeFileSync(marker, String(count), "utf8");',
    'if (count === 1) { console.error("transient fail"); process.exit(1); }',
    'console.log("Using URL: https://mock.example.trycloudflare.com");',
    'console.log("Ready");',
    'setInterval(() => {}, 1000);',
  ].join('\n'), 'utf8');

  await writeFile(configPath, JSON.stringify({
    localDev: {
      webPort: 3199,
      hmrPort: 4199,
      dockerContainers: [],
      requiredPorts: [],
      devCommand: process.execPath,
      devArgs: [mockScript],
      adminUrl: 'https://admin.shopify.com/store/hoang2nd/apps/mock',
      readyPatterns: ['Ready'],
      timeoutMs: 15000,
      retries: 2,
    },
  }), 'utf8');

  const started = await startLocalDev(configPath, dir, { stateDir, skipDocker: true });
  assert.equal(started.ok, true);
  assert.equal(started.attempt, 2);
  assert.equal(started.webPort, 3199);
  assert.match(await readFile(tomlPath, 'utf8'), /^port = 3199$/m);

  const stopped = await stopLocalDev(configPath, { stateDir });
  assert.equal(stopped.ok, true);
  assert.equal(stopped.stopped, true);
  assert.equal(await readFile(tomlPath, 'utf8'), originalToml);
});

test('buildDevArgs appends --use-localhost flags and startLocalDev falls back to localhost on Cloudflare tunnel failure', async () => {
  const args = buildDevArgs({
    devArgs: ['shopify', 'app', 'dev', '--store', 'hoang2nd.myshopify.com'],
    localhostPort: 5103,
  }, { useLocalhost: true });
  assert.deepEqual(args, [
    'shopify', 'app', 'dev', '--store', 'hoang2nd.myshopify.com',
    '--use-localhost', '--localhost-port', '5103',
  ]);

  const dir = await mkdtemp(join(tmpdir(), 'benny-local-dev-fb-'));
  const stateDir = await mkdtemp(join(tmpdir(), 'benny-local-dev-fb-state-'));
  const mockScript = join(dir, 'mock-cf.mjs');
  const configPath = join(dir, 'mock-fb.json');

  await writeFile(mockScript, [
    'if (!process.argv.includes("--use-localhost")) {',
    '  console.error("Could not start Cloudflare tunnel: max retries reached.");',
    '  process.exit(1);',
    '}',
    'console.log("Ready");',
    'setInterval(() => {}, 1000);',
  ].join('\n'), 'utf8');

  await writeFile(configPath, JSON.stringify({
    localDev: {
      webPort: 3198,
      localhostPort: 5198,
      dockerContainers: [],
      requiredPorts: [],
      devCommand: process.execPath,
      devArgs: [mockScript],
      readyPatterns: ['Ready'],
      timeoutMs: 15000,
      retries: 2,
    },
  }), 'utf8');

  const started = await startLocalDev(configPath, dir, { stateDir, skipDocker: true });
  assert.equal(started.ok, true);
  assert.equal(started.attempt, 2);
  assert.equal(started.networking, 'localhost');
  assert.equal(started.localhostPort, 5198);

  const stopped = await stopLocalDev(configPath, { stateDir });
  assert.equal(stopped.ok, true);
});

test('extractTunnelUrl returns the root tunnel URL from Shopify CLI output and null when absent', () => {
  const sample = [
    'Local: http://127.0.0.1:3101/',
    '✅ Ready, watching for changes in your app │ Using URL: https://holland-camera-sweet-planning.trycloudflare.com/api/proxy│ Any changes to prefix and subpath will only apply to new installs└ Using URL: https://holland-camera-sweet-planning.trycloudflare.com[shopify-api/INFO]',
  ].join('\n');
  assert.equal(extractTunnelUrl(sample), 'https://holland-camera-sweet-planning.trycloudflare.com');
  assert.equal(extractTunnelUrl('Local: http://127.0.0.1:3101/\nReady'), null);
  assert.equal(extractTunnelUrl(''), null);
});

test('startLocalDev in default tunnel mode waits for tunnel URL before marking ready', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'benny-local-dev-tunnel-'));
  const stateDir = await mkdtemp(join(tmpdir(), 'benny-local-dev-tunnel-state-'));
  const mockScript = join(dir, 'mock-tunnel.mjs');
  const configPath = join(dir, 'mock-tunnel.json');

  await writeFile(mockScript, [
    'console.log("Local: http://127.0.0.1:3197/");',
    'setTimeout(() => {',
    '  console.log("Using URL: https://delayed.trycloudflare.com");',
    '}, 1500);',
    'setInterval(() => {}, 1000);',
  ].join('\n'), 'utf8');

  await writeFile(configPath, JSON.stringify({
    localDev: {
      webPort: 3197,
      dockerContainers: [],
      requiredPorts: [],
      devCommand: process.execPath,
      devArgs: [mockScript],
      timeoutMs: 15000,
      retries: 1,
    },
  }), 'utf8');

  const startedAt = Date.now();
  const started = await startLocalDev(configPath, dir, { stateDir, skipDocker: true });
  assert.equal(started.ok, true);
  assert.equal(started.networking, 'tunnel');
  assert.equal(started.tunnelUrl, 'https://delayed.trycloudflare.com');
  assert.ok(Date.now() - startedAt >= 1200, 'should wait for delayed tunnel URL');

  const status = await statusLocalDev(configPath, { stateDir });
  assert.equal(status.tunnelUrl, 'https://delayed.trycloudflare.com');

  const stopped = await stopLocalDev(configPath, { stateDir });
  assert.equal(stopped.ok, true);
});

test('startLocalDev with useLocalhost does not require a tunnel URL', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'benny-local-dev-lh-'));
  const stateDir = await mkdtemp(join(tmpdir(), 'benny-local-dev-lh-state-'));
  const mockScript = join(dir, 'mock-lh.mjs');
  const configPath = join(dir, 'mock-lh.json');

  await writeFile(mockScript, [
    'console.log("Local: http://127.0.0.1:3196/");',
    'setInterval(() => {}, 1000);',
  ].join('\n'), 'utf8');

  await writeFile(configPath, JSON.stringify({
    localDev: {
      webPort: 3196,
      localhostPort: 5196,
      dockerContainers: [],
      requiredPorts: [],
      devCommand: process.execPath,
      devArgs: [mockScript],
      timeoutMs: 15000,
      retries: 1,
    },
  }), 'utf8');

  const started = await startLocalDev(configPath, dir, { stateDir, skipDocker: true, useLocalhost: true });
  assert.equal(started.ok, true);
  assert.equal(started.networking, 'localhost');
  assert.equal(started.tunnelUrl, null);

  const stopped = await stopLocalDev(configPath, { stateDir });
  assert.equal(stopped.ok, true);
});
