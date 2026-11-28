// LumReels Edit — luồng dựng video người dùng tự quay theo một thẻ kiểu edit.
//   1 nạp (probe, băm, proxy CFR 30)   2 phân tích (whisper large-v3 tiếng Việt, khoảng lặng, mặt)
//   3 LLM lập đề xuất → code dựng EDL → kiểm   4 xem trước lưới 16 khung
//   5 render nền 1 lượt (cắt + reframe 9:16 + zoom; tiếng gốc nối 20 ms) + kiểm lẹm chữ (nghe lại)
//   6 phụ đề: HyperFrames lớp trong suốt (bản chính) hoặc PIL vẽ thẳng (--draft)
//   7 tiếng: giọng gốc + nhạc tự hạ + sfx → −14 LUFS   8 ghép → out.mp4   9 kiểm (qc-check + kích thước + lưới khung)
// Sửa bằng lời (reviseEdit): LLM sửa đề xuất/cắt theo giây bản ra/núm kiểu → dựng lại EDL → bước 4–9. KHÔNG phân tích lại.
// Đầu ra: edits/<id>/ (edl.json, preview.jpg, out.mp4, preview-final.jpg, qc.json, result.json, state.json, log.txt,
//          mỗi lần sửa n ra out-r<n>.mp4 MỚI (Windows khoá file đang phát nên không ghi đè), bản trước giữ nguyên,
//          versions/edl-<n>.json = EDL trước lần sửa n; state.json.out = tên file bản mới nhất)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { run } from '../engine/lib.mjs';
import { SFX_NAMES } from '../engine/audio/sfx.mjs';
import { measureLoudness } from '../engine/audio/mix.mjs';
import { ROOT, runLumedit } from './env.mjs';
import { ingest, makeProxy } from './ingest.mjs';
import {
  loadStyle, wordList, propose, compileEdl, parseNames, proposeRevision, applyOverrides, applyExtraCuts, outputCutToSource,
} from './planner.mjs';
import { validateEdl, toOutputNearest, outputDuration, OUT } from './edl.mjs';
import { writeCaptionScene, renderCaptionLayer } from './captions-hf.mjs';
import { buildEditMix } from './audio.mjs';

export const EDITS = path.join(ROOT, 'edits');
/** Các bước (để UI vẽ thanh tiến độ). Sửa bằng lời bắt đầu từ "LLM lập EDL". */
export const STEPS = ['nạp', 'phân tích', 'LLM lập EDL', 'xem trước', 'render nền', 'phụ đề', 'tiếng', 'ghép', 'kiểm'];

