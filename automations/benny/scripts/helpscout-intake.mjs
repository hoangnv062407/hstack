import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, unwatchFile, watchFile } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { appendFile, mkdir, open, readdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanupUnusedWorktree } from './benny-worktree.mjs';
import { renderTicketQuery } from './ticket-queries.mjs';
import { findSessionForKey, recordStage, stageLabels } from './token-usage.mjs';
import { validateConfig } from './preflight.mjs';

const base = new URL('https://api.helpscout.net/v2/');
const watchIntervalMs = 20000;
const scanOverlapMs = 120000;
const trigger = /^(?:\s|<\/?(?:p|div|span|strong|b)(?:\s[^>]*)?>)*\[(?:hstack|verify)\]/i;
const silent = /\[silent\]/i;
const evidenceTypes = new Map([['.mp4', 'video/mp4'], ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg']]);
const escapeHtml = text => text.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const noteText = note => (note?.body ?? '').replace(/<[^>]*>/g, ' ')
  .replace(/&(?:nbsp|#0*160|#x0*a0);/gi, ' ').trim();
function parseRequestTags(body) {
  let rest = noteText({ body });
  let verify = false;
  let app;
  while (true) {
    const match = /^\[([a-z0-9]+(?:-[a-z0-9]+)*)\]\s*/i.exec(rest);
    if (!match) break;
    const tag = match[1].toLowerCase();
    rest = rest.slice(match[0].length);
    if (tag === 'hstack' || tag === 'silent') continue;
    if (tag === 'verify') { verify = true; continue; }
    if (!app) app = tag;
  }
  return { verify, app };
}
const progressLabels = new Map([
  ['queued', 'Đang xếp hàng'],
  ['stopped', 'Đã dừng'],
  ['paused', 'Đang tạm dừng'],
  ['running', 'Đang xử lý'], ['blocked', 'Bị chặn'], ['failed', 'Gặp lỗi'], ['done', 'Đã hoàn thành']
]);
const finalizingLabel = 'Đang hoàn tất (chờ đính kèm bằng chứng)';

function noteMarker(key) {
  return 'Hstack \u00b7 ' + key + ' \u00b7 ';
}

export function resolveRunsDir(stateDir, runsDir) {
  if (runsDir) {
    if (!isAbsolute(runsDir)) throw new Error('Set HSTACK_BENNY_RUNS_DIR to an absolute path.');
    return runsDir;
  }
  return join(stateDir, 'runs');
}

export function runDirectories(runsRoot, key) {
  const runDir = join(runsRoot, key);
  return {
    runDir,
    runnerLog: join(runDir, 'runner.log'),
    chromeConsentDir: join(runDir, 'chrome-consent'),
    logDir: join(runDir, 'logs'),
    rawDir: join(runDir, 'raw'),
    evidenceDir: join(runDir, 'evidence'),
    tmpDir: join(runDir, 'tmp'),
  };
}

async function recordEvent(stateDir, key, type, data = {}) {
  const event = { type, at: new Date().toISOString(), ...data };
  try {
    await appendFile(join(stateDir, key + '.events.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
  } catch (error) {
    console.error(`${key}: Cannot record ${type}: ${error.message}`);
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function writeActiveJob(stateDir, job, ownerPid = process.pid) {
  const dir = join(stateDir, 'active-jobs');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const record = {
    key: job.key, app: job.app ?? null, mode: job.mode ?? null,
    project: job.project ?? null, ticket: job.ticket, number: job.number,
    pid: ownerPid, startedAt: Date.now()
  };
  await writeFile(join(dir, job.key + '.json'), JSON.stringify(record), { mode: 0o600 });
}

async function removeActiveJob(stateDir, key) {
  await unlink(join(stateDir, 'active-jobs', key + '.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

async function readExternalActiveJobs(stateDir, ownerPid = process.pid) {
  const dir = join(stateDir, 'active-jobs');
  let names;
  try { names = await readdir(dir); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const external = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const path = join(dir, name);
    try {
      const entry = JSON.parse(await readFile(path, 'utf8'));
      if (entry.pid === ownerPid) continue;
      if (!isPidAlive(entry.pid)) {
        await unlink(path).catch(() => {});
        continue;
      }
      external.push(entry);
    } catch {
      // Ignore transient or unreadable files.
    }
  }
  return external;
}

function id(value) {
  if (!/^[1-9]\d*$/.test(String(value))) throw new Error('Invalid Help Scout ID.');
  return String(value);
}

export function createClient(env = process.env, transport = fetch) {
  let token = env.HELPSCOUT_ACCESS_TOKEN;
  let expiresAt = Infinity;
  async function request(path, method, body, auth) {
    const url = new URL(path, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
      throw new Error('Invalid Help Scout pagination URL.');
    }
    const headers = { Accept: 'application/json' };
    if (auth) headers.Authorization = 'Bearer ' + auth;
    if (body) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await transport(url, {
        method, headers, body: body && JSON.stringify(body),
        redirect: 'error', signal: AbortSignal.timeout(15000)
      });
    } catch {
      throw new Error('Help Scout request failed or timed out.');
    }
    if (!response.ok) {
      const error = new Error(`Help Scout ${method} returned HTTP ${response.status}.`);
      error.status = response.status;
      throw error;
    }
    return response;
  }
  return async (path, method = 'GET', body) => {
    if (!token || Date.now() >= expiresAt) {
      if (!env.HELPSCOUT_APP_ID || !env.HELPSCOUT_APP_SECRET) {
        throw new Error('Configure Help Scout OAuth credentials in the process environment.');
      }
      const response = await request('oauth2/token', 'POST', {
        grant_type: 'client_credentials', client_id: env.HELPSCOUT_APP_ID,
        client_secret: env.HELPSCOUT_APP_SECRET
      });
      const credentials = await response.json();
      token = credentials.access_token;
      expiresAt = Date.now() + Math.max(1, (Number(credentials.expires_in) || 7200) - 60) * 1000;
      if (typeof token !== 'string' || !token) throw new Error('Missing OAuth access token.');
    }
    return request(path, method, body, token);
  };
}

async function* pages(api, path, collection) {
  const visited = new Set();
  while (path) {
    const url = new URL(path, base).href;
    if (visited.has(url) || visited.size >= 100) throw new Error('Help Scout pagination limit reached.');
    visited.add(url);
    const page = await (await api(url)).json();
    const items = page._embedded?.[collection] ?? (page.page?.totalElements === 0 ? [] : undefined);
    if (!Array.isArray(items)) throw new Error('Invalid Help Scout collection response.');
    yield* items;
    path = page._links?.next?.href;
  }
}

async function threads(api, conversation) {
  const result = [];
  for await (const thread of pages(api, `conversations/${conversation}/threads`, 'threads')) {
    if (thread.state !== 'draft' && thread.status !== 'draft') result.push(thread);
  }
  return result;
}

async function checkMailbox(api, conversation, mailbox) {
  const record = await (await api(`conversations/${conversation}`)).json();
  if (id(record.id) !== conversation || id(record.mailboxId) !== mailbox) {
    throw new Error('Conversation is outside the configured Help Scout mailbox.');
  }
  return record;
}

export async function intake(api, config, activeKeys, controls) {
  for await (const claim of scan(api, config, activeKeys, controls)) return claim;
  return null;
}

async function* scan(api, {
  mailbox, since, stateDir, runsDir, operatorIds, ticketNumber, transcriptDir, trace, modifiedSince = since, signal,
  commandsOnly = false
},
  activeKeys = () => new Set(), controls) {
  mailbox = id(mailbox);
  const eligibleSince = Date.parse(since);
  if (!Number.isFinite(eligibleSince)) throw new Error('Set a valid intake start timestamp.');
  const operators = new Set(operatorIds.map(id));
  if (!operators.size) throw new Error('Configure at least one Help Scout operator ID.');
  await mkdir(stateDir, { recursive: true });
  const query = new URLSearchParams({ mailbox, status: 'all', sortField: 'modifiedAt', sortOrder: 'desc' });
  if (ticketNumber) query.set('number', ticketNumber);
  else query.set('modifiedSince', new Date(modifiedSince).toISOString().replace(/\.\d{3}Z$/, 'Z'));
  trace?.('scan started');
  const conversations = new Map();
  if (!commandsOnly) {
    for await (const entry of pages(api, 'conversations?' + query, 'conversations')) {
      if (signal?.aborted) return;
      if (id(entry.mailboxId) !== mailbox) throw new Error('Unexpected mailbox in conversation listing.');
      if (ticketNumber && String(entry.number) !== ticketNumber) continue;
      conversations.set(id(entry.id), entry);
    }
  }
  for (const active of controls?.activeTickets?.() ?? []) {
    if (ticketNumber && String(active.number) !== String(ticketNumber)) continue;
    const convId = id(active.id);
    if (!conversations.has(convId)) conversations.set(convId, { id: convId, number: active.number, mailboxId: mailbox });
  }
  for (const [conversation, entry] of conversations) {
    if (signal?.aborted) return;
    trace?.(`reading ticket #${entry.number}`);
    const history = await threads(api, conversation);
    const mergedHandledSources = new Set();
    for (const thread of history) {
      if (thread.type !== 'note' || typeof thread.body !== 'string') continue;
      const match = /^Hstack \u00b7 ([1-9]\d*)-([1-9]\d*) \u00b7 /.exec(thread.body.replace(/^<p>/i, ''));
      if (match && match[1] !== conversation) mergedHandledSources.add(match[2]);
    }
    trace?.(`ticket #${entry.number}: ${history.length} threads, latest IDs ${history.map(thread => String(thread.id))
      .filter(value => /^[1-9]\d*$/.test(value)).sort((a, b) => Number(b) - Number(a)).slice(0, 5).join(', ')}`);
    for (const note of [...history].sort((a, b) => Number(a.id) - Number(b.id))) {
      if (signal?.aborted) return;
      if (note.type !== 'note' || note.createdBy?.type !== 'user' ||
          !operators.has(String(note.createdBy.id)) ||
          !(Date.parse(note.createdAt) >= eligibleSince)) continue;
      const command = /^\[(status|usage|stop|pause|continue|resume)\]$/i.exec(noteText(note))?.[1].toLowerCase() ??
        (/^\[(continue|resume)\]\s+\[silent\]$/i.exec(noteText(note))?.[1].toLowerCase());
      if (commandsOnly && !['status', 'usage', 'stop', 'pause'].includes(command)) continue;
      if (['stop', 'pause', 'continue', 'resume'].includes(command) && !controls) continue;
      if (!commandsOnly && ['status', 'usage', 'stop', 'pause'].includes(command) && controls?.hasExternalJob?.(conversation)) continue;
      let queryCommand = command;
      if (!queryCommand && !trigger.test(note.body ?? '')) continue;
      const source = id(note.id);
      if (!queryCommand && mergedHandledSources.has(source)) continue;
      const key = `${conversation}-${source}`;
      trace?.(`checking ${command ?? 'hstack'} request ${key}`);
      const intent = join(stateDir, key + '.intent');
      const receipt = join(stateDir, key + '.json');
      try {
        await writeFile(intent, '', { flag: 'wx' });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        try {
          await readFile(receipt);
        } catch (readError) {
          if (readError.code !== 'ENOENT') throw readError;
          throw new Error(`Pending acknowledgement for ${key}. Reconcile it before retrying to avoid a duplicate note.`);
        }
        continue;
      }
      let body = 'Đã tiếp nhận yêu cầu. Đang đọc và phân loại ticket.';
      let continuation;
      let record;
      let mode;
      try {
        record = await checkMailbox(api, conversation, mailbox);
        if (command === 'stop') {
          const count = controls.stop(conversation, source);
          body = count ? `Đã yêu cầu dừng ${count} lượt trên ticket này. Hàng đợi sẽ tiếp tục khi runner thoát.`
            : 'Ticket này không có lượt đang chạy hoặc đang xếp hàng trong watcher.';
        } else if (command === 'pause') {
          const count = controls.pause(conversation, source);
          body = count ? `Đã yêu cầu tạm dừng ${count} lượt trên ticket này. Worktree và phiên làm việc sẽ được giữ lại để dùng [resume].`
            : 'Ticket này không có lượt đang chạy hoặc đang xếp hàng trong watcher.';
        } else if (command === 'continue') {
          if (controls.hasJobs(conversation)) {
            body = 'Ticket này còn lượt đang xử lý hoặc xếp hàng. Chờ lượt đó kết thúc trước khi tiếp tục.';
          } else {
            continuation = await priorRun(stateDir, mailbox, conversation, source, await threads(api, conversation));
            if (continuation) {
              queryCommand = undefined;
              mode = continuation.mode;
              body = `Đã tiếp nhận yêu cầu tiếp tục từ lượt ${continuation.key}.`;
            } else body = 'Không tìm thấy lượt gần nhất có thể tiếp tục. Gửi [hstack] để tạo yêu cầu mới.';
          }
        } else if (command === 'resume') {
          if (controls.hasJobs(conversation)) {
            body = 'Ticket này còn lượt đang xử lý hoặc xếp hàng. Chờ lượt đó kết thúc trước khi tiếp tục.';
          } else {
            continuation = await priorPausedRun(stateDir, mailbox, conversation, source, await threads(api, conversation), transcriptDir);
            if (continuation) {
              queryCommand = undefined;
              mode = continuation.mode;
              body = `Đã tiếp nhận yêu cầu chạy tiếp [resume] từ lượt ${continuation.key}${continuation.sessionId ? ` (session ${continuation.sessionId.slice(0, 8)})` : ''}.`;
            } else body = 'Không tìm thấy lượt đang tạm dừng nào để tiếp tục. Dùng [continue] hoặc [hstack].';
          }
        } else if (queryCommand) {
          body = await renderTicketQuery(queryCommand, {
            stateDir, runsDir, transcriptDir, conversation, mailbox, history, activeKeys: activeKeys()
          });
        } else {
          const tags = parseRequestTags(note.body ?? '');
          if (tags.verify) {
            mode = 'verify';
            body = 'Đã tiếp nhận yêu cầu xác minh [verify]. Đang kiểm tra bản sửa và xác minh lại xem lỗi còn tái diễn không.';
          }
        }
      } catch (error) {
        await unlink(intent);
        throw error;
      }
      let response;
      try {
        response = await api(`conversations/${conversation}/notes`, 'POST', {
          text: noteMarker(key) + body
        });
      } catch (error) {
        if (error.status === 429) await unlink(intent);
        throw error;
      }
      const ownNote = id(response.headers.get('Resource-ID'));
      await writeFile(receipt, JSON.stringify({
        conversation, mailbox, ownNote, ticketNumber: record.number, ...(queryCommand ? { kind: queryCommand } : {}),
        ...(mode ? { mode } : {}),
        ...(continuation ? {
          previousKey: continuation.key,
          originalSource: continuation.originalSource,
          ...(continuation.worktreeKey ? { worktreeKey: continuation.worktreeKey } : {}),
          ...(continuation.sessionId ? { resumeSessionId: continuation.sessionId } : {}),
          ...(continuation.transcriptPath ? { resumeTranscriptPath: continuation.transcriptPath } : {}),
        } : {})
      }), { flag: 'wx' });
      if (queryCommand) continue;
      await recordEvent(stateDir, key, 'accepted');
      const claim = continuation ? {
        ...handoff(key, record, continuation.original, history, note),
        previousKey: continuation.key,
        ...(continuation.worktreeKey ? { worktreeKey: continuation.worktreeKey } : {}),
        ...(continuation.sessionId ? { resumeSessionId: continuation.sessionId } : {}),
        ...(continuation.transcriptPath ? { resumeTranscriptPath: continuation.transcriptPath } : {}),
      } : handoff(key, record, note, history);
      if (mode) claim.mode = mode;
      yield claim;
    }
  }
  trace?.(`scan finished (${conversations.size} conversations)`);
}

async function priorRun(stateDir, mailbox, conversation, before, history) {
  const sources = history.filter(note => note.type === 'note' && /^[1-9]\d*$/.test(String(note.id)) &&
    Number(note.id) < Number(before)).sort((a, b) => Number(b.id) - Number(a.id));
  const notes = new Map(history.map(note => [String(note.id), note]));
  for (const note of sources) {
    const key = `${conversation}-${note.id}`;
    let receipt;
    try { receipt = JSON.parse(await readFile(join(stateDir, key + '.json'), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (receipt.kind || receipt.mailbox !== mailbox || receipt.conversation !== conversation) continue;
    const owned = notes.get(String(receipt.ownNote));
    if (owned?.type !== 'note') return null;
    const progress = owned.body?.replace(/^<p>/i, '');
    if (!progress?.startsWith(noteMarker(key)) || progress.startsWith(noteMarker(key) + 'Đã hoàn thành.')) return null;
    const originalSource = receipt.originalSource ?? String(note.id);
    const original = notes.get(originalSource);
    return original?.type === 'note' && trigger.test(original.body ?? '') ? { key, originalSource, original, mode: receipt.mode } : null;
  }
  return null;
}

async function priorPausedRun(stateDir, mailbox, conversation, before, history, transcriptDir) {
  const sources = history.filter(note => note.type === 'note' && /^[1-9]\d*$/.test(String(note.id)) &&
    Number(note.id) < Number(before)).sort((a, b) => Number(b.id) - Number(a.id));
  const notes = new Map(history.map(note => [String(note.id), note]));
  for (const note of sources) {
    const key = `${conversation}-${note.id}`;
    let receipt;
    try { receipt = JSON.parse(await readFile(join(stateDir, key + '.json'), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (receipt.kind || receipt.mailbox !== mailbox || receipt.conversation !== conversation) continue;
    const owned = notes.get(String(receipt.ownNote));
    if (owned?.type !== 'note') continue;
    const progress = owned.body?.replace(/^<p>/i, '');
    const isPaused = receipt.paused === true || progress?.startsWith(noteMarker(key) + 'Đang tạm dừng.');
    if (!isPaused) continue;
    const originalSource = receipt.originalSource ?? String(note.id);
    const original = notes.get(originalSource);
    if (original?.type !== 'note' || !trigger.test(original.body ?? '')) continue;
    const session = (!receipt.sessionId || !receipt.transcriptPath)
      ? await findSessionForKey(key, transcriptDir).catch(() => null)
      : null;
    const sessionId = receipt.sessionId ?? session?.sessionId;
    const transcriptPath = receipt.transcriptPath ?? session?.transcriptPath;
    return {
      key,
      originalSource,
      original,
      mode: receipt.mode,
      worktreeKey: receipt.worktreeKey ?? key,
      ...(sessionId ? { sessionId } : {}),
      ...(transcriptPath ? { transcriptPath } : {}),
    };
  }
  return null;
}

function handoff(key, record, note, history, requester = note) {
  const pingOnDone = requester?.createdBy?.type === 'user' && !silent.test(noteText(requester));
  return {
    key, ticket: { id: id(record.id), number: record.number, subject: record.subject },
    request: note.body,
    ...(pingOnDone ? {
      completionMention: {
        userId: id(requester.createdBy.id),
        name: [requester.createdBy.first, requester.createdBy.last].filter(Boolean).join(' ')
      }
    } : {}),
    history: history.map(thread => ({
      id: thread.id, type: thread.type, createdAt: thread.createdAt, body: thread.body,
      action: thread.action?.text,
      attachments: thread._embedded?.attachments?.map(({ id, filename, mimeType }) => ({ id, filename, mimeType }))
    }))
  };
}

async function ownedNote(api, { mailbox, stateDir }, key) {
  if (!/^[1-9]\d*-[1-9]\d*$/.test(key)) throw new Error('Invalid intake key.');
  const [conversation, source] = key.split('-');
  const receipt = JSON.parse(await readFile(join(stateDir, key + '.json'), 'utf8'));
  if (receipt.conversation !== conversation || receipt.mailbox !== id(mailbox)) throw new Error('Invalid note receipt.');
  const ownNote = id(receipt.ownNote);
  const record = await checkMailbox(api, conversation, receipt.mailbox);
  const marker = noteMarker(key);
  const history = await threads(api, conversation);
  const current = history.find(thread => String(thread.id) === ownNote);
  if (current?.type !== 'note' || !current.body?.replace(/^<p>/i, '').startsWith(marker)) {
    throw new Error('Owned note could not be verified.');
  }
  return { conversation, source, record, ownNote, history, current, marker, receipt };
}

export async function resume(api, config, key) {
  const { source, record, history, current, receipt } = await ownedNote(api, config, key);
  const note = history.find(thread => String(thread.id) === (receipt.originalSource ?? source) && thread.type === 'note');
  if (!note || !trigger.test(note.body ?? '')) throw new Error('Original trigger is no longer present.');
  const requester = history.find(thread => String(thread.id) === source && thread.type === 'note');
  if (!requester) throw new Error('Requesting note is no longer present.');
  const result = { ...handoff(key, record, note, history, requester), ...(receipt.mode ? { mode: receipt.mode } : {}), progress: current.body };
  if (!receipt.previousKey) return result;
  const { current: previous } = await ownedNote(api, config, receipt.previousKey);
  return { ...result, previousKey: receipt.previousKey, previousProgress: previous.body };
}

export async function fetchAttachments(api, config, key, outDir, { ids, includeOwn = false } = {}) {
  const { conversation, ownNote, history } = await ownedNote(api, config, key);
  let targetDir;
  if (outDir !== undefined && outDir !== null) {
    if (!isAbsolute(outDir)) throw new Error('Provide an absolute output directory path for attachments.');
    targetDir = outDir;
  } else {
    const rawRoot = config.rawDir ?? runDirectories(resolveRunsDir(config.stateDir, config.runsDir), key).rawDir;
    targetDir = join(rawRoot, 'attachments');
  }
  const wantedIds = ids?.length ? new Set(ids.map(value => String(value))) : null;
  const queue = [];
  for (const thread of history) {
    if (!includeOwn && !wantedIds && String(thread.id) === ownNote) continue;
    for (const att of thread._embedded?.attachments ?? []) {
      const attId = String(att.id);
      if (wantedIds && !wantedIds.has(attId)) continue;
      queue.push({ threadId: String(thread.id), att });
    }
  }
  await mkdir(targetDir, { recursive: true, mode: 0o700 });
  const downloaded = [];
  for (const { threadId, att } of queue) {
    const attId = id(att.id);
    const payload = await (await api(`conversations/${conversation}/attachments/${attId}/data`)).json();
    if (typeof payload?.data !== 'string') {
      throw new Error(`Help Scout did not return base64 data for attachment ${attId}.`);
    }
    const buffer = Buffer.from(payload.data, 'base64');
    const safeName = String(att.filename || attId).replace(/[^A-Za-z0-9._-]/g, '_');
    const filePath = join(targetDir, `${attId}-${safeName}`);
    await writeFile(filePath, buffer, { mode: 0o600 });
    downloaded.push({
      id: attId,
      threadId,
      filename: att.filename ?? null,
      mimeType: att.mimeType ?? null,
      bytes: buffer.length,
      path: filePath
    });
  }
  return { key, conversation, outDir: targetDir, count: downloaded.length, attachments: downloaded };
}

export async function verifyNote(api, config, key) {
  const { conversation, ownNote, history, current, marker } = await ownedNote(api, config, key);
  const text = noteText(current);
  const afterMarker = (current.body ?? '').replace(/^<p>/i, '').slice(marker.length);
  let status = 'unknown';
  let finalizing = false;
  if (afterMarker.startsWith(finalizingLabel)) {
    status = 'done';
    finalizing = true;
  } else {
    for (const [statusKey, label] of progressLabels.entries()) {
      if (afterMarker.startsWith(label)) {
        status = statusKey;
        break;
      }
    }
  }
  const headings = [
    ['issue', 'Vấn đề'],
    ['cause', 'Nguyên nhân'],
    ['changes', 'Thay đổi'],
    ['verification', 'Xác minh'],
    ['remaining', 'Còn lại'],
    ['links', 'Liên kết']
  ];
  const sections = headings
    .filter(([, heading]) => (current.body ?? '').includes(`<strong>${heading}</strong>`))
    .map(([name]) => name);
  const attachments = (current._embedded?.attachments ?? []).map(a => ({
    id: String(a.id),
    filename: a.filename,
    mimeType: a.mimeType,
    size: a.size,
    state: a.state
  }));
  const notice = marker + 'Thông báo hoàn thành.';
  const mention = history.find(thread => thread.type === 'note' && noteText(thread).includes(notice));
  return {
    key,
    conversation,
    noteId: ownNote,
    status,
    finalizing,
    textLength: text.length,
    preview: text.slice(0, 300),
    sections,
    attachments,
    completionMentionSent: Boolean(mention),
    completionMentionNoteId: mention ? String(mention.id) : null
  };
}

export async function bootstrap(api, config, key, { appIds = [], routesPath, configurationPath, workspace = process.cwd() } = {}) {
  const resumed = await resume(api, config, key);
  const marker = noteMarker(key);
  let attachmentCount = 0;
  for (const thread of resumed.history) {
    if (thread.type === 'note' && (thread.body ?? '').replace(/^<p>/i, '').startsWith(marker)) continue;
    attachmentCount += thread.attachments?.length ?? 0;
  }
  let candidates = appIds.filter(Boolean);
  if (candidates.length === 0) {
    const parsedApp = parseRequestTags(resumed.request).app;
    if (parsedApp) candidates = [parsedApp];
  }
  let route = null;
  if (routesPath) {
    route = candidates.length > 0 ? await resolveAppRoute(routesPath, candidates) : null;
  } else if (configurationPath) {
    route = { app: candidates[0] ?? null, configuration: configurationPath };
  }
  let parsedConfig = null;
  let preflight = null;
  if (route?.configuration) {
    parsedConfig = JSON.parse(await readFile(route.configuration, 'utf8'));
    try {
      validateConfig(route.configuration, { cwd: workspace });
      preflight = { ok: true };
    } catch (error) {
      preflight = { ok: false, error: error.message };
    }
  }
  return { ...resumed, attachmentCount, route, config: parsedConfig, preflight };
}

export async function sendCompletionMention(api, config, key) {
  const { conversation, source, history, current, marker, receipt } = await ownedNote(api, config, key);
  if (receipt.kind || !current.body.replace(/^<p>/i, '').startsWith(marker + 'Đã hoàn thành. ')) {
    return { key, status: 'skipped' };
  }
  const requester = history.find(thread => String(thread.id) === source && thread.type === 'note');
  if (requester?.createdBy?.type !== 'user') throw new Error('Completion mention recipient could not be verified.');
  if (silent.test(noteText(requester))) return { key, status: 'skipped' };
  const notice = marker + 'Thông báo hoàn thành.';
  const existing = history.find(thread => thread.type === 'note' && noteText(thread).includes(notice));
  if (existing) return { key, status: 'already_sent', noteId: id(existing.id) };

  const userId = id(requester.createdBy.id);
  const user = await (await api(`users/${userId}`)).json();
  if (id(user.id) !== userId || typeof user.mention !== 'string' || !/^[\p{L}\p{N}_.-]+$/u.test(user.mention)) {
    throw new Error('Help Scout did not return a usable mention handle for the requester.');
  }
  const response = await api(`conversations/${conversation}/notes`, 'POST', { text: `@${user.mention} ${notice}` });
  return { key, status: 'sent', noteId: id(response.headers.get('Resource-ID')) };
}

export async function update(api, config, key, report) {
  const label = progressLabels.get(report.status);
  if (!label || typeof report.summary !== 'string' || !report.summary.trim() || report.summary.length > 1200) {
    throw new Error('Provide a valid status and a summary of at most 1200 characters.');
  }
  const links = report.links ?? [];
  const validText = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit;
  const validUrl = url => typeof url === 'string' && url.length <= 500 &&
    /^https:\/\/[^\s<>"']+$/i.test(url) && URL.canParse(url);
  if (!Array.isArray(links) || links.length > 5 || links.some(link => typeof link === 'string'
    ? !validUrl(link)
    : !validUrl(link?.url) || !validText(link.label, 100) ||
      (link.detail !== undefined && !validText(link.detail, 250)))) {
    throw new Error('Provide at most five HTTPS result links with optional labels and details.');
  }
  const sectionLabels = { issue: 'Vấn đề', cause: 'Nguyên nhân', changes: 'Thay đổi',
    verification: 'Xác minh', remaining: 'Còn lại' };
  const sections = report.sections ?? {};
  if (typeof sections !== 'object' || Array.isArray(sections) ||
      Object.entries(sections).some(([key, value]) => !Object.hasOwn(sectionLabels, key) || !validText(value, 1200))) {
    throw new Error('Provide supported report sections with at most 1200 characters each.');
  }
  const { conversation, ownNote, marker } = await ownedNote(api, config, key);
  const body = value => escapeHtml(value.trim()).replace(/\r\n?|\n/g, '<br>');
  const items = links.map(link => {
    const { url, label, detail } = typeof link === 'string' ? { url: link, label: link } : link;
    const showDetail = detail && new URL(url).hostname !== 'admin.shopify.com';
    return `<br>• <a href="${escapeHtml(url)}">${escapeHtml(label.trim())}</a>${showDetail ? ' · ' + body(detail) : ''}`;
  });
  const displayLabel = report.status === 'done' && config.pendingEvidence ? finalizingLabel : label;
  const value = marker + displayLabel + '. ' + body(report.summary) +
    Object.entries(sectionLabels).filter(([key]) => Object.hasOwn(sections, key))
      .map(([key, heading]) => `<br><br><strong>${heading}</strong><br>${body(sections[key])}`).join('') +
    (items.length ? '<br><br><strong>Liên kết</strong>' + items.join('') : '');
  await api(`conversations/${conversation}/threads/${ownNote}`, 'PATCH', { op: 'replace', path: '/text', value });
  if (report.status === 'queued') await recordEvent(config.stateDir, key, 'queued', { summary: report.summary });
  return { key, status: report.status };
}

export async function updateStage(api, config, key, phase, detail) {
  if (!Object.hasOwn(stageLabels, phase) || typeof detail !== 'string' || !detail.trim() || detail.length > 400 ||
      /[\r\n]/.test(detail)) {
    throw new Error('Provide a supported stage and one line of detail with at most 400 characters.');
  }
  const { current, marker } = await ownedNote(api, config, key);
  const progress = current.body.replace(/^<p>/i, '').slice(marker.length);
  if (!progress.startsWith('Đang xử lý.')) throw new Error('Only running requests can record a stage.');
  const cleanDetail = detail.trim();
  const stage = await recordStage(config.stateDir, key, phase, cleanDetail);
  await recordEvent(config.stateDir, key, 'stage', stage);
  await update(api, config, key, { status: 'running', summary: `${stageLabels[phase]} · ${cleanDetail}` });
  return stage;
}

export async function attachEvidence(api, config, key, filePath) {
  if (!filePath || !isAbsolute(filePath)) throw new Error('Provide the absolute path to a reviewed evidence file.');
  const fileName = basename(filePath);
  const mimeType = evidenceTypes.get(extname(fileName).toLowerCase());
  if (!mimeType) throw new Error('Evidence must be an MP4, PNG, or JPEG file.');
  const sizeLimit = 10_000_000;
  const { conversation, ownNote, current } = await ownedNote(api, config, key);
  const file = await open(filePath, 'r');
  let data;
  try {
    const stats = await file.stat();
    const { size } = stats;
    if (!stats.isFile() || size === 0 || size >= sizeLimit) {
      throw new Error('Evidence file must be a nonempty regular file under 10 MB.');
    }
    const buffer = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== size) throw new Error('Evidence file changed while it was being read.');
    data = buffer.subarray(0, size);
  } finally {
    await file.close();
  }
  const findAttachment = note => note._embedded?.attachments?.find(item => item.filename === fileName);
  let attachment = findAttachment(current);
  if (!attachment) {
    await api(`conversations/${conversation}/threads/${ownNote}/attachments`, 'POST', {
      fileName, mimeType, data: data.toString('base64')
    });
    attachment = findAttachment((await ownedNote(api, config, key)).current);
  }
  if (!attachment || attachment.state !== 'valid' || attachment.size !== data.length || attachment.mimeType !== mimeType) {
    throw new Error('Help Scout could not verify the evidence attachment. Check the existing note before retrying.');
  }
  return { key, fileName, attachmentId: id(attachment.id) };
}

async function attachReviewedEvidence(api, config, key, signal) {
  const { stateDir } = config;
  const runsRoot = resolveRunsDir(stateDir, config.runsDir);
  const directory = runDirectories(runsRoot, key).evidenceDir;
  let target;
  let entries;
  try {
    target = runDirectories(await realpath(runsRoot), key).evidenceDir;
    if (relative(target, await realpath(directory))) throw new Error('The reviewed directory resolves outside its run.');
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    await recordEvent(stateDir, key, 'evidence-upload', { status: 'failed', error: error.message });
    return ['Không đọc được thư mục bằng chứng của lượt.'];
  }

  const failures = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (signal?.aborted) break;
    if (!entry.isFile() || entry.name.startsWith('.') || !evidenceTypes.has(extname(entry.name).toLowerCase())) continue;
    try {
      const path = join(directory, entry.name);
      if (relative(join(target, entry.name), await realpath(path))) {
        throw new Error('The evidence file resolves outside its run.');
      }
      const result = await attachEvidence(api, config, key, path);
      await recordEvent(stateDir, key, 'evidence-upload', { status: 'attached', ...result });
    } catch (error) {
      await recordEvent(stateDir, key, 'evidence-upload', { status: 'failed', fileName: entry.name, error: error.message });
      const reason = error.status ? `Help Scout HTTP ${error.status}`
        : /under 10 MB/.test(error.message) ? 'file phải dưới 10 MB và không được rỗng' : 'không xác minh được file';
      failures.push(`${entry.name} (${reason})`);
    }
  }
  return failures;
}

export function startWorktreePrecreate(configPath, key, { workspace = process.cwd(), logDir, signal } = {}) {
  const worktreeScript = fileURLToPath(new URL('./benny-worktree.mjs', import.meta.url));
  let logFd;
  if (logDir) {
    mkdirSync(logDir, { recursive: true });
    logFd = openSync(join(logDir, 'worktree-precreate.log'), 'a', 0o600);
  }
  const stdio = logFd === undefined ? 'ignore' : ['ignore', logFd, logFd];
  const child = spawn(process.execPath, [worktreeScript, 'prepare', configPath, key], {
    cwd: workspace,
    env: { ...process.env, HSTACK_BENNY_WORKSPACE: workspace },
    stdio,
    windowsHide: true,
  });
  let settled = false;
  const stop = () => {
    if (settled || !child.pid) return;
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      try { child.kill('SIGTERM'); } catch {}
    }
  };
  signal?.addEventListener('abort', stop, { once: true });
  const done = new Promise(resolve => {
    const finish = code => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', stop);
      if (logFd !== undefined) {
        try { closeSync(logFd); } catch {}
      }
      resolve({ ok: code === 0, code: code ?? null });
    };
    child.once('error', () => finish(1));
    child.once('close', code => finish(code));
  });
  return { child, stop, done };
}

export async function dispatchAndVerify(api, config, claim, dispatch, signal) {
  const { key } = claim;
  async function stopRun(runnerError) {
    await update(api, config, key, { status: 'stopped', summary: 'Operator đã dừng lượt này bằng [stop].' });
    await recordEvent(config.stateDir, key, 'finished', { status: 'stopped' });
    return { status: 'stopped', runnerError };
  }
  async function pauseRun(runnerError) {
    const session = await findSessionForKey(key, config.transcriptDir).catch(() => null);
    const receiptPath = join(config.stateDir, key + '.json');
    try {
      const existing = JSON.parse(await readFile(receiptPath, 'utf8'));
      await writeFile(receiptPath, JSON.stringify({
        ...existing,
        paused: true,
        ...(session?.sessionId ? { sessionId: session.sessionId } : {}),
        ...(session?.transcriptPath ? { transcriptPath: session.transcriptPath } : {}),
        pausedAt: new Date().toISOString(),
      }));
    } catch {}
    await update(api, config, key, {
      status: 'paused',
      summary: 'Operator đã tạm dừng lượt này bằng [pause]. Gửi [resume] để chạy tiếp đúng phiên và worktree.',
    });
    await recordEvent(config.stateDir, key, 'finished', {
      status: 'paused',
      ...(session?.sessionId ? { sessionId: session.sessionId } : {}),
    });
    return { status: 'paused', runnerError };
  }
  const abortRun = runnerError => (signal?.reason === 'pause' ? pauseRun(runnerError) : stopRun(runnerError));
  let runnerError;
  try {
    if (!signal?.aborted) await dispatch(claim, signal);
  } catch (error) {
    runnerError = error;
  }
  if (signal?.aborted) return abortRun(runnerError);
  const { current, marker } = await ownedNote(api, config, key);
  const progress = current.body.replace(/^<p>/i, '').slice(marker.length);
  const wasFinalizing = progress.startsWith(finalizingLabel + '. ');
  let status = wasFinalizing ? 'done' : [...progressLabels].find(([, label]) => progress.startsWith(label + '. '))?.[0];
  if (!status || status === 'running' || status === 'queued') {
    const summary = 'Runner ended before recording a final outcome. Check the private runner log for this request.';
    await update(api, config, key, { status: 'failed', summary });
    status = 'failed';
    runnerError ??= new Error(summary);
  }

  const failures = (status === 'stopped' || status === 'paused') ? [] : await attachReviewedEvidence(api, config, key, signal);
  if (signal?.aborted) return abortRun(runnerError);
  if (failures.length) {
    const note = await ownedNote(api, config, key);
    let value = note.current.body;
    if (status === 'done') {
      status = 'blocked';
      const doneHeader = marker + (wasFinalizing ? finalizingLabel : progressLabels.get('done')) + '. ';
      value = value.replace(doneHeader, marker + progressLabels.get(status) + '. ');
    }
    const heading = '<strong>Đính kèm bằng chứng</strong>';
    if (!value.includes(heading)) {
      value += `<br><br>${heading}<br>Watcher chưa đính kèm được: ${failures.map(escapeHtml).join(', ')}.`;
      await api(`conversations/${note.conversation}/threads/${note.ownNote}`, 'PATCH', { op: 'replace', path: '/text', value });
    }
  } else if (status === 'done' && wasFinalizing) {
    const note = await ownedNote(api, config, key);
    const value = note.current.body.replace(marker + finalizingLabel + '. ', marker + progressLabels.get('done') + '. ');
    if (value !== note.current.body) {
      await api(`conversations/${note.conversation}/threads/${note.ownNote}`, 'PATCH', { op: 'replace', path: '/text', value });
    }
  }
  if (status === 'done') {
    try {
      const mention = await sendCompletionMention(api, config, key);
      await recordEvent(config.stateDir, key, 'completion-mention', { status: mention.status, noteId: mention.noteId });
    } catch (error) {
      await recordEvent(config.stateDir, key, 'completion-mention', { status: 'failed' });
      console.error(`${key}: Completion mention failed: ${error.message}`);
    }
  }
  await recordEvent(config.stateDir, key, 'finished', { status });
  return { status, runnerError };
}

export async function watch(api, config, {
  signal, drainSignal, intervalMs = watchIntervalMs, rateLimitMs = 60000,
  onClaim, onRateLimit, onError = console.error, onProgress = () => {}, routes, ownerPid = process.pid
}) {
  const cursorPath = config.ticketNumber ? undefined : join(config.stateDir, `scan-${id(config.mailbox)}.json`);
  const eligibleSince = Date.parse(config.since);
  const operators = [...new Set(config.operatorIds.map(id))].sort().join(',');
  let checkpoint;
  if (cursorPath) {
    try {
      const saved = JSON.parse(await readFile(cursorPath, 'utf8'));
      if (saved?.since === eligibleSince && saved.operators === operators &&
          Number.isFinite(saved.startedAt) && saved.startedAt <= Date.now()) {
        checkpoint = saved.startedAt;
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
  }
  const jobs = new Set();
  let externalJobs = [];
  const controls = {
    activeTickets: () => [...new Map([...jobs].map(job => [job.ticket, { id: job.ticket, number: job.number }])).values()],
    hasExternalJob: ticket => externalJobs.some(ext => ext.ticket === ticket),
    hasJobs: ticket => [...jobs].some(job => job.ticket === ticket && !job.controller.signal.aborted) ||
      externalJobs.some(ext => ext.ticket === ticket),
    stop(ticket, source) {
      let count = 0;
      for (const job of jobs) {
        if (job.ticket !== ticket || Number(job.key.split('-')[1]) >= Number(source) || job.controller.signal.aborted) continue;
        count++;
        job.controller.abort();
        if (job.running) continue;
        job.running = true;
        job.done = job.progress.then(() => onProgress(job.key, {
          status: 'stopped', summary: 'Operator đã dừng lượt này khi còn trong hàng đợi.'
        })).catch(error => onError(error, job.key)).finally(() => {
          jobs.delete(job);
          refresh();
        });
      }
      return count;
    },
    pause(ticket, source) {
      let count = 0;
      for (const job of jobs) {
        if (job.ticket !== ticket || Number(job.key.split('-')[1]) >= Number(source) || job.controller.signal.aborted) continue;
        count++;
        job.controller.abort('pause');
        if (job.running) continue;
        job.running = true;
        job.done = job.progress.then(async () => {
          const receiptPath = join(config.stateDir, job.key + '.json');
          try {
            const existing = JSON.parse(await readFile(receiptPath, 'utf8'));
            await writeFile(receiptPath, JSON.stringify({ ...existing, paused: true, pausedAt: new Date().toISOString() }));
          } catch {}
          await onProgress(job.key, {
            status: 'paused', summary: 'Operator đã tạm dừng lượt này khi còn trong hàng đợi. Gửi [resume] để chạy tiếp.'
          });
        }).catch(error => onError(error, job.key)).finally(() => {
          jobs.delete(job);
          refresh();
        });
      }
      return count;
    }
  };
  const refresh = () => {
    for (const job of jobs) {
      if (job.running) continue;
      const ahead = [...job.dependencies].filter(dependency => jobs.has(dependency));
      const externalAhead = job.mode === 'verify' ? [] : externalJobs.filter(ext =>
        ext.mode !== 'verify' && (!job.project || !ext.project || ext.project === job.project || ext.ticket === job.ticket));
      const allAhead = [...ahead, ...externalAhead];
      if (!allAhead.length) {
        job.running = true;
        const request = job.project ? { key: job.key, app: job.app } : { key: job.key };
        if (job.previousKey) request.previousKey = job.previousKey;
        if (job.worktreeKey) request.worktreeKey = job.worktreeKey;
        if (job.resumeSessionId) request.resumeSessionId = job.resumeSessionId;
        if (job.resumeTranscriptPath) request.resumeTranscriptPath = job.resumeTranscriptPath;
        if (job.mode) request.mode = job.mode;
        job.done = job.progress
          .then(() => writeActiveJob(config.stateDir, job, ownerPid))
          .then(() => onClaim(request, job.controller.signal))
          .catch(error => onError(error, job.key))
          .finally(async () => {
            await removeActiveJob(config.stateDir, job.key).catch(error => onError(error, job.key));
            jobs.delete(job);
            refresh();
          });
        continue;
      }
      const active = [...new Set([
        ...ahead.filter(dependency => dependency.running).map(dependency => '#' + dependency.number),
        ...externalAhead.map(ext => '#' + ext.number)
      ])];
      const position = 1 + allAhead.filter(dependency => !dependency.running && !dependency.pid).length;
      const summary = `Thứ ${position} trong hàng đợi.` +
        (active.length ? ` Đang chờ ticket ${active.join(', ')} xử lý xong.` : '');
      if (summary === job.summary) continue;
      job.summary = summary;
      job.progress = job.progress.then(() => onProgress(job.key, { status: 'queued', summary }))
        .catch(error => onError(error, job.key));
    }
  };
  try {
    while (!signal.aborted && (!drainSignal?.aborted || jobs.size > 0)) {
      const startedAt = Date.now();
      const commandsOnly = Boolean(drainSignal?.aborted);
      externalJobs = commandsOnly ? [] : await readExternalActiveJobs(config.stateDir, ownerPid);
      refresh();
      const modifiedSince = checkpoint === undefined ? eligibleSince : Math.max(eligibleSince, checkpoint - scanOverlapMs);
      let rateLimited = false;
      try {
        for await (const claim of scan(api, { ...config, modifiedSince, signal, commandsOnly },
          () => new Set([...jobs].filter(job => job.running && !job.controller.signal.aborted).map(job => job.key)),
          controls)) {
          const { app } = parseRequestTags(claim.request);
          const mode = claim.mode;
          const project = routes && app && Object.hasOwn(routes, app) ? routes[app] : null;
          const dependencies = new Set();
          if (mode !== 'verify') {
            for (const earlier of jobs) {
              if (earlier.mode === 'verify') continue;
              if (project && earlier.project && earlier.project !== project && earlier.ticket !== claim.ticket.id) continue;
              dependencies.add(earlier);
              for (const dependency of earlier.dependencies) {
                if (jobs.has(dependency) && dependency.mode !== 'verify') dependencies.add(dependency);
              }
            }
          }
          jobs.add({ key: claim.key, app, mode, project, ticket: claim.ticket.id, number: claim.ticket.number ?? claim.ticket.id,
            previousKey: claim.previousKey, worktreeKey: claim.worktreeKey, resumeSessionId: claim.resumeSessionId,
            resumeTranscriptPath: claim.resumeTranscriptPath, controller: new AbortController(), dependencies, progress: Promise.resolve() });
          refresh();
        }
        if (!signal.aborted && !commandsOnly && cursorPath) {
          // The next poll overlaps this scan's start so changes made while it ran can be read again.
          const pending = `${cursorPath}.${process.pid}.tmp`;
          await writeFile(pending, JSON.stringify({ since: eligibleSince, operators, startedAt }), { mode: 0o600 });
          await rename(pending, cursorPath);
          checkpoint = startedAt;
        }
      } catch (error) {
        if (error.status !== 429) throw error;
        rateLimited = true;
        onRateLimit();
      }
      if (signal.aborted || (drainSignal?.aborted && jobs.size === 0)) break;
      const waitMs = rateLimited ? rateLimitMs : Math.max(0, intervalMs - (Date.now() - startedAt));
      const sleepController = new AbortController();
      const onOuterAbort = () => sleepController.abort();
      signal.addEventListener('abort', onOuterAbort, { once: true });
      if (signal.aborted) sleepController.abort();
      const activeDone = drainSignal?.aborted ? [...jobs].map(job => job.done).filter(Boolean) : [];
      try {
        if (activeDone.length) {
          await Promise.race([
            delay(waitMs, undefined, { signal: sleepController.signal }),
            Promise.allSettled(activeDone).then(() => sleepController.abort())
          ]);
        } else {
          await delay(waitMs, undefined, { signal: sleepController.signal });
        }
      } catch (error) {
        if (!signal.aborted && error.name === 'AbortError' && drainSignal?.aborted) continue;
        if (!signal.aborted || error.name !== 'AbortError') throw error;
      } finally {
        signal.removeEventListener('abort', onOuterAbort);
        sleepController.abort();
      }
    }
  } finally {
    while (jobs.size) await Promise.all([...jobs].map(job => job.done).filter(Boolean));
  }
}

async function readAppRoutes(path) {
  if (!path || !isAbsolute(path)) throw new Error('Set HSTACK_BENNY_APP_ROUTES to an absolute JSON path.');
  const routes = JSON.parse(await readFile(path, 'utf8'));
  if (!routes || typeof routes !== 'object' || Array.isArray(routes) ||
      Object.entries(routes).some(([app, config]) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(app) ||
        typeof config !== 'string' || !isAbsolute(config))) {
    throw new Error('Benny app routes must map app IDs to absolute configuration paths.');
  }
  return routes;
}

export async function resolveAppRoute(path, apps) {
  const routes = await readAppRoutes(path);
  const candidates = [...new Set(apps)];
  if (candidates.length !== 1 || !Object.hasOwn(routes, candidates[0])) return null;
  const app = candidates[0];
  return { app, configuration: routes[app] };
}

function terminateRunner(pid) {
  if (process.platform !== 'win32') {
    try { process.kill(-pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    killer.once('error', error => resolve(error.message));
    killer.once('close', code => resolve(code === 0 ? undefined : `taskkill exited with code ${code}`));
  });
}

export function skillReference(env, name) {
  const runner = basename(env.HSTACK_BENNY_RUNNER ?? "").toLowerCase();
  const commandCode = /^cmdc(?:\.exe|\.cmd)?$/.test(runner)
    || /^command-code(?:\.exe)?$/.test(runner)
    || (process.platform !== "win32" && /^cmd(?:\.exe)?$/.test(runner));
  return commandCode ? "the " + name + " skill" : "/hstack:" + name;
}

function batchCommandLine(executable, args) {
  const quote = arg => '"' + arg.replaceAll('"', '\\"') + '"';
  return '"' + [executable, ...args].map(quote).join(" ") + '"';
}

export function createDispatcher(env, { logDir } = {}) {
  const executable = env.HSTACK_BENNY_RUNNER;
  const cwd = env.HSTACK_BENNY_WORKSPACE;
  const configuration = env.HSTACK_BENNY_CONFIGURATION;
  const routes = env.HSTACK_BENNY_APP_ROUTES;
  const args = JSON.parse(env.HSTACK_BENNY_RUNNER_ARGS ?? '[]');
  const validEfforts = new Set(['low', 'medium', 'high']);
  const defaultEffort = validEfforts.has(env.HSTACK_BENNY_EFFORT?.trim().toLowerCase())
    ? env.HSTACK_BENNY_EFFORT.trim().toLowerCase()
    : null;
  const verifyEffort = validEfforts.has(env.HSTACK_BENNY_VERIFY_EFFORT?.trim().toLowerCase())
    ? env.HSTACK_BENNY_VERIFY_EFFORT.trim().toLowerCase()
    : defaultEffort;
  if (!executable || !isAbsolute(executable) || !cwd || !isAbsolute(cwd) ||
      !(routes ? isAbsolute(routes) : configuration && isAbsolute(configuration)) ||
      !Array.isArray(args) || args.some(arg => typeof arg !== 'string')) {
    throw new Error('Configure absolute Benny runner, workspace, and app routes (or single-app configuration) paths and JSON runner arguments.');
  }
  const rawStagger = env.HSTACK_BENNY_SPAWN_STAGGER_MS;
  const spawnStaggerMs = rawStagger === undefined || rawStagger === ''
    ? 5000
    : Math.max(0, Number(rawStagger) || 0);
  let nextSpawnAt = 0;
  let spawnGate = Promise.resolve();
  const waitForSpawnSlot = signal => {
    if (spawnStaggerMs <= 0) return Promise.resolve();
    const wait = spawnGate.then(async () => {
      if (signal?.aborted) return;
      const waitMs = nextSpawnAt - Date.now();
      if (waitMs > 0) {
        try {
          await delay(waitMs, undefined, { signal });
        } catch (error) {
          if (error.name !== 'AbortError') throw error;
          return;
        }
      }
      if (!signal?.aborted) nextSpawnAt = Date.now() + spawnStaggerMs;
    });
    spawnGate = wait.catch(() => {});
    return wait;
  };
  return async ({ key, app, previousKey, worktreeKey, resumeSessionId, resumeTranscriptPath, mode }, signal) => {
    if (!/^[1-9]\d*-[1-9]\d*$/.test(key)) {
      throw new Error('Invalid Benny request key.');
    }
    const pinned = app ? await resolveAppRoute(routes, [app]) : null;
    if (app && !pinned) throw new Error('The queued app route is unavailable.');
    const routing = pinned
      ? ' Use only app ' + pinned.app + ' with its configured route. If the ticket belongs to a different internal app route, stop at triage. If a third-party app (not ours) appears responsible for the symptom, do NOT stop prematurely: gather storefront proof that our app is not at fault (including a with/without our app check when needed), inspect the third-party app in Shopify Admin strictly read-only if access is available, and report what needs to be changed (with annotated screenshots highlighting the exact setting when visible).'
      : routes
      ? ' Identify the app from the ticket and resolve it with the route helper. If no unique internal app route matches yet, continue read-only storefront investigation to identify which app is involved before stopping or reporting. If a ticket for one of our apps points to a third-party app (not ours), do NOT stop prematurely: gather storefront proof that our app is not at fault, inspect the third-party app in Shopify Admin strictly read-only if access is available, and report what needs to be changed (with annotated screenshots highlighting the exact setting when visible).'
      : ' Use the workspace-owned Benny configuration.';
    const intakeSkill = skillReference(env, "hstack-helpscout-intake");
    const isSessionResume = Boolean(resumeSessionId || resumeTranscriptPath);
    const activeWorktreeKey = worktreeKey ?? (isSessionResume ? previousKey : undefined) ?? key;
    const prompt = isSessionResume
      ? `This session was paused by the operator and has now been resumed under new Help Scout request key ${key} (previous key: ${previousKey ?? key}, worktree key: ${activeWorktreeKey}). ` +
        `Use HSTACK_BENNY_REQUEST_KEY (${key}) for all helpscout-intake.mjs commands (stage, update, attach, mention), reuse the existing worktree for ${activeWorktreeKey} and any uncommitted edits already present without redoing completed steps, continue from where you stopped, and record the final outcome in the new receipt-owned note.`
      : mode === 'verify'
      ? 'Run ' + intakeSkill + ' for acknowledged verification-only request ' + key +
        '.' + routing + (previousKey ? ' Continue the prior verification run using previousKey and previousProgress from bootstrap. Reuse verified evidence, check current state, and resume the unfinished verification.' : '') +
        ' This is a [verify] run for a merged PR or fixed issue already on production/live: do NOT edit source code, open a new PR, create worktrees, or leave permanent merchant/CS Dashboard changes. You MAY use standard Benny verification fixtures and temporary campaign/embed workflows (such as team test shop campaigns or wizz-support-scoped campaign tests) as long as you restore everything afterward.' +
        ' Replay the reported journey directly on the target or live environment (do NOT use verify-existing-fix.md), confirm whether the bug is resolved or still recurs, and check adjacent regressions.' +
        ' Save run logs, raw captures, and temp files under HSTACK_BENNY_RUN_DIR (logs/, raw/, tmp/) and never inside app repos or ad-hoc workspace folders.' +
        ' Save visually verified, annotated evidence files or reviewed videos to HSTACK_BENNY_EVIDENCE_DIR. The watcher uploads them after the runner exits.' +
        ' Save the outcome (done if verified fixed, failed if the bug still recurs or regressed, blocked if a prerequisite is missing) in the receipt-owned internal note. The watcher verifies evidence delivery before sending the completion mention.'
      : 'Run ' + intakeSkill + ' for acknowledged request ' + key +
        '.' + routing + (previousKey ? ' Continue the prior run using previousKey and previousProgress from bootstrap. Reuse verified evidence, check current state, and resume the unfinished work.' : '') +
        ' Own reproduction and verification as the coordinator. For a shared-source repair, use the documented Benny investigation and implementation workers before review.' +
        ' Save run logs, raw captures, and temp files under HSTACK_BENNY_RUN_DIR (logs/, raw/, tmp/) and never inside app repos or ad-hoc workspace folders.' +
        ' Save reviewed evidence files to HSTACK_BENNY_EVIDENCE_DIR. The watcher uploads them after the runner exits.' +
        ' Save the outcome in the receipt-owned internal note. The watcher verifies evidence delivery before sending the completion mention.';
    const runsRoot = env.HSTACK_BENNY_RUNS_DIR
      ? resolveRunsDir(env.HSTACK_HELPSCOUT_STATE_DIR, env.HSTACK_BENNY_RUNS_DIR)
      : env.HSTACK_HELPSCOUT_STATE_DIR ? join(env.HSTACK_HELPSCOUT_STATE_DIR, 'runs') : null;
    const dirs = runsRoot ? runDirectories(runsRoot, key) : null;
    if (dirs) {
      await Promise.all([dirs.logDir, dirs.rawDir, dirs.evidenceDir, dirs.tmpDir].map(dir => mkdir(dir, { recursive: true, mode: 0o700 })));
    }
    if (logDir) await mkdir(logDir, { recursive: true, mode: 0o700 });
    const runnerLogPath = logDir ? join(logDir, key + '.log') : dirs?.runnerLog;
    const log = runnerLogPath ? await open(runnerLogPath, 'a', 0o600) : null;
    try {
      await waitForSpawnSlot(signal);
      if (signal?.aborted) return;
      await log?.writeFile(`\n[${new Date().toISOString()}] Runner started for ${key}\n`);
      let stopping;
      const result = await new Promise(resolve => {
        if (signal?.aborted) { resolve({ stopped: true }); return; }
        const output = log?.fd ?? 'ignore';
        const effort = mode === 'verify' ? verifyEffort : defaultEffort;
        const runnerArgs = [...args];
        if (effort && !runnerArgs.includes('--effort')) runnerArgs.push('--effort', effort);
        if (resumeSessionId) {
          runnerArgs.push('--resume', resumeSessionId);
        } else if (resumeTranscriptPath && !skillReference(env, 'x').startsWith('/')) {
          runnerArgs.push('--session', resumeTranscriptPath);
        }
        runnerArgs.push(prompt);
        const batch = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(executable);
        const runner = spawn(batch ? 'cmd.exe' : executable, batch
          ? ['/d', '/s', '/c', batchCommandLine(executable, runnerArgs)]
          : runnerArgs, {
          cwd,
          env: {
            ...env,
            HSTACK_BENNY_REQUEST_KEY: key,
            HSTACK_BENNY_WORKTREE_KEY: activeWorktreeKey,
            ...(mode ? { HSTACK_BENNY_MODE: mode } : {}),
            ...(dirs ? {
              HSTACK_BENNY_RUN_DIR: dirs.runDir,
              HSTACK_BENNY_LOG_DIR: dirs.logDir,
              HSTACK_BENNY_RAW_DIR: dirs.rawDir,
              HSTACK_BENNY_EVIDENCE_DIR: dirs.evidenceDir,
              HSTACK_BENNY_TMP_DIR: dirs.tmpDir,
            } : {}),
          },
          stdio: ['ignore', output, output], windowsHide: true,
          windowsVerbatimArguments: batch,
          detached: process.platform !== 'win32'
        });
        const stop = () => {
          if (runner.pid) stopping = Promise.resolve().then(() => terminateRunner(runner.pid))
            .catch(error => error.message).then(error => {
              if (error && runner.exitCode === null && runner.signalCode === null) console.error(`${key}: ${error}`);
              return error;
            });
        };
        signal?.addEventListener('abort', stop, { once: true });
        runner.once('error', error => {
          signal?.removeEventListener('abort', stop);
          resolve({ error });
        });
        runner.once('close', (code, exitSignal) => {
          signal?.removeEventListener('abort', stop);
          resolve({ code, signal: exitSignal });
        });
      });
      await stopping;
      const outcome = result.error?.message ?? `exit code ${result.code ?? 'unknown'}, signal ${result.signal ?? 'none'}`;
      await log?.writeFile(`\n[${new Date().toISOString()}] Runner ended: ${outcome}\n`);
      if (signal?.aborted) return;
      if (result.code !== 0) throw new Error('Benny runner failed for ' + key + ' (' + (result.signal ?? result.code ?? outcome) + ').');
    } finally {
      await log?.close();
    }
  };
}

async function main([command, key, ...otherArgs]) {
  const env = process.env;
  if (command === 'route') {
    console.log(JSON.stringify(await resolveAppRoute(env.HSTACK_BENNY_APP_ROUTES, key ? [key, ...otherArgs] : [])));
    return;
  }
  const config = {
    mailbox: env.HSTACK_HELPSCOUT_MAILBOX_ID,
    ticketNumber: env.HSTACK_HELPSCOUT_TICKET_NUMBER ? id(env.HSTACK_HELPSCOUT_TICKET_NUMBER) : undefined,
    since: env.HSTACK_HELPSCOUT_SINCE,
    operatorIds: (env.HSTACK_HELPSCOUT_OPERATOR_IDS ?? '').split(',').map(value => value.trim()).filter(Boolean),
    stateDir: env.HSTACK_HELPSCOUT_STATE_DIR,
    runsDir: env.HSTACK_BENNY_RUNS_DIR ? resolveRunsDir(env.HSTACK_HELPSCOUT_STATE_DIR, env.HSTACK_BENNY_RUNS_DIR) : undefined,
    trace: env.HSTACK_HELPSCOUT_TRACE === '1' ? message => console.error(`[${new Date().toISOString()}] ${message}`) : undefined
  };
  if (!config.stateDir) throw new Error('Set HSTACK_HELPSCOUT_STATE_DIR to a private persistent directory.');
  const api = createClient(env);
  let result;
  if (command === 'watch') {
    const routes = env.HSTACK_BENNY_APP_ROUTES ? await readAppRoutes(env.HSTACK_BENNY_APP_ROUTES) : undefined;
    const dispatch = createDispatcher(env);
    const controller = new AbortController();
    const drainController = new AbortController();
    const stop = () => controller.abort();
    const drainFile = env.HSTACK_HELPSCOUT_DRAIN_FILE;
    const onDrain = stats => {
      if (!stats.isFile() || drainController.signal.aborted) return;
      console.error('Watcher update requested. Finishing accepted jobs before exit.');
      drainController.abort();
    };
    if (drainFile) {
      if (!isAbsolute(drainFile)) throw new Error('The watcher drain path must be absolute.');
      watchFile(drainFile, { persistent: false, interval: 500 }, onDrain);
    }
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    console.error(`Watching Help Scout every ${watchIntervalMs / 1000} seconds. Press Ctrl+C to stop.`);
    try {
      if (drainFile) {
        const request = await stat(drainFile).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (request) onDrain(request);
      }
      await watch(api, config, {
        signal: controller.signal,
        drainSignal: drainController.signal,
        routes,
        onProgress: async (key, report) => {
          await update(api, config, key, report);
          if (report.status === 'stopped' || report.status === 'paused') {
            await recordEvent(config.stateDir, key, 'finished', { status: report.status });
          }
        },
        onError: (error, key) => console.error(`${key}: ${error.message}`),
        onClaim: async (claim, runnerSignal) => {
          console.log(JSON.stringify(claim));
          const projectConfig = claim.mode !== 'verify' && routes && claim.app && Object.hasOwn(routes, claim.app)
            ? routes[claim.app]
            : null;
          const workspace = env.HSTACK_BENNY_WORKSPACE || process.cwd();
          const worktreeKey = claim.worktreeKey ?? claim.key;
          let precreate = null;
          let finalStatus = null;
          try {
            if (!runnerSignal.aborted) {
              await recordEvent(config.stateDir, claim.key, 'started');
              await update(api, config, claim.key, { status: 'running', summary: 'Chuẩn bị · Đang nạp ticket và ngữ cảnh của lượt chạy.' });
              if (projectConfig) {
                const { logDir } = runDirectories(resolveRunsDir(config.stateDir, config.runsDir), claim.key);
                precreate = startWorktreePrecreate(projectConfig, worktreeKey, { workspace, logDir, signal: runnerSignal });
              }
            }
          } catch (error) {
            console.error(`${claim.key}: ${error.message}`);
          }
          try {
            const result = await dispatchAndVerify(api, config, claim, dispatch, runnerSignal);
            finalStatus = result.status;
            if (result.runnerError) console.error(`${claim.key}: ${result.runnerError.message}`);
          } finally {
            if (precreate) {
              precreate.stop();
              await precreate.done;
            }
            if (projectConfig && finalStatus !== 'paused') {
              try {
                cleanupUnusedWorktree(projectConfig, worktreeKey, { workspace });
              } catch (error) {
                console.error(`${claim.key}: Worktree cleanup failed: ${error.message}`);
              }
            }
          }
        },
        onRateLimit: () => console.error('Help Scout rate limit reached. Retrying in 60 seconds.')
      });
    } finally {
      if (drainFile) unwatchFile(drainFile, onDrain);
      if (drainFile && drainController.signal.aborted) await unlink(drainFile).catch(() => {});
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
    return;
  }
  if (command === 'intake') result = await intake(api, config);
  else if (command === 'resume') result = await resume(api, config, key);
  else if (command === 'bootstrap') {
    result = await bootstrap(api, config, key, {
      appIds: otherArgs,
      routesPath: env.HSTACK_BENNY_APP_ROUTES,
      configurationPath: env.HSTACK_BENNY_CONFIGURATION,
      workspace: env.HSTACK_BENNY_WORKSPACE || process.cwd()
    });
  } else if (command === 'attachments') {
    let outDir;
    let ids;
    let includeOwn = false;
    for (let i = 0; i < otherArgs.length; i++) {
      const arg = otherArgs[i];
      if (arg === '--include-own') includeOwn = true;
      else if (arg === '--ids' && otherArgs[i + 1]) ids = otherArgs[++i].split(',').map(v => v.trim()).filter(Boolean);
      else if (arg.startsWith('--ids=')) ids = arg.slice(6).split(',').map(v => v.trim()).filter(Boolean);
      else if (!arg.startsWith('-') && outDir === undefined) outDir = arg;
      else throw new Error('Usage: helpscout-intake.mjs attachments KEY [OUTDIR] [--ids ID1,ID2] [--include-own]');
    }
    result = await fetchAttachments(api, { ...config, rawDir: env.HSTACK_BENNY_RAW_DIR }, key, outDir, { ids, includeOwn });
  } else if (command === 'verify-note' && otherArgs.length === 0) result = await verifyNote(api, config, key);
  else if (command === 'stage') result = await updateStage(api, config, key, otherArgs[0], otherArgs[1]);
  else if (command === 'attach' && otherArgs.length === 1) result = await attachEvidence(api, config, key, otherArgs[0]);
  else if (command === 'mention' && otherArgs.length === 0) result = await sendCompletionMention(api, config, key);
  else if (command === 'update') {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const evidenceDir = env.HSTACK_BENNY_EVIDENCE_DIR;
    const evidenceFiles = evidenceDir ? await readdir(evidenceDir).catch(() => []) : [];
    const pendingEvidence = evidenceFiles.some(name => !name.startsWith('.'));
    result = await update(api, { ...config, pendingEvidence }, key, JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } else throw new Error('Usage: helpscout-intake.mjs watch | intake | resume KEY | bootstrap KEY [APP_ID...] | attachments KEY [OUTDIR] [--ids ID1,ID2] [--include-own] | verify-note KEY | stage KEY PHASE DETAIL | attach KEY FILE | mention KEY | update KEY (JSON on stdin) | route [APP_ID...]');
  console.log(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
