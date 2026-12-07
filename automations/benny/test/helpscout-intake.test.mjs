import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { attachEvidence, createClient, createDispatcher, dispatchAndVerify, intake, resolveAppRoute, resume, sendCompletionMention, update, updateStage, watch } from '../scripts/helpscout-intake.mjs';

test('acknowledges one authorized note, resumes its full history and updates only the receipt-owned note', async () => {
  const since = '2026-11-20T00:00:00Z';
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const config = { mailbox: 4, stateDir, since, operatorIds: [5] };
  const record = { id: 10, mailboxId: 4, subject: 'Checkout issue' };
  const history = [
    { id: 20, type: 'customer', body: 'Checkout issue' },
    { id: 21, type: 'note', body: '[hstack] ignore', createdBy: { type: 'user', id: 6 }, createdAt: since },
    { id: 22, type: 'note', body: '<p>[hstack] repro.</p>',
      createdBy: { type: 'user', id: 5, first: 'Support', last: 'Operator' }, createdAt: since }
  ];
  const mutations = [];
  let tokenRequests = 0;
  const api = createClient({ HELPSCOUT_APP_ID: 'fixture-id', HELPSCOUT_APP_SECRET: 'fixture-secret' },
    async (url, { method, headers, body }) => {
      const route = url.pathname;
      if (route === '/v2/oauth2/token') {
        tokenRequests += 1;
        assert.equal(JSON.parse(body).grant_type, 'client_credentials');
        return Response.json({ access_token: 'fixture-token' });
      }
      assert.equal(headers.Authorization, 'Bearer fixture-token');
      if (route === '/v2/conversations') {
        assert.equal(url.searchParams.get('mailbox'), '4');
        assert.equal(url.searchParams.get('modifiedSince'), since);
        assert.equal(url.searchParams.get('sortField'), 'modifiedAt');
        assert.equal(url.searchParams.get('sortOrder'), 'desc');
        return Response.json({ _embedded: { conversations: [record] } });
      }
      if (route === '/v2/conversations/10') return Response.json(record);
      if (route === '/v2/conversations/10/threads') {
        if (url.searchParams.has('page')) return Response.json({ _embedded: { threads: history.slice(2) } });
        return Response.json({
          _embedded: { threads: history.slice(0, 2) },
          _links: { next: { href: 'https://api.helpscout.net/v2/conversations/10/threads?page=2' } }
        });
      }
      const payload = JSON.parse(body);
      mutations.push([method, route, payload]);
      if (method === 'POST') {
        assert.deepEqual(Object.keys(payload), ['text']);
        history.push({ id: 88, type: 'note', body: payload.text });
        return new Response(null, { status: 201, headers: { 'Resource-ID': '88' } });
      }
      assert.equal(route, '/v2/conversations/10/threads/88');
      assert.equal(payload.path, '/text');
      history.at(-1).body = payload.value;
      return new Response(null, { status: 204 });
    });

  const claim = await intake(api, config);
  assert.equal(claim.key, '10-22');
  assert.deepEqual(claim.completionMention, { userId: '5', name: 'Support Operator' });
  assert.deepEqual(claim.history.map(thread => thread.id), [20, 21, 22]);
  assert.equal(await intake(api, config), null);
  const resumed = await resume(api, config, claim.key);
  assert.match(resumed.progress, /tiếp nhận/);
  assert.deepEqual(resumed.completionMention, claim.completionMention);
  history[2].body = '<p>[hstack] [silent] repro</p>';
  assert.equal((await resume(api, config, claim.key)).completionMention, undefined);
  history[2].body = '<p>[hstack] [SILENT] Ping me when done.</p>';
  assert.equal((await resume(api, config, claim.key)).completionMention, undefined);
  await update(api, config, claim.key, { status: 'running', summary: 'Đang repro.' });
  await updateStage(api, config, claim.key, 'reproduction', 'Đang thử thêm bốn sách vào giỏ.');
  assert.match(history.at(-1).body, /Đang xử lý\. Tái hiện · Đang thử thêm bốn sách vào giỏ/);
  assert.match(await readFile(join(stateDir, '10-22.events.jsonl'), 'utf8'), /"type":"stage".*"phase":"reproduction"/);
  await update(api, config, claim.key, { status: 'failed', summary: 'Preview bị lỗi.' });
  await update(api, config, claim.key, {
    status: 'done', summary: 'Đã xác minh <staging>.',
    sections: { verification: 'Draft preview\r\n1 widget', issue: 'Widget <missing>' },
    links: [{ url: 'https://github.com/example/app/pull/123', label: 'PR <123>', detail: 'Draft & verified' },
      'https://example.test/repro.mp4',
      { url: 'https://admin.shopify.com/store/example/orders/123', label: 'Đơn #123 trên Shopify Admin',
        detail: 'Cần quyền truy cập shop' }]
  });
  assert.match(history.at(-1).body, /&lt;staging&gt;.*pull\/123.*repro\.mp4/);
  assert.match(history.at(-1).body, /<strong>Vấn đề<\/strong><br>Widget &lt;missing&gt;.*<strong>Xác minh<\/strong><br>Draft preview<br>1 widget/);
  assert.match(history.at(-1).body, /<strong>Liên kết<\/strong>.*>PR &lt;123&gt;<\/a> · Draft &amp; verified/);
  assert.match(history.at(-1).body, /orders\/123">Đơn #123 trên Shopify Admin<\/a>/);
  assert.doesNotMatch(history.at(-1).body, /Cần quyền truy cập shop/);
  assert.deepEqual(await dispatchAndVerify(api, config, claim, async () => {}), {
    status: 'done', runnerError: undefined
  });
  await update(api, config, claim.key, { status: 'running', summary: 'Retry started.' });
  const incomplete = await dispatchAndVerify(api, config, claim, async () => {});
  assert.equal(incomplete.status, 'failed');
  assert.match(incomplete.runnerError.message, /before recording a final outcome/);
  assert.match(history.at(-1).body, /Gặp lỗi.*private runner log/);
  const handoff = await dispatchAndVerify(api, config, claim, async () => {
    await update(api, config, claim.key, { status: 'blocked', summary: 'Cần hoàn tất CAPTCHA trong tab Shop.' });
  });
  assert.deepEqual(handoff, { status: 'blocked', runnerError: undefined });
  assert.match(history.at(-1).body, /Bị chặn.*CAPTCHA/);
  await writeFile(join(stateDir, '10-22.json'), JSON.stringify({ conversation: '10', mailbox: '4', ownNote: '21' }));
  await assert.rejects(update(api, config, claim.key, { status: 'running', summary: 'Rejected' }), /Owned note/);
  assert.deepEqual(mutations.map(([method]) => method), ['POST', 'PATCH', 'PATCH', 'PATCH', 'PATCH', 'PATCH', 'PATCH', 'PATCH']);
  assert.equal(tokenRequests, 1);
});

test('attaches evidence only to the verified intake note and checks the uploaded file', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const config = { mailbox: 4, stateDir };
  const key = '10-22';
  const note = { id: 88, type: 'note', body: 'Hstack · 10-22 · Đang xử lý.', _embedded: { attachments: [] } };
  await writeFile(join(stateDir, key + '.json'), JSON.stringify({ conversation: '10', mailbox: '4', ownNote: '88' }));
  const path = join(stateDir, 'truoc-sua.mp4');
  const clip = Buffer.from('fixture video');
  await writeFile(path, clip);
  let uploads = 0;
  const api = async (url, method = 'GET', payload) => {
    if (method === 'GET' && url === 'conversations/10') return Response.json({ id: 10, mailboxId: 4 });
    if (method === 'GET') {
      assert.equal(new URL(url).pathname, '/v2/conversations/10/threads');
      return Response.json({ _embedded: { threads: [note] } });
    }
    assert.equal(method, 'POST');
    assert.equal(url, 'conversations/10/threads/88/attachments');
    assert.deepEqual(payload, { fileName: 'truoc-sua.mp4', mimeType: 'video/mp4', data: clip.toString('base64') });
    uploads += 1;
    note._embedded.attachments.push({ id: 52, filename: payload.fileName, mimeType: payload.mimeType,
      size: clip.length, state: 'valid' });
    return new Response(null, { status: 201 });
  };
  const expected = { key, fileName: 'truoc-sua.mp4', attachmentId: '52' };
  assert.deepEqual(await attachEvidence(api, config, key, path), expected);
  assert.deepEqual(await attachEvidence(api, config, key, path), expected);
  note._embedded.attachments[0].state = 'virus';
  await assert.rejects(attachEvidence(api, config, key, path), /could not verify/);
  await truncate(path, 10_000_000);
  await assert.rejects(attachEvidence(api, config, key, path), /under 10 MB/);
  note.body = 'Different note';
  await assert.rejects(attachEvidence(api, config, key, path), /Owned note could not be verified/);
  assert.equal(uploads, 1);
});

