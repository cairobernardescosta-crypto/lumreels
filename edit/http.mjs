// REST cho Edit video (server/server.mjs gọi handleEditRoute). Chống DNS rebinding đã làm ở server (Host),
// ở đây chặn thêm Origin lạ cho mọi lệnh ghi (trang web khác không gửi form upload/đường dẫn vào được).
//   GET  /api/edit-options            → {ready, setup, styles[], music[]}
//   GET  /api/edits                   → danh sách
//   POST /api/edits                   → multipart (video ≤ 2 GB, music?, style, musicStyle?, content?, names?, draft?)
//                                        hoặc JSON {path, style, music?(đường dẫn|tên nhạc tổng hợp), content?, names?, draft?}
//   GET  /api/edits/:id               → trạng thái, tiến độ, log, chữ LLM đã sửa, các lần sửa
//   POST /api/edits/:id/revise        → {instruction}: LLM sửa EDL theo lời, render lại, không phân tích lại
//   GET  /edits/:id/(out.mp4|out-r<n>.mp4|preview.jpg|preview-final.jpg|edl.json)
import fs from 'node:fs';
import path from 'node:path';
import { MUSIC_LIST, MUSIC_STYLES, writeMusic } from '../engine/audio/music.mjs';
import {
  ID_RE, editDir, newEditId, createEdit, runEditJob, reviseEditJob, editView, listEdits, editStyles, editReady, readEditJob, markStaleEdits,
} from './jobs.mjs';

export const MAX_UPLOAD = 2 * 1024 ** 3; // 2 GB
const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.3gp']);
const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus']);

export function initEdits() { markStaleEdits(); }

/** Nhạc tổng hợp có sẵn → file wav 60 s trong thư mục edit (lặp khi video dài hơn). */
function synthMusicFile(id, styleName) {
  if (!MUSIC_STYLES.includes(styleName)) throw new Error('không có nhạc tổng hợp "' + styleName + '"');
  const f = path.join(editDir(id), `music-${styleName}.wav`);
  if (!fs.existsSync(f)) writeMusic(styleName, f, 60, 1);
  return f;
}

/**
 * Đọc multipart/form-data theo luồng (không giữ file trong RAM). Trường text ≤ 64 KB; file ghi thẳng ra đĩa qua
 * fileTarget(field, filename) → đường dẫn | null (null = bỏ qua). Tổng ≤ maxBytes.
 */
