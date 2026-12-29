import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, truncate, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { attachEvidence, bootstrap, createClient, createDispatcher, dispatchAndVerify, fetchAttachments, intake, resolveAppRoute, resume, sendCompletionMention, skillReference, startWorktreePrecreate, update, updateStage, verifyNote, watch } from '../scripts/helpscout-intake.mjs';

test('formats the intake skill reference for Claude Code and Command Code runners', () => {
  assert.equal(skillReference({ HSTACK_BENNY_RUNNER: 'C:/Users/me/.local/bin/claude.exe' }, 'hstack-helpscout-intake'),
    '/hstack:hstack-helpscout-intake');
  assert.equal(skillReference({ HSTACK_BENNY_RUNNER: 'C:/Users/me/AppData/Roaming/npm/cmdc.cmd' }, 'hstack-helpscout-intake'),
    'the hstack-helpscout-intake skill');
  assert.equal(skillReference({ HSTACK_BENNY_RUNNER: '/usr/local/bin/cmdc' }, 'hstack-helpscout-intake'),
    'the hstack-helpscout-intake skill');
});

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

test('uploads reviewed evidence before the completion mention and handles delivery failures', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const config = { mailbox: 4, stateDir };
  const key = '10-22';
  await writeFile(join(stateDir, key + '.json'), JSON.stringify({
    conversation: '10', mailbox: '4', ownNote: '88', originalSource: '21', previousKey: '10-21'
  }));
  const requester = { id: 22, type: 'note', body: '[continue]', createdBy: { id: 5, type: 'user' } };
  const outcome = { id: 88, type: 'note', body: 'Hstack · 10-22 · Bị chặn. Đang đợi.', _embedded: { attachments: [] } };
  const history = [outcome, requester, { id: 21, type: 'note', body: '[hstack]', createdBy: { id: 6, type: 'user' } }];
  const writes = [];
  const directory = join(stateDir, 'runs', key, 'evidence');
  await mkdir(join(directory, 'raw'), { recursive: true });
  await writeFile(join(directory, 'truoc-sua.png'), 'reviewed image');
  await writeFile(join(directory, 'raw', 'unreviewed.png'), 'private capture');
  await writeFile(join(directory, '.hidden.png'), 'hidden capture');
  await writeFile(join(directory, 'debug.txt'), 'not an attachment');
  await writeFile(join(directory, 'sau-sua.mp4'), 'oversized clip');
  await truncate(join(directory, 'sau-sua.mp4'), 10_000_000);
  const api = async (url, method = 'GET', payload) => {
    if (url === 'conversations/10') return Response.json({ id: 10, mailboxId: 4 });
    if (url === 'https://api.helpscout.net/v2/conversations/10/threads') {
      return Response.json({ _embedded: { threads: history } });
    }
    if (url === 'users/5') return Response.json({ id: 5, mention: 'support-operator' });
    if (url === 'conversations/10/threads/88/attachments') {
      assert.equal(method, 'POST');
      assert.equal(payload.fileName, 'truoc-sua.png');
      writes.push('attachment');
      outcome._embedded.attachments.push({ id: 52, filename: payload.fileName, mimeType: payload.mimeType,
        size: Buffer.from(payload.data, 'base64').length, state: 'valid' });
      return new Response(null, { status: 201 });
    }
    if (url === 'conversations/10/threads/88') {
      assert.equal(method, 'PATCH');
      outcome.body = payload.value;
      writes.push('delivery blocker');
      return new Response(null, { status: 204 });
    }
    assert.equal(method, 'POST');
    assert.equal(url, 'conversations/10/notes');
    writes.push(payload);
    history.unshift({ id: 89, type: 'note', body: `<p>${payload.text}</p>` });
    return new Response(null, { status: 201, headers: { 'Resource-ID': '89' } });
  };
  assert.deepEqual(await sendCompletionMention(api, config, key), { key, status: 'skipped' });
  const finished = 'Hstack · 10-22 · Đã hoàn thành. Đã xác minh.<br><br><strong>Nguyên nhân</strong><br>Kết quả kỹ thuật.';
  outcome.body = finished;
  requester.body = '[continue] [silent]';
  assert.deepEqual(await sendCompletionMention(api, config, key), { key, status: 'skipped' });
  requester.body = '[continue]';
  assert.deepEqual(await dispatchAndVerify(api, config, { key }, async () => {}), {
    status: 'blocked', runnerError: undefined
  });
  assert.match(outcome.body, /Bị chặn.*Kết quả kỹ thuật.*sau-sua\.mp4.*dưới 10 MB/);
  assert.deepEqual(writes, ['attachment', 'delivery blocker']);
  await rename(join(directory, 'sau-sua.mp4'), join(directory, 'raw', 'sau-sua.mp4'));
  outcome.body = finished;
  assert.deepEqual(await dispatchAndVerify(api, config, { key }, async () => {}), {
    status: 'done', runnerError: undefined
  });
  assert.deepEqual(await sendCompletionMention(api, config, key), { key, status: 'already_sent', noteId: '89' });
  assert.deepEqual(writes, ['attachment', 'delivery blocker', { text: '@support-operator Hstack · 10-22 · Thông báo hoàn thành.' }]);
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
    onClaim: async ({ key, app }, runSignal) => {
      events.push(`start ${key} ${app}`);
      if (key === '10-22') await alpha.promise;
      if (key === '13-22') {
        controller.abort();
        alpha.resolve();
      }
      assert.equal(runSignal.aborted, false);
      events.push(`end ${key}`);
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

test('runs [verify] immediately without waiting for or blocking the queue', async () => {
  const since = '2026-11-20T00:00:00Z';
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-verify-'));
  const config = { mailbox: 4, stateDir, since, operatorIds: [5] };
  const routes = { cart: 'D:/Code/Agapi/benny-config/cart-drawer.json' };
  const history = new Map([
    ['10', [{ id: 22, type: 'note', body: '[hstack] [cart] fix 1', createdBy: { type: 'user', id: 5 }, createdAt: since }]],
    ['11', [{ id: 23, type: 'note', body: '[hstack] [cart] fix 2', createdBy: { type: 'user', id: 5 }, createdAt: since }]]
  ]);
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    const route = url.pathname;
    if (route === '/v2/conversations') {
      return Response.json({ _embedded: { conversations: [...history.keys()].map(id => ({ id: Number(id), number: Number(id), mailboxId: 4 })) } });
    }
    const conv = route.match(/^\/v2\/conversations\/(\d+)/)?.[1];
    if (route === `/v2/conversations/${conv}`) return Response.json({ id: Number(conv), number: Number(conv), mailboxId: 4 });
    if (route === `/v2/conversations/${conv}/threads`) return Response.json({ _embedded: { threads: history.get(conv) } });
    if (method === 'POST') {
      const id = 100 + history.get(conv).length;
      history.get(conv).push({ id, type: 'note', body: JSON.parse(body).text });
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(id) } });
    }
    return new Response(null, { status: 204 });
  });

  const controller = new AbortController();
  const started = [];
  const gates = new Map();
  let addedVerify = false;
  let releasedFix1 = false;
  await watch(api, config, {
    signal: controller.signal, intervalMs: 10, routes,
    onClaim: async claim => {
      started.push(claim);
      if (claim.key === '10-22' && !addedVerify) {
        addedVerify = true;
        history.set('12', [{ id: 24, type: 'note', body: '[verify] [cart] PR #33 merged', createdBy: { type: 'user', id: 5 }, createdAt: since }]);
      }
      if (claim.key === '12-24' && !releasedFix1) {
        releasedFix1 = true;
        gates.get('10-22').resolve();
      }
      await new Promise(resolve => {
        gates.set(claim.key, { resolve });
        if (claim.key === '11-23') {
          resolve();
          gates.get('12-24')?.resolve();
          controller.abort();
        }
      });
    }
  });
  assert.deepEqual(started.map(c => c.key), ['10-22', '12-24', '11-23']);
  assert.equal(started[1].mode, 'verify');
  assert.equal(started[1].app, 'cart');
});