export function newEditId() {
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${crypto.randomBytes(2).toString('hex')}`;
}
export const editDir = (id) => path.join(EDITS, id);
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

/** Bộ khung chung cho 1 lượt chạy: log, đo giờ từng bước, báo tiến độ. */
function runner(dir, opts) {
  fs.mkdirSync(dir, { recursive: true });
  const logFile = path.join(dir, 'log.txt');
  const log = (s) => { const line = `[${new Date().toISOString().slice(11, 19)}] ${s}`; fs.appendFileSync(logFile, line + '\n'); (opts.log || console.log)(line); };
  const timings = {}; const checks = {}; const warnings = [];
  const progress = (step, pct = 0, note = '') => { try { opts.progress?.({ step, index: STEPS.indexOf(step), total: STEPS.length, pct, note }); } catch { /* bỏ qua */ } };
  const step = async (name, fn) => {
    const t = Date.now(); log(`— ${name}`); progress(name, 0);
    const r = await fn((pct, note) => progress(name, pct, note));
    timings[name] = +((Date.now() - t) / 1000).toFixed(1); log(`  xong ${name}: ${timings[name]} s`); progress(name, 100);
    return r;
  };
  return { log, timings, checks, warnings, step };
}

/**
 * Dựng mới. opts: {style, music?, content?, names?, draft?, llm?: 'on'|'off', id?, log?, progress?}
 * Trả {ok, id, dir, out, edl, timings, checks, warnings, error?}
 */
export async function editVideo(video, opts = {}) {
  const id = opts.id || newEditId();
  const dir = editDir(id);
  const R = runner(dir, opts);
  const { log, timings, checks, warnings, step } = R;
  const result = { ok: false, id, dir, video: path.resolve(video), style: opts.style, draft: !!opts.draft, timings, checks, warnings };
  try {
    if (!fs.existsSync(video)) throw new Error(`không thấy video ${video}`);
    if (opts.music && !fs.existsSync(opts.music)) throw new Error(`không thấy file nhạc ${opts.music}`);
    const style = { ...loadStyle(opts.style || 'sach-gon'), sfxNames: SFX_NAMES };
    const names = parseNames(opts.names);
    log(`edit ${id}: ${path.basename(video)} · kiểu ${style.id}${opts.draft ? ' · bản nháp (phụ đề PIL)' : ''}${opts.music ? ' · nhạc ' + path.basename(opts.music) : ''}${names.length ? ' · tên riêng: ' + names.join(', ') : ''}`);

    const ing = await step('nạp', () => ingest(path.resolve(video), path.join(dir, 'proxy.mov'), { log }));
    fs.writeFileSync(path.join(dir, 'ingest.json'), JSON.stringify(ing, null, 1));

    const analysisFile = path.join(dir, 'analysis.json');
    const an = await step('phân tích', async (pg) => {
      const r = await runLumedit(['analyze', ing.proxy.file, '--out', analysisFile], {
        onProgress: (p) => { log(`  ${p.step}${p.note ? ': ' + p.note : ''}`); pg({ words: 10, quiet: 70, face: 80 }[p.step] ?? 50, p.step); },
      });
      if (!r.ok) throw new Error('phân tích lỗi: ' + r.error);
      return { ...r.result, data: JSON.parse(fs.readFileSync(analysisFile, 'utf8')) };
    });
    log(`  ${an.words} chữ chắc + ${an.unsure} chữ không chắc · whisper ${an.seconds.words} s · mặt ${an.seconds.face} s (thấy mặt ${Math.round(an.data.face.found_share * 100)}% khung)`);
    if (!an.words) throw new Error('không nghe được lời nào trong video');

    const words = wordList(an.data);
    style.hesitations = new Set(an.data.hesitations || []);
    const plan = await step('LLM lập EDL', () => propose({ words, style, content: opts.content, names, duration: ing.source.duration, llm: opts.llm || 'on', log }));
    fs.writeFileSync(path.join(dir, 'proposal.json'), JSON.stringify({ ...plan, words: words.map((w) => `${w.i}:${w.w}${w.unsure ? '?' : ''}`) }, null, 1));
    warnings.push(...plan.warnings);
    log(`  đề xuất (vòng ${plan.rounds}): bỏ ${plan.proposal.drop.length} khoảng, ${plan.proposal.zooms.length} zoom, ${plan.proposal.highlights.length} chữ nhấn, ${plan.proposal.fixes.length} chữ sửa${plan.proposal.notes ? ' · ' + plan.proposal.notes : ''}`);

    const state = {
      version: 1, style: style.id, music: opts.music ? path.resolve(opts.music) : null, content: opts.content || '', names,
      draft: !!opts.draft, llm: opts.llm || 'on', proposal: plan.proposal, overrides: {}, extraCuts: [], revisions: [],
    };
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 1));
    const edl = buildEdl({ id, ing, analysis: an.data, words, style, state, checks, log });
    const r = await renderEdl({ dir, edl, draft: state.draft, R, outName: 'out.mp4' });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ ...state, out: 'out.mp4' }, null, 1));
    Object.assign(result, r, { ok: true });
  } catch (e) {
    result.error = e.message;
    log('LỖI: ' + e.message);
  }
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2));
  return result;
}

/** state (đề xuất + núm kiểu + cắt thêm) → EDL đã kiểm, ghi edl.json. */
function buildEdl({ id, ing, analysis, words, style, state, checks, log }) {
  const st = applyOverrides(style, state.overrides);
  const byI = new Map(words.map((w) => [w.i, w.w]));
  checks.fixes = state.proposal.fixes.map((f) => ({ word: f.word, heard: byI.get(f.word), text: f.text }));
  if (checks.fixes.length) log(`  chữ LLM sửa (cần người xem lại): ${checks.fixes.map((f) => `${f.heard} → ${f.text || '(ẩn)'}`).join(', ')}`);
  let edl = compileEdl({ id, ingestRes: ing, analysis, words, proposal: state.proposal, style: st, music: state.music, draft: state.draft });
  edl = applyExtraCuts(edl, state.extraCuts);
  const v = validateEdl(edl, { sfxNames: SFX_NAMES });
  if (!v.ok) throw new Error('EDL không hợp lệ: ' + v.errors.map((e) => `${e.code} ${e.path}: ${e.msg}`).join('; '));
  const outDur = outputDuration(edl.keep);
  checks.edl = { keep: edl.keep.length, removed: edl.removed.length, removedSeconds: +(ing.source.duration - outDur).toFixed(2), outSeconds: +outDur.toFixed(2), zooms: edl.zooms.length, sfx: edl.sfx.length, captionWords: edl.captions.words.length };
  log(`  EDL: ${ing.source.duration.toFixed(2)} s → ${outDur.toFixed(2)} s, ${edl.keep.length} đoạn giữ, ${edl.zooms.length} zoom, ${edl.sfx.length} sfx`);
  for (const r of edl.removed) log(`    bỏ ${r.start.toFixed(2)}–${r.end.toFixed(2)} s (${r.reason})${r.words ? ': ' + r.words : ''}`);
  return edl;
}

/** Bước 4–9 từ 1 EDL. Ghi edl.json, <outName>… Trả {out, edl, ...}. */
async function renderEdl({ dir, edl, draft, R, outName = 'out.mp4' }) {
  const { log, timings, checks, warnings, step } = R;
  const edlFile = path.join(dir, 'edl.json');
  fs.writeFileSync(edlFile, JSON.stringify(edl, null, 1));

  await step('xem trước', async () => {
    const r = await runLumedit(['stills', edlFile, '--out', path.join(dir, 'preview.jpg'), '--count', '16', '--draft-captions']);
    if (!r.ok) throw new Error('xem trước lỗi: ' + r.error);
  });

  const base = path.join(dir, 'base.mp4');
  const rb = await step('render nền', async (pg) => {
    const r = await runLumedit(['render', edlFile, '--out', base, ...(draft ? ['--draft-captions'] : [])], {
      onProgress: (p) => {
        if (p.step === 'render') { pg(Math.round(p.pct * 0.6), `${p.done}/${p.total} khung`); if (p.pct % 25 === 0) log(`  render ${p.pct}% (${p.done}/${p.total})`); }
        else { pg(65, 'nghe lại bản cắt'); log(`  ${p.step}${p.note ? ': ' + p.note : ''}`); }
      },
    });
    if (!r.ok) throw new Error('render nền lỗi: ' + r.error);
    return r.result;
  });
  timings['render nền (vẽ khung)'] = rb.seconds.render;
  if (rb.seconds.overcut_check !== undefined) timings['kiểm lẹm chữ (nghe lại)'] = rb.seconds.overcut_check;
  checks.overcut = rb.overcut;
  log(`  lẹm chữ: ${rb.overcut?.verdict}`);

  let overlay = null;
  await step('phụ đề', async (pg) => {
    if (draft || !edl.captions.words.length) { pg(100, draft ? 'phụ đề nháp đã vẽ trong nền' : 'không có chữ'); return; }
    const sc = writeCaptionScene(edl, path.join(dir, 'captions'));
    checks.captions = { cards: sc.cards, overlaps: 0, box: sc.box, safeZone: 'trong 120–960 px, đáy ≤ 80% khung' };
    overlay = await renderCaptionLayer(path.join(dir, 'captions'), path.join(dir, 'captions.webm'), { log, onPct: (p) => pg(p, 'HyperFrames') });
  });

  const mix = await step('tiếng', () => buildEditMix({
    base, duration: rb.seconds_out, workDir: path.join(dir, 'audio'), lufs: edl.output.lufs, log,
    sfx: edl.sfx.map((s) => ({ t: toOutputNearest(edl.keep, s.at), name: s.name, gainDb: s.gainDb })),
    music: edl.music,
  }));

  const out = path.join(dir, outName);
  await step('ghép', async () => {
    const tmp = out.replace(/\.mp4$/, '.part.mp4');
    const args = ['-hide_banner', '-y', '-i', base];
    if (overlay) args.push('-c:v', 'libvpx-vp9', '-i', overlay);
    args.push('-i', mix.wav);
    const ai = overlay ? 2 : 1;
    if (overlay) args.push('-filter_complex', '[0:v][1:v]overlay=0:0:format=auto:eof_action=pass,format=yuv420p[v]', '-map', '[v]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', String(OUT.fps));
    else args.push('-map', '0:v:0', '-c:v', 'copy');
    args.push('-map', `${ai}:a:0`, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-shortest', '-movflags', '+faststart', tmp);
    const r = await run('ffmpeg', args, { timeoutMs: 60 * 60e3 });
    if (r.code !== 0) throw new Error('ghép lỗi: ' + r.out.trim().split(/\r?\n/).slice(-3).join(' | '));
    fs.renameSync(tmp, out);
  });

  await step('kiểm', async () => {
    const pr = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration', '-of', 'json', out]);
    const j = JSON.parse(pr.out);
    const vs = j.streams.find((s) => s.codec_type === 'video'); const as = j.streams.find((s) => s.codec_type === 'audio');
    checks.file = { width: vs.width, height: vs.height, fps: vs.r_frame_rate, video: vs.codec_name, audio: as?.codec_name || null, duration: +Number(j.format.duration).toFixed(2) };
    checks.file.ok = vs.width === OUT.width && vs.height === OUT.height && vs.r_frame_rate === '30/1' && !!as;
    const loud = await measureLoudness(out);
    checks.loudness = { lufs: +loud.lufs.toFixed(1), truePeak: +loud.truePeak.toFixed(1), ok: Math.abs(loud.lufs - OUT.lufs) <= 1 && loud.truePeak <= -1 };
    const n = 16; const d = checks.file.duration;
    const sel = Array.from({ length: n }, (_, k) => `eq(n\\,${Math.floor(((k + 0.5) / n) * d * OUT.fps)})`).join('+');
    await run('ffmpeg', ['-hide_banner', '-y', '-i', out, '-vf', `select='${sel}',scale=270:480,tile=4x4:padding=6:color=0x181818`, '-frames:v', '1', '-q:v', '3', path.join(dir, 'preview-final.jpg')]);
    const q = await runLumedit(['qc', out, '--out', path.join(dir, 'qc.json')]);
    if (q.ok) {
      checks.qc = { verdict: q.result.verdict, fails: q.result.findings.filter((f) => f.level === 'fail').map((f) => `${f.check}: ${f.what}`), warns: q.result.findings.filter((f) => f.level === 'warn').map((f) => `${f.check}: ${f.what}`) };
    } else warnings.push('qc-check lỗi: ' + q.error);
    log(`  file ${checks.file.width}×${checks.file.height} ${checks.file.fps} ${checks.file.duration} s · ${checks.loudness.lufs} LUFS / ${checks.loudness.truePeak} dBTP · qc ${checks.qc?.verdict || '?'}`);
    for (const f of checks.qc?.fails || []) log(`    qc FAIL ${f}`);
  });
  timings.total = +Object.entries(timings).filter(([k]) => !k.includes('(') && k !== 'total').reduce((s, [, v]) => s + v, 0).toFixed(1);
  log(`XONG ${out} (${timings.total} s)`);
  return { out, edl: edlFile };
}

/**
 * Sửa bằng lời: không phân tích lại. Ra out-r<n>.mp4 mới; EDL cũ → versions/edl-<n>.json.
 * opts: {log?, progress?}. Trả như editVideo (+ revision).
 */
export async function reviseEdit(id, instruction, opts = {}) {
  const dir = editDir(id);
  const R = runner(dir, opts);
  const { log, timings, checks, warnings, step } = R;
  const result = { ok: false, id, dir, revision: null, timings, checks, warnings };
  let backup = null;
  try {
    instruction = String(instruction || '').trim();
    if (!instruction) throw new Error('thiếu lời sửa');
    if (instruction.length > 1000) throw new Error('lời sửa quá dài (tối đa 1000 ký tự)');
    const state = readJson(path.join(dir, 'state.json'));
    const ing = readJson(path.join(dir, 'ingest.json'));
    const analysis = readJson(path.join(dir, 'analysis.json'));
    const curEdl = readJson(path.join(dir, 'edl.json'));
    if (!state || !ing || !analysis || !curEdl) throw new Error('bản dựng này chưa xong lần đầu (thiếu state/ingest/analysis/edl)');
    const style = { ...loadStyle(state.style), sfxNames: SFX_NAMES, hesitations: new Set(analysis.hesitations || []) };
    const words = wordList(analysis);
    const n = (state.revisions?.length || 0) + 1;
    log(`sửa lần ${n}: "${instruction}"`);
    const rev = await step('LLM lập EDL', () => proposeRevision({
      words, edl: curEdl, proposal: state.proposal, style: applyOverrides(style, state.overrides), overrides: state.overrides, instruction, names: state.names, log,
    }));
    const newCuts = rev.cutsOut.flatMap((c) => outputCutToSource(curEdl.keep, c.start, c.end, words));
    log(`  LLM: ${rev.notes || '(không ghi chú)'}${newCuts.length ? ` · cắt thêm ${newCuts.map((c) => `${c.start.toFixed(2)}–${c.end.toFixed(2)} s nguồn`).join(', ')}` : ''}`);
    // giữ bản cũ
    const vdir = path.join(dir, 'versions');
    fs.mkdirSync(vdir, { recursive: true });
    backup = path.join(vdir, `edl-${n}.json`);
    fs.copyFileSync(path.join(dir, 'edl.json'), backup);
    const next = { ...state, proposal: rev.proposal, overrides: rev.overrides, extraCuts: [...(state.extraCuts || []), ...newCuts] };
    if (!fs.existsSync(ing.proxy.file)) {
      // proxy bị dọn sau lượt trước (jobs.cleanupEdit): dựng lại từ nguồn, cùng thông số → cùng file (x264 tất định),
      // nên cache chữ/mặt (proxy.words.json, proxy.face.json) dùng lại, không chép lời lại
      if (!fs.existsSync(ing.source.file)) throw new Error('không còn file nguồn ' + ing.source.file);
      const t = Date.now();
      await makeProxy(ing.source.file, ing.info, ing.proxy.file, { log });
      log(`  dựng lại proxy từ nguồn: ${((Date.now() - t) / 1000).toFixed(1)} s`);
    }
    const edl = buildEdl({ id, ing, analysis, words, style, state: next, checks, log });
    const outName = `out-r${n}.mp4`;
    next.revisions = [...(state.revisions || []), { n, instruction, notes: rev.notes, at: new Date().toISOString(), previous: state.out || 'out.mp4', out: outName }];
    const r = await renderEdl({ dir, edl, draft: state.draft, R, outName });
    next.out = outName;
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(next, null, 1));
    Object.assign(result, r, { ok: true, revision: next.revisions[next.revisions.length - 1] });
  } catch (e) {
    result.error = e.message;
    log('LỖI: ' + e.message);
    // lỗi giữa chừng: trả edl.json về bản trước lần sửa (state.json chỉ ghi khi render xong nên vẫn là bản cũ)
    if (backup && fs.existsSync(backup)) fs.copyFileSync(backup, path.join(dir, 'edl.json'));
  }
  const prevResult = readJson(path.join(dir, 'result.json'), {});
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ...prevResult, ...(result.ok ? result : {}), lastRevise: { ok: result.ok, error: result.error || null, at: new Date().toISOString() } }, null, 2));
  return result;
}
