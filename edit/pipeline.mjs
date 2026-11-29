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
  callClaude, parseProposal, repairCuts, maxSecRequest,
} from './planner.mjs';
import { selectSegments, planGraphics, layoutGraphics, fillUnits, figureList, checkFigures, dropLowFigures } from './graphics.mjs';
import { fmtVi } from './numbers.mjs';
import { validateEdl, toOutputNearest, outputDuration, timelineOf, inKeep, OUT } from './edl.mjs';
import { writeCaptionScene, renderCaptionLayer, captionTop, LAYER, layerInput } from './captions-hf.mjs';
import { buildEditMix } from './audio.mjs';
import { pickEncoder, videoArgs } from './encoder.mjs';
import { applyPatch, applyManual } from './manual.mjs';

export const EDITS = path.join(ROOT, 'edits');
const wordKey = (w) => w.toLowerCase().normalize('NFC').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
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
    const took = +((Date.now() - t) / 1000).toFixed(1);
    timings[name] = +((timings[name] || 0) + took).toFixed(1); log(`  xong ${name}: ${took} s`); progress(name, 100); // bước chạy lại (sửa lẹm chữ) cộng dồn
    return r;
  };
  return { log, timings, checks, warnings, step };
}

/**
 * Dựng mới. opts: {style, music?, noMusic? (không dùng nhạc mặc định của kiểu), content?, names?, draft?, llm?: 'on'|'off', target?: giây, id?, log?, progress?}
 * target: clip nguồn dài → LLM chọn các đoạn hay nhất (hook … kết) ghép thành short ≈ target giây, rồi mới cắt ngập ngừng.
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
    (checks.encoders ||= {}).proxy = ing.encoder === 'gpu' ? 'h264_nvenc' : 'libx264';

    const analysisFile = path.join(dir, 'analysis.json');
    const an = await step('phân tích', async (pg) => {
      const r = await runLumedit(['analyze', ing.proxy.file, '--out', analysisFile], {
        onProgress: (p) => { log(`  ${p.step}${p.note ? ': ' + p.note : ''}`); pg({ words: 10, quiet: 70, face: 80 }[p.step] ?? 50, p.step); },
      });
      if (!r.ok) throw new Error('phân tích lỗi: ' + r.error);
      checks.whisperDevice = r.result.device || null;
      return { ...r.result, data: JSON.parse(fs.readFileSync(analysisFile, 'utf8')) };
    });
    log(`  ${an.words} chữ chắc + ${an.unsure} chữ không chắc · whisper ${an.seconds.words} s (${an.device || '?'}) · mặt ${an.seconds.face} s (thấy mặt ${Math.round(an.data.face.found_share * 100)}% khung)`);
    if (!an.words) throw new Error('không nghe được lời nào trong video');

    const words = wordList(an.data);
    style.hesitations = new Set(an.data.hesitations || []);
    // độ dài: --target của người dùng, không có thì theo thẻ kiểu (style.target; nguồn đã ngắn thì bỏ qua như cũ)
    const target = Number(opts.target) > 0 ? Math.round(Number(opts.target)) : Number(style.target) > 0 ? Math.round(style.target) : null;
    if (!(Number(opts.target) > 0) && target) log(`  độ dài theo kiểu: ${target} s${style.maxSec ? ` (trần ${style.maxSec} s)` : ''}`);
    const llmOn = (opts.llm || 'on') !== 'off';
    let selection = null;
    const plan = await step('LLM lập EDL', async (pg) => {
      if (target && !llmOn) warnings.push('--target cần LLM: bỏ qua (LLM tắt)');
      else if (target && ing.source.duration < target * 1.15) log(`  nguồn ${ing.source.duration.toFixed(0)} s đã gần ${target} s: không chọn đoạn`);
      else if (target) {
        pg(5, 'chọn đoạn hay');
        selection = await selectSegments({ words, target, style, content: opts.content, names, duration: ing.source.duration, callClaude, parse: parseProposal, log });
        warnings.push(...selection.warnings);
        log(`  chọn ${selection.segments.length} đoạn ≈ ${selection.seconds.toFixed(1)} s nói: ${selection.segments.map((x) => `${x.role} ${words[x.from].s.toFixed(1)}–${words[x.to].e.toFixed(1)} s`).join(', ')}`);
      }
      pg(35, 'cắt ngập ngừng');
      const p = await propose({ words, style, content: opts.content, names, duration: ing.source.duration, llm: opts.llm || 'on', log, exclude: selection?.exclude });
      if (style.graphics && llmOn) {
        pg(70, 'kế hoạch đồ hoạ');
        const dropped = new Set(selection?.exclude || []);
        for (const d of p.proposal.drop) for (let i = d.from; i <= d.to; i++) dropped.add(i);
        if (style.cutFillers) for (const w of words) if (style.hesitations.has(wordKey(w.w))) dropped.add(w.i);
        const gp = await planGraphics({ words, dropped, style, content: opts.content, names, callClaude, parse: parseProposal, log });
        p.warnings.push(...gp.warnings);
        log(`  đồ hoạ (vòng ${gp.rounds}): ${gp.graphics.map((g) => `${g.type}@${words[g.at].s.toFixed(1)}s`).join(', ') || 'không có'}`);
        pg(85, 'đơn vị + nghe lại số');
        const fc = await checkGraphicNumbers({ graphics: gp.graphics, words, proxy: ing.proxy.file, dir, log, warnings: p.warnings });
        p.graphics = fc.graphics; p.figures = fc.figures; p.units = fc.units;
      }
      return p;
    });
    fs.writeFileSync(path.join(dir, 'proposal.json'), JSON.stringify({ ...plan, words: words.map((w) => `${w.i}:${w.w}${w.unsure ? '?' : ''}`) }, null, 1));
    warnings.push(...plan.warnings);
    log(`  đề xuất (vòng ${plan.rounds}): bỏ ${plan.proposal.drop.length} khoảng, ${plan.proposal.zooms.length} zoom, ${plan.proposal.highlights.length} chữ nhấn, ${plan.proposal.fixes.length} chữ sửa${plan.proposal.notes ? ' · ' + plan.proposal.notes : ''}`);

    // kiểu có nhạc mặc định (vd thong-tin-do-hoa: lofi nhẹ) mà người dùng không chọn nhạc → nhạc tổng hợp, lặp theo độ dài
    let music = opts.music ? path.resolve(opts.music) : null;
    if (!music && !opts.noMusic && style.music?.default) {
      const { writeMusic, MUSIC_STYLES } = await import('../engine/audio/music.mjs');
      if (MUSIC_STYLES.includes(style.music.default)) { music = writeMusic(style.music.default, path.join(dir, `music-${style.music.default}.wav`), 60, 1); log(`  nhạc nền mặc định của kiểu: ${style.music.default}`); }
    }
    const state = {
      version: 1, style: style.id, music, content: opts.content || '', names,
      draft: !!opts.draft, llm: opts.llm || 'on', proposal: plan.proposal, overrides: {}, extraCuts: [], revisions: [],
      target, segments: selection?.segments || null, exclude: selection ? [...selection.exclude] : [], graphics: plan.graphics || [],
      figures: plan.figures || [], units: plan.units || [], cutRepairs: [],
    };
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 1));
    let edl = await buildEdl({ id, dir, ing, analysis: an.data, words, style, state, checks, warnings, log });
    // kiểu có trần độ dài (maxSec, vd meo-15s 20 s): quá thì LLM sửa 1 vòng "bỏ thêm X giây"; vẫn quá thì chỉ cảnh báo
    const over = maxSecRequest(style, outputDuration(timelineOf(edl)));
    if (over && llmOn) {
      log('  ' + over);
      const p2 = await step('LLM lập EDL', () => propose({ words, style, content: opts.content, names, duration: ing.source.duration, llm: 'on', log, exclude: selection?.exclude,
        extra: `${over}\nĐề xuất trước: ${JSON.stringify(state.proposal)}` }));
      warnings.push(...p2.warnings);
      state.proposal = p2.proposal; state.maxSecRetry = { before: +outputDuration(timelineOf(edl)).toFixed(2) };
      edl = await buildEdl({ id, dir, ing, analysis: an.data, words, style, state, checks, warnings, log });
      state.maxSecRetry.after = +outputDuration(timelineOf(edl)).toFixed(2);
      fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 1));
      checks.maxSec = { max: style.maxSec, ...state.maxSecRetry };
    }
    const still = maxSecRequest(style, outputDuration(timelineOf(edl)));
    if (still) warnings.push(`bản ra ${outputDuration(timelineOf(edl)).toFixed(1)} s vẫn quá trần ${style.maxSec} s của kiểu ${style.id} (không tự cắt, cần người xem lại)`);
    const repair = cutRepairer({ id, dir, ing, analysis: an.data, words, style, state, checks, warnings, log });
    const r = await renderEdl({ dir, edl, draft: state.draft, R, outName: 'out.mp4', repair });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ ...state, out: 'out.mp4' }, null, 1));
    Object.assign(result, r, { ok: true });
  } catch (e) {
    result.error = e.message;
    log('LỖI: ' + e.message);
  }
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2));
  return result;
}

/**
 * Số trên đồ hoạ (kế hoạch theo chỉ số chữ): điền đơn vị người nói dùng (ngay sau số hoặc câu xung quanh), nghe lại
 * riêng từng chỗ có số (lumedit hear), số không chắc thì không in lên đồ hoạ. Trả {graphics, figures, units}.
 */
