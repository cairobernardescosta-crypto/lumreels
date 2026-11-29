// Chỉnh tay sau khi AI edit xong (không gọi LLM): phụ đề (chữ, mốc, gộp/tách/xoá dòng, chữ nhấn, đổi look),
// nhạc (đổi/tải/bỏ, dB, ducking, fade out, giây bắt đầu), âm lượng giọng, bật/tắt sfx, xoá zoom, xoá đồ hoạ.
// Mỗi lần chỉnh → EDL mới + bản out-r<n>.mp4 mới (pipeline.manualEdit). Ở đây: schema chặt, đọc trạng thái cho UI,
// áp bản vá lên EDL và cho biết lớp nào phải dựng lại (nền / lớp chữ / tiếng).
// Mốc phụ đề là GIÂY BẢN RA (người dùng nhìn video ra mà sửa); EDL lưu ở captions.lines (cũng giây bản ra).
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MUSIC_STYLES, writeMusic } from '../engine/audio/music.mjs';
import { captionCards, cardOverlaps, LOOKS, captionTop } from './captions-hf.mjs';
import { outputDuration, timelineOf, toOutputNearest, OUT } from './edl.mjs';

export const LOOK_IDS = Object.keys(LOOKS);
export const MAX_LINES = 600;
export const UPLOAD_RE = /^music-up-\d{1,4}\.(mp3|wav|m4a|aac|ogg|flac|opus)$/;
const httpErr = (code, msg) => Object.assign(new Error(msg), { code });
const r2 = (x) => Math.round(x * 100) / 100;
const sec = z.number().finite().min(0).max(3600);

export const ManualSchema = z.object({
  captions: z.object({
    lines: z.array(z.object({ start: sec, end: sec, text: z.string().trim().min(1).max(200) }).strict()).max(MAX_LINES).optional(),
    highlights: z.boolean().optional(),
    look: z.enum(LOOK_IDS).optional(),
  }).strict().optional(),
  music: z.object({
    source: z.union([
      z.enum(['keep', 'none']),
      z.string().regex(/^synth:[a-z0-9-]{1,30}$/),
      z.string().regex(/^upload:music-up-\d{1,4}\.(mp3|wav|m4a|aac|ogg|flac|opus)$/),
    ]).optional(),
    gainDb: z.number().finite().min(-40).max(0).optional(),
    duck: z.boolean().optional(),
    fadeOut: z.number().finite().min(0).max(10).optional(),
    start: z.number().finite().min(0).max(600).optional(),
  }).strict().optional(),
  voice: z.object({ gainDb: z.number().finite().min(-12).max(12) }).strict().optional(),
  sfx: z.object({ on: z.boolean() }).strict().optional(),
  zooms: z.object({ remove: z.array(z.number().int().min(0).max(999)).max(200) }).strict().optional(),
  graphics: z.object({ remove: z.array(z.string().min(1).max(80)).max(100) }).strict().optional(),
}).strict();