test('respects external active jobs from a draining watcher and skips commands on externally-owned tickets', async () => {
  const since = '2026-11-20T00:00:00Z';
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-handoff-'));
  const config = { mailbox: 4, stateDir, since, operatorIds: [5] };
  const routes = { cart: 'D:/Code/Agapi/benny-config/cart-drawer.json', beta: 'D:/Code/Agapi/benny-config/bogo-plus.json' };
  await mkdir(join(stateDir, 'active-jobs'), { recursive: true });
  const externalMarker = join(stateDir, 'active-jobs', '10-22.json');
  await writeFile(externalMarker, JSON.stringify({
    key: '10-22', app: 'cart', mode: null, project: routes.cart,
    ticket: '10', number: 10, pid: process.pid, startedAt: Date.now()
  }));
  const history = new Map([
    ['10', [{ id: 25, type: 'note', body: '[stop]', createdBy: { type: 'user', id: 5 }, createdAt: since }]],
    ['11', [{ id: 26, type: 'note', body: '[hstack] [cart] queued behind external', createdBy: { type: 'user', id: 5 }, createdAt: since }]],
    ['12', [{ id: 27, type: 'note', body: '[verify] [cart] immediate verify', createdBy: { type: 'user', id: 5 }, createdAt: since }]],
    ['13', [{ id: 28, type: 'note', body: '[hstack] [beta] different project', createdBy: { type: 'user', id: 5 }, createdAt: since }]]
  ]);
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    const route = url.pathname;
    if (route === '/v2/conversations') {
      return Response.json({ _embedded: { conversations: [...history.keys()].map(id => ({ id: Number(id), number: Number(id), mailboxId: 4 })) } });
    }
    const conv = route.match(/^\/v2\/conversations\/(\d+)/)?.[1];
    if (route === `/v2/conversations/${conv}`) return Response.json({ id: Number(conv), number: Number(conv), mailboxId: 4 });
    if (route === `/v2/conversations/${conv}/threads`) return Response.json({ _embedded: { threads: history.get(conv) } });
    if (method === 'POST') {
      const id = 100 + history.get(conv).length;
      history.get(conv).push({ id, type: 'note', body: JSON.parse(body).text });
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(id) } });
    }
    return new Response(null, { status: 204 });
  });

  const controller = new AbortController();
  const started = [];
  await watch(api, config, {
    signal: controller.signal, intervalMs: 10, routes, ownerPid: process.pid + 1,
    onClaim: async claim => {
      started.push(claim.key);
      if (started.length === 2 && !started.includes('11-26')) {
        assert.equal(history.get('10').length, 1);
        await unlink(externalMarker);
      }
      if (claim.key === '11-26') controller.abort();
    }
  });
  assert.deepEqual(started, ['12-27', '13-28', '11-26']);
});

