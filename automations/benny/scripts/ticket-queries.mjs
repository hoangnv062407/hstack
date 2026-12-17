import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fields, latestActivities, report, stageLabels, zero } from './token-usage.mjs';

const escape = value => String(value).replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
const number = value => value.toLocaleString('vi-VN');
const totalTokens = usage => fields.reduce((sum, field) => sum + usage[field], 0);

async function optionalText(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}

function duration(ms) {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours && `${hours} giờ`, minutes && `${minutes} phút`, `${seconds % 60} giây`].filter(Boolean).join(' ');
}

function lastPhase(markers) {
  for (const line of markers.trim().split('\n').reverse()) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (Object.hasOwn(stageLabels, entry.phase) && Number.isFinite(Date.parse(entry.at))) return entry;
  }
}

async function readRuns({ stateDir, runsDir, conversation, mailbox, history, activeKeys }) {
  const pattern = new RegExp(`^${conversation}-[1-9]\\d*\\.json$`);
  const notes = new Map(history.map(note => [String(note.id), note]));
  const mergedKeys = new Set();
  for (const thread of history) {
    if (thread.type !== 'note' || typeof thread.body !== 'string') continue;
    const match = /^Hstack \u00b7 ([1-9]\d*-[1-9]\d*) \u00b7 /.exec(thread.body.replace(/^<p>/i, ''));
    if (match && !match[1].startsWith(conversation + '-')) mergedKeys.add(match[1]);
  }
  const stateFiles = new Set((await readdir(stateDir)).filter(name => pattern.test(name)));
  for (const key of mergedKeys) stateFiles.add(key + '.json');
  const files = [...stateFiles];
  const runs = await Promise.all(files.map(async file => {
    const key = file.slice(0, -5);
    const raw = await optionalText(join(stateDir, file));
    if (!raw) return null;
    const receipt = JSON.parse(raw);
    if (receipt.kind || receipt.mailbox !== mailbox || (receipt.conversation !== conversation && !mergedKeys.has(key))) return null;
    const marker = `Hstack · ${key} · `;
    const note = notes.get(String(receipt.ownNote));
    const text = note?.type === 'note' && typeof note.body === 'string'
      ? note.body.replace(/^<p>/i, '') : '';
    const progress = text.startsWith(marker) ? text.slice(marker.length) : '';
    const [customRunLog, runLog, legacyLog, markers] = await Promise.all([
      runsDir ? optionalText(join(runsDir, key, 'runner.log')) : Promise.resolve(''),
      optionalText(join(stateDir, 'runs', key, 'runner.log')),
      optionalText(join(stateDir, 'runner-logs', key + '.log')),
      optionalText(join(stateDir, key + '.stages.jsonl'))
    ]);
    const log = customRunLog || runLog || legacyLog;
    const started = Date.parse([...log.matchAll(/^\[([^\]]+)\] Runner started/gm)].at(-1)?.[1]);
    const ended = Date.parse([...log.matchAll(/^\[([^\]]+)\] Runner ended/gm)].at(-1)?.[1]);
    const active = activeKeys.has(key);
    const elapsed = Math.max(0, (ended >= started ? ended : active ? Date.now() : NaN) - started);
    const terminal = /^(Đã hoàn thành|Bị chặn|Gặp lỗi|Đã dừng)\./.exec(progress)?.[1];
    let status = terminal ?? 'Đã tiếp nhận';
    if (!terminal && active) status = 'Đang xử lý';
    if (!terminal && !active && progress.startsWith('Đang xếp hàng.')) status = 'Đang xếp hàng';
    if (!terminal && !active && Number.isFinite(started)) status = 'Chưa xác định kết quả';
    return { key, progress, status, active, elapsed, phase: lastPhase(markers) };
  }));
  return runs.filter(Boolean).sort((a, b) => Number(a.key.split('-')[1]) - Number(b.key.split('-')[1]));
}

export async function renderTicketQuery(command, context) {
  const runs = await readRuns(context);
  if (!runs.length) return 'Chưa có lượt Benny nào được ghi nhận cho ticket này.';
  if (command === 'status') {
    const current = runs.filter(run => run.active || run.status === 'Đang xếp hàng').reverse();
    const visible = current.length ? current : runs.slice(-1);
    const activities = await latestActivities(visible.filter(run => run.active).map(run => run.key), context.transcriptDir)
      .catch(() => new Map());
    const lines = visible.map(run => {
      const summary = run.progress.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 400);
      const content = summary.replace(/^[^.]+\.\s*/, '');
      if (!run.active) return escape(`${run.key} · ${run.status}${content ? ' · ' + content : ''}`);
      const stage = run.phase ? stageLabels[run.phase.phase] : 'Chưa ghi công đoạn';
      const details = [run.phase?.detail];
      const activity = activities.get(run.key);
      if (activity && (!run.phase || activity.at >= run.phase.at)) details.push('Thao tác gần nhất: ' + activity.label);
      return escape(`${run.key} · ${run.status} · ${stage}${details.filter(Boolean).map(s => ' · ' + s).join('')}`);
    });
    return '<strong>Tiến độ Benny</strong><br>' + lines.join('<br>');
  }
  const usage = await report({ stateDir: context.stateDir, transcriptDir: context.transcriptDir,
    conversationId: context.conversation, keys: runs.map(run => run.key) });
  const byKey = new Map((usage.tickets[0]?.runs ?? []).map(run => [run.key, run]));
  const sum = zero();
  let elapsed = 0;
  let missingUsage = 0;
  let measuredTime = 0;
  const rows = runs.map(run => {
    const match = byKey.get(run.key);
    const tokens = match?.hasUsage ? match.total : undefined;
    if (tokens) for (const field of fields) sum[field] += tokens[field];
    else missingUsage++;
    if (Number.isFinite(run.elapsed)) {
      elapsed += run.elapsed;
      measuredTime++;
    }
    return [run.key, run.status, Number.isFinite(run.elapsed) ? duration(run.elapsed) : '—',
      ...fields.map(field => tokens ? number(tokens[field]) : '—'), tokens ? number(totalTokens(tokens)) : '—'];
  });
  rows.push(['Tổng', '', measuredTime ? duration(elapsed) : '—',
    ...fields.map(field => missingUsage < runs.length ? number(sum[field]) : '—'),
    missingUsage < runs.length ? number(totalTokens(sum)) : '—']);
  const headings = ['Lượt Benny', 'Trạng thái', 'Thời gian', 'Input', 'Ghi cache', 'Đọc cache', 'Output', 'Tổng token'];
  const row = (cells, tag) => '<tr>' + cells.map(cell => `<${tag}>${escape(cell)}</${tag}>`).join('') + '</tr>';
  return '<strong>Thống kê theo lượt</strong><br><table><thead>' + row(headings, 'th') +
    '</thead><tbody>' + rows.map(cells => row(cells, 'td')).join('') + '</tbody></table>' +
    'Thời gian tính từ lúc runner bắt đầu, không tính thời gian xếp hàng. ' +
    'Tổng token cộng input, ghi cache, đọc cache và output. Dấu — là thiếu dữ liệu. ' +
    (missingUsage ? `Có ${missingUsage} lượt chưa có số liệu token. Dòng Tổng chỉ cộng phần đã ghi nhận. ` : '') +
    'Số liệu lượt đang chạy là tạm tính.';
}
