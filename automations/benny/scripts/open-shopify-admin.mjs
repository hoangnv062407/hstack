import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { dismissPasskeyIfPresent, fillTotpOnPage } from './fill-shopify-totp.mjs';

const PARTNER_STORES_URL = 'https://dev.shopify.com/dashboard/129364052/stores';

export function normalizeShopSlug(input) {
  if (typeof input !== 'string') throw new Error('Provide a shop domain or slug.');
  const trimmed = input
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/\.myshopify\.com$/i, '')
    .toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(trimmed)) {
    throw new Error(`Invalid Shopify store slug: ${input}`);
  }
  return trimmed;
}

export function parsePageLine(line) {
  const match =
    /^\s*(\d+):.*\((https?:\/\/[^\s)]+)\)(.*)$/.exec(line) ||
    /^\s*(\d+):\s*(https?:\/\/\S+)(.*)$/.exec(line);
  if (!match) return null;
  return {
    pageId: Number(match[1]),
    url: match[2],
    trailing: match[3] ?? '',
  };
}

export function findExistingAdminPage(pagesText, slug) {
  if (typeof pagesText !== 'string' || !pagesText.trim()) return null;
  const targetPrefix = `https://admin.shopify.com/store/${slug}`;
  for (const line of pagesText.split(/\r?\n/)) {
    const parsedLine = parsePageLine(line);
    if (!parsedLine) continue;
    const { pageId, url } = parsedLine;
    if (url === targetPrefix || url.startsWith(`${targetPrefix}/`) || url.startsWith(`${targetPrefix}?`)) {
      return { pageId, url };
    }
  }
  return null;
}

export function parseSelectedPageId(pagesText) {
  if (typeof pagesText !== 'string' || !pagesText.trim()) return null;
  const lines = pagesText.split(/\r?\n/);
  const selected = lines.find(line => /^\s*(\d+): .* \[selected\](?:\s|$)/.test(line));
  const selectedMatch = selected?.match(/^\s*(\d+):/);
  if (selectedMatch) return Number(selectedMatch[1]);

  let fallback = null;
  for (const line of lines) {
    const parsedLine = parsePageLine(line);
    if (parsedLine && parsedLine.url.startsWith('https://dev.shopify.com')) {
      fallback = parsedLine.pageId;
    }
  }
  return fallback;
}

export function findChallengePage(pagesText) {
  if (typeof pagesText !== 'string' || !pagesText.trim()) return null;
  for (const line of pagesText.split(/\r?\n/)) {
    const parsedLine = parsePageLine(line);
    if (!parsedLine) continue;
    const { pageId, url } = parsedLine;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (!['https://accounts.shopify.com', 'https://admin.shopify.com'].includes(parsed.origin)) continue;
    if (/\/(challenges\/user_verification|challenge|two_factor|two-factor|authentication|verify)(?:\/|$)/i.test(parsed.pathname)) {
      return { pageId, url };
    }
  }
  return null;
}