export function parseMultipart(req, { maxBytes, fileTarget }) {
  return new Promise((resolve, reject) => {
    const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(req.headers['content-type'] || '');
    if (!m) return reject(Object.assign(new Error('thiếu boundary multipart'), { code: 400 }));
    const delim = Buffer.from('\r\n--' + (m[1] || m[2]).trim());
    const fields = {}; const files = {};
    let buf = Buffer.from('\r\n'); // để dấu phân cách đầu tiên giống mọi dấu sau
    let state = 'pre'; let total = 0; let cur = null; let failed = false;
    const fail = (e) => { if (failed) return; failed = true; cur?.stream?.destroy(); req.unpipe?.(); req.resume(); reject(e); };
    const write = (data) => {
      if (!cur || !data.length) return;
      if (cur.stream) { cur.size += data.length; if (!cur.stream.write(data)) { req.pause(); cur.stream.once('drain', () => req.resume()); } }
      else if (cur.text !== null) { cur.text += data.toString('utf8'); if (cur.text.length > 64 * 1024) fail(Object.assign(new Error(`trường ${cur.name} quá dài`), { code: 413 })); }
    };
    const closePart = () => {
      if (!cur) return;
      if (cur.stream) { cur.stream.end(); files[cur.name] = { path: cur.path, filename: cur.filename, size: cur.size, done: new Promise((r) => cur.stream.on('close', r)) }; }
      else if (cur.text !== null) fields[cur.name] = cur.text;
      cur = null;
    };
    const pump = () => {
      for (;;) {
        if (state === 'pre' || state === 'body') {
          const i = buf.indexOf(delim);
          if (i < 0) {
            const keep = delim.length + 4;
            if (state === 'body' && buf.length > keep) { write(buf.subarray(0, buf.length - keep)); buf = buf.subarray(buf.length - keep); }
            return;
          }
          if (state === 'body') write(buf.subarray(0, i));
          closePart();
          if (buf.length < i + delim.length + 2) { buf = buf.subarray(i); state = 'pre'; return; }
          const tail = buf.subarray(i + delim.length, i + delim.length + 2).toString();
          if (tail === '--') { state = 'end'; buf = Buffer.alloc(0); return; }
          buf = buf.subarray(i + delim.length + 2); state = 'head';
        } else if (state === 'head') {
          const j = buf.indexOf('\r\n\r\n');
          if (j < 0) { if (buf.length > 16 * 1024) fail(Object.assign(new Error('đầu phần multipart quá dài'), { code: 400 })); return; }
          const head = buf.subarray(0, j).toString('utf8'); buf = buf.subarray(j + 4);
          const name = /name="([^"]*)"/i.exec(head)?.[1] || '';
          const filename = /filename="([^"]*)"/i.exec(head)?.[1];
          cur = { name, filename, text: null, stream: null, size: 0 };
          if (filename !== undefined) {
            const target = filename ? fileTarget(name, filename) : null;
            if (target) { cur.path = target; cur.stream = fs.createWriteStream(target); cur.stream.on('error', fail); }
          } else cur.text = '';
          state = 'body';
        } else return;
      }
    };
    req.on('data', (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > maxBytes) return fail(Object.assign(new Error(`file quá lớn (tối đa ${Math.round(maxBytes / 1024 ** 3)} GB)`), { code: 413 }));
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      try { pump(); } catch (e) { fail(e); }
    });
    req.on('end', async () => {
      if (failed) return;
      if (state !== 'end') return fail(Object.assign(new Error('multipart bị cắt ngang'), { code: 400 }));
      await Promise.all(Object.values(files).map((f) => f.done));
      resolve({ fields, files });
    });
    req.on('error', fail);
  });
}

const originOk = (req, allowedHosts) => {
  const o = req.headers.origin;
  if (!o) return true; // curl/agent cục bộ không gửi Origin
  try { return allowedHosts.has(new URL(o).host.toLowerCase()); } catch { return false; }
};

