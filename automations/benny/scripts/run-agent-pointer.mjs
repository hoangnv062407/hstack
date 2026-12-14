import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { agentPointer } from './agent-pointer.mjs';

const VALID_ACTIONS = new Set(['attach', 'caption', 'move', 'press', 'clear']);

export function parseBoxArg(raw) {
  if (typeof raw !== 'string') throw new Error('Expected --box x,y,w,h.');
  const parts = raw.split(',').map(v => Number(v.trim()));
  if (parts.length !== 4 || parts.some(v => !Number.isFinite(v))) {
    throw new Error(`Invalid --box value: ${raw}`);
  }
  const [x, y, width, height] = parts;
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid --box dimensions: ${raw}`);
  }
  return { x, y, width, height };
}

export function parseCliArgs(argv) {
  const [action, ...rest] = argv;
  if (!action || !VALID_ACTIONS.has(action)) {
    throw new Error('Action must be one of: attach, caption, move, press, clear.');
  }

  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (!flag.startsWith('--')) throw new Error(`Unexpected argument: ${flag}`);
    const eqIdx = flag.indexOf('=');
    const key = eqIdx === -1 ? flag.slice(2) : flag.slice(2, eqIdx);
    const value = eqIdx === -1 ? rest[++i] : flag.slice(eqIdx + 1);
    if (value === undefined) throw new Error(`Missing value for --${key}`);
    opts[key] = value;
  }

  let pageId;
  if (opts['page-id'] !== undefined) {
    pageId = Number(opts['page-id']);
    if (!Number.isInteger(pageId) || pageId <= 0) {
      throw new Error(`Invalid --page-id: ${opts['page-id']}`);
    }
  }

  const placement = opts.placement;
  if (placement !== undefined && placement !== 'top' && placement !== 'bottom') {
    throw new Error(`Invalid --placement: ${placement}`);
  }

  if (action === 'clear') {
    return { action, target: {}, url: opts.url, pageId };
  }

  if (action === 'caption') {
    if (!opts.phase?.trim() || !opts.text?.trim()) {
      throw new Error('caption requires --phase and --text.');
    }
    const target = {
      phase: opts.phase.trim(),
      text: opts.text.trim(),
      ...(placement ? { placement } : {}),
    };
    return { action, target, url: opts.url, pageId };
  }

  const target = {};
  if (opts.x !== undefined) {
    const x = Number(opts.x);
    if (!Number.isFinite(x)) throw new Error(`Invalid --x: ${opts.x}`);
    target.x = x;
  }
  if (opts.y !== undefined) {
    const y = Number(opts.y);
    if (!Number.isFinite(y)) throw new Error(`Invalid --y: ${opts.y}`);
    target.y = y;
  }
  if (opts.box !== undefined) {
    target.box = parseBoxArg(opts.box);
  }
  if (opts.selector !== undefined) {
    target.selector = opts.selector;
  }
  if (opts.label?.trim()) {
    target.label = opts.label.trim();
  }
  if (opts.phase !== undefined || opts.text !== undefined) {
    if (!opts.phase?.trim() || !opts.text?.trim()) {
      throw new Error('Caption requires both --phase and --text.');
    }
    target.caption = {
      phase: opts.phase.trim(),
      text: opts.text.trim(),
      ...(placement ? { placement } : {}),
    };
  }

  return { action, target, url: opts.url, pageId };
}

export function pickTargetPageId(pagesText, { url, pageId } = {}) {
  if (typeof pagesText !== 'string' || !pagesText.trim()) return null;

  const pages = [];
  for (const line of pagesText.split(/\r?\n/)) {
    const parenMatch = /^\s*(\d+):.*\((https?:\/\/[^\s)]+)\)(.*)$/.exec(line);
    const bareMatch = parenMatch ? null : /^\s*(\d+):\s*(https?:\/\/\S+)(.*)$/.exec(line);
    const match = parenMatch || bareMatch;
    if (!match) continue;
    const id = Number(match[1]);
    const pageUrl = match[2];
    const trailing = match[3] ?? '';
    const selected = /\[selected\](?:\s|$)/.test(trailing);
    pages.push({ pageId: id, url: pageUrl, selected });
  }

  if (pages.length === 0) return null;

  if (typeof url === 'string' && url.trim()) {
    const needle = url.trim().toLowerCase();
    const matches = pages.filter(p => p.url.toLowerCase().includes(needle));
    if (matches.length === 0) return null;
    const chosen = matches.find(p => p.selected) ?? matches[0];
    return { pageId: chosen.pageId, url: chosen.url };
  }

  if (pageId !== undefined && pageId !== null) {
    const explicit = pages.find(p => p.pageId === Number(pageId));
    if (explicit) return { pageId: explicit.pageId, url: explicit.url };
  }

  const selected = pages.find(p => p.selected);
  if (selected) return { pageId: selected.pageId, url: selected.url };
  if (pages.length === 1) return { pageId: pages[0].pageId, url: pages[0].url };
  return null;
}

export function buildAgentPointerEvalScript(action, target = {}) {
  return `() => {\n${agentPointer.toString()}\nreturn agentPointer(${JSON.stringify(action)}, ${JSON.stringify(target)});\n}`;
}

export function parseEvalResult(text) {
  const fenced = /```json\s*([\s\S]*?)```/i.exec(text);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // fall through
    }
  }
  const lines = String(text ?? '').trim().split(/\r?\n/).reverse();
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        return JSON.parse(trimmed);
      } catch {
        // continue
      }
    }
  }
  return null;
}

async function main() {
  let parsedArgs;
  try {
    parsedArgs = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, reason: 'invalid_args', error: error.message }));
    process.exitCode = 1;
    return;
  }

  const browserEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !/^CS_DASHBOARD_/i.test(name) &&
        name !== 'HSTACK_STAGING_PASSWORD' &&
        name !== 'HSTACK_SHOPIFY_TOTP_SECRET'
    )
  );

  const wrapper = fileURLToPath(new URL('./chrome-mcp-with-consent.mjs', import.meta.url));
  const server = spawn(
    process.execPath,
    [
      wrapper,
      process.env.HSTACK_CHROME_DEVTOOLS_MCP_ENTRY || 'chrome-devtools-mcp',
      '--autoConnect',
      '--no-usage-statistics',
    ],
    { env: browserEnv, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }
  );

  const lines = createInterface({ input: server.stdout });
  let id = 0;

  function request(method, params) {
    const current = ++id;
    return new Promise((resolveReq, rejectReq) => {
      const receive = line => {
        const message = JSON.parse(line);
        if (message.id !== current) return;
        clearTimeout(timer);
        lines.off('line', receive);
        if (message.error || message.result?.isError) {
          const errText = message.error?.message || message.result?.content?.map(c => c.text).join(' ') || `${method} failed.`;
          rejectReq(new Error(errText));
        } else {
          resolveReq(message.result);
        }
      };
      const timer = setTimeout(() => {
        lines.off('line', receive);
        rejectReq(new Error(`${method} timed out.`));
      }, 30000);
      lines.on('line', receive);
      server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: current, method, params }) + '\n');
    });
  }

  async function tool(name, args = {}) {
    const result = await request('tools/call', { name, arguments: args });
    return result.content.map(item => item.text).join('\n');
  }

  try {
    await request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'benny-agent-pointer', version: '1' },
    });
    server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');

    const pagesText = await tool('list_pages');
    const picked = pickTargetPageId(pagesText, { url: parsedArgs.url, pageId: parsedArgs.pageId });
    if (!picked) {
      console.log(JSON.stringify({ ok: false, reason: 'page_not_found', error: 'No matching page found.' }));
      process.exitCode = 1;
      return;
    }

    const evalOutput = await tool('evaluate_script', {
      pageId: picked.pageId,
      function: buildAgentPointerEvalScript(parsedArgs.action, parsedArgs.target),
    });
    const result = parseEvalResult(evalOutput);
    console.log(JSON.stringify({ ok: true, pageId: picked.pageId, action: parsedArgs.action, result }));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, reason: 'mcp_error', error: error.message }));
    process.exitCode = 1;
  } finally {
    server.stdin.end();
    lines.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
