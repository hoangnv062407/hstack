import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ALLOWED_AUTH_ORIGINS = ['https://accounts.shopify.com', 'https://admin.shopify.com'];
const CHALLENGE_PATH_RE = /\/(challenges\/user_verification|challenge|two_factor|two-factor|authentication|verify)(?:\/|$)/i;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function decodeBase32(secret) {
  if (typeof secret !== 'string') throw new Error('Secret must be a string.');
  const normalized = secret.replace(/[\s-]+/g, '').replace(/=+$/g, '').toUpperCase();
  if (!normalized || !/^[A-Z2-7]+$/.test(normalized)) {
    throw new Error('Invalid Base32 secret.');
  }

  let bits = 0;
  let value = 0;
  const bytes = [];

  for (const ch of normalized) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Invalid Base32 character.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  if (bytes.length === 0) throw new Error('Decoded secret is empty.');
  return Buffer.from(bytes);
}

export function parseTotpConfig(raw) {
  if (typeof raw !== 'string') throw new Error('TOTP configuration must be a string.');
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('TOTP configuration is empty.');

  if (/^otpauth:\/\/totp\//i.test(trimmed)) {
    const url = new URL(trimmed);
    const secret = url.searchParams.get('secret') ?? '';
    const key = decodeBase32(secret);

    const digitsParam = url.searchParams.get('digits');
    const digits = digitsParam === null ? 6 : Number(digitsParam);
    if (digits !== 6 && digits !== 8) {
      throw new Error('Unsupported TOTP digits.');
    }

    const periodParam = url.searchParams.get('period');
    const period = periodParam === null ? 30 : Number(periodParam);
    if (!Number.isInteger(period) || period <= 0) {
      throw new Error('Invalid TOTP period.');
    }

    const algorithm = (url.searchParams.get('algorithm') ?? 'SHA1').toUpperCase();
    if (!['SHA1', 'SHA256', 'SHA512'].includes(algorithm)) {
      throw new Error('Unsupported TOTP algorithm.');
    }

    return { secret, key, digits, period, algorithm };
  }

  const key = decodeBase32(trimmed);
  return { secret: trimmed, key, digits: 6, period: 30, algorithm: 'SHA1' };
}

export function generateTotp(config, nowMs = Date.now()) {
  const key = config.key ?? decodeBase32(config.secret);
  const digits = config.digits ?? 6;
  const period = config.period ?? 30;
  const algorithm = (config.algorithm ?? 'SHA1').toLowerCase();

  const totalSeconds = nowMs / 1000;
  const counter = Math.floor(totalSeconds / period);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = createHmac(algorithm, key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const code = String(binary % (10 ** digits)).padStart(digits, '0');
  const remainingSeconds = period - (totalSeconds % period);
  return { code, remainingSeconds };
}

function parseEnvVar(content, varName) {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match || match[1] !== varName) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    if (value) return value;
  }
  return null;
}

export function loadTotpSecret(env = process.env, { repoEnvPath } = {}) {
  const fromEnv = env.HSTACK_SHOPIFY_TOTP_SECRET?.trim();
  if (fromEnv) {
    return { raw: fromEnv, source: 'env:HSTACK_SHOPIFY_TOTP_SECRET' };
  }

  const envCandidates = [];
  if (env.HSTACK_ENV_FILE?.trim()) envCandidates.push(resolve(env.HSTACK_ENV_FILE.trim()));
  if (repoEnvPath === undefined) {
    let dir = dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 6 && dir; i++) {
      envCandidates.push(join(dir, '.env'));
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } else if (repoEnvPath !== null) {
    envCandidates.push(resolve(repoEnvPath));
  }
  if (env.HSTACK_BENNY_WORKSPACE?.trim()) envCandidates.push(join(env.HSTACK_BENNY_WORKSPACE.trim(), 'hstack', '.env'));

  for (const candidatePath of new Set(envCandidates)) {
    if (!existsSync(candidatePath)) continue;
    const value = parseEnvVar(readFileSync(candidatePath, 'utf8'), 'HSTACK_SHOPIFY_TOTP_SECRET');
    if (value) {
      return { raw: value, source: candidatePath };
    }
  }

  if (!env.LOCALAPPDATA) return null;
  const baseDir = join(env.LOCALAPPDATA, 'hstack-helpscout');

  const secretFile = join(baseDir, 'shopify-totp.secret');
  if (existsSync(secretFile)) {
    const content = readFileSync(secretFile, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line && !line.startsWith('#')) {
        return { raw: line, source: secretFile };
      }
    }
  }

  for (const envFileName of ['cs-dashboard.env', 'watch.env']) {
    const envPath = join(baseDir, envFileName);
    if (!existsSync(envPath)) continue;
    const value = parseEnvVar(readFileSync(envPath, 'utf8'), 'HSTACK_SHOPIFY_TOTP_SECRET');
    if (value) {
      return { raw: value, source: envPath };
    }
  }

  return null;
}