async function checkGraphicNumbers({ graphics, words, proxy, dir, log, warnings }) {
  const units = fillUnits(graphics, words);
  for (const u of units) log(`  đơn vị ${u.inferred ? 'suy từ câu xung quanh' : 'theo lời'}: ${u.type} "${u.text}" → ${u.unit} (lời: "${u.from}" ở ${u.at.toFixed(1)} s)`);
  const figs = figureList(graphics, words);
  const spans = [...new Set(figs.filter((f) => f.span).map((f) => `${f.span[0].toFixed(2)}-${f.span[1].toFixed(2)}`))];
  let heard = {};
  if (spans.length) {
    const hf = path.join(dir, 'figures.heard.json');
    const r = await runLumedit(['hear', proxy, '--spans', spans.join(','), '--out', hf]);
    if (r.ok) heard = readJson(hf, {});
    else warnings.push('nghe lại số lỗi, chỉ xét xác suất whisper: ' + r.error);
  }
  const low = checkFigures(figs, words, heard);
  const dl = dropLowFigures(graphics, low);
  const figures = low.map((f) => ({
    value: f.value, unit: f.unit, type: f.type, where: f.where, at: f.from != null ? +words[f.from].s.toFixed(2) : null,
    said: f.said, heard: f.heard, why: f.why, text: `${fmtVi(f.value)}${f.unit ? (/^[%°]/.test(f.unit) ? '' : ' ') + f.unit : ''}`,
  }));
  for (const f of figures) log(`  số không chắc, không in lên đồ hoạ: ${f.text} (${f.type}${f.at != null ? ` ở ${f.at.toFixed(1)} s` : ''}, lời "${f.said}"): ${f.why}`);
  for (const d of dl.dropped) log(`    → ${d}`);
  log(`  kiểm số: ${figs.length} số trên đồ hoạ, ${spans.length} chỗ nghe lại, ${figures.length} số không chắc`);
  return { graphics: dl.plan, figures, units };
}

