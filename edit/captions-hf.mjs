// Phụ đề bản chính: một cảnh HyperFrames nền trong suốt (chỉ có chữ), render ra WebM VP9 có alpha,
// rồi ffmpeg chồng lên video nền. Font tiếng Việt lấy từ engine/fonts (fonts.css của LumReels).
// Mốc chữ đổi từ giây nguồn sang giây bản ra theo keep[] của EDL — cùng luật chia thẻ với phụ đề nháp (lumedit.py).
import fs from 'node:fs';
import path from 'node:path';
import { syncLib, runHF } from '../engine/lib.mjs';
import { toOutputNearest, outputDuration, SAFE, OUT } from './edl.mjs';
import { graphicsScene, GFX_RUNTIME } from './graphics.mjs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Cùng luật với caption_cards trong edit/py/lumedit.py. */
export function captionCards(edl) {
  const cap = edl.captions; const keep = edl.keep;
  const groups = []; let cur = [];
  cap.words.forEach((w, n) => {
    cur.push(w);
    const nx = cap.words[n + 1];
    const ends = /[.?!,:;…]$/.test(w.w.trim());
    const gap = nx ? nx.start - w.end : 99;
    if (cur.length >= cap.maxWords || ends || gap > 0.45 || !nx) { groups.push(cur); cur = []; }
  });
  const cards = groups.map((g) => ({ words: g, start: toOutputNearest(keep, g[0].start), end: toOutputNearest(keep, g[g.length - 1].end) }));
  cards.sort((a, b) => a.start - b.start);
  return finishCards(cards, keep);
}

export const MIN_CARD = 0.25;   // một nhóm chữ hiện ít nhất chừng này (nếu chưa tới nhóm sau)
export const MERGE_BELOW = 0.1; // nhóm bị ép ngắn hơn chừng này (chữ nói rất nhanh) thì gộp vào nhóm sau

/**
 * Luật thời gian của nhóm phụ đề (giống caption_cards trong lumedit.py):
 * nối khe < 0,4 s; kéo dài tối thiểu MIN_CARD; KHÔNG BAO GIỜ chồng lên nhóm sau (cắt end về start của nhóm sau);
 * nhóm còn < MERGE_BELOW thì gộp chữ vào nhóm sau. Lỗi cũ: kéo dài tối thiểu 0,25 s chạy SAU bước nối khe nên
 * "TRÀ" (0,22 s) đè lên "SỮA" — 2 nhóm cùng hiện ở cùng chỗ.
 */
export function finishCards(cards, keep) {
  for (let k = 0; k + 1 < cards.length; k++) {
    const gap = cards[k + 1].start - cards[k].end;
    if (gap >= 0 && gap < 0.4) cards[k].end = cards[k + 1].start;
  }
  for (const c of cards) c.end = Math.max(c.end, c.start + MIN_CARD);
  for (let k = 0; k + 1 < cards.length; k++) cards[k].end = Math.min(cards[k].end, cards[k + 1].start);
  const out = [];
  for (let k = 0; k < cards.length; k++) {
    const c = cards[k]; const nx = cards[k + 1];
    if (nx && c.end - c.start < MERGE_BELOW) { nx.words = c.words.concat(nx.words); nx.start = c.start; continue; }
    out.push(c);
  }
  for (const c of out) c.wordOut = c.words.map((w) => Math.max(c.start, toOutputNearest(keep, w.start)));
  const bad = cardOverlaps(out);
  if (bad.length) throw new Error('phụ đề chồng nhau: ' + bad.join('; '));
  return out;
}

/** Luật kiểm: không bao giờ 2 nhóm phụ đề hiện cùng lúc (mọi nhóm cùng 1 vị trí). Trả danh sách lỗi. */
export function cardOverlaps(cards) {
  const errs = [];
  for (let k = 0; k + 1 < cards.length; k++) {
    if (cards[k].end > cards[k + 1].start + 1e-6) errs.push(`"${cards[k].words.map((w) => w.w).join(' ')}" (${cards[k].start.toFixed(2)}–${cards[k].end.toFixed(2)} s) đè "${cards[k + 1].words.map((w) => w.w).join(' ')}" (từ ${cards[k + 1].start.toFixed(2)} s)`);
    if (cards[k].end <= cards[k].start) errs.push(`nhóm ${k} dài 0 s`);
  }
  return errs;
}

