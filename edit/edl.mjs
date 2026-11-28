// EDL của LumReels Edit (bản 1): một file JSON mô tả trọn bản dựng từ 1 video nguồn.
// - Mọi mốc thời gian là GIÂY CỦA NGUỒN (timestamp thật, trừ start_time), không phải giây của bản ra.
//   Video điện thoại (VFR, xoay, HEVC, HDR) được chuẩn hoá trước thành proxy CFR 30 fps cùng trục thời gian
//   (proxy t = nguồn PTS − start_time), nên mốc trong EDL đọc thẳng được trên proxy.
// - Bản ra: hình snap theo khung 30 fps, tiếng snap theo mẫu 48 kHz; âm gốc đi qua mọi vết cắt, nối crossfade 20 ms.
// Nguồn sự thật của schema là zod ở đây; `node edit/edl.mjs --schema` ghi ra edl.schema.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { graphicsErrors } from './graphics.mjs';

export const EDL_VERSION = 1;
export const OUT = { width: 1080, height: 1920, fps: 30, audioRate: 48000, lufs: -14 };
export const REMOVE_REASONS = ['pause', 'filler', 'retake', 'false-start', 'aside', 'edge', 'by-hand', 'trim'];
export const SAFE = { x0: 120 / 1080, x1: 960 / 1080, y0: 0.10, y1: 0.80 }; // vùng an toàn Reels/Shorts/TikTok

const sec = z.number().finite().min(0);
const span = z.object({ start: sec, end: sec }).strict();

// lớp đồ hoạ thông tin (edit/graphics.mjs). Mốc là giây nguồn; data.at và at của từng dòng/cột/điểm cũng là giây nguồn.
const item = z.object({ at: sec }).passthrough();
export const GraphicSchema = z.object({
  id: z.string(),
  type: z.enum(['counter', 'bar_chart', 'compare', 'spec_table', 'checklist', 'price_tag', 'sticker', 'line_chart', 'title_card']),
  start: sec, end: sec,
  estimate: z.boolean().describe('có số suy ra, không nói thẳng → đồ hoạ ghi "ước tính"'),
  data: z.object({ at: sec, items: z.array(item).optional(), points: z.array(item).optional(), rows: z.array(item).optional() }).passthrough(),
  box: z.object({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive(), scale: z.number().min(0.3).max(1) }).strict().nullable()
    .describe('vị trí trên khung bản ra (px), đã né mặt'),
  face: z.array(z.number()).length(4).nullable().describe('hợp khung mặt bản ra lúc đồ hoạ hiện (+lề, đã tính push), để kiểm không đè'),
  squeeze: z.object({ scale: z.number().min(0.5).max(1), anchorY: z.number().min(0).max(OUT.height) }).strict().nullable().default(null)
    .describe('thu cả khung hình quanh (giữa, anchorY) trong lúc đồ hoạ hiện — cận mặt, không đủ chỗ phía trên'),
}).strict();

