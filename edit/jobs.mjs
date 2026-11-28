// Việc Edit video dùng chung cho REST (server), MCP và CLI: hồ sơ edits/<id>/job.json, tiến độ, hàng chờ.
// Mỗi lúc chỉ 1 edit chạy trên cả máy (khoá file edits/.edit.lock, có pid; tiến trình chết thì khoá tự hết hạn),
// vì render + whisper + HyperFrames đều ăn GPU/CPU.
import fs from 'node:fs';
import path from 'node:path';
import { EDITS, editDir, newEditId, editVideo, reviseEdit, STEPS } from './pipeline.mjs';
import { listStyles, loadStyle, parseNames } from './planner.mjs';
import { venvReady } from './env.mjs';

export { STEPS, EDITS, newEditId, editDir };
export const ID_RE = /^[\w-]{1,80}$/;
const LOCK = path.join(EDITS, '.edit.lock');
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const jobFile = (id) => path.join(editDir(id), 'job.json');
/** Tên file MP4 mới nhất (out.mp4 hoặc out-r<n>.mp4 sau mỗi lần sửa), null nếu chưa có. */
export function currentOut(id) {
  const st = readJson(path.join(editDir(id), 'state.json'), {});
  for (const f of [st.out, 'out.mp4']) if (f && /^out(-r\d{1,4})?\.mp4$/.test(f) && fs.existsSync(path.join(editDir(id), f))) return f;
  return null;
}

export function readEditJob(id) {
  if (!ID_RE.test(String(id))) return null;
  return readJson(jobFile(id));
}
function writeJob(id, patch) {
  const cur = readJson(jobFile(id), {});
  const next = { ...cur, ...patch, id, updatedAt: new Date().toISOString() };
  fs.mkdirSync(editDir(id), { recursive: true });
  const tmp = jobFile(id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 1));
  fs.renameSync(tmp, jobFile(id));
  return next;
}

/** Kiểu edit có sẵn (cho UI/MCP). */
export function editStyles() {
  return listStyles().map((id) => { const s = loadStyle(id); return { id, order: s.order ?? 99, name: s.name, summary: s.guide.split('\n').find((l) => l.trim() && !l.startsWith('#')) || '' }; })
    .sort((a, b) => a.order - b.order);
}

/** Môi trường Python đã cài chưa (UI hiện hướng dẫn cài nếu chưa). */
export function editReady() {
  return { ready: venvReady(), setup: 'node edit/setup.mjs', note: venvReady() ? '' : 'Chưa cài môi trường Edit video (Python 3.10–3.12, ~6 GB gồm whisper large-v3). Chạy trong thư mục LumReels: node edit/setup.mjs' };
}

/**
 * Tạo hồ sơ edit (chưa chạy). input: {id?, video, style, music?, musicName?, content?, names?, draft?, llm?, sourceName?}
 */
export function createEdit(input) {
  const id = input.id || newEditId();
  if (!ID_RE.test(id)) throw new Error('id không hợp lệ');
  const video = path.resolve(String(input.video || ''));
  if (!input.video || !fs.existsSync(video) || !fs.statSync(video).isFile()) throw new Error(`không thấy video ${input.video || ''}`);
  const style = String(input.style || 'sach-gon');
  if (!listStyles().includes(style)) throw new Error(`không có kiểu edit "${style}" (có: ${listStyles().join(', ')})`);
  const music = input.music ? path.resolve(String(input.music)) : null;
  if (music && !fs.existsSync(music)) throw new Error(`không thấy file nhạc ${input.music}`);
  const content = String(input.content || '').slice(0, 2000);
  return writeJob(id, {
    status: 'queued', action: 'edit', step: null, stepIndex: -1, stepTotal: STEPS.length, pct: 0, note: '',
    source: video, sourceName: input.sourceName || path.basename(video), style, music, musicName: input.musicName || (music ? path.basename(music) : null),
    content, names: parseNames(input.names), draft: !!input.draft, llm: input.llm === 'off' ? 'off' : 'on',
    createdAt: new Date().toISOString(), error: null, out: null,
  });
}

// ---- khoá toàn máy ------------------------------------------------------------------------------------------------
async function withLock(id, fn) {
  fs.mkdirSync(EDITS, { recursive: true });
  for (;;) {
    try {
      fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, id, at: Date.now() }), { flag: 'wx' });
      break;
    } catch {
      const cur = readJson(LOCK);
      if (!cur || !pidAlive(cur.pid)) { try { fs.unlinkSync(LOCK); } catch { /* tiến trình khác vừa xoá */ } continue; }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  try { return await fn(); } finally { try { const cur = readJson(LOCK); if (cur?.pid === process.pid && cur?.id === id) fs.unlinkSync(LOCK); } catch { /* bỏ qua */ } }
}
/** Edit đang chiếm khoá (nếu có). */
export function editLockHolder() { const cur = readJson(LOCK); return cur && pidAlive(cur.pid) ? cur : null; }