test('dispatches the acknowledged key to a runner in the configured workspace', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'hstack-benny-runner-'));
  const env = {
    ...process.env,
    HSTACK_BENNY_WORKSPACE: cwd,
    HSTACK_HELPSCOUT_STATE_DIR: join(cwd, 'state'),
    HSTACK_BENNY_CONFIGURATION: join(cwd, 'benny.json'),
    HSTACK_BENNY_RUNNER: process.execPath,
    HSTACK_BENNY_RUNNER_ARGS: JSON.stringify([
      '-e',
      'const fs = require("node:fs"); fs.writeFileSync("prompt.txt", process.argv[1]); fs.writeFileSync("run-dirs.json", JSON.stringify({ runDir: process.env.HSTACK_BENNY_RUN_DIR, logDir: process.env.HSTACK_BENNY_LOG_DIR, rawDir: process.env.HSTACK_BENNY_RAW_DIR, evidenceDir: process.env.HSTACK_BENNY_EVIDENCE_DIR, tmpDir: process.env.HSTACK_BENNY_TMP_DIR }));'
    ])
  };
  await createDispatcher(env)({ key: '10-22' });
  assert.match(await readFile(join(cwd, 'prompt.txt'), 'utf8'), /hstack-helpscout-intake.*10-22/);
  const runDir = join(cwd, 'state', 'runs', '10-22');
  assert.deepEqual(JSON.parse(await readFile(join(cwd, 'run-dirs.json'), 'utf8')), {
    runDir,
    logDir: join(runDir, 'logs'),
    rawDir: join(runDir, 'raw'),
    evidenceDir: join(runDir, 'evidence'),
    tmpDir: join(runDir, 'tmp'),
  });
  const defaultLog = await readFile(join(runDir, 'runner.log'), 'utf8');
  assert.match(defaultLog, /Runner started for 10-22/);
  assert.match(defaultLog, /Runner ended/);
  env.HSTACK_BENNY_RUNS_DIR = join(cwd, 'custom-runs');
  await createDispatcher(env)({ key: '10-22' });
  const customRunDir = join(cwd, 'custom-runs', '10-22');
  assert.deepEqual(JSON.parse(await readFile(join(cwd, 'run-dirs.json'), 'utf8')), {
    runDir: customRunDir,
    logDir: join(customRunDir, 'logs'),
    rawDir: join(customRunDir, 'raw'),
    evidenceDir: join(customRunDir, 'evidence'),
    tmpDir: join(customRunDir, 'tmp'),
  });
  assert.match(await readFile(join(customRunDir, 'runner.log'), 'utf8'), /Runner started for 10-22/);
  delete env.HSTACK_BENNY_RUNS_DIR;
  const config = env.HSTACK_BENNY_CONFIGURATION;
  delete env.HSTACK_BENNY_CONFIGURATION;
  env.HSTACK_BENNY_APP_ROUTES = join(cwd, 'routes.json');
  await writeFile(env.HSTACK_BENNY_APP_ROUTES, JSON.stringify({ labels: config, cart: join(cwd, 'cart.json') }));
  await createDispatcher(env)({ key: '10-22' });
  assert.match(await readFile(join(cwd, 'prompt.txt'), 'utf8'), /10-22.*resolve it with the route helper/);
  env.HSTACK_BENNY_RUNNER_ARGS = JSON.stringify([
    '-e',
    'const fs = require("node:fs"); fs.writeFileSync("verify-prompt.txt", process.argv[1]); fs.writeFileSync("verify-mode.txt", process.env.HSTACK_BENNY_MODE ?? "");'
  ]);
  await createDispatcher(env)({ key: '10-22', app: 'cart', mode: 'verify' });
  const verifyPrompt = await readFile(join(cwd, 'verify-prompt.txt'), 'utf8');
  assert.match(verifyPrompt, /verification-only request 10-22/);
  assert.match(verifyPrompt, /do NOT edit source code/);
  assert.equal(await readFile(join(cwd, 'verify-mode.txt'), 'utf8'), 'verify');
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

test('polls active-job tickets even when modifiedSince listing returns empty', { timeout: 5000 }, async () => {
  const since = '2026-11-20T00:00:00Z';
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const controller = new AbortController();
  const note = (id, body) => ({ id, body, type: 'note', createdAt: since, createdBy: { type: 'user', id: 5 } });
  const threads = [note(22, '[hstack] [alpha] repro')];
  let listCount = 0;
  let nextId = 90;
  const claimDone = Promise.withResolvers();
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    if (url.pathname === '/v2/conversations') {
      listCount++;
      return Response.json({
        _embedded: { conversations: listCount === 1 ? [{ id: 10, number: 110, mailboxId: 4 }] : [] }
      });
    }
    const [, , , , resource] = url.pathname.split('/');
    if (method === 'POST') {
      const id = nextId++;
      const text = JSON.parse(body).text;
      threads.push({ id, type: 'note', body: text });
      if (/Tiến độ Benny/.test(text)) {
        claimDone.resolve();
        controller.abort();
      }
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(id) } });
    }
    if (resource === 'threads') return Response.json({ _embedded: { threads } });
    return Response.json({ id: 10, number: 110, mailboxId: 4 });
  });
  await watch(api, { mailbox: 4, since, operatorIds: [5], stateDir }, {
    signal: controller.signal,
    intervalMs: 5,
    routes: { alpha: join(stateDir, 'alpha.json') },
    onRateLimit: () => assert.fail('Unexpected rate limit'),
    onError: error => { controller.abort(); throw error; },
    onClaim: async () => {
      threads.push(note(23, '[status]'));
      await claimDone.promise;
    }
  });
  assert.ok(listCount >= 2);
  assert.ok(threads.some(thread => /Tiến độ Benny/.test(thread.body)));
});