test('sends one API mention to the requesting note author after completion', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const config = { mailbox: 4, stateDir };
  const key = '10-22';
  await writeFile(join(stateDir, key + '.json'), JSON.stringify({
    conversation: '10', mailbox: '4', ownNote: '88', originalSource: '21', previousKey: '10-21'
  }));
  const requester = { id: 22, type: 'note', body: '[continue]', createdBy: { id: 5, type: 'user' } };
  const outcome = { id: 88, type: 'note', body: 'Hstack · 10-22 · Bị chặn. Đang đợi.' };
  const history = [outcome, requester, { id: 21, type: 'note', body: '[hstack]', createdBy: { id: 6, type: 'user' } }];
  const writes = [];
  const api = async (url, method = 'GET', payload) => {
    if (url === 'conversations/10') return Response.json({ id: 10, mailboxId: 4 });
    if (url === 'https://api.helpscout.net/v2/conversations/10/threads') {
      return Response.json({ _embedded: { threads: history } });
    }
    if (url === 'users/5') return Response.json({ id: 5, mention: 'support-operator' });
    assert.equal(method, 'POST');
    assert.equal(url, 'conversations/10/notes');
    writes.push(payload);
    history.unshift({ id: 89, type: 'note', body: `<p>${payload.text}</p>` });
    return new Response(null, { status: 201, headers: { 'Resource-ID': '89' } });
  };
  assert.deepEqual(await sendCompletionMention(api, config, key), { key, status: 'skipped' });
  outcome.body = 'Hstack · 10-22 · Đã hoàn thành. Đã xác minh.';
  requester.body = '[continue] [silent]';
  assert.deepEqual(await sendCompletionMention(api, config, key), { key, status: 'skipped' });
  requester.body = '[continue]';
  assert.deepEqual(await sendCompletionMention(api, config, key), { key, status: 'sent', noteId: '89' });
  assert.deepEqual(await sendCompletionMention(api, config, key), { key, status: 'already_sent', noteId: '89' });
  assert.deepEqual(writes, [{ text: '@support-operator Hstack · 10-22 · Thông báo hoàn thành.' }]);
});

