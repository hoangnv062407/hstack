import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';

for (const failure of [false, true]) {
  test(failure ? 'stops at a rejected WebSocket preflight' : 'waits for READY before forwarding browser calls', {
    skip: process.platform !== 'win32', timeout: 15000
  }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'hstack-chrome-consent-test-'));
    const wrapper = join(dir, 'chrome-mcp-with-consent.mjs');
    const entry = join(dir, 'test-server.mjs');
    await copyFile(new URL('../scripts/chrome-mcp-with-consent.mjs', import.meta.url), wrapper);
    await writeFile(join(dir, 'allow-chrome-debugging.ps1'), `
      param([int]$WaitSeconds, [int]$RequestProcessId, [switch]$SignalReady)
      Start-Sleep -Milliseconds 250
      '{"code":"CONSENT_READY","sessionId":2,"visibleWindowCount":1}'
      Start-Sleep -Seconds 4
    `);
    await writeFile(entry, `
      import { appendFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      for await (const line of createInterface({ input: process.stdin })) {
        const request = JSON.parse(line);
        const name = request.params?.name ?? request.method;
        appendFileSync('calls.jsonl', JSON.stringify({ name, at: Date.now() }) + '\\n');
        const isError = name === 'list_pages' && ${failure};
        console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: {
          isError, content: [{ type: 'text', text: isError ? 'Unexpected server response: 403' : name }]
        } }));
      }
    `);
    const child = spawn(process.execPath, [wrapper, entry, '--autoConnect'], {
      cwd: dir, env: { ...process.env, HSTACK_HELPSCOUT_STATE_DIR: dir, HSTACK_BENNY_REQUEST_KEY: '10-22' },
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    t.after(() => child.kill());
    const closed = once(child, 'close');
    const output = createInterface({ input: child.stdout });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: {
      name: 'new_page', arguments: { url: 'about:blank', isolatedContext: 'new-shopper' }
    } }) + '\n');
    for (const [id, method] of [[1, 'initialize'], [2, 'tools/list']]) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method }) + '\n');
    }
    for (const [id, name] of [[3, 'evaluate_script'], [4, 'click'], [6, 'new_page']]) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name } }) + '\n');
    }
    const replies = [];
    for await (const line of output) {
      replies.push(JSON.parse(line));
      if (replies.length === 6) break;
    }
    child.stdin.end();
    assert.equal((await closed)[0], 0);
    assert.deepEqual(replies.map(response => response.id), [5, 1, 2, 3, 4, 6]);
    assert.deepEqual(replies.map(response => response.result.isError), [true, false, false, failure, failure, failure]);
    assert.match(replies[0].result.content[0].text, /existing Chrome profile/);
    const calls = (await readFile(join(dir, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    const expectedCalls = ['initialize', 'tools/list', 'list_pages'];
    if (!failure) expectedCalls.push('evaluate_script', 'click', 'new_page');
    assert.deepEqual(calls.map(call => call.name), expectedCalls);
    const logs = join(dir, 'runs', '10-22', 'chrome-consent');
    const [name] = await readdir(logs);
    assert.match(name, /^10-22-/);
    const events = (await readFile(join(logs, name), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(events[0].event, 'wrapper_started');
    assert.equal(events.filter(event => event.event === 'isolated_context_refused').length, 1);
    for (const eventName of ['mcp_request_sent', 'mcp_response_received']) {
      assert.deepEqual(events.filter(event => event.event === eventName).map(event => event.method),
        ['initialize', 'tools/list']);
    }
    assert.deepEqual(events.find(event => event.event === 'mcp_exit').pendingMethods, []);
    const ready = events.findIndex(event => event.code === 'CONSENT_READY');
    const sent = events.findIndex(event => event.event === 'list_pages_sent');
    assert.ok(ready >= 0 && ready < sent);
    assert.ok(calls[2].at >= Date.parse(events[ready].at));
    const result = events.find(event => event.event === (failure ? 'list_pages_failed' : 'list_pages_ok'));
    assert.ok(result);
    if (failure) assert.match(result.summary, /403/);
  });
}

test('retries after a transient rejected WebSocket preflight', {
  skip: process.platform !== 'win32', timeout: 15000
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hstack-chrome-consent-retry-'));
  const wrapper = join(dir, 'chrome-mcp-with-consent.mjs');
  const entry = join(dir, 'test-server.mjs');
  await copyFile(new URL('../scripts/chrome-mcp-with-consent.mjs', import.meta.url), wrapper);
  await writeFile(join(dir, 'allow-chrome-debugging.ps1'), `
    param([int]$WaitSeconds, [int]$RequestProcessId, [switch]$SignalReady)
    Start-Sleep -Milliseconds 250
    '{"code":"CONSENT_READY","sessionId":2,"visibleWindowCount":1}'
    Start-Sleep -Seconds 4
  `);
  await writeFile(entry, `
    import { appendFileSync } from 'node:fs';
    import { createInterface } from 'node:readline';
    let listPagesCalls = 0;
    for await (const line of createInterface({ input: process.stdin })) {
      const request = JSON.parse(line);
      const name = request.params?.name ?? request.method;
      appendFileSync('calls.jsonl', JSON.stringify({ name, at: Date.now() }) + '\\n');
      const isError = name === 'list_pages' && ++listPagesCalls === 1;
      console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: {
        isError, content: [{ type: 'text', text: isError ? 'Unexpected server response: 403' : name }]
      } }));
    }
  `);
  const child = spawn(process.execPath, [wrapper, entry, '--autoConnect'], {
    cwd: dir, env: { ...process.env, HSTACK_HELPSCOUT_STATE_DIR: dir, HSTACK_BENNY_REQUEST_KEY: '10-23' },
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  t.after(() => child.kill());
  const closed = once(child, 'close');
  const output = createInterface({ input: child.stdout });
  const iterator = output[Symbol.asyncIterator]();

  async function nextReply() {
    const { value, done } = await iterator.next();
    assert.equal(done, false);
    return JSON.parse(value);
  }

  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_pages' } }) + '\n');

  const firstBatch = [await nextReply(), await nextReply(), await nextReply()];
  assert.deepEqual(firstBatch.map(r => r.id), [1, 2, 3]);
  assert.equal(firstBatch[2].result.isError, true);
  assert.match(firstBatch[2].result.content[0].text, /403/);

  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_pages' } }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'click' } }) + '\n');

  const secondBatch = [await nextReply(), await nextReply()];
  assert.deepEqual(secondBatch.map(r => r.id), [4, 5]);
  assert.deepEqual(secondBatch.map(r => r.result.isError), [false, false]);

  child.stdin.end();
  assert.equal((await closed)[0], 0);

  const calls = (await readFile(join(dir, 'calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(calls.map(call => call.name), ['initialize', 'tools/list', 'list_pages', 'list_pages', 'click']);

  const logs = join(dir, 'runs', '10-23', 'chrome-consent');
  const [name] = await readdir(logs);
  const events = (await readFile(join(logs, name), 'utf8')).trim().split('\n').map(JSON.parse);
  const failed = events.find(event => event.event === 'list_pages_failed');
  assert.ok(failed);
  assert.match(failed.summary, /403/);
  assert.ok(events.find(event => event.event === 'list_pages_ok'));
});

test('serializes concurrent consent handshakes and reclaims stale locks', {
  skip: process.platform !== 'win32', timeout: 20000
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hstack-chrome-consent-lock-'));
  const wrapper = join(dir, 'chrome-mcp-with-consent.mjs');
  const entry = join(dir, 'test-server.mjs');
  await copyFile(new URL('../scripts/chrome-mcp-with-consent.mjs', import.meta.url), wrapper);
  await writeFile(join(dir, 'allow-chrome-debugging.ps1'), `
    param([int]$WaitSeconds, [int]$RequestProcessId, [switch]$SignalReady)
    Start-Sleep -Milliseconds 300
    '{"code":"CONSENT_READY","sessionId":2,"visibleWindowCount":1}'
    Start-Sleep -Seconds 2
  `);
  await writeFile(entry, `
    import { createInterface } from 'node:readline';
    for await (const line of createInterface({ input: process.stdin })) {
      const request = JSON.parse(line);
      const name = request.params?.name ?? request.method;
      console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: {
        isError: false, content: [{ type: 'text', text: name }]
      } }));
    }
  `);
  await writeFile(join(dir, 'chrome-consent.lock'), JSON.stringify({ pid: 99999999, at: Date.now() }));

  const spawnClient = key => {
    const child = spawn(process.execPath, [wrapper, entry, '--autoConnect'], {
      cwd: dir, env: { ...process.env, HSTACK_HELPSCOUT_STATE_DIR: dir, HSTACK_BENNY_REQUEST_KEY: key },
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    t.after(() => child.kill());
    return child;
  };

  const c1 = spawnClient('10-31');
  const c2 = spawnClient('10-32');

  const drive = async child => {
    const closed = once(child, 'close');
    const output = createInterface({ input: child.stdout });
    const replies = [];
    for (const [id, method, params] of [
      [1, 'initialize', undefined],
      [2, 'tools/list', undefined],
      [3, 'tools/call', { name: 'list_pages' }],
    ]) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }) + '\n');
    }
    for await (const line of output) {
      replies.push(JSON.parse(line));
      if (replies.length === 3) break;
    }
    child.stdin.end();
    assert.equal((await closed)[0], 0);
    assert.deepEqual(replies.map(r => r.result.isError), [false, false, false]);
  };

  await Promise.all([drive(c1), drive(c2)]);
  assert.equal(existsSync(join(dir, 'chrome-consent.lock')), false);

  const readEvents = async key => {
    const logs = join(dir, 'runs', key, 'chrome-consent');
    const [name] = await readdir(logs);
    return (await readFile(join(logs, name), 'utf8')).trim().split('\n').map(JSON.parse);
  };

  const e1 = await readEvents('10-31');
  const e2 = await readEvents('10-32');
  const span = events => ({
    start: Date.parse(events.find(e => e.event === 'helper_started').at),
    end: Date.parse(events.find(e => e.event === 'list_pages_ok').at),
  });
  const s1 = span(e1);
  const s2 = span(e2);
  const [first, second] = s1.start <= s2.start ? [s1, s2] : [s2, s1];
  assert.ok(second.start >= first.end, `Expected serialized handshakes, got ${JSON.stringify({ first, second })}`);
});

test('accepts --auto-connect flag in addition to --autoConnect', {
  skip: process.platform !== 'win32', timeout: 15000
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hstack-chrome-consent-flag-'));
  const wrapper = join(dir, 'chrome-mcp-with-consent.mjs');
  const entry = join(dir, 'test-server.mjs');
  await copyFile(new URL('../scripts/chrome-mcp-with-consent.mjs', import.meta.url), wrapper);
  await writeFile(join(dir, 'allow-chrome-debugging.ps1'), `
    param([int]$WaitSeconds, [int]$RequestProcessId, [switch]$SignalReady)
    '{"code":"CONSENT_READY","sessionId":2,"visibleWindowCount":1}'
    Start-Sleep -Seconds 2
  `);
  await writeFile(entry, `
    import { createInterface } from 'node:readline';
    for await (const line of createInterface({ input: process.stdin })) {
      const request = JSON.parse(line);
      console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { isError: false, content: [{ type: 'text', text: 'ok' }] } }));
    }
  `);
  const child = spawn(process.execPath, [wrapper, entry, '--auto-connect'], {
    cwd: dir, env: { ...process.env, HSTACK_HELPSCOUT_STATE_DIR: dir },
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  t.after(() => child.kill());
  const closed = once(child, 'close');
  const output = createInterface({ input: child.stdout });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }) + '\n');
  const replies = [];
  for await (const line of output) {
    replies.push(JSON.parse(line));
    if (replies.length === 1) break;
  }
  child.stdin.end();
  assert.equal((await closed)[0], 0);
  assert.equal(replies[0].result.isError, false);
});