/** notes của EDL: ghi chú LLM + những gì người dùng cần biết (số không chắc, đơn vị suy ra, sửa lẹm chữ). */
function edlNotes(base, state) {
  const parts = [base || ''];
  if (state.figures?.length) parts.push(`Số máy nghe không chắc, không in lên đồ hoạ (cần người xem lại): ${state.figures.map((f) => `${f.text}${f.at != null ? ` ở ${f.at.toFixed(1)} s nguồn` : ''} — ${f.why}`).join('; ')}.`);
  if (state.units?.length) parts.push(`Đơn vị điền thêm: ${state.units.map((u) => `"${u.text}" → ${u.unit}${u.inferred ? ` (suy từ "${u.from}")` : ''}`).join('; ')}.`);
  if (state.cutRepairs?.length) parts.push(`Sửa lẹm chữ sau khi nghe lại bản cắt: ${state.cutRepairs.map((r) => r.why).join('; ')}.`);
  return parts.filter(Boolean).join(' ');
}

/** Sau render nền: chữ mất/lẹm ở vết nối → giữ lại/nới vết cắt (repairCuts), dựng lại EDL. Một lần; trả EDL mới hoặc null. */
function cutRepairer(ctx, rounds = 2) {
  let used = 0;
  return async (overcut) => {
    if (used >= rounds) return null;
    used++;
    const cur = readJson(path.join(ctx.dir, 'edl.json'));
    const fixes = repairCuts(cur, overcut, ctx.analysis);
    if (!fixes.length) return null;
    ctx.state.cutRepairs = [...(ctx.state.cutRepairs || []), ...fixes];
    for (const f of fixes) ctx.log(`  sửa lẹm chữ: ${f.why}`);
    return buildEdl(ctx);
  };
}