/** Trả true nếu đã xử lý route. */
export async function handleEditRoute(req, res, p, { send, readBody, serveFile, allowedHosts }) {
  const isWrite = req.method === 'POST';
  if (!p.startsWith('/api/edit') && !p.startsWith('/edits/')) return false;
  if (isWrite && !originOk(req, allowedHosts)) { send(res, 403, { error: 'origin không hợp lệ' }); return true; }

  if (p === '/api/edit-options' && req.method === 'GET') {
    send(res, 200, { ...editReady(), styles: editStyles(), music: MUSIC_LIST.map((m) => ({ id: m.name, desc: m.desc })), maxUploadBytes: MAX_UPLOAD });
    return true;
  }
  if (p === '/api/edits' && req.method === 'GET') { send(res, 200, listEdits()); return true; }
  if (p === '/api/edits' && req.method === 'POST') {
    if (!editReady().ready) { send(res, 503, { error: editReady().note }); return true; }
    const ct = String(req.headers['content-type'] || '');
    let input;
    if (/^multipart\/form-data/i.test(ct)) {
      const id = newEditId();
      fs.mkdirSync(editDir(id), { recursive: true });
      let parsed;
      try {
        parsed = await parseMultipart(req, {
          maxBytes: MAX_UPLOAD + 200 * 1024 ** 2,
          fileTarget: (field, filename) => {
            const ext = path.extname(filename).toLowerCase();
            if (field === 'video') { if (!VIDEO_EXT.has(ext)) throw Object.assign(new Error(`định dạng video ${ext || '?'} chưa hỗ trợ`), { code: 415 }); return path.join(editDir(id), 'source' + ext); }
            if (field === 'music') { if (!AUDIO_EXT.has(ext)) throw Object.assign(new Error(`định dạng nhạc ${ext || '?'} chưa hỗ trợ`), { code: 415 }); return path.join(editDir(id), 'music' + ext); }
            return null;
          },
        });
      } catch (e) {
        fs.rmSync(editDir(id), { recursive: true, force: true });
        send(res, e.code && Number.isInteger(e.code) ? e.code : 400, { error: e.message });
        return true;
      }
      const { fields, files } = parsed;
      if (!files.video?.size) { fs.rmSync(editDir(id), { recursive: true, force: true }); send(res, 400, { error: 'thiếu file video' }); return true; }
      let music = files.music?.size ? files.music.path : null;
      if (!music && fields.musicStyle && fields.musicStyle !== 'none') music = synthMusicFile(id, fields.musicStyle);
      input = { id, video: files.video.path, sourceName: files.video.filename, style: fields.style, music, musicName: files.music?.filename || (fields.musicStyle && fields.musicStyle !== 'none' ? `nhạc tổng hợp ${fields.musicStyle}` : null),
        content: fields.content, names: fields.names, draft: fields.draft === '1' || fields.draft === 'true' };
    } else {
      const body = await readBody(req, 32 * 1024);
      if (!body.path) { send(res, 400, { error: 'cần multipart (video) hoặc JSON {path}' }); return true; }
      const id = newEditId();
      let music = null; let musicName = null;
      if (body.music && MUSIC_STYLES.includes(body.music)) { fs.mkdirSync(editDir(id), { recursive: true }); music = synthMusicFile(id, body.music); musicName = `nhạc tổng hợp ${body.music}`; }
      else if (body.music && body.music !== 'none') music = body.music;
      input = { id, video: body.path, style: body.style, music, musicName, content: body.content ?? body.notes, names: body.names, draft: !!body.draft, llm: body.llm };
    }
    let job;
    try { job = createEdit(input); } catch (e) { send(res, 422, { error: e.message }); return true; }
    runEditJob(job.id).catch((e) => console.error('[edit]', job.id, e.message));
    send(res, 202, editView(job.id));
    return true;
  }
  let m = /^\/api\/edits\/([\w-]+)$/.exec(p);
  if (m && req.method === 'GET') {
    const v = ID_RE.test(m[1]) && editView(m[1]);
    send(res, v ? 200 : 404, v || { error: 'không thấy edit' });
    return true;
  }
  m = /^\/api\/edits\/([\w-]+)\/revise$/.exec(p);
  if (m && req.method === 'POST') {
    const job = ID_RE.test(m[1]) && readEditJob(m[1]);
    if (!job) { send(res, 404, { error: 'không thấy edit' }); return true; }
    if (['queued', 'running'].includes(job.status)) { send(res, 409, { error: 'edit này đang chạy, chờ xong rồi sửa' }); return true; }
    if (!fs.existsSync(path.join(editDir(job.id), 'state.json'))) { send(res, 409, { error: 'edit này chưa dựng xong lần đầu' }); return true; }
    const body = await readBody(req, 16 * 1024);
    const text = String(body.instruction || '').trim();
    if (!text) { send(res, 400, { error: 'thiếu lời sửa (instruction)' }); return true; }
    if (text.length > 1000) { send(res, 413, { error: 'lời sửa quá dài (tối đa 1000 ký tự)' }); return true; }
    try {
      reviseEditJob(job.id, text).catch((e) => console.error('[edit revise]', job.id, e.message));
    } catch (e) { send(res, 422, { error: e.message }); return true; }
    await new Promise((r) => setTimeout(r, 50));
    send(res, 202, editView(job.id));
    return true;
  }
  if (p.startsWith('/api/')) return false;
  // ---- file ----
  m = /^\/edits\/([\w-]+)\/(out(?:-r\d{1,4})?\.mp4|preview\.jpg|preview-final\.jpg|edl\.json)$/.exec(p);
  if (m && (req.method === 'GET' || req.method === 'HEAD') && ID_RE.test(m[1])) { serveFile(req, res, editDir(m[1]), m[2]); return true; }
  send(res, 404, { error: 'không thấy file' });
  return true;
}