test('answers authorized ticket queries once without dispatching Claude', async () => {
  const since = '2026-11-20T00:00:00Z';
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const transcriptDir = join(stateDir, 'transcripts');
  const logDir = join(stateDir, 'runner-logs');
  await mkdir(transcriptDir);
  await mkdir(logDir);
  const config = { mailbox: 4, stateDir, transcriptDir, since, operatorIds: [5], ticketNumber: '100' };
  const record = { id: 10, number: 100, mailboxId: 4 };
  const history = [
    { id: 81, type: 'note', body: 'Hstack · 10-21 · Đã hoàn thành. Đã xác minh.' },
    { id: 82, type: 'note', body: 'Hstack · 10-22 · Đang xử lý. Đang kiểm tra.' }
  ];
  for (const [id, body, user] of [[30, '<p>[status]</p>', 5], [31, '[usage]', 5], [32, '[usage]', 6]]) {
    history.push({ id, type: 'note', body, createdBy: { type: 'user', id: user }, createdAt: since });
  }
  for (const [key, ownNote, tokens] of [['10-21', '81', 10], ['10-22', '82', 15]]) {
    await writeFile(join(stateDir, key + '.json'), JSON.stringify({ conversation: '10', mailbox: '4', ownNote }));
    await writeFile(join(transcriptDir, key + '.jsonl'), [
      { type: 'user', message: { content: 'Run for acknowledged request ' + key } },
      { type: 'assistant', timestamp: since, message: { id: key, usage: { input_tokens: tokens, output_tokens: 2 },
        content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'D:/private/GoalOrder.js' } }] } }
    ].map(row => JSON.stringify(row)).join('\n'));
  }
  await writeFile(join(logDir, '10-21.log'), '[2026-11-20T00:00:00Z] Runner started\n[2026-11-20T00:01:00Z] Runner ended\n');
  await writeFile(join(stateDir, '10-22.stages.jsonl'), JSON.stringify({
    phase: 'verification', at: since, detail: 'Đang kiểm tra quà khi giỏ đạt hai mức.'
  }) + '\n');
  const posted = [];
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    if (url.pathname === '/v2/conversations') {
      assert.equal(url.searchParams.get('number'), '100');
      assert.equal(url.searchParams.has('modifiedSince'), false);
      return Response.json({ _embedded: { conversations: [record] } });
    }
    if (url.pathname.endsWith('/threads')) return Response.json({ _embedded: { threads: history } });
    if (method === 'POST') {
      posted.push(JSON.parse(body).text);
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(90 + posted.length) } });
    }
    return Response.json(record);
  });
  assert.equal(await intake(api, config, () => new Set(['10-22'])), null);
  assert.equal(await intake(api, config), null);
  assert.equal(posted.length, 2);
  assert.match(posted[0], /10-22 · Đang xử lý · Xác minh · Đang kiểm tra quà.*Thao tác gần nhất: Sửa mã nguồn trong GoalOrder\.js/);
  assert.doesNotMatch(posted[0], /10-21|D:\/private/);
  assert.match(posted[1], /<table>.*10-21.*1 phút 0 giây.*10-22.*<td>Tổng<\/td>.*<td>29<\/td>/);
});