test('answers status/usage/stop while draining and ignores new hstack claims', { timeout: 5000 }, async () => {
  const since = '2026-11-20T00:00:00Z';
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const controller = new AbortController();
  const drainController = new AbortController();
  const note = (id, body) => ({ id, body, type: 'note', createdAt: since, createdBy: { type: 'user', id: 5 } });
  const threads = [note(22, '[hstack] [alpha] repro')];
  const claims = [];
  let nextId = 90;
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    if (url.pathname === '/v2/conversations') {
      return Response.json({ _embedded: { conversations: [{ id: 10, number: 110, mailboxId: 4 }] } });
    }
    const [, , , , resource] = url.pathname.split('/');
    if (method === 'POST') {
      const id = nextId++;
      threads.push({ id, type: 'note', body: JSON.parse(body).text });
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(id) } });
    }
    if (resource === 'threads') return Response.json({ _embedded: { threads } });
    return Response.json({ id: 10, number: 110, mailboxId: 4 });
  });
  await watch(api, { mailbox: 4, since, operatorIds: [5], stateDir, runsDir: stateDir, transcriptDir: stateDir }, {
    signal: controller.signal,
    drainSignal: drainController.signal,
    intervalMs: 5,
    routes: { alpha: join(stateDir, 'alpha.json') },
    onRateLimit: () => assert.fail('Unexpected rate limit'),
    onError: error => { controller.abort(); throw error; },
    onClaim: async (claim, runSignal) => {
      claims.push(claim.key);
      drainController.abort();
      threads.push(note(23, '[hstack] [alpha] new claim during drain'));
      threads.push(note(24, '[usage]'));
      await new Promise(resolve => setTimeout(resolve, 30));
      if (!runSignal.aborted) threads.push(note(25, '[stop]'));
      await new Promise(resolve => runSignal.addEventListener('abort', resolve, { once: true }));
    }
  });
  assert.deepEqual(claims, ['10-22']);
  assert.ok(threads.some(thread => /10-24/.test(thread.body)));
  assert.ok(threads.some(thread => /Đã yêu cầu dừng/.test(thread.body)));
});

test('promotes finalizing note to Đã hoàn thành only after attaching evidence', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const runsDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-runs-'));
  const key = '10-22';
  const evidenceDir = join(runsDir, key, 'evidence');
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(join(evidenceDir, 'proof.png'), 'png');
  await writeFile(join(stateDir, key + '.json'), JSON.stringify({ conversation: '10', mailbox: '4', ownNote: '82' }));
  const outcome = { id: 82, type: 'note', body: 'Hstack · 10-22 · Đang xử lý. Chuẩn bị.', _embedded: { attachments: [] } };
  const bodySnapshots = [];
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    if (method === 'PATCH') {
      outcome.body = JSON.parse(body).value;
      bodySnapshots.push(outcome.body);
      return new Response(null, { status: 204 });
    }
    if (method === 'POST' && url.pathname.endsWith('/attachments')) {
      const payload = JSON.parse(body);
      outcome._embedded.attachments.push({
        id: 52, filename: payload.fileName, mimeType: payload.mimeType,
        size: Buffer.from(payload.data, 'base64').length, state: 'valid'
      });
      return new Response(null, { status: 201 });
    }
    if (method === 'POST' && url.pathname.endsWith('/notes')) return new Response(null, { status: 201, headers: { 'Resource-ID': '89' } });
    if (url.pathname === '/v2/conversations/10/threads') return Response.json({ _embedded: { threads: [outcome] } });
    return Response.json({ id: 10, number: 110, mailboxId: 4 });
  });
  const config = { mailbox: 4, stateDir, runsDir, since: '2026-11-20T00:00:00Z', operatorIds: [5] };
  await update(api, { ...config, pendingEvidence: true }, key, { status: 'done', summary: 'Đã xác minh.' });
  assert.match(outcome.body, /^Hstack · 10-22 · Đang hoàn tất \(chờ đính kèm bằng chứng\)\. Đã xác minh\.$/);
  const result = await dispatchAndVerify(api, config, { key }, async () => {});
  assert.equal(result.status, 'done');
  assert.match(outcome.body, /^Hstack · 10-22 · Đã hoàn thành\. Đã xác minh\.$/);
  assert.equal(bodySnapshots.length, 2);
});

