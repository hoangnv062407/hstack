import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { appendFile, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderTicketQuery } from './ticket-queries.mjs';
import { recordStage, stageLabels } from './token-usage.mjs';

const base = new URL('https://api.helpscout.net/v2/');
const watchIntervalMs = 20000;
const scanOverlapMs = 120000;
const trigger = /^(?:\s|<\/?(?:p|div|span|strong|b)(?:\s[^>]*)?>)*\[hstack\]/i;
const silent = /\[silent\]/i;
const noteText = note => (note?.body ?? '').replace(/<[^>]*>/g, ' ')
  .replace(/&(?:nbsp|#0*160|#x0*a0);/gi, ' ').trim();
const progressLabels = new Map([
  ['queued', 'Đang xếp hàng'],
  ['stopped', 'Đã dừng'],
  ['running', 'Đang xử lý'], ['blocked', 'Bị chặn'], ['failed', 'Gặp lỗi'], ['done', 'Đã hoàn thành']
]);

function noteMarker(key) {
  return 'Hstack \u00b7 ' + key + ' \u00b7 ';
}

async function recordEvent(stateDir, key, type, data = {}) {
  const event = { type, at: new Date().toISOString(), ...data };
  try {
    await appendFile(join(stateDir, key + '.events.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
  } catch (error) {
    console.error(`${key}: Cannot record ${type}: ${error.message}`);
  }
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
  mailbox, since, stateDir, operatorIds, ticketNumber, transcriptDir, trace, modifiedSince = since, signal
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
  for await (const entry of pages(api, 'conversations?' + query, 'conversations')) {
    if (signal?.aborted) return;
    if (id(entry.mailboxId) !== mailbox) throw new Error('Unexpected mailbox in conversation listing.');
    if (ticketNumber && String(entry.number) !== ticketNumber) continue;
    conversations.set(id(entry.id), entry);
  }
  for (const [conversation, entry] of conversations) {
    if (signal?.aborted) return;
    trace?.(`reading ticket #${entry.number}`);
    const history = await threads(api, conversation);
    trace?.(`ticket #${entry.number}: ${history.length} threads, latest IDs ${history.map(thread => String(thread.id))
      .filter(value => /^[1-9]\d*$/.test(value)).sort((a, b) => Number(b) - Number(a)).slice(0, 5).join(', ')}`);
    for (const note of [...history].sort((a, b) => Number(a.id) - Number(b.id))) {
      if (signal?.aborted) return;
      if (note.type !== 'note' || note.createdBy?.type !== 'user' ||
          !operators.has(String(note.createdBy.id)) ||
          !(Date.parse(note.createdAt) >= eligibleSince)) continue;
      const command = /^\[(status|usage|stop|continue)\]$/i.exec(noteText(note))?.[1].toLowerCase() ??
        (/^\[continue\]\s+\[silent\]$/i.test(noteText(note)) ? 'continue' : undefined);
      if (['stop', 'continue'].includes(command) && !controls) continue;
      let queryCommand = command;
      if (!queryCommand && !trigger.test(note.body ?? '')) continue;
      const source = id(note.id);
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
      try {
        record = await checkMailbox(api, conversation, mailbox);
        if (command === 'stop') {
          const count = controls.stop(conversation, source);
          body = count ? `Đã yêu cầu dừng ${count} lượt trên ticket này. Hàng đợi sẽ tiếp tục khi runner thoát.`
            : 'Ticket này không có lượt đang chạy hoặc đang xếp hàng trong watcher.';
        } else if (command === 'continue') {
          if (controls.hasJobs(conversation)) {
            body = 'Ticket này còn lượt đang xử lý hoặc xếp hàng. Chờ lượt đó kết thúc trước khi tiếp tục.';
          } else {
            continuation = await priorRun(stateDir, mailbox, conversation, source, await threads(api, conversation));
            if (continuation) {
              queryCommand = undefined;
              body = `Đã tiếp nhận yêu cầu tiếp tục từ lượt ${continuation.key}.`;
            } else body = 'Không tìm thấy lượt gần nhất có thể tiếp tục. Gửi [hstack] để tạo yêu cầu mới.';
          }
        } else if (queryCommand) {
          body = await renderTicketQuery(queryCommand, {
            stateDir, transcriptDir, conversation, mailbox, history, activeKeys: activeKeys()
          });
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
        ...(continuation ? { previousKey: continuation.key, originalSource: continuation.originalSource } : {})
      }), { flag: 'wx' });
      if (queryCommand) continue;
      await recordEvent(stateDir, key, 'accepted');
      yield continuation ? {
        ...handoff(key, record, continuation.original, history, note), previousKey: continuation.key
      } : handoff(key, record, note, history);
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
    return original?.type === 'note' && trigger.test(original.body ?? '') ? { key, originalSource, original } : null;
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
  const result = { ...handoff(key, record, note, history, requester), progress: current.body };
  if (!receipt.previousKey) return result;
  const { current: previous } = await ownedNote(api, config, receipt.previousKey);
  return { ...result, previousKey: receipt.previousKey, previousProgress: previous.body };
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
  const escape = text => text.replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const body = value => escape(value.trim()).replace(/\r\n?|\n/g, '<br>');
  const items = links.map(link => {
    const { url, label, detail } = typeof link === 'string' ? { url: link, label: link } : link;
    const showDetail = detail && new URL(url).hostname !== 'admin.shopify.com';
    return `<br>• <a href="${escape(url)}">${escape(label.trim())}</a>${showDetail ? ' · ' + body(detail) : ''}`;
  });
  const value = marker + label + '. ' + body(report.summary) +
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
  const mimeType = new Map([['.mp4', 'video/mp4'], ['.png', 'image/png'],
    ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg']]).get(extname(fileName).toLowerCase());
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

export async function dispatchAndVerify(api, config, claim, dispatch, signal) {
  const { key } = claim;
  let runnerError;
  try {
    if (!signal?.aborted) await dispatch(claim, signal);
  } catch (error) {
    runnerError = error;
  }
  if (signal?.aborted) {
    await update(api, config, key, { status: 'stopped', summary: 'Operator đã dừng lượt này bằng [stop].' });
    await recordEvent(config.stateDir, key, 'finished', { status: 'stopped' });
    return { status: 'stopped', runnerError };
  }
  const { current, marker } = await ownedNote(api, config, key);
  const progress = current.body.replace(/^<p>/i, '').slice(marker.length);
  const status = [...progressLabels].find(([, label]) => progress.startsWith(label + '. '))?.[0];
  if (status && status !== 'running' && status !== 'queued') {
    await recordEvent(config.stateDir, key, 'finished', { status });
    return { status, runnerError };
  }
  const summary = 'Runner ended before recording a final outcome. Check the private runner log for this request.';
  await update(api, config, key, { status: 'failed', summary });
  await recordEvent(config.stateDir, key, 'finished', { status: 'failed' });
  return { status: 'failed', runnerError: runnerError ?? new Error(summary) };
}

export async function watch(api, config, {
  signal, intervalMs = watchIntervalMs, rateLimitMs = 60000,
  onClaim, onRateLimit, onError = console.error, onProgress = () => {}, routes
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
  const controls = {
    hasJobs: ticket => [...jobs].some(job => job.ticket === ticket && !job.controller.signal.aborted),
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
    }
  };
  const refresh = () => {
    for (const job of jobs) {
      if (job.running) continue;
      const ahead = [...job.dependencies].filter(dependency => jobs.has(dependency));
      if (!ahead.length) {
        job.running = true;
        const request = job.project ? { key: job.key, app: job.app } : { key: job.key };
        if (job.previousKey) request.previousKey = job.previousKey;
        job.done = job.progress.then(() => onClaim(request, job.controller.signal))
          .catch(error => onError(error, job.key))
          .finally(() => {
            jobs.delete(job);
            refresh();
          });
        continue;
      }
      const active = [...new Set(ahead.filter(dependency => dependency.running)
        .map(dependency => '#' + dependency.number))];
      const position = 1 + ahead.filter(dependency => !dependency.running).length;
      const summary = `Thứ ${position} trong hàng đợi.` +
        (active.length ? ` Đang chờ ticket ${active.join(', ')} xử lý xong.` : '');
      if (summary === job.summary) continue;
      job.summary = summary;
      job.progress = job.progress.then(() => onProgress(job.key, { status: 'queued', summary }))
        .catch(error => onError(error, job.key));
    }
  };
  while (!signal.aborted) {
    const startedAt = Date.now();
    const modifiedSince = checkpoint === undefined ? eligibleSince : Math.max(eligibleSince, checkpoint - scanOverlapMs);
    let rateLimited = false;
    try {
      for await (const claim of scan(api, { ...config, modifiedSince, signal },
        () => new Set([...jobs].filter(job => job.running && !job.controller.signal.aborted).map(job => job.key)),
        controls)) {
        const app = noteText({ body: claim.request })
          .match(/^\[hstack\]\s*(?:\[silent\]\s*)?\[([a-z0-9]+(?:-[a-z0-9]+)*)\]/i)?.[1]?.toLowerCase();
        const project = routes && app && Object.hasOwn(routes, app) ? routes[app] : null;
        const dependencies = new Set();
        for (const earlier of jobs) {
          if (project && earlier.project && earlier.project !== project && earlier.ticket !== claim.ticket.id) continue;
          dependencies.add(earlier);
          for (const dependency of earlier.dependencies) {
            if (jobs.has(dependency)) dependencies.add(dependency);
          }
        }
        jobs.add({ key: claim.key, app, project, ticket: claim.ticket.id, number: claim.ticket.number ?? claim.ticket.id,
          previousKey: claim.previousKey, controller: new AbortController(), dependencies, progress: Promise.resolve() });
        refresh();
      }
      if (!signal.aborted && cursorPath) {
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
    try {
      await delay(rateLimited ? rateLimitMs : Math.max(0, intervalMs - (Date.now() - startedAt)), undefined, { signal });
    } catch (error) {
      if (!signal.aborted || error.name !== 'AbortError') throw error;
    }
  }
  while (jobs.size) await Promise.all([...jobs].map(job => job.done).filter(Boolean));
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

export function createDispatcher(env, { logDir } = {}) {
  const executable = env.HSTACK_BENNY_RUNNER;
  const cwd = env.HSTACK_BENNY_WORKSPACE;
  const configuration = env.HSTACK_BENNY_CONFIGURATION;
  const routes = env.HSTACK_BENNY_APP_ROUTES;
  const args = JSON.parse(env.HSTACK_BENNY_RUNNER_ARGS ?? '[]');
  if (!executable || !isAbsolute(executable) || !cwd || !isAbsolute(cwd) ||
      !(routes ? isAbsolute(routes) : configuration && isAbsolute(configuration)) ||
      !Array.isArray(args) || args.some(arg => typeof arg !== 'string')) {
    throw new Error('Configure absolute Benny runner, workspace, and app routes (or single-app configuration) paths and JSON runner arguments.');
  }
  return async ({ key, app, previousKey }, signal) => {
    if (!/^[1-9]\d*-[1-9]\d*$/.test(key)) {
      throw new Error('Invalid Benny request key.');
    }
    const pinned = app ? await resolveAppRoute(routes, [app]) : null;
    if (app && !pinned) throw new Error('The queued app route is unavailable.');
    const routing = pinned
      ? ' Use only app ' + pinned.app + ' with its configured route. Stop at triage if the ticket conflicts with that app.'
      : routes
      ? ' Identify the app from the ticket, resolve it with the route helper, and stop at triage if no unique route exists.'
      : ' Use the workspace-owned Benny configuration.';
    const prompt = 'Run /hstack:hstack-helpscout-intake for acknowledged request ' + key +
      '.' + routing + (previousKey ? ' Continue the prior run using previousKey and previousProgress from resume. Reuse verified evidence, check current state, and resume the unfinished work.' : '') +
      ' Update only the receipt-owned internal note with the outcome.';
    if (logDir) await mkdir(logDir, { recursive: true, mode: 0o700 });
    const log = logDir ? await open(join(logDir, key + '.log'), 'a', 0o600) : null;
    try {
      if (signal?.aborted) return;
      await log?.writeFile(`\n[${new Date().toISOString()}] Runner started for ${key}\n`);
      let stopping;
      const result = await new Promise(resolve => {
        if (signal?.aborted) { resolve({ stopped: true }); return; }
        const output = log?.fd ?? 'ignore';
        const runner = spawn(executable, [...args, prompt], {
          cwd, env: { ...env, HSTACK_BENNY_REQUEST_KEY: key },
          stdio: ['ignore', output, output], windowsHide: true, detached: process.platform !== 'win32'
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
    trace: env.HSTACK_HELPSCOUT_TRACE === '1' ? message => console.error(`[${new Date().toISOString()}] ${message}`) : undefined
  };
  if (!config.stateDir) throw new Error('Set HSTACK_HELPSCOUT_STATE_DIR to a private persistent directory.');
  const api = createClient(env);
  let result;
  if (command === 'watch') {
    const routes = env.HSTACK_BENNY_APP_ROUTES ? await readAppRoutes(env.HSTACK_BENNY_APP_ROUTES) : undefined;
    const dispatch = createDispatcher(env, { logDir: join(config.stateDir, 'runner-logs') });
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    console.error(`Watching Help Scout every ${watchIntervalMs / 1000} seconds. Press Ctrl+C to stop.`);
    try {
      await watch(api, config, {
        signal: controller.signal,
        routes,
        onProgress: async (key, report) => {
          await update(api, config, key, report);
          if (report.status === 'stopped') await recordEvent(config.stateDir, key, 'finished', { status: 'stopped' });
        },
        onError: (error, key) => console.error(`${key}: ${error.message}`),
        onClaim: async (claim, runnerSignal) => {
          console.log(JSON.stringify(claim));
          try {
            if (!runnerSignal.aborted) {
              await recordEvent(config.stateDir, claim.key, 'started');
              await update(api, config, claim.key, { status: 'running', summary: 'Chuẩn bị · Đang nạp ticket và ngữ cảnh của lượt chạy.' });
            }
          } catch (error) {
            console.error(`${claim.key}: ${error.message}`);
          }
          const result = await dispatchAndVerify(api, config, claim, dispatch, runnerSignal);
          if (result.runnerError) console.error(`${claim.key}: ${result.runnerError.message}`);
        },
        onRateLimit: () => console.error('Help Scout rate limit reached. Retrying in 60 seconds.')
      });
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
    return;
  }
  if (command === 'intake') result = await intake(api, config);
  else if (command === 'resume') result = await resume(api, config, key);
  else if (command === 'stage') result = await updateStage(api, config, key, otherArgs[0], otherArgs[1]);
  else if (command === 'attach' && otherArgs.length === 1) result = await attachEvidence(api, config, key, otherArgs[0]);
  else if (command === 'mention' && otherArgs.length === 0) result = await sendCompletionMention(api, config, key);
  else if (command === 'update') {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    result = await update(api, config, key, JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } else throw new Error('Usage: helpscout-intake.mjs watch | intake | resume KEY | stage KEY PHASE DETAIL | attach KEY FILE | mention KEY | update KEY (JSON on stdin) | route [APP_ID...]');
  console.log(JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