/** state (đề xuất + núm kiểu + cắt thêm + đồ hoạ) → EDL đã kiểm (đồ hoạ đã đặt né mặt). */
async function buildEdl({ id, dir, ing, analysis, words, style, state, checks, warnings, log }) {
  const st = applyOverrides(style, state.overrides);
  const byI = new Map(words.map((w) => [w.i, w.w]));
  checks.fixes = state.proposal.fixes.map((f) => ({ word: f.word, heard: byI.get(f.word), text: f.text }));
  if (checks.fixes.length) log(`  chữ LLM sửa (cần người xem lại): ${checks.fixes.map((f) => `${f.heard} → ${f.text || '(ẩn)'}`).join(', ')}`);
  checks.figures = state.figures || [];
  checks.units = state.units || [];
  if (state.cutRepairs?.length) checks.cutRepairs = state.cutRepairs;
  let edl = compileEdl({ id, ingestRes: ing, analysis, words, proposal: state.proposal, style: st, music: state.music, draft: state.draft,
    exclude: state.exclude || [], graphics: state.graphics || [], restore: state.cutRepairs || [] });
  const gw = edl._warnings || []; delete edl._warnings;
  const kept = gw.filter((w) => w.startsWith('không bỏ '));
  edl.notes = edlNotes(edl.notes, state) + (kept.length ? ` Code giữ lại (nói liền, cắt sẽ vào giữa từ): ${kept.map((w) => w.slice('không bỏ '.length)).join('; ')}.` : '');
  edl = applyExtraCuts(edl, state.extraCuts);
  gw.push(...applyManual(edl, state.manual)); // chỉnh tay đã làm (nhạc, giọng, look, zoom/đồ hoạ đã xoá…) giữ qua lần dựng lại
  if (edl.graphics.length) {
    // đồ hoạ: đo khung mặt bản ra (sau reframe + zoom) rồi đặt né mặt, phía trên phụ đề
    const tlk = timelineOf(edl);
    const lost = edl.graphics.filter((g) => !inKeep(tlk, g.data.at));
    for (const g of lost) gw.push(`đồ hoạ ${g.type} ở ${g.data.at} s rơi vào đoạn bị bỏ, không hiện`);
    edl.graphics = edl.graphics.filter((g) => inKeep(tlk, g.data.at));
    const tmp = path.join(dir, 'edl.faces.json');
    fs.writeFileSync(tmp, JSON.stringify(edl));
    const facesFile = path.join(dir, 'faces-out.json');
    const fr = await runLumedit(['faces', tmp, '--out', facesFile, '--step', '0.25']);
    fs.rmSync(tmp, { force: true });
    if (!fr.ok) throw new Error('đo khung mặt cho đồ hoạ lỗi: ' + fr.error);
    const faces = JSON.parse(fs.readFileSync(facesFile, 'utf8'));
    gw.push(...layoutGraphics(edl.graphics, tlk, faces, captionTop(edl.captions.style), { stepTracker: !!st.graphics?.stepTracker }));
    checks.graphics = {
      count: edl.graphics.length, faceFound: faces.found_share,
      items: edl.graphics.map((g) => ({ type: g.type, at: +toOutputNearest(tlk, g.start).toFixed(2), until: +toOutputNearest(tlk, g.end).toFixed(2), estimate: g.estimate, box: g.box, faceAvoided: !!g.face, pinned: !!g.data.pin })),
      dropped: gw,
    };
    log(`  đồ hoạ: ${edl.graphics.map((g) => `${g.type} ${toOutputNearest(tlk, g.start).toFixed(1)}–${toOutputNearest(tlk, g.end).toFixed(1)} s @y${g.box.y}×${g.box.scale}`).join(', ')}`);
  }
  for (const w of gw) { log('  ' + w); warnings?.push(w); }
  const v = validateEdl(edl, { sfxNames: SFX_NAMES });
  if (!v.ok) throw new Error('EDL không hợp lệ: ' + v.errors.map((e) => `${e.code} ${e.path}: ${e.msg}`).join('; '));
  const outDur = outputDuration(timelineOf(edl));
  if (state.segments) checks.selection = { target: state.target, segments: state.segments.map((x) => ({ role: x.role, from: x.from, to: x.to, why: x.why })) };
  checks.edl = { keep: edl.keep.length, removed: edl.removed.length, removedSeconds: +(ing.source.duration - outDur).toFixed(2), outSeconds: +outDur.toFixed(2), zooms: edl.zooms.length, sfx: edl.sfx.length, captionWords: edl.captions.words.length };
  if (edl.hook) checks.hook = { start: edl.hook.start, end: edl.hook.end, seconds: +(edl.hook.end - edl.hook.start).toFixed(2), repeat: edl.hook.repeat, text: edl.captions.words.filter((w) => w.start >= edl.hook.start - 0.05 && w.end <= edl.hook.end + 0.05).map((w) => w.w).join(' ') };
  if (edl.quote) checks.quote = { start: edl.quote.start, end: edl.quote.end, text: edl.captions.words.filter((w) => (w.start + w.end) / 2 >= edl.quote.start && (w.start + w.end) / 2 <= edl.quote.end).map((w) => w.w).join(' ') };
  if (edl.hookText) checks.hookText = edl.hookText.text;
  log(`  EDL: ${ing.source.duration.toFixed(2)} s → ${outDur.toFixed(2)} s, ${edl.keep.length} đoạn giữ, ${edl.zooms.length} zoom, ${edl.sfx.length} sfx${edl.hook ? `, móc ${edl.hook.start.toFixed(2)}–${edl.hook.end.toFixed(2)} s nguồn lên đầu ("${checks.hook.text}")` : ''}${edl.quote ? `, trích dẫn "${checks.quote.text}"` : ''}${edl.hookText ? `, chữ móc "${edl.hookText.text}"` : ''}`);
  for (const r of edl.removed) log(`    bỏ ${r.start.toFixed(2)}–${r.end.toFixed(2)} s (${r.reason})${r.words ? ': ' + r.words : ''}`);
  return edl;
}

/**
 * Bước 4–9 từ 1 EDL. Ghi edl.json, <outName>… Trả {out, edl, ...}.
 * repair(overcut): sau render nền, nghe lại thấy mất/lẹm chữ ở vết nối → trả EDL đã sửa (render nền lại 1 lần) hoặc null.
 */
async function renderEdl({ dir, edl, draft, R, outName = 'out.mp4', repair = null }) {
  const { log, checks, warnings, step } = R;
  const edlFile = path.join(dir, 'edl.json');
  fs.writeFileSync(edlFile, JSON.stringify(edl, null, 1));
  const preview = () => step('xem trước', async () => {
    const r = await runLumedit(['stills', edlFile, '--out', path.join(dir, 'preview.jpg'), '--count', '16', '--draft-captions']);
    if (!r.ok) throw new Error('xem trước lỗi: ' + r.error);
  });
  await preview();

  const base = path.join(dir, 'base.mp4');
  let rb = await renderBase({ edlFile, base, draft, R });
  const bad = (oc) => (oc?.lost?.length || 0) + (oc?.chopped?.length || 0);
  // nghe lại thấy lẹm → sửa vết cắt, dựng lại nền (tối đa 2 lần; mỗi lần ~1,5 phút cho clip 45 s)
  while (repair && bad(rb.overcut)) {
    const next = await repair(rb.overcut);
    if (!next) break;
    edl = next;
    fs.writeFileSync(edlFile, JSON.stringify(edl, null, 1));
    (checks.overcutBefore ||= []).push(rb.overcut);
    log('  dựng lại nền sau khi sửa lẹm chữ');
    await preview();
    rb = await renderBase({ edlFile, base, draft, R });
  }
  if (bad(rb.overcut)) {
    const left = [...(rb.overcut.lost || []), ...(rb.overcut.chopped || [])].map((x) => `"${x.word}" ở ${x.at} s`).join(', ');
    warnings.push(`còn lẹm chữ (cần người xem lại): ${left}`);
    edl.notes = `${edl.notes ? edl.notes + ' ' : ''}Nghe lại bản cắt còn thấy lẹm chữ (cần người xem lại): ${left}.`;
    fs.writeFileSync(edlFile, JSON.stringify(edl, null, 1));
  }
  return finishRender({ dir, edl, edlFile, base, rb, draft, R, outName });
}

