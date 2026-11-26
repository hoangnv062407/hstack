import { appendFile, readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const stageLabels = Object.freeze({
  triage: 'Phân loại', reproduction: 'Tái hiện', diagnosis: 'Điều tra nguyên nhân',
  code: 'Sửa mã nguồn', configuration: 'Điều chỉnh cấu hình',
  verification: 'Xác minh', reporting: 'Bàn giao'
});
const stages = Object.keys(stageLabels);
export const fields = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'];
const state = process.env.HSTACK_HELPSCOUT_STATE_DIR ?? join(process.env.LOCALAPPDATA ?? homedir(), 'hstack-helpscout', 'state');
const project = process.env.HSTACK_CLAUDE_TRANSCRIPTS ?? join(homedir(), '.claude', 'projects', 'D--Agapi');
const keyPattern = /^[1-9]\d*-[1-9]\d*$/;
export const zero = () => Object.fromEntries(fields.map(field => [field, 0]));

async function jsonLines(path) {
  try {
    return (await readFile(path, 'utf8')).split('\n').flatMap(line => {
      if (!line.trim()) return [];
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function names(path) {
  try { return (await readdir(path)).filter(name => name.endsWith('.jsonl')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

export async function latestActivities(keys, transcriptDir = project) {
  const pending = new Set(keys);
  const result = new Map();
  if (!pending.size) return result;
  for (const file of await names(transcriptDir)) {
    const rows = await jsonLines(join(transcriptDir, file));
    const initial = rows.find(row => row.type === 'user' && typeof row.message?.content === 'string');
    const key = initial?.message.content.match(/acknowledged request ([1-9]\d*-[1-9]\d*)/)?.[1];
    if (!pending.has(key)) continue;
    for (const row of rows.slice().reverse()) {
      if (row.type !== 'assistant' || !Array.isArray(row.message?.content)) continue;
      const tool = row.message.content.findLast(item => item.type === 'tool_use');
      if (!tool) continue;
      const name = tool.name ?? '';
      let label;
      if (/^mcp__chrome[_-]devtools__/.test(name)) {
        label = /navigate|new_page/.test(name) ? 'Mở trang trong Chrome để kiểm tra'
          : /override/.test(name) ? 'Thử bản sửa bằng Chrome Local Overrides'
          : /network/.test(name) ? 'Kiểm tra request hoặc phản hồi mạng trong Chrome'
          : 'Kiểm tra trạng thái trang hoặc tương tác trong Chrome';
      } else if (/^(Edit|Write|MultiEdit)$/.test(name)) {
        const fileName = basename(String(tool.input?.file_path ?? '').replaceAll('\\', '/'));
        label = /^[\w.-]+\.(?:[cm]?[jt]sx?|css|liquid|rs|py|vue)$/i.test(fileName)
          ? `Sửa mã nguồn trong ${fileName}` : 'Chỉnh sửa tệp trong workspace';
      } else if (/^(Bash|PowerShell)$/.test(name)) {
        const description = tool.input?.description ?? '';
        label = /\bbuild\b/i.test(description) ? 'Chạy build để kiểm tra bản sửa'
          : /\btest\b/i.test(description) ? 'Chạy kiểm thử'
          : 'Chạy lệnh kiểm tra trong workspace';
      } else if (/^(Read|Grep|Glob)$/.test(name)) label = 'Đọc hoặc tìm kiếm mã nguồn và bằng chứng';
      if (!label) continue;
      const previous = result.get(key);
      if (!previous || previous.at < row.timestamp) result.set(key, { label, at: row.timestamp });
      break;
    }
  }
  return result;
}

export async function recordStage(stateDir, key, phase, detail) {
  if (!keyPattern.test(key ?? '') || !stages.includes(phase)) throw new Error('Usage: stage <receipt-key> <phase>');
  const receipt = JSON.parse(await readFile(join(stateDir, key + '.json'), 'utf8'));
  if (String(receipt.conversation) !== key.split('-')[0]) throw new Error('Receipt mismatch.');
  const marker = { phase, at: new Date().toISOString(), ...(detail ? { detail } : {}) };
  await appendFile(join(stateDir, key + '.stages.jsonl'), JSON.stringify(marker) + '\n', { mode: 0o600 });
  return marker;
}

const sum = (target, usage) => {
  for (const field of fields) target[field] += usage[field] ?? 0;
};
function ticketFromHistory(rows, conversation) {
  for (const row of rows) {
    if (row.type !== 'user' || !Array.isArray(row.message?.content)) continue;
    for (const item of row.message.content) {
      if (item.type !== 'tool_result') continue;
      const chunks = typeof item.content === 'string' ? [item.content] : Array.isArray(item.content) ? item.content.map(x => x.text ?? '') : [];
      for (const chunk of chunks) {
        const match = chunk.match(/"ticket"\s*:\s*\{\s*"id"\s*:\s*"?([0-9]+)"?\s*,\s*"number"\s*:\s*"?([0-9]+)"?/);
        if (match?.[1] === conversation) return match[2];
      }
    }
  }
}
export async function report({ stateDir = state, transcriptDir = project, conversationId } = {}) {
  const runs = new Map();
  for (const file of await names(transcriptDir)) {
    const rows = await jsonLines(join(transcriptDir, file));
    const initial = rows.find(row => row.type === 'user' && typeof row.message?.content === 'string');
    const key = initial?.message.content.match(/acknowledged request ([1-9]\d*-[1-9]\d*)/)?.[1];
    if (!key) continue;
    const conversation = key.split('-')[0];
    if (conversationId && conversation !== conversationId) continue;
    let run = runs.get(key);
    if (!run) {
      const receipt = await readFile(join(stateDir, key + '.json'), 'utf8').then(JSON.parse).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return {};
      });
      const markers = (await jsonLines(join(stateDir, key + '.stages.jsonl'))).filter(m => stages.includes(m.phase) && Number.isFinite(Date.parse(m.at))).sort((a,b) => a.at.localeCompare(b.at));
      run = { key, conversation, ticket: receipt.ticketNumber, markers, messages: new Map() };
      runs.set(key, run);
    }
    run.ticket ??= ticketFromHistory(rows, conversation);
    const phaseAt = at => run.markers.findLast(marker => marker.at <= at)?.phase ?? 'unknown';
    const collect = (records, phase) => {
      for (const row of records) {
        const message = row.message;
        if (row.type !== 'assistant' || !message?.id || !message.usage) continue;
        const old = run.messages.get(message.id);
        run.messages.set(message.id, { phase: old?.phase ?? phase(row.timestamp), usage: message.usage });
      }
    };
    collect(rows, phaseAt);
    const children = join(transcriptDir, file.slice(0, -6), 'subagents');
    for (const child of await names(children)) {
      const records = await jsonLines(join(children, child));
      const first = records.find(row => row.timestamp)?.timestamp;
      collect(records, () => phaseAt(first));
    }
  }
  const tickets = new Map();
  for (const { key, ticket, conversation, messages } of runs.values()) {
    const group = tickets.get(conversation) ?? { conversation, ticket, total: zero(), runs: [] };
    group.ticket ??= ticket;
    const total = zero(), phases = {};
    for (const { phase, usage } of messages.values()) {
      sum(total, usage);
      sum(phases[phase] ??= zero(), usage);
    }
    sum(group.total, total);
    group.runs.push({ key, total, phases, hasUsage: messages.size > 0 });
    tickets.set(conversation, group);
  }
  const total = zero();
  for (const ticket of tickets.values()) sum(total, ticket.total);
  return { total, tickets: [...tickets.values()].sort((a,b) => Number(b.ticket ?? b.conversation) - Number(a.ticket ?? a.conversation)) };
}

async function main([command, key, phase]) {
if (command === 'stage') {
  await recordStage(state, key, phase);
  console.log('Recorded phase: ' + phase);
}
else if (command === 'report') console.log(JSON.stringify(await report()));
else if (command === 'serve') {
  const page = await readFile(fileURLToPath(new URL('./token-dashboard.html', import.meta.url)));
  createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    try {
      if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page); return; }
      if (req.url === '/api/usage') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(await report())); return; }
      res.writeHead(404).end();
    } catch {
      res.writeHead(500).end('Unable to read local usage data.');
    }
  }).listen(8765, '127.0.0.1', () => console.log('Benny tokens: http://127.0.0.1:8765'));
} else throw new Error('Usage: token-usage.mjs stage <receipt-key> <phase> | report | serve');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