test('staggers simultaneous runner spawns by HSTACK_BENNY_SPAWN_STAGGER_MS', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-stagger-'));
  const configPath = join(workDir, 'benny.json');
  await writeFile(configPath, '{}');
  const dispatch = createDispatcher({
    ...process.env,
    HSTACK_BENNY_RUNNER: process.execPath,
    HSTACK_BENNY_RUNNER_ARGS: JSON.stringify(['-e', 'console.log(Date.now())']),
    HSTACK_BENNY_WORKSPACE: workDir,
    HSTACK_BENNY_CONFIGURATION: configPath,
    HSTACK_BENNY_SPAWN_STAGGER_MS: '120',
  }, { logDir: workDir });
  await Promise.all([
    dispatch({ key: '10-1' }),
    dispatch({ key: '10-2' }),
  ]);
  const log1 = await readFile(join(workDir, '10-1.log'), 'utf8');
  const log2 = await readFile(join(workDir, '10-2.log'), 'utf8');
  const ts1 = Number(log1.match(/\n(\d{13})\r?\n/)?.[1]);
  const ts2 = Number(log2.match(/\n(\d{13})\r?\n/)?.[1]);
  assert.ok(Number.isFinite(ts1) && Number.isFinite(ts2), 'expected runner timestamps');
  assert.ok(Math.abs(ts2 - ts1) >= 90, `expected stagger >= 90ms, got ${Math.abs(ts2 - ts1)}ms`);
});

test('fetchAttachments downloads non-own attachments, filters by ids, and rejects relative outDir', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-hs-att-'));
  const outDir = await mkdtemp(join(tmpdir(), 'hstack-hs-att-out-'));
  const key = '10-22';
  await writeFile(join(stateDir, `${key}.json`), JSON.stringify({
    conversation: '10', mailbox: '4', ownNote: '88', source: '22', originalSource: '22'
  }));
  const history = [
    {
      id: 20, type: 'customer', body: 'Need help',
      _embedded: { attachments: [{ id: 101, filename: 'screen shot (1).png', mimeType: 'image/png' }] }
    },
    {
      id: 22, type: 'note', body: '<p>[hstack] check</p>',
      createdBy: { type: 'user', id: 5, first: 'Op', last: 'One' },
      _embedded: { attachments: [{ id: 102, filename: 'clip.mp4', mimeType: 'video/mp4' }] }
    },
    {
      id: 88, type: 'note', body: 'Hstack · 10-22 · Đang xử lý.',
      _embedded: { attachments: [{ id: 103, filename: 'own.png', mimeType: 'image/png' }] }
    }
  ];
  const api = async rawUrl => {
    const url = String(rawUrl).replace('https://api.helpscout.net/v2/', '');
    if (url === 'conversations/10') return Response.json({ id: 10, mailboxId: 4, subject: 'Test' });
    if (url === 'conversations/10/threads') return Response.json({ _embedded: { threads: history } });
    if (url === 'conversations/10/attachments/101/data') {
      return Response.json({ data: Buffer.from('png-bytes').toString('base64') });
    }
    if (url === 'conversations/10/attachments/102/data') {
      return Response.json({ data: Buffer.from('mp4-bytes').toString('base64') });
    }
    throw new Error(`Unexpected url: ${rawUrl}`);
  };

  await assert.rejects(() => fetchAttachments(api, { mailbox: 4, stateDir }, key, 'relative/dir'), /absolute/);

  const all = await fetchAttachments(api, { mailbox: 4, stateDir }, key, outDir);
  assert.equal(all.count, 2);
  assert.deepEqual(all.attachments.map(a => a.id), ['101', '102']);
  assert.equal(await readFile(all.attachments[0].path, 'utf8'), 'png-bytes');
  assert.match(all.attachments[0].path, /101-screen_shot__1_\.png$/);

  const filteredDir = join(outDir, 'filtered');
  const filtered = await fetchAttachments(api, { mailbox: 4, stateDir }, key, filteredDir, { ids: ['102'] });
  assert.equal(filtered.count, 1);
  assert.equal(filtered.attachments[0].id, '102');
});

test('verifyNote parses status, sections, attachments, and completion mention', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-hs-verify-'));
  const key = '10-22';
  await writeFile(join(stateDir, `${key}.json`), JSON.stringify({
    conversation: '10', mailbox: '4', ownNote: '88', source: '22', originalSource: '22'
  }));
  const history = [
    { id: 22, type: 'note', body: '<p>[hstack] check</p>' },
    {
      id: 88, type: 'note',
      body: 'Hstack · 10-22 · Đã hoàn thành. Đã sửa xong.<br><br><strong>Vấn đề</strong><br>Lỗi A<br><br><strong>Xác minh</strong><br>OK',
      _embedded: { attachments: [{ id: 501, filename: 'sau-sua.png', mimeType: 'image/png', size: 1234, state: 'valid' }] }
    },
    { id: 89, type: 'note', body: '@op Hstack · 10-22 · Thông báo hoàn thành.' }
  ];
  const api = async rawUrl => {
    const url = String(rawUrl).replace('https://api.helpscout.net/v2/', '');
    if (url === 'conversations/10') return Response.json({ id: 10, mailboxId: 4, subject: 'Test' });
    if (url === 'conversations/10/threads') return Response.json({ _embedded: { threads: history } });
    throw new Error(`Unexpected url: ${rawUrl}`);
  };
  const info = await verifyNote(api, { mailbox: 4, stateDir }, key);
  assert.equal(info.status, 'done');
  assert.equal(info.finalizing, false);
  assert.deepEqual(info.sections, ['issue', 'verification']);
  assert.equal(info.attachments.length, 1);
  assert.equal(info.completionMentionSent, true);
  assert.equal(info.completionMentionNoteId, '89');
});