const LOOKS = {
  'sach-gon': { font: "'Be Vietnam Pro'", weight: 800, size: 76, upper: false, color: '#FFFFFF', hi: '#FCE802', karaoke: false, cy: 0.70, enter: 'fade' },
  'thong-tin-do-hoa': { font: "'Be Vietnam Pro'", weight: 800, size: 68, upper: false, color: '#FFFFFF', hi: '#FCE802', karaoke: false, cy: 0.745, enter: 'pop-soft' },
  'phu-de-nay-mau': { font: "'Anton'", weight: 400, size: 150, upper: true, color: '#FFFFFF', hi: '#FCE802', karaoke: true, cy: 0.58, enter: 'pop' },
};

/** Mép trên (px) của dòng phụ đề kiểu này — đồ hoạ đặt phía trên mép này. */
export function captionTop(captionStyle) {
  const look = LOOKS[captionStyle] || LOOKS['sach-gon'];
  return Math.round(look.cy * OUT.height - 0.6 * look.size * 1.18) - 8;
}

/**
 * Ghi cảnh vào sceneDir. Trả {duration, cards, graphics, box}.
 * opts.captions=false: chỉ lớp đồ hoạ (bản nháp: phụ đề đã vẽ PIL trong nền). opts.accent: màu nhấn của đồ hoạ.
 */