/**
 * Render nền 1 lượt + nghe lại bản cắt (lumedit render). check=false: không nghe lại (chỉnh tay không đổi phần cắt).
 * Mã hoá: NVENC nếu có (edit/encoder.mjs, FX_VCODEC_ARGS), lỗi thì làm lại bằng libx264.
 */
async function renderBase({ edlFile, base, draft, R, check = true }) {
  const { log, timings, checks, step } = R;
  const enc = await pickEncoder();
  const rb = await step('render nền', async (pg) => {
    const go = (kind) => runLumedit(['render', edlFile, '--out', base, ...(draft ? ['--draft-captions'] : []), ...(check ? [] : ['--no-check'])], {
      env: kind === 'gpu' ? { FX_VCODEC_ARGS: JSON.stringify(videoArgs('gpu', { quality: 18 })) } : {},
      onProgress: (p) => {
        if (p.step === 'render') { pg(Math.round(p.pct * 0.6), `${p.done}/${p.total} khung`); if (p.pct % 25 === 0) log(`  render ${p.pct}% (${p.done}/${p.total})`); }
        else { pg(65, 'nghe lại bản cắt'); log(`  ${p.step}${p.note ? ': ' + p.note : ''}`); }
      },
    });
    let r = await go(enc.kind);
    if (!r.ok && enc.kind === 'gpu') { log(`  render nền bằng NVENC lỗi (${String(r.error).split(/\r?\n/).pop()}), làm lại bằng libx264`); r = await go('cpu'); r.kind = 'cpu'; }
    if (!r.ok) throw new Error('render nền lỗi: ' + r.error);
    return { ...r.result, encoder: r.kind || enc.kind };
  });
  timings['render nền (vẽ khung)'] = rb.seconds.render;
  if (rb.seconds.overcut_check !== undefined) timings['kiểm lẹm chữ (nghe lại)'] = rb.seconds.overcut_check;
  (checks.encoders ||= {}).base = rb.encoder === 'gpu' ? 'h264_nvenc' : 'libx264';
  if (check) { checks.overcut = rb.overcut; log(`  lẹm chữ: ${rb.overcut?.verdict}`); }
  saveSig(path.dirname(base), 'base', baseSig(readJson(edlFile), draft));
  saveSig(path.dirname(base), 'baseSeconds', rb.seconds_out);
  return rb;
}

/**
 * Tiếng động theo giây bản ra. Câu móc lặp lại (repeat): tiếng nằm trong khoảng móc phát cả ở đầu clip lẫn chỗ cũ;
 * tiếng riêng của câu móc (hook.sfx, vd "boom") chỉ phát ở đầu clip.
 */