export function pickAuthPageId(pagesText, explicitPageId) {
  const candidates = [];
  if (typeof pagesText === 'string' && pagesText.trim()) {
    let order = 0;
    for (const line of pagesText.split(/\r?\n/)) {
      const match =
        /^\s*(\d+):.*\((https?:\/\/[^\s)]+)\)(.*)$/.exec(line) ||
        /^\s*(\d+):\s*(https?:\/\/\S+)(.*)$/.exec(line);
      if (!match) continue;
      const pageId = Number(match[1]);
      let url;
      try {
        url = new URL(match[2]);
      } catch {
        continue;
      }
      if (!ALLOWED_AUTH_ORIGINS.includes(url.origin)) continue;
      const trailing = match[3] ?? '';
      const isChallenge = CHALLENGE_PATH_RE.test(url.pathname);
      const isSelected = /\[selected\](?:\s|$)/.test(trailing);
      const score = (isChallenge ? 100 : 0) + (isSelected ? 10 : 0);
      candidates.push({ pageId, origin: url.origin, score, order: order++ });
    }
    candidates.sort((a, b) => b.score - a.score || b.order - a.order);
  }

  if (explicitPageId !== undefined && explicitPageId !== null && explicitPageId !== '') {
    const num = Number(explicitPageId);
    if (Number.isInteger(num) && num > 0) {
      if (candidates.some(c => c.pageId === num) || typeof pagesText !== 'string' || !pagesText.trim()) {
        return { pageId: num };
      }
    } else {
      return null;
    }
  }

  if (candidates.length === 0) return null;
  return { pageId: candidates[0].pageId, origin: candidates[0].origin };
}

function parseEvalResult(text) {
  const fenced = /```json\s*([\s\S]*?)```/i.exec(text);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // fall through
    }
  }
  const lines = text.trim().split(/\r?\n/).reverse();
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

const IN_PAGE_FILL_FN = `(code) => {
  if (window.top !== window || ![
    'https://accounts.shopify.com',
    'https://admin.shopify.com',
  ].includes(location.origin)) {
    return { ok: false, reason: 'auth_origin_required' };
  }

  function scoreOtpCandidate(input) {
    if (input.type === 'password') return -Infinity;
    if (input.disabled || input.readOnly) return -Infinity;
    if (input.type && !['text', 'tel', 'number', 'search', ''].includes(input.type)) {
      return -Infinity;
    }

    let score = 0;
    const attrs = [
      input.name || '',
      input.id || '',
      input.placeholder || '',
      input.getAttribute('aria-label') || '',
    ].join(' ').toLowerCase();

    if (input.autocomplete === 'one-time-code') score += 30;
    if (input.maxLength === 6 || input.maxLength === 8) score += 20;
    if (input.maxLength === 1) score += 15;
    if (/\\botp\\b|\\bcode\\b|\\bverification\\b|\\b2fa\\b|\\bauth\\b/.test(attrs)) score += 30;
    if (/\\bpassword\\b|\\bpwd\\b|\\busername\\b|\\bemail\\b/.test(attrs)) score -= 40;
    if (input.inputMode === 'numeric') score += 10;
    if (input.type === 'tel') score += 10;

    const rect = input.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) score -= 50;

    return score;
  }

  function findOtpField() {
    const inputs = Array.from(document.querySelectorAll('input'));
    let best = null;
    let bestScore = 0;
    for (const input of inputs) {
      const score = scoreOtpCandidate(input);
      if (score > bestScore) {
        bestScore = score;
        best = input;
      }
    }
    return best;
  }

  function triggerEvents(field, value) {
    field.focus();
    const lastChar = value.slice(-1) || '1';
    field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: lastChar }));
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    ).set;
    nativeInputValueSetter.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: lastChar }));
    field.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  const field = findOtpField();
  if (!field) {
    return { ok: false, reason: 'no_field_found' };
  }

  if (field.maxLength === 1) {
    const form = field.closest('form') || field.parentElement;
    const inputs = Array.from(form.querySelectorAll("input[type='text'], input[type='tel'], input[type='number']"))
      .filter(input => input.maxLength === 1 && !input.readOnly && !input.disabled);
    const fieldIndex = inputs.indexOf(field);
    if (fieldIndex !== -1 && inputs.length >= code.length) {
      for (let i = 0; i < code.length; i++) {
        const input = inputs[i];
        if (input) {
          triggerEvents(input, code[i]);
          const originalOutline = input.style.outline;
          input.style.outline = '2px solid #4CAF50';
          setTimeout(() => { input.style.outline = originalOutline; }, 1200);
        }
      }
      return { ok: true, reason: 'filled' };
    }
  }

  triggerEvents(field, code);
  const originalOutline = field.style.outline;
  field.style.outline = '2px solid #4CAF50';
  setTimeout(() => { field.style.outline = originalOutline; }, 1200);
  return { ok: true, reason: 'filled' };
}`;