export function writeCaptionScene(edl, sceneDir, { captions = true, accent } = {}) {
  const look = LOOKS[edl.captions.style] || LOOKS['sach-gon'];
  const cards = captions && edl.captions.words.length ? captionCards(edl) : [];
  const gfx = (edl.graphics || []).length ? graphicsScene(edl, { accent: accent || look.hi }) : null;
  const dur = Math.max(1 / OUT.fps, Math.round(outputDuration(edl.keep) * OUT.fps) / OUT.fps);
  const hi = new Set(edl.captions.highlights);
  const x0 = Math.round(SAFE.x0 * OUT.width); const w = Math.round((SAFE.x1 - SAFE.x0) * OUT.width);
  const cy = Math.round(look.cy * OUT.height); const yMax = Math.round(SAFE.y1 * OUT.height);
  const html = cards.map((c, ci) => {
    // dấu , . ; : cuối chữ không hiện trên phụ đề (giữ ? ! …)
    const text = c.words.map((wd) => { const t = wd.w.replace(/[,.;:]+$/u, '') || wd.w; return look.upper ? t.toUpperCase() : t; });
    // cỡ chữ: thẻ 1 chữ dài thì thu nhỏ để vừa vùng an toàn (Anton ~0,48 em mỗi ký tự hoa)
    const longest = Math.max(...text.map((t) => t.length));
    const size = c.words.length === 1 ? Math.min(look.size, Math.floor(w / (longest * 0.5 + 0.5))) : look.size;
    const spans = c.words.map((wd, k) => `<span class="w${hi.has(wd.i) ? ' hi' : ''}" id="c${ci}w${k}">${esc(text[k])}</span>`).join(' ');
    return `<div class="card" id="c${ci}" style="font-size:${size}px">${spans}</div>`;
  }).join('\n  ');
  const timeline = cards.map((c, ci) => {
    const lines = [`tl.set('#c${ci}', {autoAlpha: 1}, ${c.start.toFixed(3)});`];
    if (look.enter === 'pop') lines.push(`tl.fromTo('#c${ci}', {scale: 0.55}, {scale: 1, duration: 0.18, ease: 'back.out(3)'}, ${c.start.toFixed(3)});`);
    else if (look.enter === 'pop-soft') lines.push(`tl.fromTo('#c${ci}', {scale: 0.86, opacity: 0}, {scale: 1, opacity: 1, duration: 0.14, ease: 'back.out(2.2)'}, ${c.start.toFixed(3)});`);
    else lines.push(`tl.fromTo('#c${ci}', {y: 18, opacity: 0}, {y: 0, opacity: 1, duration: 0.12, ease: 'power2.out'}, ${c.start.toFixed(3)});`);
    if (look.karaoke && c.words.length > 1) {
      c.words.forEach((wd, k) => {
        const t0 = c.wordOut[k]; const t1 = k + 1 < c.words.length ? c.wordOut[k + 1] : c.end;
        lines.push(`tl.set('#c${ci}w${k}', {color: '${look.hi}'}, ${t0.toFixed(3)}); tl.set('#c${ci}w${k}', {color: '${hi.has(wd.i) ? look.hi : look.color}'}, ${t1.toFixed(3)});`);
      });
    }
    lines.push(`tl.set('#c${ci}', {autoAlpha: 0}, ${c.end.toFixed(3)});`);
    return lines.join(' ');
  }).join('\n  ');
  const doc = `<!doctype html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${OUT.width}, height=${OUT.height}" />
<link rel="stylesheet" href="./lib/fonts/fonts.css" />
<script src="./lib/vendor/gsap.min.js"></script>
<style>
  html, body { margin:0; width:${OUT.width}px; height:${OUT.height}px; overflow:hidden; background:transparent; }
  #root { position:relative; width:${OUT.width}px; height:${OUT.height}px; overflow:hidden; background:transparent; }
  .card { position:absolute; left:${x0}px; width:${w}px; top:${cy}px; transform-origin:50% 50%;
          margin-top:-0.6em; text-align:center; line-height:1.18; visibility:hidden; opacity:0;
          font-family:${look.font}, sans-serif; font-weight:${look.weight}; color:${look.color};
          -webkit-text-stroke: ${look.upper ? 10 : 8}px #000; paint-order: stroke fill;
          text-shadow: 0 6px 18px rgba(0,0,0,.55); max-height:${yMax - cy}px; }
  .card .w { display:inline-block; }
  .card .hi { color:${look.hi}; }${gfx ? gfx.css : ''}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${dur.toFixed(3)}" data-fps="${OUT.fps}" data-width="${OUT.width}" data-height="${OUT.height}">
  ${gfx ? gfx.html : ''}
  ${html}
</div>
${gfx ? `<script src="./lib/runtime/scene.js"></script>
<script>
  const tl = gsap.timeline({ paused: true });
  tl.set({}, {}, ${dur.toFixed(3)});
  ${timeline}
  const G = ${JSON.stringify(gfx.data)};
  ${GFX_RUNTIME}
  VideoScene.define({ duration: ${dur.toFixed(3)}, fps: ${OUT.fps}, width: ${OUT.width}, height: ${OUT.height},
    render(t) { tl.seek(t, false); gfxRender(t, G); } });
</script>` : `<script>
  const tl = gsap.timeline({ paused: true });
  tl.set({}, {}, ${dur.toFixed(3)});
  ${timeline}
  window.__timelines = window.__timelines || {};
  window.__timelines.main = tl;
</script>`}
</body>
</html>
`;
  fs.mkdirSync(sceneDir, { recursive: true });
  fs.writeFileSync(path.join(sceneDir, 'index.html'), doc);
  syncLib(sceneDir);
  return { duration: dur, cards: cards.length, graphics: (edl.graphics || []).length, box: { x0, x1: x0 + w, cy, yMax } };
}

/** Render lớp chữ trong suốt → WebM VP9 alpha. */
export async function renderCaptionLayer(sceneDir, outWebm, { log = console.log, onPct } = {}) {
  let last = -1;
  const r = await runHF(['render', sceneDir, '-o', outWebm, '--format', 'webm', '-f', String(OUT.fps), '-q', 'looks', '--quiet'], {
    onLine: (l) => {
      const m = /^@hf-progress (.*)$/.exec(l);
      if (m) { try { const p = JSON.parse(m[1]); onPct?.(p.pct); const b = Math.floor(p.pct / 20) * 20; if (b !== last) { last = b; log(`phụ đề HyperFrames ${p.pct}% ${p.code}`); } } catch { /* bỏ qua */ } }
    },
  });
  if (r.code !== 0 || !fs.existsSync(outWebm)) throw new Error('HyperFrames render phụ đề lỗi: ' + r.out.trim().split(/\r?\n/).slice(-5).join(' | '));
  return outWebm;
}