export function outputSfx(edl) {
  const tl = timelineOf(edl); const H = edl.hook;
  const out = edl.sfx.map((s) => ({ t: toOutputNearest(tl, s.at), name: s.name, gainDb: s.gainDb }));
  if (H?.repeat) for (const s of edl.sfx) if (s.at >= H.start && s.at <= H.end) out.push({ t: s.at - H.start, name: s.name, gainDb: s.gainDb });
  if (H?.sfx) out.push({ t: Math.max(0, H.sfx.at - H.start), name: H.sfx.name, gainDb: H.sfx.gainDb });
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Bước 6–9: phụ đề, tiếng, ghép, kiểm. reuse.layer / reuse.mix: dùng lại lớp chữ / bản trộn tiếng của lượt trước
 * (chỉnh tay chỉ đổi nhạc thì không render lại chữ, chỉ đổi chữ thì không trộn lại tiếng). qc=false: bỏ qc-check.
 */
async function finishRender({ dir, edl, edlFile, base, rb, draft, R, outName, reuse = {}, qc = true }) {
  const { log, timings, checks, warnings, step } = R;
  const layerFile = path.join(dir, LAYER.file);
  const mixFile = path.join(dir, 'audio', 'mix.wav');
  // dùng lại chỉ khi chữ ký khớp đúng EDL hiện tại (lượt trước hỏng giữa chừng thì file cũ không khớp → dựng lại)
  const lSig = layerSig(edl, draft); const mSig = mixSig(edl);

  let overlay = null;
  const hasLayer = () => (edl.graphics || []).length > 0 || (!draft && edl.captions.words.length > 0);
  if (reuse.layer !== false && sigOk(dir, 'layer', lSig) && (!hasLayer() || fs.existsSync(layerFile))) {
    overlay = hasLayer() ? layerFile : null; log('  phụ đề: dùng lại lớp chữ lượt trước (không đổi)');
  } else await step('phụ đề', async (pg) => {
    fs.rmSync(layerFile, { force: true, recursive: true });
    if (!hasLayer()) { pg(100, draft ? 'phụ đề nháp đã vẽ trong nền' : 'không có chữ'); saveSig(dir, 'layer', lSig); return; }
    let accent; let style = null;
    try { style = loadStyle(edl.style); accent = style.graphics?.accent; } catch { /* kiểu đã bị xoá: màu mặc định */ }
    const sc = writeCaptionScene(edl, path.join(dir, 'captions'), { captions: !draft, accent, style });
    checks.captions = { cards: sc.cards, graphics: sc.graphics, overlaps: 0, box: sc.box, safeZone: 'trong 120–960 px, đáy ≤ 80% khung', quote: sc.quote, hookText: sc.hookText, ticker: sc.ticker, layer: LAYER.name };
    overlay = await renderCaptionLayer(path.join(dir, 'captions'), layerFile, { log, onPct: (p) => pg(p, 'HyperFrames'), format: LAYER.hf });
    saveSig(dir, 'layer', lSig);
  });

  const duration = rb.seconds_out;
  let mix;
  if (reuse.mix !== false && sigOk(dir, 'mix', mSig) && fs.existsSync(mixFile)) { mix = { wav: mixFile }; log('  tiếng: dùng lại bản trộn lượt trước (không đổi)'); }
  else {
    mix = await step('tiếng', () => buildEditMix({
      base, duration, workDir: path.join(dir, 'audio'), lufs: edl.output.lufs, log,
      sfx: edl.audio?.sfxOff ? [] : outputSfx(edl), music: edl.music, voiceGainDb: edl.audio?.voiceGainDb || 0,
    }));
    saveSig(dir, 'mix', mSig);
  }

  const out = path.join(dir, outName);
  const enc = await pickEncoder();
  // hình bản ra = nền + lớp chữ: cả hai không đổi so với bản trước (chỉ chỉnh tiếng) → chép luồng hình của bản trước, không mã hoá lại
  const sigs = readJson(sigFile(dir), {});
  const vSig = sha([sigs.base || null, lSig, !!overlay]);
  const prevVideo = sigs.video === vSig && sigs.videoFile && sigs.videoFile !== outName && fs.existsSync(path.join(dir, sigs.videoFile)) ? path.join(dir, sigs.videoFile) : null;
  await step('ghép', async () => {
    const tmp = out.replace(/\.mp4$/, '.part.mp4');
    const mux = (kind) => {
      if (kind === 'reuse') {
        return run('ffmpeg', ['-hide_banner', '-y', '-i', prevVideo, '-i', mix.wav, '-map', '0:v:0', '-c:v', 'copy', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
          '-shortest', '-movflags', '+faststart', tmp], { timeoutMs: 60 * 60e3 });
      }
      const args = ['-hide_banner', '-y', '-i', base];
      if (overlay) args.push(...layerInput(LAYER, overlay));
      args.push('-i', mix.wav);
      const ai = overlay ? 2 : 1;
      if (overlay) args.push('-filter_complex', '[0:v][1:v]overlay=0:0:format=auto:eof_action=pass,format=yuv420p[v]', '-map', '[v]', ...videoArgs(kind, { quality: 18 }), '-pix_fmt', 'yuv420p', '-r', String(OUT.fps));
      else args.push('-map', '0:v:0', '-c:v', 'copy');
      args.push('-map', `${ai}:a:0`, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-shortest', '-movflags', '+faststart', tmp);
      return run('ffmpeg', args, { timeoutMs: 60 * 60e3 });
    };
    let kind = prevVideo ? 'reuse' : overlay ? enc.kind : 'copy';
    if (prevVideo) log(`  ghép: hình không đổi, chép luồng hình của ${path.basename(prevVideo)} (không mã hoá lại)`);
    let r = await mux(kind);
    if (r.code !== 0 && kind === 'reuse') { kind = overlay ? enc.kind : 'copy'; r = await mux(kind); }
    if (r.code !== 0 && kind === 'gpu') { log(`  ghép bằng NVENC lỗi (${r.out.trim().split(/\r?\n/).pop()}), làm lại bằng libx264`); kind = 'cpu'; r = await mux('cpu'); }
    if (r.code !== 0) throw new Error('ghép lỗi: ' + r.out.trim().split(/\r?\n/).slice(-3).join(' | '));
    (checks.encoders ||= {}).mux = kind === 'gpu' ? 'h264_nvenc' : kind === 'cpu' ? 'libx264' : kind === 'reuse' ? 'chép hình bản trước' : 'copy';
    fs.renameSync(tmp, out);
    saveSig(dir, 'video', vSig); saveSig(dir, 'videoFile', outName);
  });

  await step('kiểm', async () => {
    const pr = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration,size', '-of', 'json', out]);
    const j = JSON.parse(pr.out);
    const vs = j.streams.find((s) => s.codec_type === 'video'); const as = j.streams.find((s) => s.codec_type === 'audio');
    checks.file = { width: vs.width, height: vs.height, fps: vs.r_frame_rate, video: vs.codec_name, audio: as?.codec_name || null, duration: +Number(j.format.duration).toFixed(2), bytes: Number(j.format.size) || null };
    checks.file.ok = vs.width === OUT.width && vs.height === OUT.height && vs.r_frame_rate === '30/1' && !!as;
    const loud = await measureLoudness(out);
    checks.loudness = { lufs: +loud.lufs.toFixed(1), truePeak: +loud.truePeak.toFixed(1), ok: Math.abs(loud.lufs - OUT.lufs) <= 1 && loud.truePeak <= -1 };
    const n = 16; const d = checks.file.duration;
    const sel = Array.from({ length: n }, (_, k) => `eq(n\\,${Math.floor(((k + 0.5) / n) * d * OUT.fps)})`).join('+');
    await run('ffmpeg', ['-hide_banner', '-y', '-i', out, '-vf', `select='${sel}',scale=270:480,tile=4x4:padding=6:color=0x181818`, '-frames:v', '1', '-q:v', '3', path.join(dir, 'preview-final.jpg')]);
    if (qc) {
      const q = await runLumedit(['qc', out, '--out', path.join(dir, 'qc.json')]);
      if (q.ok) {
        checks.qc = { verdict: q.result.verdict, fails: q.result.findings.filter((f) => f.level === 'fail').map((f) => `${f.check}: ${f.what}`), warns: q.result.findings.filter((f) => f.level === 'warn').map((f) => `${f.check}: ${f.what}`) };
      } else warnings.push('qc-check lỗi: ' + q.error);
    }
    log(`  file ${checks.file.width}×${checks.file.height} ${checks.file.fps} ${checks.file.duration} s · ${checks.loudness.lufs} LUFS / ${checks.loudness.truePeak} dBTP · qc ${qc ? checks.qc?.verdict || '?' : 'bỏ qua (chỉnh tay)'}`);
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
      exclude: new Set(state.exclude || []),
    }));
    const newCuts = rev.cutsOut.flatMap((c) => outputCutToSource(timelineOf(curEdl), c.start, c.end, words));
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
      await makeProxy(ing.source.file, ing.info, ing.proxy.file, { log, encoder: ing.encoder || 'cpu' });
      log(`  dựng lại proxy từ nguồn: ${((Date.now() - t) / 1000).toFixed(1)} s`);
    }
    const edl = await buildEdl({ id, dir, ing, analysis, words, style, state: next, checks, warnings, log });
    const outName = `out-r${n}.mp4`;
    next.revisions = [...(state.revisions || []), { n, instruction, notes: rev.notes, at: new Date().toISOString(), previous: state.out || 'out.mp4', out: outName }];
    const repair = cutRepairer({ id, dir, ing, analysis, words, style, state: next, checks, warnings, log });
    const r = await renderEdl({ dir, edl, draft: state.draft, R, outName, repair });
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

// cho script kiểm thử: dựng lại EDL + render từ state.json đã có (không gọi LLM, không phân tích lại)
// ---- chữ ký từng lớp (render.sig.json): lớp nào chưa đổi so với EDL hiện tại thì chỉnh tay dùng lại được -------------
const sha = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex');
/** Nền: phần cắt, móc, zoom, khung, đồ hoạ (kính mờ + thu khung vẽ trong nền), trích dẫn, phụ đề nháp (vẽ PIL trong nền). */
export const baseSig = (edl, draft) => sha([edl.proxy.file, edl.keep, edl.hook, edl.zooms, edl.reframe, edl.graphics || [], edl.quote, draft ? edl.captions : null, !!draft]);
/** Lớp chữ: phụ đề + đồ hoạ + chữ móc + trích dẫn trên trục bản ra. */
export const layerSig = (edl, draft) => sha([LAYER.name, edl.style, edl.keep, edl.hook, edl.captions, edl.graphics || [], edl.hookText, edl.quote, !!draft]);
/** Tiếng: giọng gốc (theo phần cắt) + nhạc + sfx + giọng/sfx chỉnh tay + LUFS. */
export const mixSig = (edl) => sha([edl.keep, edl.hook, edl.audio, edl.music, edl.audio?.sfxOff ? [] : outputSfx(edl), edl.output.lufs]);
const sigFile = (dir) => path.join(dir, 'render.sig.json');
const sigOk = (dir, k, v) => readJson(sigFile(dir), {})[k] === v;
function saveSig(dir, k, v) { const all = readJson(sigFile(dir), {}); all[k] = v; fs.writeFileSync(sigFile(dir), JSON.stringify(all, null, 1)); }

/** Số giây của video nền (số khung / 30): độ dài bản trộn tiếng khi không render lại nền. */
async function baseSeconds(base) {
  const r = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', base]);
  const n = parseInt(r.out, 10);
  if (!Number.isFinite(n) || n <= 0) throw new Error('không đọc được video nền ' + path.basename(base));
  return +(n / OUT.fps).toFixed(3);
}

/**
 * Chỉnh tay (edit/manual.mjs): không LLM, không phân tích lại, chỉ dựng lại lớp cần thiết —
 * xoá zoom → render nền (không nghe lại); phụ đề/look/chữ nhấn/đồ hoạ → lớp chữ; nhạc/giọng/sfx → trộn tiếng; luôn ghép.
 * Ra out-r<n>.mp4 mới, EDL cũ → versions/edl-<n>.json. patch đã qua parseManual. opts: {log?, progress?, uploads?}.
 */
export async function manualEdit(id, patch, opts = {}) {
  const dir = editDir(id);
  const R = runner(dir, opts);
  const { log, checks, warnings } = R;
  const result = { ok: false, id, dir, revision: null, timings: R.timings, checks, warnings };
  let backup = null;
  try {
    const state = readJson(path.join(dir, 'state.json'));
    const ing = readJson(path.join(dir, 'ingest.json'));
    const curEdl = readJson(path.join(dir, 'edl.json'));
    if (!state || !ing || !curEdl) throw new Error('bản dựng này chưa xong lần đầu (thiếu state/ingest/edl)');
    let style = null;
    try { style = loadStyle(state.style); } catch { /* kiểu đã bị xoá: mặc định nhạc −22 dB */ }
    const ap = applyPatch(curEdl, state, patch, { dir, style, uploads: opts.uploads || {} });
    const n = (state.revisions?.length || 0) + 1;
    log(`chỉnh tay lần ${n}: ${ap.summary.join('; ')}`);
    for (const w of ap.warnings) { log('  ' + w); warnings.push(w); }
    const edl = ap.edl;
    const base = path.join(dir, 'base.mp4');
    // nền chỉ dựng lại khi phần vẽ trong nền đổi (zoom, đồ hoạ có kính mờ) hoặc thiếu/không khớp chữ ký
    const redoBase = !fs.existsSync(base) || !sigOk(dir, 'base', baseSig(edl, state.draft));
    if (ap.redo.base && !redoBase) log('  nền: không đổi, dùng lại');
    const v = validateEdl(edl, { sfxNames: SFX_NAMES, checkFiles: false });
    if (!v.ok) throw Object.assign(new Error('EDL sau chỉnh tay không hợp lệ: ' + v.errors.slice(0, 4).map((e) => `${e.code} ${e.path}: ${e.msg}`).join('; ')), { code: 400 });
    if (edl.music && !fs.existsSync(edl.music.file)) throw new Error('không thấy file nhạc ' + path.basename(edl.music.file));
    const vdir = path.join(dir, 'versions');
    fs.mkdirSync(vdir, { recursive: true });
    backup = path.join(vdir, `edl-${n}.json`);
    fs.copyFileSync(path.join(dir, 'edl.json'), backup);
    const edlFile = path.join(dir, 'edl.json');
    fs.writeFileSync(edlFile, JSON.stringify(edl, null, 1));
    let rb;
    if (redoBase) {
      if (!fs.existsSync(ing.proxy.file)) {
        if (!fs.existsSync(ing.source.file)) throw new Error('không còn file nguồn ' + ing.source.file);
        const t = Date.now();
        await makeProxy(ing.source.file, ing.info, ing.proxy.file, { log, encoder: ing.encoder || 'cpu' });
        R.timings['dựng lại proxy'] = +((Date.now() - t) / 1000).toFixed(1); // proxy bị dọn sau lượt trước (jobs.cleanupEdit)
        log(`  dựng lại proxy từ nguồn: ${R.timings['dựng lại proxy']} s`);
      }
      rb = await renderBase({ edlFile, base, draft: state.draft, R, check: false });
    } else rb = { seconds_out: readJson(sigFile(dir), {}).baseSeconds || await baseSeconds(base) };
    // lớp chữ / bản trộn dùng lại khi chữ ký khớp EDL mới (nền đổi vì zoom thì tiếng gốc vẫn y hệt → trộn cũ dùng được)
    const reuse = {};
    const outName = `out-r${n}.mp4`;
    const r = await finishRender({ dir, edl, edlFile, base, rb, draft: state.draft, R, outName, reuse, qc: false });
    const next = {
      ...state, manual: ap.manual, music: ap.music, out: outName,
      revisions: [...(state.revisions || []), { n, manual: true, instruction: ap.summary.join('; '), notes: ap.warnings.join('; '), at: new Date().toISOString(), previous: state.out || 'out.mp4', out: outName, seconds: R.timings.total }],
    };
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(next, null, 1));
    Object.assign(result, r, { ok: true, revision: next.revisions[next.revisions.length - 1] });
  } catch (e) {
    result.error = e.message;
    log('LỖI: ' + e.message);
    if (backup && fs.existsSync(backup)) fs.copyFileSync(backup, path.join(dir, 'edl.json'));
  }
  const prevResult = readJson(path.join(dir, 'result.json'), {});
  // giữ checks/timings của lần dựng đầy đủ (qc, lẹm chữ…), cập nhật phần file/tiếng/thời gian của bản mới
  const merged = result.ok ? { ...prevResult, out: result.out, edl: result.edl, checks: { ...prevResult.checks, ...checks }, lastManual: { timings: R.timings, warnings } } : prevResult;
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ...merged, lastRevise: { ok: result.ok, manual: true, error: result.error || null, at: new Date().toISOString() } }, null, 2));
  return result;
}

export const _internal = { buildEdl, renderEdl, runner };