export function buildInlineFillScript(code) {
  return `() => (${IN_PAGE_FILL_FN})(${JSON.stringify(code)})`;
}

const DISMISS_PASSKEY_FN = `() => {
  if (window.top !== window || ![
    'https://accounts.shopify.com',
    'https://admin.shopify.com',
  ].includes(location.origin)) {
    return { dismissed: false };
  }
  const text = (document.body?.innerText || '').toLowerCase();
  if (!text.includes('faster, safer verification') && !text.includes('add passkey')) {
    return { dismissed: false };
  }
  const btn = [...document.querySelectorAll('button, a[role="button"]')]
    .find(el => /^(?:not now|skip)$/i.test((el.textContent || '').trim()));
  if (!btn) return { dismissed: false };
  btn.click();
  return { dismissed: true };
}`;

export async function dismissPasskeyIfPresent(tool, pageId) {
  try {
    const out = await tool('evaluate_script', { pageId, function: DISMISS_PASSKEY_FN });
    const parsed = parseEvalResult(String(out ?? ''));
    return { dismissed: parsed?.dismissed === true };
  } catch {
    return { dismissed: false };
  }
}

export async function fillTotpOnPage(tool, pageId, env = process.env) {
  const loaded = loadTotpSecret(env);
  if (!loaded) {
    return { ok: false, reason: 'secret_not_configured' };
  }

  let config;
  try {
    config = parseTotpConfig(loaded.raw);
  } catch {
    return { ok: false, reason: 'invalid_secret' };
  }

  let { code, remainingSeconds } = generateTotp(config);
  if (remainingSeconds <= 2) {
    await new Promise(r => setTimeout(r, (remainingSeconds + 0.5) * 1000));
    ({ code } = generateTotp(config));
  }

  const evalOutput = await tool('evaluate_script', {
    pageId,
    function: buildInlineFillScript(code),
  });

  const parsed = parseEvalResult(String(evalOutput ?? ''));
  if (parsed?.ok === true) {
    await new Promise(r => setTimeout(r, 1200));
    await dismissPasskeyIfPresent(tool, pageId);
    return { ok: true, reason: 'filled', pageId };
  }

  return {
    ok: false,
    reason: parsed?.reason || 'fill_failed',
    pageId,
  };
}

async function main() {
  const [explicitPageArg] = process.argv.slice(2);
  const loaded = loadTotpSecret(process.env);
  if (!loaded) {
    console.log(JSON.stringify({ ok: false, reason: 'secret_not_configured' }));
    console.error(
      'Set HSTACK_SHOPIFY_TOTP_SECRET or save your Base32 secret / otpauth:// URI to %LOCALAPPDATA%\\hstack-helpscout\\shopify-totp.secret (or cs-dashboard.env).'
    );
    process.exitCode = 1;
    return;
  }

  try {
    parseTotpConfig(loaded.raw);
  } catch {
    console.log(JSON.stringify({ ok: false, reason: 'invalid_secret' }));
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
        if (message.error || message.result?.isError) rejectReq(new Error(method + ' failed.'));
        else resolveReq(message.result);
      };
      const timer = setTimeout(() => {
        lines.off('line', receive);
        rejectReq(new Error(method + ' timed out.'));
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
      clientInfo: { name: 'benny-shopify-totp', version: '1' },
    });
    server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');

    const pagesText = await tool('list_pages');
    const picked = pickAuthPageId(pagesText, explicitPageArg);
    if (!picked) {
      console.log(JSON.stringify({ ok: false, reason: 'auth_tab_not_found' }));
      process.exitCode = 1;
      return;
    }

    const result = await fillTotpOnPage(tool, picked.pageId, process.env);
    console.log(JSON.stringify(result));
    if (!result.ok) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.log(JSON.stringify({ ok: false, reason: 'mcp_error' }));
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    server.stdin.end();
    lines.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