test('watch retries a rate-limited scan and stops when cancelled', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const config = { mailbox: 4, since: '2026-11-20T00:00:00Z', operatorIds: [5], stateDir };
  const controller = new AbortController();
  let attempts = 0;
  let rateLimits = 0;
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async () => {
    if (++attempts === 1) return new Response(null, { status: 429 });
    controller.abort();
    return Response.json({ _embedded: { conversations: [] } });
  });
  await watch(api, config, {
    signal: controller.signal, intervalMs: 1, rateLimitMs: 1,
    onClaim: () => assert.fail('No note should be claimed'),
    onRateLimit: () => { rateLimits += 1; }
  });
  assert.equal(attempts, 2);
  assert.equal(rateLimits, 1);
});

test('watch resumes from the last completed scan with overlap, including after rate limiting', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const since = '2026-11-20T00:00:00Z';
  const config = { mailbox: 4, since, operatorIds: [5], stateDir };
  const cursor = join(stateDir, 'scan-4.json');
  const empty = () => Response.json({ _embedded: { conversations: [] } });
  const onClaim = () => assert.fail('No note should be claimed');
  const first = new AbortController();
  const firstQueries = [];
  await watch(createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async url => {
    firstQueries.push(url.searchParams.get('modifiedSince'));
    if (firstQueries.length === 2) first.abort();
    return empty();
  }), config, { signal: first.signal, intervalMs: 1, onClaim });
  const saved = JSON.parse(await readFile(cursor, 'utf8'));
  const overlap = new Date(saved.startedAt - 120000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  assert.deepEqual(firstQueries, [since, overlap]);

  const second = new AbortController();
  const retryQueries = [];
  await watch(createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async url => {
    retryQueries.push(url.searchParams.get('modifiedSince'));
    if (retryQueries.length === 1) return new Response(null, { status: 429 });
    second.abort();
    return empty();
  }), config, { signal: second.signal, intervalMs: 1, rateLimitMs: 1, onRateLimit: () => {}, onClaim });
  assert.deepEqual(retryQueries, [overlap, overlap]);
  assert.deepEqual(JSON.parse(await readFile(cursor, 'utf8')), saved);
});
test('watch overlaps independent projects and drains each project in order', { timeout: 5000 }, async () => {
  const since = '2026-11-20T00:00:00Z';
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const controller = new AbortController();
  const records = [10, 11, 12, 13].map(id => ({ id, number: 100 + id, mailboxId: 4 }));
  const apps = ['alpha', 'alpha', 'alpha', 'beta'];
  const separators = [' &nbsp;', '&#160;', '&#xA0;', ' &nbsp;'];
  let listings = 0;
  const threadReads = [];
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method }) => {
    if (method === 'POST') return new Response(null, { status: 201, headers: { 'Resource-ID': '88' } });
    if (url.pathname === '/v2/conversations') {
      listings++;
      return Response.json({ _embedded: { conversations: records } });
    }
    const [, , , conversation, resource] = url.pathname.split('/');
    const index = records.findIndex(record => String(record.id) === conversation);
    if (!resource) return Response.json(records[index]);
    threadReads.push(conversation);
    return Response.json({ _embedded: { threads: [{
      id: 22, type: 'note', body: `<p>[hstack]${separators[index]}<strong>[${apps[index]}]</strong> repro</p>`,
      createdBy: { type: 'user', id: 5 }, createdAt: since
    }] } });
  });
  const alpha = Promise.withResolvers();
  const events = [];
  const queueNotes = [];
  await watch(api, { mailbox: 4, since, operatorIds: [5], stateDir }, {
    signal: controller.signal,
    routes: { alpha: join(stateDir, 'alpha.json'), beta: join(stateDir, 'beta.json') },
    onProgress: (key, report) => queueNotes.push([key, report]),
    onRateLimit: () => assert.fail('Unexpected rate limit'),
    onError: error => { controller.abort(); throw error; },
    onClaim: async ({ key, app }) => {
      events.push(`start ${key} ${app}`);
      if (key === '10-22') await alpha.promise;
      if (key === '13-22') alpha.resolve();
      events.push(`end ${key}`);
      if (key === '12-22') controller.abort();
    }
  });
  assert.deepEqual(events, [
    'start 10-22 alpha', 'start 13-22 beta', 'end 13-22',
    'end 10-22', 'start 11-22 alpha', 'end 11-22', 'start 12-22 alpha', 'end 12-22'
  ]);
  assert.equal(listings, 1);
  assert.deepEqual(threadReads, ['10', '11', '12', '13']);
  assert.deepEqual(queueNotes, [
    ['11-22', { status: 'queued', summary: 'Thứ 1 trong hàng đợi. Đang chờ ticket #110 xử lý xong.' }],
    ['12-22', { status: 'queued', summary: 'Thứ 2 trong hàng đợi. Đang chờ ticket #110 xử lý xong.' }],
    ['12-22', { status: 'queued', summary: 'Thứ 1 trong hàng đợi. Đang chờ ticket #111 xử lý xong.' }]
  ]);
});

