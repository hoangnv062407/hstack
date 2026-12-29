import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const rawArgs = process.argv.slice(2);
const keepOpen = rawArgs.includes('--keep-open');
const [app, stagingOrigin, context] = rawArgs.filter(arg => arg !== '--keep-open');
const staging = app === 'staging';
if (!/^[a-z0-9-]+$/.test(app ?? '')) throw new Error('Select the assigned dashboard app.');
const { HSTACK_STAGING_ORIGIN, HSTACK_STAGING_PASSWORD: password } = process.env;
const browserEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^CS_DASHBOARD_/i.test(name) && name !== 'HSTACK_STAGING_PASSWORD'));
let config, loginCsDashboard, dashboard;
if (!staging) {
  const support = 'file:///D:/Code/Agapi/Support%20Harness/src/core/';
  const [{ loadConfig }, { csDashboardInfo }, login] = await Promise.all([
    import(new URL('config.mjs', support)),
    import(new URL('cs-dashboard-credentials.mjs', support)),
    import(new URL('cs-dashboard-login.mjs', support)),
  ]);
  config = loadConfig();
  dashboard = csDashboardInfo(config, app);
  loginCsDashboard = login.loginCsDashboard;
}
const target = staging ? HSTACK_STAGING_ORIGIN : dashboard?.url;
if (!target || (staging && !password)) throw new Error('Missing sign-in configuration.');
const origin = new URL(target).origin;
const targetPath = new URL(target).pathname;
if (!origin.startsWith('https://')) throw new Error('Sign-in requires HTTPS.');
if (staging && (target !== origin || stagingOrigin !== origin || !new URL(origin).hostname.endsWith('.myshopify.com'))) {
  throw new Error('The requested staging origin does not match the private Shopify staging configuration.');
}
const wrapper = fileURLToPath(new URL('./chrome-mcp-with-consent.mjs', import.meta.url));
const server = spawn(process.execPath, [wrapper, process.env.HSTACK_CHROME_DEVTOOLS_MCP_ENTRY || 'chrome-devtools-mcp',
  '--autoConnect', '--no-usage-statistics'], { env: browserEnv, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
const lines = createInterface({ input: server.stdout });
let id = 0;
function request(method, params) {
  const current = ++id;
  return new Promise((resolve, reject) => {
    const receive = line => {
      const message = JSON.parse(line);
      if (message.id !== current) return;
      clearTimeout(timer);
      lines.off('line', receive);
      if (message.error || message.result?.isError) reject(new Error(method + ' failed.'));
      else resolve(message.result);
    };
    const timer = setTimeout(() => {
      lines.off('line', receive);
      reject(new Error(method + ' timed out.'));
    }, params?.name === 'new_page' ? 50000 : 30000);
    lines.on('line', receive);
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: current, method, params }) + '\n');
  });
}
const callTool = (name, args) => request('tools/call', { name, arguments: args });
async function tool(name, args = {}) {
  const result = await callTool(name, args);
  return result.content.map(item => item.text).join('\n');
}

function existingSignInPage(pages) {
  for (const line of pages.split('\n')) {
    const page =
      /^\s*(\d+):.*\((https?:\/\/[^\s)]+)\)(.*)$/.exec(line) ||
      /^\s*(\d+):\s*(https?:\/\/\S+)(.*)$/.exec(line);
    if (!page) continue;
    const pageContext = /\bisolatedContext=(\S+)/.exec(page[3])?.[1];
    if (pageContext !== (staging ? context : undefined)) continue;
    const url = new URL(page[2]);
    if (url.origin === origin) return Number(page[1]);
  }
}

let dashboardPageId;
try {
  await request('initialize', { protocolVersion: '2024-11-05', capabilities: {},
    clientInfo: { name: 'benny-dashboard-sign-in', version: '1' } });
  server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  let pageId = existingSignInPage(await tool('list_pages'));
  let createdNewTab = false;
  if (pageId === undefined) {
    createdNewTab = true;
    const pages = await tool('new_page', { url: target, timeout: 45000,
      ...(staging && context ? { isolatedContext: context } : {}) });
    const selected = pages.split('\n').find(line => /^\s*\d+: .* \[selected\](?:\s|$)/.test(line));
    pageId = Number(selected?.match(/^\s*(\d+):/)?.[1]);
  }
  if (!Number.isInteger(pageId)) throw new Error('Sign-in tab missing.');
  if (!staging && createdNewTab && !keepOpen) dashboardPageId = pageId;
  if (staging) {
    const evaluate = fn => tool('evaluate_script', { pageId, function: fn });
    const status = await evaluate(`() => {
      if (location.origin !== ${JSON.stringify(origin)}) return "unexpected-origin";
      if (location.pathname !== "/password") return "already-open";
      const input = document.querySelector('input[type="password"][name="password"]');
      if (!input?.form || input.form.method.toLowerCase() !== "post" ||
          new URL(input.form.action).href !== location.origin + "/password") return "unexpected-form";
      input.value = ${JSON.stringify(password)};
      input.form.requestSubmit();
      return "submitted";
    }`);
    if (!status.includes('"already-open"') && !status.includes('"submitted"')) {
      throw new Error('Shopify staging password form or origin did not match.');
    }
    for (let attempt = 0; attempt < 10; attempt++) {
      const state = await evaluate(`() => location.origin === ${JSON.stringify(origin)} &&
        location.pathname !== "/password" && !document.querySelector('form[action="/password"] input[type="password"]')`);
      if (/^true$/m.test(state)) {
        console.log(status.includes('"submitted"') ? 'Shopify staging password accepted.' : 'Shopify staging already open.');
        break;
      }
      if (attempt === 9) throw new Error('Shopify staging stayed on the password gate or changed origin.');
      await new Promise(resolve => setTimeout(resolve, 700));
    }
  } else {
    const result = await loginCsDashboard(config, { project: app, pageId, callTool, ownedPageIds: [pageId] });
    if (result.status !== 'success') throw new Error('CS Dashboard authentication was not proven.');
    console.log(JSON.stringify({ status: 'authenticated', app, reused: result.reused, url: target }));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (dashboardPageId !== undefined) {
    try { await tool('close_page', { pageId: dashboardPageId }); }
    catch { console.error('Could not close the temporary CS Dashboard tab.'); }
  }
  server.stdin.end();
  lines.close();
}