export const EdlSchema = z.object({
  version: z.literal(EDL_VERSION),
  id: z.string().min(1),
  createdAt: z.string(),
  style: z.string().min(1).describe('id thẻ kiểu edit (edit-styles/<id>.md)'),
  source: z.object({
    file: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int().nonnegative(),
    duration: sec, startTime: z.number().describe('start_time của nguồn, đã trừ khi làm proxy'),
    fps: z.number().positive().describe('avg_frame_rate'), vfr: z.boolean(),
    rotation: z.number().describe('độ xoay trong metadata, đã áp vào proxy'),
    width: z.number().int().positive().describe('chiều ngang khi hiển thị (sau xoay)'), height: z.number().int().positive(),
    codec: z.string(), hdr: z.boolean(), hasAudio: z.boolean(),
  }).strict(),
  proxy: z.object({
    file: z.string(), width: z.number().int().positive(), height: z.number().int().positive(),
    fps: z.literal(30), audioRate: z.literal(48000),
  }).strict(),
  output: z.object({
    width: z.literal(OUT.width), height: z.literal(OUT.height), fps: z.literal(OUT.fps),
    audioRate: z.literal(OUT.audioRate), lufs: z.number().min(-30).max(-8),
  }).strict(),
  keep: z.array(span).min(1).describe('đoạn nguồn được giữ, theo thứ tự, không chồng nhau'),
  removed: z.array(span.extend({ reason: z.enum(REMOVE_REASONS), words: z.string().default('') }).strict())
    .describe('đoạn bị bỏ, để người xem lại và đặt lại'),
  reframe: z.object({ mode: z.enum(['face', 'center', 'fill', 'none']) }).strict(),
  zooms: z.array(z.object({
    at: sec.describe('giây nguồn lúc zoom chạm'), dur: z.number().min(0.2).max(8),
    scale: z.number().min(1).max(1.6), kind: z.enum(['punch', 'push']),
    word: z.number().int().nonnegative().optional(),
  }).strict()),
  captions: z.object({
    style: z.string(), renderer: z.enum(['hyperframes', 'pil']),
    maxWords: z.number().int().min(1).max(8), position: z.enum(['lower', 'middle']),
    words: z.array(z.object({ i: z.number().int().nonnegative(), w: z.string().min(1), start: sec, end: sec }).strict()),
    highlights: z.array(z.number().int().nonnegative()).describe('chỉ số i của chữ nhấn'),
  }).strict(),
  sfx: z.array(z.object({ at: sec, name: z.string(), gainDb: z.number().min(-30).max(6) }).strict()),
  music: z.object({
    file: z.string(), gainDb: z.number().min(-40).max(0), duckDb: z.number().min(0).max(30), fadeOut: z.number().min(0).max(10),
  }).strict().nullable(),
  graphics: z.array(GraphicSchema).default([]).describe('đồ hoạ bảng biểu (kiểu thong-tin-do-hoa)'),
  audio: z.object({ crossfadeMs: z.number().min(5).max(80), keepSourceAudio: z.literal(true) }).strict(),
  notes: z.string().optional(),
}).strict();

// ---- ánh xạ thời gian nguồn → bản ra -------------------------------------------------------------------
export function outputDuration(keep) { return keep.reduce((s, k) => s + (k.end - k.start), 0); }
/** Giây nguồn → giây bản ra; null nếu rơi vào đoạn bỏ. */
export function toOutput(keep, t) {
  let acc = 0;
  for (const k of keep) {
    if (t < k.start - 1e-9) return null;
    if (t <= k.end + 1e-9) return acc + (t - k.start);
    acc += k.end - k.start;
  }
  return null;
}
/** Như toOutput nhưng mốc rơi vào đoạn bỏ thì dời về mép giữ gần nhất. */
export function toOutputNearest(keep, t) {
  const got = toOutput(keep, t);
  if (got !== null) return got;
  let best = 0; let bd = Infinity; let acc = 0;
  for (const k of keep) {
    for (const [src, o] of [[k.start, acc], [k.end, acc + k.end - k.start]]) {
      if (Math.abs(src - t) < bd) { bd = Math.abs(src - t); best = o; }
    }
    acc += k.end - k.start;
  }
  return best;
}
export const inKeep = (keep, t) => keep.some((k) => t >= k.start - 1e-6 && t <= k.end + 1e-6);

/**
 * Kiểm EDL: schema + luật thời gian. Trả {ok, errors:[{code, path, msg}], edl}.
 * opts.sfxNames: tên sfx hợp lệ; opts.checkFiles: kiểm file nguồn/nhạc có thật.
 */