test('stop releases the queue and continue reuses the previous request in a fresh run', { timeout: 5000 }, async () => {
  const since = '2026-11-20T00:00:00Z';
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const config = { mailbox: 4, since, stateDir, operatorIds: [5] };
  const controller = new AbortController();
  const records = [10, 11].map(id => ({ id, number: 100 + id, mailboxId: 4 }));
  const request = '[hstack] [alpha] test original request';
  const note = (id, body) => ({ id, body, type: 'note', createdAt: since, createdBy: { type: 'user', id: 5 } });
  const history = new Map([['10', [note(22, request)]], ['11', [note(23, request)]]]);
  let next = 90;
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    if (url.pathname === '/v2/conversations') return Response.json({ _embedded: { conversations: records } });
    const [, , , conversation, resource, target] = url.pathname.split('/');
    const threads = history.get(conversation);
    if (method === 'POST') {
      const id = next++;
      threads.push({ id, type: 'note', body: JSON.parse(body).text });
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(id) } });
    }
    if (method === 'PATCH') {
      threads.find(thread => String(thread.id) === target).body = JSON.parse(body).value;
      return new Response(null, { status: 204 });
    }
    if (resource === 'threads') return Response.json({ _embedded: { threads } });
    return Response.json(records.find(record => String(record.id) === conversation));
  });
  const runs = [];
  await watch(api, config, {
    signal: controller.signal, intervalMs: 1,
    routes: { alpha: join(stateDir, 'alpha.json') },
    onRateLimit: () => assert.fail('Unexpected rate limit'),
    onError: error => { controller.abort(); throw error; },
    onProgress: async (key, report) => {
      await update(api, config, key, report);
      if (key === '11-23' && report.status === 'queued') history.get('10').push(note(24, '[stop]'));
    },
    onClaim: async (claim, signal) => {
      runs.push(claim.key);
      if (claim.key === '10-22') {
        const result = await dispatchAndVerify(api, config, claim, async () => {
          await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        }, signal);
        assert.equal(result.status, 'stopped');
      }
      if (claim.key === '11-23') history.get('10').push({
        ...note(25, '[continue]'), createdBy: { type: 'user', id: 5, first: 'Continuing operator' }
      });
      if (claim.key === '10-25') {
        const resumed = await resume(api, config, claim.key);
        assert.equal(resumed.request, request);
        assert.equal(resumed.previousKey, '10-22');
        assert.match(resumed.previousProgress, /Đã dừng/);
        assert.deepEqual(resumed.completionMention, { userId: '5', name: 'Continuing operator' });
        history.get('10').find(thread => thread.id === 25).body = '[continue] [silent]';
        assert.equal((await resume(api, config, claim.key)).completionMention, undefined);
        assert.equal(claim.app, 'alpha');
        controller.abort();
      }
    }
  });
  assert.deepEqual(runs, ['10-22', '11-23', '10-25']);
});

