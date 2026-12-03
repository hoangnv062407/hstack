import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const [app, stagingOrigin, context] = process.argv.slice(2);
const staging = app === 'staging';
if (!staging && app !== 'bogo-plus') throw new Error('No verified dashboard sign-in form for this app.');
const { CS_DASHBOARD_BOGO_PLUS_URL, CS_DASHBOARD_BOGO_PLUS_USERNAME: username,
  CS_DASHBOARD_BOGO_PLUS_PASSWORD, HSTACK_STAGING_ORIGIN, HSTACK_STAGING_PASSWORD,
  ...browserEnv } = process.env;
const target = staging ? HSTACK_STAGING_ORIGIN : CS_DASHBOARD_BOGO_PLUS_URL;
const password = staging ? HSTACK_STAGING_PASSWORD : CS_DASHBOARD_BOGO_PLUS_PASSWORD;
if (!target || !password || (!staging && !username)) throw new Error('Missing sign-in credentials.');
const origin = new URL(target).origin;
const targetPath = new URL(target).pathname;
if (!origin.startsWith('https://')) throw new Error('Sign-in requires HTTPS.');
if (staging && (target !== origin || stagingOrigin !== origin || !new URL(origin).hostname.endsWith('.myshopify.com'))) {
  throw new Error('The requested staging origin does not match the private Shopify staging configuration.');
}
const wrapper = fileURLToPath(new URL('./chrome-mcp-with-consent.mjs', import.meta.url));
const server = spawn(process.execPath, [wrapper, 'D:/GitHub/chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp.js',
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
async function tool(name, args = {}) {
  const result = await request('tools/call', { name, arguments: args });
  return result.content.map(item => item.text).join('\n');
}

function existingSignInPage(pages) {
  for (const line of pages.split('\n')) {
    const page = /^\s*(\d+):.*\((https?:\/\/[^\s]+)\)(.*)$/.exec(line);
    if (!page) continue;
    const pageContext = /\bisolatedContext=(\S+)/.exec(page[3])?.[1];
    if (pageContext !== (staging ? context : undefined)) continue;
    const url = new URL(page[2]);
    if (url.origin === origin && (staging || url.pathname === targetPath)) return Number(page[1]);
  }
}

try {
  await request('initialize', { protocolVersion: '2024-11-05', capabilities: {},
    clientInfo: { name: 'benny-dashboard-sign-in', version: '1' } });
  server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  let pageId = existingSignInPage(await tool('list_pages'));
  if (pageId === undefined) {
    const pages = await tool('new_page', { url: target, timeout: 45000,
      ...(staging && context ? { isolatedContext: context } : {}) });
    const selected = pages.split('\n').find(line => /^\s*\d+: .* \[selected\](?:\s|$)/.test(line));
    pageId = Number(selected?.match(/^\s*(\d+):/)?.[1]);
  }
  if (!Number.isInteger(pageId)) throw new Error('Sign-in tab missing.');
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
    const snap = () => tool('take_snapshot', { pageId });
    const uid = (snapshot, label) => snapshot.split('\n').find(line => line.includes(label))?.match(/uid=(\S+)/)?.[1];
    const checked = async () => {
      const snapshot = await snap();
      const url = snapshot.split('\n').find(line => line.includes('RootWebArea'))?.match(/url="([^"]+)"/)?.[1];
      if (!url || new URL(url).origin !== origin) throw new Error('Dashboard origin changed.');
      return snapshot;
    };
    let snapshot = await checked();
    const user = uid(snapshot, 'textbox "Enter Username"');
    const pass = uid(snapshot, 'textbox "Enter Your Password"');
    const login = uid(snapshot, 'button "Login"');
    if (user && pass && login) {
      await tool('fill', { pageId, uid: user, value: username });
      snapshot = await checked();
      await tool('fill', { pageId, uid: uid(snapshot, 'textbox "Enter Your Password"'), value: password });
      await tool('click', { pageId, uid: uid(snapshot, 'button "Login"') });
      for (let attempt = 0; attempt < 10; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 700));
        snapshot = await checked();
        if (!uid(snapshot, 'textbox "Enter Your Password"')) break;
      }
      if (uid(snapshot, 'textbox "Enter Your Password"')) throw new Error('Dashboard still shows the login form.');
    }
    console.log('BOGO+ dashboard opened on configured origin without the login form. Verify app identity in Chrome.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  server.stdin.end();
  lines.close();
}