export function validateEdl(input, { sfxNames, checkFiles = true } = {}) {
  const errors = [];
  const add = (code, p, msg) => errors.push({ code, path: p, msg });
  const parsed = EdlSchema.safeParse(input);
  if (!parsed.success) {
    for (const i of parsed.error.issues) add('schema', i.path.join('.'), i.message);
    return { ok: false, errors };
  }
  const e = parsed.data;
  const dur = e.source.duration;
  const frame = 1 / e.output.fps;
  e.keep.forEach((k, i) => {
    if (k.end - k.start < frame) add('keep-short', `keep.${i}`, `đoạn giữ ${k.start}–${k.end} ngắn hơn 1 khung`);
    if (k.end > dur + 0.05) add('keep-out', `keep.${i}`, `đoạn giữ vượt quá độ dài nguồn (${dur.toFixed(2)} s)`);
    if (i && k.start < e.keep[i - 1].end - 1e-6) add('keep-overlap', `keep.${i}`, `đoạn giữ chồng/ngược thứ tự với đoạn trước`);
  });
  const outDur = outputDuration(e.keep);
  if (outDur < 1) add('too-short', 'keep', `bản ra chỉ ${outDur.toFixed(2)} s`);
  e.zooms.forEach((zm, i) => {
    if (!inKeep(e.keep, zm.at)) add('zoom-cut', `zooms.${i}`, `zoom ở ${zm.at} s rơi vào đoạn bị bỏ`);
    if (i && zm.at < e.zooms[i - 1].at) add('zoom-order', `zooms.${i}`, 'zoom phải theo thứ tự thời gian');
  });
  const ids = new Set();
  e.captions.words.forEach((w, i) => {
    if (w.end < w.start) add('word-time', `captions.words.${i}`, `chữ "${w.w}" kết thúc trước khi bắt đầu`);
    if (!inKeep(e.keep, (w.start + w.end) / 2)) add('word-cut', `captions.words.${i}`, `chữ "${w.w}" ở ${w.start} s nằm trong đoạn bị bỏ`);
    if (i && w.start < e.captions.words[i - 1].start - 1e-6) add('word-order', `captions.words.${i}`, 'chữ phải theo thứ tự thời gian');
    ids.add(w.i);
  });
  e.captions.highlights.forEach((h, i) => { if (!ids.has(h)) add('highlight', `captions.highlights.${i}`, `chữ nhấn ${h} không có trong phụ đề`); });
  e.sfx.forEach((s, i) => {
    if (sfxNames && !sfxNames.includes(s.name)) add('sfx-name', `sfx.${i}`, `không có tiếng "${s.name}"`);
    if (!inKeep(e.keep, s.at)) add('sfx-cut', `sfx.${i}`, `tiếng "${s.name}" ở ${s.at} s rơi vào đoạn bị bỏ`);
  });
  for (const g of graphicsErrors(e)) errors.push(g);
  if (checkFiles) {
    if (!fs.existsSync(e.proxy.file)) add('file', 'proxy.file', `không thấy proxy ${e.proxy.file}`);
    if (e.music && !fs.existsSync(e.music.file)) add('file', 'music.file', `không thấy file nhạc ${e.music.file}`);
  }
  return { ok: errors.length === 0, errors, edl: e };
}

export function writeJsonSchema(file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'edl.schema.json')) {
  const schema = z.toJSONSchema(EdlSchema, { target: 'draft-2020-12', io: 'input' });
  schema.$id = 'https://reels.lumtek.net/schema/edl-v1.json';
  schema.title = 'LumReels Edit EDL v1';
  schema.description = 'Bản dựng từ 1 video nguồn. Mọi mốc thời gian là giây của nguồn (đã trừ start_time).';
  fs.writeFileSync(file, JSON.stringify(schema, null, 2) + '\n');
  return file;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  if (a[0] === '--schema') console.log(writeJsonSchema());
  else if (a[0]) {
    const r = validateEdl(JSON.parse(fs.readFileSync(a[0], 'utf8')));
    console.log(r.ok ? 'EDL hợp lệ' : r.errors.map((x) => `${x.code} ${x.path}: ${x.msg}`).join('\n'));
    process.exit(r.ok ? 0 : 1);
  } else console.log('node edit/edl.mjs --schema | <edl.json>');
}