/** Kiểm bản vá: lỗi schema → throw 400 kèm đường dẫn trường. Rỗng → 400. */
export function parseManual(body) {
  const r = ManualSchema.safeParse(body);
  if (!r.success) throw httpErr(400, 'chỉnh tay không hợp lệ: ' + r.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(gốc)'}: ${i.message}`).join('; '));
  const p = r.data;
  if (!Object.keys(p).length || Object.values(p).every((v) => v && typeof v === 'object' && !Object.keys(v).length)) throw httpErr(400, 'chỉnh tay rỗng: không có gì để đổi');
  return p;
}

// ---- dòng phụ đề ⇄ chữ ------------------------------------------------------------------------------------------
const key = (w) => String(w).toLowerCase().normalize('NFC').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/** "*Giá* tăng *gấp đôi*" → [{w, hi}] (chữ trong *…* là chữ nhấn). */
export function lineTokens(text) {
  const out = []; const re = /\*([^*]+)\*|([^*]+)/g; let m;
  while ((m = re.exec(String(text)))) {
    const hi = !!m[1];
    for (const w of (m[1] || m[2]).split(/\s+/)) if (w.trim()) out.push({ w: w.trim(), hi });
  }
  return out.slice(0, 40);
}
/** [{w, hi}] → "*Giá* tăng *gấp* *đôi*" (mỗi chữ nhấn một cặp sao: dễ đọc lại, đổi qua lại không mất gì). */
export const lineText = (words) => words.map((w) => (w.hi ? `*${w.w}*` : w.w)).join(' ');

/** Dòng phụ đề hiện tại (giây bản ra) của EDL: captions.lines nếu đã chỉnh tay, không thì nhóm chữ tự động. */
export function currentLines(edl) {
  if (edl.captions.lines) return edl.captions.lines.map((l) => ({ start: l.start, end: l.end, words: l.words.map((w) => ({ ...w })) }));
  if (!edl.captions.words.length) return [];
  const hi = new Set(edl.captions.highlights);
  return captionCards(edl).map((c) => ({
    start: r2(c.start), end: r2(c.end),
    words: c.words.map((w, k) => ({ w: w.w, o: r2(c.wordOut[k]), hi: hi.has(w.i) })),
  }));
}

/**
 * Dòng người dùng gửi ({start, end, text}) → dòng EDL ({start, end, words:[{w, o, hi}]}). Mốc từng chữ (karaoke):
 * chữ giống chữ cũ nằm trong dòng thì giữ mốc cũ, chữ mới chia đều theo số ký tự. Kiểm thứ tự, chồng, độ dài.
 */
export function buildLines(input, prevLines, dur) {
  const lines = input.map((l, n) => ({ ...l, n })).sort((a, b) => a.start - b.start || a.n - b.n);
  const old = prevLines.flatMap((l) => l.words.map((w) => ({ k: key(w.w), o: w.o })));
  const out = [];
  for (const [n, l] of lines.entries()) {
    const start = r2(l.start); const end = r2(Math.min(l.end, dur));
    if (start >= dur) throw httpErr(400, `dòng ${n + 1} bắt đầu ở ${start} s, sau cuối video (${dur.toFixed(2)} s)`);
    if (end - start < 0.1) throw httpErr(400, `dòng ${n + 1} ("${l.text.slice(0, 30)}") ngắn hơn 0,1 s hoặc kết thúc trước khi bắt đầu`);
    const toks = lineTokens(l.text);
    if (!toks.length) throw httpErr(400, `dòng ${n + 1} không có chữ`);
    // mốc neo: chữ trùng chữ cũ trong khoảng dòng (theo thứ tự, không lùi); chữ còn lại chia đều theo số ký tự
    // giữa hai neo kề nó (hoặc mép dòng)
    let last = start - 1e-6;
    const anchor = toks.map((t) => {
      const hit = old.find((o) => o.k && o.k === key(t.w) && o.o >= Math.max(start - 0.05, last) && o.o < end);
      if (!hit) return null;
      last = hit.o + 1e-6;
      return Math.max(start, hit.o);
    });
    const len = toks.map((t) => [...t.w].length);
    const os = anchor.slice();
    for (let k = 0; k < toks.length;) {
      if (os[k] != null) { k++; continue; }
      let j = k; while (j < toks.length && os[j] == null) j++;
      const a = k ? os[k - 1] : start; // khoảng trống nằm giữa neo trước (hoặc mép dòng) và neo sau (hoặc cuối dòng)
      const b = j < toks.length ? os[j] : end;
      // chữ neo phía trước cũng cần thời gian của nó: chia [a, b] theo số ký tự, phần của nó trước
      const from = k ? Math.min(b, a + ((b - a) * len[k - 1]) / (len.slice(k - 1, j).reduce((s, x) => s + x, 0) || 1)) : a;
      const span = Math.max(0, b - from); const tot = len.slice(k, j).reduce((s, x) => s + x, 0) || 1;
      let acc = 0;
      for (let q = k; q < j; q++) { os[q] = from + (span * acc) / tot; acc += len[q]; }
      k = j;
    }
    let prevO = start;
    const words = toks.map((t, k) => { const o = r2(Math.max(prevO, Math.min(end - 0.02, os[k]))); prevO = o; return { w: t.w, o, hi: t.hi }; });
    out.push({ start, end, words });
  }
  const bad = cardOverlaps(out.map((c) => ({ ...c, words: c.words })));
  if (bad.length) throw httpErr(400, 'dòng phụ đề đè nhau: ' + bad.slice(0, 3).join('; '));
  return out;
}

/** Chữ ký phần cắt (keep + móc): dòng phụ đề chỉnh tay (giây bản ra) chỉ còn đúng khi phần cắt không đổi. */
export const cutSig = (edl) => JSON.stringify([edl.keep.map((k) => [r2(k.start), r2(k.end)]), edl.hook ? [r2(edl.hook.start), r2(edl.hook.end), !!edl.hook.repeat] : null]);

// ---- trạng thái cho UI -------------------------------------------------------------------------------------------
/** Mọi thứ chỉnh tay được của bản hiện tại (UI vẽ bảng từ đây). */
export function manualView(edl, state, { lookNames = {}, uploads = {} } = {}) {
  const tl = timelineOf(edl);
  const dur = r2(outputDuration(tl));
  const man = state.manual || {};
  const m = edl.music;
  const musicName = !m ? null : man.musicName || (/music-([a-z0-9-]+)\.wav$/.test(m.file) ? `synth:${/music-([a-z0-9-]+)\.wav$/.exec(m.file)[1]}` : path.basename(m.file));
  return {
    duration: dur, draft: !!state.draft,
    captions: {
      lines: currentLines(edl).map((l) => ({ start: l.start, end: l.end, text: lineText(l.words) })),
      edited: !!edl.captions.lines, highlights: !edl.captions.hiOff, look: edl.captions.style,
      looks: LOOK_IDS.map((id) => ({ id, name: lookNames[id]?.name || id, nameEn: lookNames[id]?.nameEn || lookNames[id]?.name || id, hi: LOOKS[id].hi })),
    },
    music: {
      on: !!m, name: musicName, gainDb: m ? m.gainDb : (man.music?.gainDb ?? -22), duck: m ? m.duckDb > 0 : man.music?.duck !== false,
      fadeOut: m ? m.fadeOut : (man.music?.fadeOut ?? 1.5), start: m ? (m.start || 0) : 0,
      synth: MUSIC_STYLES, uploads: Object.entries(uploads).map(([file, name]) => ({ file, name })),
    },
    voice: { gainDb: edl.audio.voiceGainDb || 0 },
    sfx: { on: !edl.audio.sfxOff, count: edl.sfx.length + (edl.hook?.sfx ? 1 : 0) },
    zooms: edl.zooms.map((zm, n) => ({ n, at: r2(toOutputNearest(tl, zm.at)), kind: zm.kind, scale: zm.scale, dur: zm.dur })),
    graphics: (edl.graphics || []).map((g) => ({ id: g.id, type: g.type, at: r2(toOutputNearest(tl, g.start)), until: r2(toOutputNearest(tl, g.end)), title: g.data?.title || g.data?.label || g.data?.text || '' })),
  };
}

// ---- áp bản vá -------------------------------------------------------------------------------------------------
/**
 * Áp bản vá lên bản sao EDL. Trả {edl, manual (để lưu vào state), music (đường dẫn nhạc cho state), redo: {base, layer, mix},
 * summary: [chuỗi ngắn], warnings}. dir: thư mục edit (nhạc tổng hợp/tải lên nằm ở đây). style: thẻ kiểu (mặc định nhạc).
 */
export function applyPatch(edlIn, state, patch, { dir, style = null, uploads = {} } = {}) {
  const edl = JSON.parse(JSON.stringify(edlIn));
  const man = JSON.parse(JSON.stringify(state.manual || {}));
  const redo = { base: false, layer: false, mix: false };
  const summary = []; const warnings = [];
  const dur = outputDuration(timelineOf(edl));
  let music = state.music || null;
  const draft = !!state.draft;

  if (patch.captions) {
    const c = patch.captions;
    if (draft && (c.lines || c.look || c.highlights !== undefined)) throw httpErr(409, 'bản nháp vẽ phụ đề thẳng vào nền: dựng lại bản chính (bỏ "nháp") rồi mới sửa phụ đề tay được');
    if (c.lines) {
      const prev = currentLines(edl);
      const lines = buildLines(c.lines, prev, dur);
      const before = prev.map((l) => `${l.start}|${l.end}|${lineText(l.words)}`);
      const after = lines.map((l) => `${l.start}|${l.end}|${lineText(l.words)}`);
      const changed = after.filter((x) => !before.includes(x)).length + Math.max(0, before.length - after.length);
      if (changed || before.length !== after.length) {
        edl.captions.lines = lines; man.lines = { sig: cutSig(edl), lines };
        redo.layer = true; summary.push(`phụ đề: ${changed} dòng đổi (${before.length} → ${after.length} dòng)`);
      }
    }
    if (c.highlights !== undefined && !!edl.captions.hiOff === c.highlights) {
      edl.captions.hiOff = !c.highlights; man.hiOff = !c.highlights; redo.layer = true;
      summary.push(c.highlights ? 'bật chữ nhấn' : 'tắt chữ nhấn');
    }
    if (c.look && c.look !== edl.captions.style) {
      const from = edl.captions.style;
      edl.captions.style = c.look; man.look = c.look; redo.layer = true;
      summary.push(`kiểu phụ đề ${from} → ${c.look}`);
      const top = captionTop(c.look);
      const hit = (edl.graphics || []).filter((g) => g.box && g.box.y + g.box.h > top);
      if (hit.length) warnings.push(`kiểu phụ đề ${c.look} cao hơn: ${hit.length} đồ hoạ có thể chạm dòng chữ (${hit.map((g) => g.type).join(', ')})`);
    }
  }

  if (patch.graphics?.remove?.length) {
    const ids = new Set(patch.graphics.remove);
    const known = new Set((edl.graphics || []).map((g) => g.id));
    const miss = [...ids].filter((x) => !known.has(x));
    if (miss.length) throw httpErr(400, `không có đồ hoạ ${miss.join(', ')}`);
    const gone = edl.graphics.filter((g) => ids.has(g.id));
    edl.graphics = edl.graphics.filter((g) => !ids.has(g.id));
    man.graphicsRemoved = [...new Set([...(man.graphicsRemoved || []), ...ids])];
    redo.layer = true; redo.base = true; // kính mờ dưới thẻ đồ hoạ vẽ trong nền
    summary.push(`xoá ${gone.length} đồ hoạ (${gone.map((g) => g.type).join(', ')})`);
  }

  if (patch.zooms?.remove?.length) {
    const idx = [...new Set(patch.zooms.remove)];
    const bad = idx.filter((n) => n >= edl.zooms.length);
    if (bad.length) throw httpErr(400, `không có zoom số ${bad.join(', ')} (có ${edl.zooms.length} zoom, đếm từ 0)`);
    const gone = idx.map((n) => edl.zooms[n]);
    edl.zooms = edl.zooms.filter((_, n) => !idx.includes(n));
    man.zoomsRemovedAt = [...new Set([...(man.zoomsRemovedAt || []), ...gone.map((zm) => zm.at)])];
    redo.base = true; summary.push(`xoá ${gone.length} zoom (${gone.map((zm) => `${toOutputNearest(timelineOf(edl), zm.at).toFixed(1)} s`).join(', ')})`);
  }

  if (patch.music) {
    const p = patch.music;
    const defaults = { gainDb: style?.music?.gainDb ?? -22, duckDb: style?.music?.duckDb || 10, fadeOut: style?.music?.fadeOut ?? 1.5 };
    const prev = edl.music;
    let file = prev?.file || null;
    if (p.source === 'none') { file = null; man.musicName = null; }
    else if (p.source?.startsWith('synth:')) {
      const name = p.source.slice(6);
      if (!MUSIC_STYLES.includes(name)) throw httpErr(400, `không có nhạc tổng hợp "${name}" (có: ${MUSIC_STYLES.join(', ')})`);
      file = path.join(dir, `music-${name}.wav`);
      if (!fs.existsSync(file)) writeMusic(name, file, 60, 1);
      man.musicName = p.source;
    } else if (p.source?.startsWith('upload:')) {
      const f = p.source.slice(7);
      if (!UPLOAD_RE.test(f) || !fs.existsSync(path.join(dir, f))) throw httpErr(400, `chưa tải lên file nhạc ${f}`);
      file = path.join(dir, f); man.musicName = uploads[f] || f;
    }
    if (p.source === 'keep' && !file) throw httpErr(400, 'bản này chưa có nhạc để giữ: chọn nhạc tổng hợp hoặc tải file');
    const duckOn = p.duck ?? (prev ? prev.duckDb > 0 : man.music?.duck !== false);
    const duckDb = man.music?.duckDb || (prev?.duckDb > 0 ? prev.duckDb : defaults.duckDb);
    const next = file ? {
      file, gainDb: p.gainDb ?? prev?.gainDb ?? defaults.gainDb, duckDb: duckOn ? duckDb : 0,
      fadeOut: p.fadeOut ?? prev?.fadeOut ?? defaults.fadeOut, start: p.start ?? (p.source && p.source !== 'keep' ? 0 : prev?.start || 0),
    } : null;
    man.music = { gainDb: next?.gainDb ?? p.gainDb ?? prev?.gainDb, duck: duckOn, duckDb, fadeOut: next?.fadeOut, start: next?.start };
    const same = JSON.stringify(prev ? { ...prev, start: prev.start || 0 } : null) === JSON.stringify(next);
    if (!same) {
      const bits = [];
      if ((prev?.file || null) !== (next?.file || null)) bits.push(next ? `đổi nhạc → ${String(man.musicName || path.basename(next.file)).replace(/^synth:/, 'nhạc tổng hợp ')}` : 'bỏ nhạc');
      if (prev && next) {
        if (prev.gainDb !== next.gainDb) bits.push(`nhạc ${prev.gainDb} → ${next.gainDb} dB`);
        if ((prev.duckDb > 0) !== (next.duckDb > 0)) bits.push(next.duckDb > 0 ? 'bật ducking' : 'tắt ducking');
        if (prev.fadeOut !== next.fadeOut) bits.push(`fade out ${next.fadeOut} s`);
        if ((prev.start || 0) !== next.start) bits.push(`nhạc từ giây ${next.start}`);
      }
      edl.music = next; music = next?.file || null; redo.mix = true;
      summary.push(bits.join(', ') || 'chỉnh nhạc');
    }
  }

  if (patch.voice && (edl.audio.voiceGainDb || 0) !== patch.voice.gainDb) {
    summary.push(`giọng ${(edl.audio.voiceGainDb || 0)} → ${patch.voice.gainDb} dB`);
    edl.audio.voiceGainDb = patch.voice.gainDb; man.voiceGainDb = patch.voice.gainDb; redo.mix = true;
  }
  if (patch.sfx && !!edl.audio.sfxOff === patch.sfx.on) {
    edl.audio.sfxOff = !patch.sfx.on; man.sfxOff = !patch.sfx.on; redo.mix = true;
    summary.push(patch.sfx.on ? 'bật tiếng động' : 'tắt tiếng động');
  }
  if (!summary.length) throw httpErr(400, 'không có gì khác bản hiện tại');
  return { edl, manual: man, music, redo, summary, warnings };
}

/**
 * Dựng lại EDL từ state (sửa bằng lời, sửa lẹm chữ): giữ các chỉnh tay đã làm. Dòng phụ đề chỉnh tay chỉ giữ khi
 * phần cắt không đổi (mốc là giây bản ra); đổi thì bỏ, trả cảnh báo.
 */
export function applyManual(edl, man) {
  const warnings = [];
  if (!man) return warnings;
  if (man.look && LOOKS[man.look]) edl.captions.style = man.look;
  if (man.hiOff) edl.captions.hiOff = true;
  if (man.lines) {
    if (man.lines.sig === cutSig(edl)) edl.captions.lines = man.lines.lines;
    else warnings.push('phần cắt đã đổi nên phụ đề chỉnh tay được thay bằng phụ đề tự động (mốc cũ không còn đúng)');
  }
  if (man.graphicsRemoved?.length) edl.graphics = (edl.graphics || []).filter((g) => !man.graphicsRemoved.includes(g.id));
  if (man.zoomsRemovedAt?.length) edl.zooms = edl.zooms.filter((zm) => !man.zoomsRemovedAt.some((a) => Math.abs(a - zm.at) < 0.02));
  if (edl.music && man.music) {
    if (man.music.gainDb != null) edl.music.gainDb = man.music.gainDb;
    if (man.music.duck === false) edl.music.duckDb = 0;
    if (man.music.fadeOut != null) edl.music.fadeOut = man.music.fadeOut;
    if (man.music.start != null) edl.music.start = man.music.start;
  }
  if (man.voiceGainDb) edl.audio.voiceGainDb = man.voiceGainDb;
  if (man.sfxOff) edl.audio.sfxOff = true;
  return warnings;
}

export { OUT };