const onProgress = (id) => (p) => writeJob(id, { step: p.step, stepIndex: p.index, stepTotal: p.total, pct: p.pct, note: p.note || '' });

/** Chạy dựng lần đầu (chờ khoá). log: hàm in dòng (mặc định im lặng). */
export async function runEditJob(id, { log = () => {} } = {}) {
  const job = readEditJob(id);
  if (!job) throw new Error('không thấy edit ' + id);
  writeJob(id, { status: 'queued', action: 'edit', error: null, pid: process.pid });
  return withLock(id, async () => {
    writeJob(id, { status: 'running', startedAt: new Date().toISOString(), pid: process.pid });
    const r = await editVideo(job.source, {
      id, style: job.style, music: job.music, content: job.content, names: job.names, draft: job.draft, llm: job.llm, log, progress: onProgress(id),
    });
    writeJob(id, r.ok ? { status: 'done', out: r.out, pct: 100, error: null } : { status: 'error', error: r.error });
    return r;
  });
}

/** Sửa bằng lời rồi render lại (chờ khoá). Lỗi thì bản cũ vẫn giữ (status quay về done, ghi reviseError). */
export async function reviseEditJob(id, instruction, { log = () => {} } = {}) {
  const job = readEditJob(id);
  if (!job) throw new Error('không thấy edit ' + id);
  if (!fs.existsSync(path.join(editDir(id), 'state.json'))) throw new Error('edit này chưa dựng xong lần đầu');
  const text = String(instruction || '').trim();
  if (!text) throw new Error('thiếu lời sửa');
  writeJob(id, { status: 'queued', action: 'revise', instruction: text, reviseError: null, pid: process.pid });
  return withLock(id, async () => {
    writeJob(id, { status: 'running', startedAt: new Date().toISOString(), stepIndex: 2, pid: process.pid });
    const r = await reviseEdit(id, text, { log, progress: onProgress(id) });
    const hasOut = !!currentOut(id);
    writeJob(id, r.ok ? { status: 'done', out: r.out, pct: 100, reviseError: null }
      : { status: hasOut ? 'done' : 'error', reviseError: r.error, error: hasOut ? null : r.error });
    return r;
  });
}

/** Hồ sơ đầy đủ cho UI/MCP: trạng thái, tiến độ, link file, chữ LLM đã sửa, các lần sửa, log cuối. */
export function editView(id, { withLog = true, urlBase = `/edits/${id}` } = {}) {
  const job = readEditJob(id);
  if (!job) return null;
  const dir = editDir(id);
  const has = (f) => fs.existsSync(path.join(dir, f));
  const result = readJson(path.join(dir, 'result.json'), {});
  const state = readJson(path.join(dir, 'state.json'), {});
  const stamp = (f) => { try { return Math.round(fs.statSync(path.join(dir, f)).mtimeMs); } catch { return 0; } };
  const outName = currentOut(id);
  const v = {
    ...job,
    styleName: (() => { try { return loadStyle(job.style).name; } catch { return job.style; } })(),
    steps: STEPS,
    fixes: result.checks?.fixes || [],
    revisions: state.revisions || [],
    checks: result.checks || null,
    timings: result.timings || null,
    warnings: result.warnings || [],
    links: {
      out: outName ? `${urlBase}/${outName}?v=${stamp(outName)}` : null,
      preview: has('preview.jpg') ? `${urlBase}/preview.jpg?v=${stamp('preview.jpg')}` : null,
      previewFinal: has('preview-final.jpg') ? `${urlBase}/preview-final.jpg?v=${stamp('preview-final.jpg')}` : null,
      edl: has('edl.json') ? `${urlBase}/edl.json` : null,
    },
    files: { dir, out: outName ? path.join(dir, outName) : null, edl: has('edl.json') ? path.join(dir, 'edl.json') : null },
  };
  if (withLog) {
    try { v.log = fs.readFileSync(path.join(dir, 'log.txt'), 'utf8').trim().split(/\r?\n/).slice(-40); } catch { v.log = []; }
  }
  return v;
}

export function listEdits(limit = 50) {
  if (!fs.existsSync(EDITS)) return [];
  return fs.readdirSync(EDITS).filter((d) => ID_RE.test(d) && fs.existsSync(jobFile(d)))
    .sort().reverse().slice(0, limit).map((id) => editView(id, { withLog: false }));
}

/** Server khởi động: edit "running"/"queued" mà tiến trình đã chết → báo lỗi (để người dùng bấm lại). */
export function markStaleEdits() {
  for (const v of listEdits(200)) {
    if (['running', 'queued'].includes(v.status) && !(v.pid && pidAlive(v.pid))) {
      writeJob(v.id, { status: currentOut(v.id) && v.action === 'revise' ? 'done' : 'error', error: v.action === 'revise' ? null : 'bị ngắt giữa chừng (server/tiến trình đã tắt) — bấm Dựng lại', reviseError: v.action === 'revise' ? 'bị ngắt giữa chừng' : v.reviseError });
    }
  }
}