test('bootstrap combines resume, route resolution, config, and non-throwing preflight', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-hs-boot-'));
  const workspace = await mkdtemp(join(tmpdir(), 'hstack-hs-ws-'));
  const key = '10-22';
  await writeFile(join(stateDir, `${key}.json`), JSON.stringify({
    conversation: '10', mailbox: '4', ownNote: '88', source: '22', originalSource: '22'
  }));
  await mkdir(join(workspace, 'docs'), { recursive: true });
  await writeFile(join(workspace, 'docs', 'map.md'), '# map');
  const validConfigPath = join(workspace, 'app-ok.json');
  await writeFile(validConfigPath, JSON.stringify({
    repository: { github: 'vinceagapi/bogo-plus', baseBranch: 'main', localPath: 'bogo-plus' },
    helpScout: { origin: 'https://secure.helpscout.net', mailbox: 'WizzCommerce Help' },
    staging: {
      origin: 'https://staging.example.com',
      marker: { selector: '[data-env]', attribute: 'data-env', value: 'staging' },
      featureMap: 'docs/map.md'
    }
  }));
  const brokenConfigPath = join(workspace, 'app-broken.json');
  await writeFile(brokenConfigPath, JSON.stringify({
    repository: { github: 'vinceagapi/snap-cod', baseBranch: 'main' },
    helpScout: { origin: 'https://secure.helpscout.net', mailbox: 'WizzCommerce Help' },
    staging: {
      origin: 'https://staging.example.com',
      marker: { selector: '[data-env]', attribute: 'data-env', value: 'staging' },
      featureMap: 'docs/missing.md'
    }
  }));
  const routesPath = join(workspace, 'routes.json');
  await writeFile(routesPath, JSON.stringify({ 'bogo-plus': validConfigPath, 'snap-cod': brokenConfigPath }));

  const history = [
    { id: 20, type: 'customer', body: 'Broken', _embedded: { attachments: [{ id: 1, filename: 'a.png', mimeType: 'image/png' }] } },
    { id: 22, type: 'note', body: '<p>[hstack] [bogo-plus] please check</p>', createdBy: { type: 'user', id: 5, first: 'Op', last: 'One' } },
    { id: 88, type: 'note', body: 'Hstack · 10-22 · Đang xử lý.', _embedded: { attachments: [{ id: 2, filename: 'b.png', mimeType: 'image/png' }] } }
  ];
  const api = async rawUrl => {
    const url = String(rawUrl).replace('https://api.helpscout.net/v2/', '');
    if (url === 'conversations/10') return Response.json({ id: 10, mailboxId: 4, subject: 'Bogo issue' });
    if (url === 'conversations/10/threads') return Response.json({ _embedded: { threads: history } });
    throw new Error(`Unexpected url: ${rawUrl}`);
  };

  const okResult = await bootstrap(api, { mailbox: 4, stateDir }, key, { routesPath, workspace });
  assert.equal(okResult.attachmentCount, 1);
  assert.equal(okResult.route.app, 'bogo-plus');
  assert.equal(okResult.config.repository.localPath, 'bogo-plus');
  assert.deepEqual(okResult.preflight, { ok: true });

  const brokenResult = await bootstrap(api, { mailbox: 4, stateDir }, key, { appIds: ['snap-cod'], routesPath, workspace });
  assert.equal(brokenResult.route.app, 'snap-cod');
  assert.equal(brokenResult.preflight.ok, false);
  assert.match(brokenResult.preflight.error, /ENOENT|missing\.md/);
});

test('skips merged conversation notes already handled and includes merged runs in [usage]', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const transcriptDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-transcripts-'));
  const logDir = join(stateDir, 'runner-logs');
  await mkdir(logDir, { recursive: true });
  const since = '2026-11-20T00:00:00Z';
  const config = { mailbox: 4, stateDir, transcriptDir, since, operatorIds: [5], ticketNumber: '200' };
  const record = { id: 20, number: 200, mailboxId: 4 };
  const history = [
    { id: 15, type: 'note', body: '<p>[hstack] [snap-b2b] old request</p>', createdBy: { type: 'user', id: 5 }, createdAt: since },
    { id: 81, type: 'note', body: 'Hstack · 10-15 · Đã hoàn thành. Đã sửa xong.' },
    { id: 31, type: 'note', body: '[usage]', createdBy: { type: 'user', id: 5 }, createdAt: since }
  ];
  await writeFile(join(stateDir, '10-15.json'), JSON.stringify({ conversation: '10', mailbox: '4', ownNote: '81' }));
  await writeFile(join(logDir, '10-15.log'), '[2026-11-20T00:00:00Z] Runner started\n[2026-11-20T00:02:00Z] Runner ended\n');
  await writeFile(join(transcriptDir, '10-15.jsonl'), [
    { type: 'user', message: { content: 'Run for acknowledged request 10-15' } },
    { type: 'assistant', timestamp: since, message: { id: 'm1', usage: { input_tokens: 100, output_tokens: 20 } } }
  ].map(row => JSON.stringify(row)).join('\n'));
  const posted = [];
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    if (url.pathname === '/v2/conversations') return Response.json({ _embedded: { conversations: [record] } });
    if (url.pathname.endsWith('/threads')) return Response.json({ _embedded: { threads: history } });
    if (method === 'POST') {
      posted.push(JSON.parse(body).text);
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(90 + posted.length) } });
    }
    return Response.json(record);
  });
  assert.equal(await intake(api, config), null);
  assert.equal(posted.length, 1);
  assert.match(posted[0], /10-15.*Đã hoàn thành.*2 phút 0 giây.*120/);
});