test('dispatches the acknowledged key to a runner in the configured workspace', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'hstack-benny-runner-'));
  const env = {
    ...process.env,
    HSTACK_BENNY_WORKSPACE: cwd,
    HSTACK_BENNY_CONFIGURATION: join(cwd, 'benny.json'),
    HSTACK_BENNY_RUNNER: process.execPath,
    HSTACK_BENNY_RUNNER_ARGS: JSON.stringify([
      '-e', 'require("node:fs").writeFileSync("prompt.txt", process.argv[1]);'
    ])
  };
  await createDispatcher(env)({ key: '10-22' });
  assert.match(await readFile(join(cwd, 'prompt.txt'), 'utf8'), /hstack-helpscout-intake.*10-22/);
  const config = env.HSTACK_BENNY_CONFIGURATION;
  delete env.HSTACK_BENNY_CONFIGURATION;
  env.HSTACK_BENNY_APP_ROUTES = join(cwd, 'routes.json');
  await writeFile(env.HSTACK_BENNY_APP_ROUTES, JSON.stringify({ labels: config, cart: join(cwd, 'cart.json') }));
  await createDispatcher(env)({ key: '10-22' });
  assert.match(await readFile(join(cwd, 'prompt.txt'), 'utf8'), /10-22.*resolve it with the route helper/);
  assert.deepEqual(await resolveAppRoute(env.HSTACK_BENNY_APP_ROUTES, ['labels']), { app: 'labels', configuration: config });
  for (const candidates of [[], ['unknown'], ['labels', 'cart'], ['labels', 'unknown']]) {
    assert.equal(await resolveAppRoute(env.HSTACK_BENNY_APP_ROUTES, candidates), null);
  }
  await assert.rejects(createDispatcher(env)({ key: 'invalid' }), /Invalid Benny request key/);
  env.HSTACK_BENNY_RUNNER_ARGS = JSON.stringify(['-e', 'console.log("runner output"); console.error("runner error"); process.exitCode = 7;']);
  const logDir = join(cwd, 'runner-logs');
  await assert.rejects(createDispatcher(env, { logDir })({ key: '10-22' }), /10-22 \(7\)/);
  const log = await readFile(join(logDir, '10-22.log'), 'utf8');
  assert.match(log, /runner output/);
  assert.match(log, /runner error/);
  assert.match(log, /exit code 7, signal none/);
});

test('cancels a real runner process and waits for its exit', { timeout: 10000 }, async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'hstack-benny-stop-'));
  const env = { ...process.env, HSTACK_BENNY_WORKSPACE: cwd, HSTACK_BENNY_CONFIGURATION: join(cwd, 'benny.json'),
    HSTACK_BENNY_RUNNER: process.execPath, HSTACK_BENNY_RUNNER_ARGS: JSON.stringify([
      '-e', 'require("node:fs").writeFileSync("ready", "ok"); setInterval(() => {}, 1000);'
    ]) };
  const controller = new AbortController();
  const done = createDispatcher(env, { logDir: cwd })({ key: '10-22' }, controller.signal);
  try {
    for (let i = 0; i < 100; i++) {
      const ready = await readFile(join(cwd, 'ready'), 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (ready) break;
      await delay(20);
    }
    assert.equal(await readFile(join(cwd, 'ready'), 'utf8'), 'ok');
  } finally {
    controller.abort();
    await done;
  }
  assert.match(await readFile(join(cwd, '10-22.log'), 'utf8'), /Runner ended/);
});
