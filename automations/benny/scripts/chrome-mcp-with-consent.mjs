import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const [entry, ...args] = process.argv.slice(2);
if (process.platform !== 'win32' || !entry || !isAbsolute(entry) || !args.includes('--autoConnect')) {
  console.error('Expected an absolute Windows Chrome DevTools MCP entry and --autoConnect.');
  process.exit(2);
}

const server = spawn(process.execPath, [entry, ...args], {
  stdio: ['pipe', 'inherit', 'inherit'],
  windowsHide: true
});
const input = createInterface({ input: process.stdin });
let consent;
let requested = false;
const helper = fileURLToPath(new URL('./allow-chrome-debugging.ps1', import.meta.url));

input.on('line', line => {
  if (!requested && server.pid) {
    try {
      requested = JSON.parse(line).method === 'tools/call';
    } catch {
      // The MCP server owns protocol validation.
    }
    if (requested) {
      consent = spawn('powershell.exe', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper,
        '-WaitSeconds', '45', '-RequestProcessId', String(server.pid)
      ], { stdio: ['ignore', process.stderr, process.stderr], windowsHide: true });
      consent.on('error', error => console.error('Chrome consent helper:', error.message));
    }
  }
  if (!server.stdin.destroyed) server.stdin.write(line + '\n');
});
input.on('close', () => server.stdin.end());
server.stdin.on('error', error => {
  if (error.code !== 'EPIPE') console.error(error.message);
});
server.on('error', error => {
  console.error(error.message);
  input.close();
  process.stdin.pause();
  process.exitCode = 1;
});
server.on('close', code => {
  consent?.kill();
  input.close();
  process.stdin.pause();
  process.exitCode = code ?? 1;
});
