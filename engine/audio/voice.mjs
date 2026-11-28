// Giọng đọc tiếng Việt: VieNeu (chạy trên máy, mặc định) → edge-tts (dự phòng, cần mạng).
// Mỗi câu ra 1 WAV 48 kHz mono đã cắt lặng đầu/cuối và đưa RMS về −16 dBFS; có cache theo nội dung.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { run } from '../lib.mjs';
import { readWav, writeWav, normalizeRms, SR } from './dsp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_VOICE = 'Hải Đăng';
const PY = process.env.LUMREELS_PYTHON || 'python';

// Cách đọc cho TTS; chữ trên màn hình giữ nguyên. "Lum phin" là cách duy nhất whisper nghe ra đúng "Lumfin" (đã thử 7 cách).
const SAY = [
  [/\blumfin\.net\b/gi, 'Lum phin chấm nét'],
  [/\blumfin\b/gi, 'Lum phin'],
  [/\blumi\b/gi, 'Lu mi'],
  [/&/g, ' và '],
  [/(\d+(?:[.,]\d+)?)\s*%/g, '$1 phần trăm'],
];
export function toSpeech(text) {
  let s = String(text);
  for (const [re, rep] of SAY) s = s.replace(re, rep);
  return s.replace(/[*_#]/g, '').replace(/\s+/g, ' ').trim();
}

/** Giọng edge-tts tương ứng khi phải dự phòng. */
const EDGE = { female: 'vi-VN-HoaiMyNeural', male: 'vi-VN-NamMinhNeural' };
// Giọng nữ có sẵn của VieNeu v3 Turbo (còn lại là nam): Trúc Ly, Mai Anh, Thùy Dung, Ngọc Huyền, Ngọc Trân,
// Ngọc Linh, Đoan Trang, Thục Đoan, Mỹ Duyên, Quỳnh Anh, Kim Thanh. Nam hay dùng: Hải Đăng (mặc định), Thiện Minh (kể chuyện).
const FEMALE = /trúc ly|mai anh|thùy dung|ngọc|đoan|mỹ duyên|quỳnh anh|kim thanh/i;

async function toWav48(src, dst) {
  const r = await run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-ac', '1', '-ar', String(SR), '-c:a', 'pcm_s16le', dst]);
  if (r.code !== 0) throw new Error('ffmpeg đổi giọng sang WAV lỗi: ' + r.out.slice(-300));
}
/** Cắt lặng đầu/cuối (ngưỡng −40 dBFS, chừa 30 ms) và chuẩn hoá RMS. */
function trimNormalize(file) {
  const { chans } = readWav(file), x = chans[0], th = 0.01, pad = Math.round(0.03 * SR);
  let a = 0, b = x.length - 1;
  while (a < x.length && Math.abs(x[a]) < th) a++;
  while (b > a && Math.abs(x[b]) < th) b--;
  const y = x.slice(Math.max(0, a - pad), Math.min(x.length, b + pad));
  normalizeRms([y], -16, -1);
  writeWav(file, [y]);
  return y.length / SR;
}

/**
 * lines: [{t, text, say?}] → [{t, text, file, dur}]. workDir chứa cache voice-<hash>.wav.
 * engine: 'vieneu' | 'edge'. Lỗi VieNeu thì tự chuyển edge-tts.
 */
// Mỗi lúc chỉ 1 lượt TTS (VieNeu nạp mô hình nặng): xếp hàng trong tiến trình.
let ttsChain = Promise.resolve();
export function synthVoice(...args) {
  const p = ttsChain.then(() => synthVoiceNow(...args));
  ttsChain = p.catch(() => {});
  return p;
}
async function synthVoiceNow(lines, workDir, { engine = 'vieneu', voice = DEFAULT_VOICE, log = console.log } = {}) {
  fs.mkdirSync(workDir, { recursive: true });
  const items = lines.map((l) => {
    const spoken = toSpeech(l.say || l.text);
    const h = crypto.createHash('sha1').update(`${engine}|${voice}|${spoken}`).digest('hex').slice(0, 12);
    return { ...l, spoken, file: path.join(workDir, `voice-${h}.wav`) };
  });
  const todo = items.filter((it) => !fs.existsSync(it.file));
  if (todo.length && engine === 'vieneu') {
    const raw = todo.map((it) => ({ text: it.spoken, voice, out: it.file.replace(/\.wav$/, '.raw.wav') }));
    const jf = path.join(workDir, 'tts-jobs.json');
    fs.writeFileSync(jf, JSON.stringify(raw, null, 1));
    log(`giọng: VieNeu "${voice}" đọc ${todo.length} câu (nạp mô hình lần đầu hơi lâu)…`);
    const r = await run(PY, [path.join(HERE, 'tts_vieneu.py'), jf], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    for (let i = 0; i < todo.length; i++) {
      if (fs.existsSync(raw[i].out)) { await toWav48(raw[i].out, todo[i].file); fs.rmSync(raw[i].out, { force: true }); }
    }
    if (r.code !== 0) log('CẢNH BÁO: VieNeu lỗi, chuyển edge-tts. ' + r.out.slice(-400));
  }
  for (const it of items.filter((x) => !fs.existsSync(x.file))) {
    const ev = /^vi-VN-\w+Neural$/.test(voice) ? voice : FEMALE.test(voice) ? EDGE.female : EDGE.male, mp3 = it.file.replace(/\.wav$/, '.mp3');
    log(`giọng: edge-tts ${ev}: "${it.spoken}"`);
    const r = await run(PY, ['-m', 'edge_tts', '--voice', ev, '--text', it.spoken, '--write-media', mp3], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    if (r.code !== 0 || !fs.existsSync(mp3)) throw new Error('Không tạo được giọng đọc (VieNeu và edge-tts đều lỗi): ' + r.out.slice(-300));
    await toWav48(mp3, it.file); fs.rmSync(mp3, { force: true });
  }
  const out = [];
  const meta = path.join(workDir, 'voice-meta.json');
  const cache = fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, 'utf8')) : {};
  for (const it of items) {
    const key = path.basename(it.file);
    if (!cache[key]) cache[key] = { dur: trimNormalize(it.file), spoken: it.spoken };
    out.push({ t: it.t, text: it.text, spoken: it.spoken, file: it.file, dur: cache[key].dur });
  }
  fs.writeFileSync(meta, JSON.stringify(cache, null, 1));
  return out;
}