test('counts Command Code JSONL transcripts in [usage] and [status] with Thời gian heading', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-test-'));
  const transcriptDir = await mkdtemp(join(tmpdir(), 'hstack-helpscout-cmdc-'));
  const since = '2026-11-20T00:00:00Z';
  const config = { mailbox: 4, stateDir, transcriptDir, since, operatorIds: [5], ticketNumber: '300' };
  const record = { id: 30, number: 300, mailboxId: 4 };
  const history = [
    { id: 81, type: 'note', body: 'Hstack · 30-22 · Đang xử lý. Đang kiểm tra.' },
    { id: 31, type: 'note', body: '[status]', createdBy: { type: 'user', id: 5 }, createdAt: since },
    { id: 32, type: 'note', body: '[usage]', createdBy: { type: 'user', id: 5 }, createdAt: since }
  ];
  await writeFile(join(stateDir, '30-22.json'), JSON.stringify({ conversation: '30', mailbox: '4', ownNote: '81' }));
  await writeFile(join(transcriptDir, 'session.jsonl'), [
    { type: 'session', version: 3, id: 's1', timestamp: since },
    { type: 'message', id: 'u1', timestamp: since, message: { role: 'user', content: [{ type: 'text', text: 'Run hstack-helpscout-intake for acknowledged request 30-22.' }] } },
    {
      type: 'message', id: 'a1', timestamp: since,
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'edit_file', input: { path: 'D:/Code/Agapi/app.ts' } }], meta: { messageId: 'cmdc-msg-1' } },
      usage: { inputTokens: 1000, outputTokens: 50, cacheReadTokens: 200, cacheWriteTokens: 100 }
    }
  ].map(row => JSON.stringify(row)).join('\n'));
  const posted = [];
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    if (url.pathname === '/v2/conversations') return Response.json({ _embedded: { conversations: [record] } });
    if (url.pathname.endsWith('/threads')) return Response.json({ _embedded: { threads: history } });
    if (method === 'POST') {
      posted.push(JSON.parse(body).text);
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(90 + posted.length) } });
    }
    return Response.json(record);
  });
  assert.equal(await intake(api, config, () => new Set(['30-22'])), null);
  assert.equal(posted.length, 2);
  assert.match(posted[0], /30-22 · Đang xử lý.*Sửa mã nguồn trong app\.ts/);
  assert.match(posted[1], /<th>Thời gian<\/th>/);
  assert.doesNotMatch(posted[1], /Thời gian Claude|Thống kê Claude/);
  assert.match(posted[1], /1\.350/);
});

test('startWorktreePrecreate prepares worktree in background and logs output', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'hstack-hs-precreate-'));
  const repoDir = join(workspace, 'demo-app');
  const logDir = join(workspace, 'logs');
  await mkdir(repoDir, { recursive: true });
  await mkdir(join(workspace, 'docs'), { recursive: true });
  await writeFile(join(repoDir, 'README.md'), 'demo\n');
  await writeFile(join(workspace, 'docs', 'map.md'), '# map\n');

  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_AUTHOR_NAME: 'Test User',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test User',
    GIT_COMMITTER_EMAIL: 'test@example.com'
  };
  const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = gitEnv.GIT_CONFIG_GLOBAL;
  try {
    execFileSync('git', ['-C', workspace, 'init', '-b', 'main', 'demo-app'], { env: gitEnv, windowsHide: true });
    execFileSync('git', ['-C', repoDir, 'add', '.'], { env: gitEnv, windowsHide: true });
    execFileSync('git', ['-C', repoDir, 'commit', '-m', 'init'], { env: gitEnv, windowsHide: true });

    const configPath = join(workspace, 'demo-app.json');
    await writeFile(configPath, JSON.stringify({
      repository: { github: 'owner/demo-app', baseBranch: 'main', localPath: 'demo-app' },
      worktree: {
        root: '.benny-worktrees',
        packageManager: 'npm',
        installCommand: 'node -e "require(\'fs\').mkdirSync(\'node_modules\', { recursive: true })"'
      },
      helpScout: { origin: 'https://secure.helpscout.net', mailbox: 'Team' },
      staging: {
        origin: 'https://staging.example.com',
        marker: { selector: '[data-env]', attribute: 'data-env', value: 'staging' },
        featureMap: 'docs/map.md'
      }
    }));

    const precreate = startWorktreePrecreate(configPath, '10-55', { workspace, logDir });
    const res = await precreate.done;
    assert.equal(res.ok, true);
    assert.equal(existsSync(join(workspace, '.benny-worktrees', 'demo-app-10-55', 'node_modules')), true);
    const logText = await readFile(join(logDir, 'worktree-precreate.log'), 'utf8');
    assert.match(logText, /demo-app-10-55/);
  } finally {
    if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  }
});