export function extractReturnSlug(challengeUrl) {
  if (typeof challengeUrl !== 'string' || !challengeUrl) return null;
  try {
    const parsed = new URL(challengeUrl);
    const returnUrl = parsed.searchParams.get('return_url');
    if (!returnUrl) return null;
    const target = new URL(returnUrl);
    if (target.origin !== 'https://admin.shopify.com') return null;
    const match = /^\/store\/([a-z0-9][a-z0-9-]*)(?:\/|$)/i.exec(target.pathname);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

async function openShopifyAdmin(shopInput) {
  const slug = normalizeShopSlug(shopInput);
  const wrapper = fileURLToPath(new URL('./chrome-mcp-with-consent.mjs', import.meta.url));
  const server = spawn(
    process.execPath,
    [wrapper, process.env.HSTACK_CHROME_DEVTOOLS_MCP_ENTRY || 'chrome-devtools-mcp', '--autoConnect', '--no-usage-statistics'],
    { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }
  );
  const lines = createInterface({ input: server.stdout });
  let id = 0;

  function request(method, params) {
    const current = ++id;
    return new Promise((resolve, reject) => {
      const receive = line => {
        let message;
        try { message = JSON.parse(line); } catch { return; }
        if (message.id !== current) return;
        clearTimeout(timer);
        lines.off('line', receive);
        if (message.error || message.result?.isError) {
          const text = message.error?.message ?? message.result?.content?.map(c => c.text).join('\n') ?? `${method} failed.`;
          reject(new Error(text));
        } else {
          resolve(message.result);
        }
      };
      const timer = setTimeout(() => {
        lines.off('line', receive);
        reject(new Error(`${method} timed out.`));
      }, params?.name === 'new_page' ? 50000 : 30000);
      lines.on('line', receive);
      server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: current, method, params }) + '\n');
    });
  }

  const callTool = async (name, args = {}) => {
    const result = await request('tools/call', { name, arguments: args });
    return (result.content ?? []).map(item => item.text).join('\n');
  };

  try {
    await request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'hstack-open-shopify-admin', version: '1.0.0' },
    });
    server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');

    const initialPages = await callTool('list_pages');
    const existing = findExistingAdminPage(initialPages, slug);
    if (existing) {
      await callTool('select_page', { pageId: existing.pageId });
      console.log(JSON.stringify({ ok: true, reason: 'already_open', slug, ...existing }));
      return;
    }

    const searchUrl = `${PARTNER_STORES_URL}?searchTerm=${encodeURIComponent(slug)}`;
    const newPageOutput = await callTool('new_page', { url: searchUrl, timeout: 45000 });
    let partnerPageId = parseSelectedPageId(newPageOutput);
    if (!Number.isInteger(partnerPageId)) {
      partnerPageId = parseSelectedPageId(await callTool('list_pages'));
    }
    if (!Number.isInteger(partnerPageId)) {
      throw new Error('Could not resolve Partner Dashboard pageId.');
    }
    await delay(2000);

    const clicked = await callTool('evaluate_script', {
      pageId: partnerPageId,
      function: `() => {
        const slug = ${JSON.stringify(slug)};
        const links = [...document.querySelectorAll('a[href]')];
        const adminLink = links.find(a => a.href.includes('admin.shopify.com/store/' + slug));
        if (adminLink) { adminLink.click(); return 'admin_link'; }
        const storeLink = links.find(a => a.href.includes('/stores/') && (a.textContent || '').toLowerCase().includes(slug));
        if (storeLink) { storeLink.click(); return 'store_link'; }
        const row = [...document.querySelectorAll('tr, [role="row"], a, button')].find(el => (el.textContent || '').toLowerCase().includes(slug));
        if (row) { row.click(); return 'row_click'; }
        return 'not_found';
      }`,
    });

    if (clicked.includes('store_link') || clicked.includes('row_click')) {
      await delay(2500);
      await callTool('evaluate_script', {
        pageId: partnerPageId,
        function: `() => {
          const slug = ${JSON.stringify(slug)};
          const links = [...document.querySelectorAll('a[href], button')];
          const target = links.find(el =>
            (el.getAttribute('href') || '').includes('admin.shopify.com/store/' + slug) ||
            /log in|admin/i.test(el.textContent || '')
          );
          if (target) { target.click(); return 'clicked_admin'; }
          return 'no_admin_button';
        }`,
      });
    }

    let activeSlug = slug;
    let totpAttempted = false;
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      await delay(1500);
      const pages = await callTool('list_pages');
      const challenge = findChallengePage(pages);
      if (challenge) {
        activeSlug = extractReturnSlug(challenge.url) || activeSlug;
        if (!totpAttempted) {
          totpAttempted = true;
          const totp = await fillTotpOnPage(callTool, challenge.pageId);
          if (!totp.ok) {
            if (totp.reason === 'no_field_found') {
              await dismissPasskeyIfPresent(callTool, challenge.pageId);
              continue;
            }
            console.log(JSON.stringify({
              ok: false,
              reason: totp.reason ?? 'totp_failed',
              slug: activeSlug,
              challengePageId: challenge.pageId,
            }));
            process.exitCode = 1;
            return;
          }
        } else {
          await dismissPasskeyIfPresent(callTool, challenge.pageId);
        }
        continue;
      }

      const opened = findExistingAdminPage(pages, activeSlug);
      if (opened) {
        await delay(1500);
        const verifyPages = await callTool('list_pages');
        if (findChallengePage(verifyPages)) continue;
        const verifiedOpen = findExistingAdminPage(verifyPages, activeSlug);
        if (!verifiedOpen) continue;
        if (verifiedOpen.pageId !== partnerPageId) {
          await callTool('close_page', { pageId: partnerPageId }).catch(() => {});
        }
        await callTool('select_page', { pageId: verifiedOpen.pageId });
        console.log(JSON.stringify({ ok: true, reason: 'opened', slug: activeSlug, ...verifiedOpen }));
        return;
      }
    }

    console.log(JSON.stringify({ ok: false, reason: 'admin_tab_not_opened', slug: activeSlug }));
    process.exitCode = 1;
  } finally {
    server.stdin.end();
    server.kill();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const shopArg = process.argv[2];
  if (!shopArg) {
    console.error('Usage: node open-shopify-admin.mjs <myshopify-domain-or-slug>');
    process.exit(2);
  }
  openShopifyAdmin(shopArg).catch(error => {
    console.log(JSON.stringify({ ok: false, reason: 'error', message: error.message }));
    process.exit(1);
  });
}