test('pause aborts with pause reason, persists sessionId, and resume passes --resume and worktreeKey', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'hstack-hs-pause-state-'));
  const transcriptDir = await mkdtemp(join(tmpdir(), 'hstack-hs-pause-tr-'));
  const workspace = await mkdtemp(join(tmpdir(), 'hstack-hs-pause-ws-'));
  const since = '2026-11-20T00:00:00Z';
  const config = { mailbox: 4, stateDir, transcriptDir, since, operatorIds: [5], ticketNumber: '100' };
  const record = { id: 10, number: 100, mailboxId: 4, subject: 'Bug' };
  const history = [
    { id: 22, type: 'note', body: '[hstack] fix bug', createdBy: { type: 'user', id: 5, first: 'Op', last: 'One' }, createdAt: since }
  ];
  let nextId = 80;
  const api = createClient({ HELPSCOUT_ACCESS_TOKEN: 'fixture-token' }, async (url, { method, body }) => {
    if (url.pathname === '/v2/conversations') return Response.json({ _embedded: { conversations: [record] } });
    if (url.pathname.endsWith('/threads')) return Response.json({ _embedded: { threads: history } });
    if (method === 'POST') {
      const idNum = ++nextId;
      history.push({ id: idNum, type: 'note', body: JSON.parse(body).text, createdAt: new Date().toISOString() });
      return new Response(null, { status: 201, headers: { 'Resource-ID': String(idNum) } });
    }
    if (method === 'PATCH') {
      const idNum = Number(url.pathname.split('/').pop());
      const note = history.find(h => h.id === idNum);
      if (note) note.body = JSON.parse(body).value;
      return new Response(null, { status: 204 });
    }
    return Response.json(record);
  });

  await writeFile(join(transcriptDir, 'sess-abc.jsonl'), [
    JSON.stringify({ type: 'session', version: 3, id: 'sess-abc-1234', timestamp: since }),
    JSON.stringify({ type: 'message', id: 'u1', timestamp: since, message: { role: 'user', content: [{ type: 'text', text: 'Run hstack-helpscout-intake for acknowledged request 10-22.' }] } })
  ].join('\n'));

  const controller = new AbortController();
  let claimCount = 0;
  let resumedClaim = null;
  let pausedStatus = null;

  await watch(api, config, {
    signal: controller.signal,
    intervalMs: 20,
    onClaim: async (claim, runnerSignal) => {
      claimCount++;
      if (claimCount === 1) {
        const res = await dispatchAndVerify(api, config, claim, async (_c, sig) => {
          history.push({ id: 30, type: 'note', body: '[pause]', createdBy: { type: 'user', id: 5 }, createdAt: new Date().toISOString() });
          await new Promise(resolve => sig.addEventListener('abort', resolve, { once: true }));
        }, runnerSignal);
        pausedStatus = res.status;
        history.push({ id: 40, type: 'note', body: '[resume]', createdBy: { type: 'user', id: 5 }, createdAt: new Date().toISOString() });
      } else {
        resumedClaim = claim;
        controller.abort();
      }
    }
  });

  assert.equal(pausedStatus, 'paused');
  const receipt22 = JSON.parse(await readFile(join(stateDir, '10-22.json'), 'utf8'));
  assert.equal(receipt22.paused, true);
  assert.equal(receipt22.sessionId, 'sess-abc-1234');
  assert.ok(history.some(h => /Hstack · 10-22 · Đang tạm dừng\./.test(h.body)));

  assert.ok(resumedClaim);
  assert.equal(resumedClaim.previousKey, '10-22');
  assert.equal(resumedClaim.worktreeKey, '10-22');
  assert.equal(resumedClaim.resumeSessionId, 'sess-abc-1234');

  const runnerArgsFile = join(workspace, 'runner-args.json');
  const mockRunner = join(workspace, 'mock-runner.mjs');
  const appConfig = join(workspace, 'app.json');
  await writeFile(appConfig, '{}');
  await writeFile(mockRunner, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(runnerArgsFile)}, JSON.stringify({ argv: process.argv.slice(2), worktreeKey: process.env.HSTACK_BENNY_WORKTREE_KEY }));`);

  const dispatch = createDispatcher({
    HSTACK_BENNY_RUNNER: process.execPath,
    HSTACK_BENNY_RUNNER_ARGS: JSON.stringify([mockRunner]),
    HSTACK_BENNY_WORKSPACE: workspace,
    HSTACK_BENNY_CONFIGURATION: appConfig,
    HSTACK_BENNY_SPAWN_STAGGER_MS: '0',
    HSTACK_HELPSCOUT_STATE_DIR: stateDir,
  });
  await dispatch(resumedClaim, new AbortController().signal);
  const captured = JSON.parse(await readFile(runnerArgsFile, 'utf8'));
  assert.ok(captured.argv.includes('--resume'));
  assert.equal(captured.argv[captured.argv.indexOf('--resume') + 1], 'sess-abc-1234');
  assert.equal(captured.worktreeKey, '10-22');
});
