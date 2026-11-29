// Player giữa Studio: video nền KHÔNG chữ (base.mp4) + lớp HTML vẽ phụ đề theo look đang chọn, thẻ đồ hoạ gần đúng,
// zoom xem trước bằng CSS transform, nhạc phát song song (<audio>, âm lượng theo dB, tự hạ khi có lời).
// Không có base (bản cũ / chưa dựng lại nền) hoặc bấm "Bản xuất" → phát thẳng MP4 đã xuất, không vẽ đè.
import { el, tx, icon, iconBtn, fmtT, tokens, clamp, t } from './util.js';

const FPS = 30;
const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
/** Như lumedit Zooms.scale_at: punch (vào 0,08 s, giữ, ra 0,12 s) / push (đẩy chậm, lùi 0,3 s cuối). */
export function zoomScale(zs, tt) {
  for (const z of zs) {
    if (tt < z.at || tt >= z.at + z.dur) continue;
    const u = tt - z.at; let k;
    if (z.kind === 'punch') { k = u < 0.08 ? ease(u / 0.08) : 1; if (u > z.dur - 0.12) k = Math.min(k, ease((z.dur - u) / 0.12)); }
    else { const back = Math.min(0.3, z.dur * 0.2); k = u < z.dur - back ? ease(u / (z.dur - back)) : ease((z.dur - u) / back); }
    return 1 + (z.scale - 1) * k;
  }
  return 1;
}

export class Player {
  constructor(ctx) {
    this.ctx = ctx; // {store, onTime(t), onPlay(bool), getSel()}
    this.root = el('section', 'st-stage');
    this.box = el('div', 'st-vid');
    this.video = el('video', null, null, { playsinline: true, preload: 'auto' });
    this.video.playsInline = true;
    this.zoomWrap = el('div', 'st-zw'); this.zoomWrap.append(this.video);
    this.gfxLayer = el('div', 'st-gfx', null, { 'aria-hidden': 'true' });
    this.capLayer = el('div', 'st-cap', null, { 'aria-hidden': 'true' });
    this.capText = el('div', 'st-capt'); this.capLayer.append(this.capText);
    this.capSel = el('div', 'st-capsel'); this.capSel.hidden = true;
    this.badge = el('div', 'st-vbadge'); this.badge.hidden = true;
    this.box.append(this.zoomWrap, this.gfxLayer, this.capLayer, this.capSel, this.badge);
    this.audio = el('audio', null, null, { preload: 'auto' });
    // điều khiển
    const ctrl = el('div', 'st-ctrl');
    this.tm = el('span', 'st-time mono');
    this.tmNow = el('b', null, '0:00.0'); this.tmDur = el('span', null, '0:00.0');
    this.tm.append(this.tmNow, ' / ', this.tmDur);
    this.bPrev = iconBtn('prev', 'st.prevFrame', 'st-tbtn');
    this.bPlay = el('button', 'st-play', null, { type: 'button' });
    this.bNext = iconBtn('next', 'st.nextFrame', 'st-tbtn');
    this.bRatio = el('span', 'st-pill mono', '9:16');
    this.bOut = tx('button', 'st-pill st-outsw', 'st.viewOut', { type: 'button', 'aria-pressed': 'false' });
    ctrl.append(this.tm, this.bPrev, this.bPlay, this.bNext, this.bRatio, this.bOut);
    this.root.append(this.box, ctrl, this.audio);
    this.paintPlay();
    this.mode = 'edit'; // 'edit' (nền + vẽ đè) | 'out' (MP4 đã xuất)
    this.src = { base: null, out: null };
    this.lastCap = null; this.lastGfx = ''; this.raf = 0; this.musicDur = 0;
    this.bPlay.addEventListener('click', () => this.toggle());
    this.bPrev.addEventListener('click', () => this.step(-1 / FPS));
    this.bNext.addEventListener('click', () => this.step(1 / FPS));
    this.bOut.addEventListener('click', () => this.setMode(this.mode === 'out' ? 'edit' : 'out'));
    this.box.addEventListener('click', () => this.toggle());
    const v = this.video;
    v.addEventListener('play', () => { this.paintPlay(); this.syncAudio(true); this.loop(); this.ctx.onPlay?.(true); });
    v.addEventListener('pause', () => { this.paintPlay(); this.audio.pause(); this.ctx.onPlay?.(false); this.tick(); });
    v.addEventListener('seeked', () => { this.syncAudio(true); this.tick(); });
    v.addEventListener('loadedmetadata', () => { this.tick(); this.fit(); });
    v.addEventListener('ended', () => this.paintPlay());
    this.audio.addEventListener('loadedmetadata', () => { this.musicDur = this.audio.duration || 0; this.syncAudio(true); });
    this.ro = new ResizeObserver(() => this.fit());
    this.ro.observe(this.root);
  }
  get time() { return this.video.currentTime || 0; }
  get duration() { return this.ctx.store.view?.duration || this.video.duration || 0; }
  paintPlay() {
    const playing = !this.video.paused && !this.video.ended;
    this.bPlay.replaceChildren(icon(playing ? 'pause' : 'play'));
    this.bPlay.setAttribute('aria-label', t(playing ? 'st.pause' : 'st.play'));
    this.bPlay.title = `${t(playing ? 'st.pause' : 'st.play')} (Space)`;
  }
  /** Nạp nguồn: base (không chữ) nếu có, out (MP4 đã xuất). */
  setSources({ base, out, music }) {
    this.src = { base, out };
    this.bOut.hidden = !base || !out;
    this.setMode(base && this.mode !== 'out' ? 'edit' : 'out', true);
    this.setMusic(music);
  }
  setMode(m, force) {
    if (m === 'edit' && !this.src.base) m = 'out';
    if (m === this.mode && !force) return;
    const at = this.time; const was = !this.video.paused;
    this.mode = m;
    const url = m === 'edit' ? this.src.base : this.src.out;
    this.bOut.setAttribute('aria-pressed', String(m === 'out'));
    this.box.classList.toggle('raw', m === 'out');
    if (url && this.video.getAttribute('src') !== url) {
      this.video.src = url;
      this.video.addEventListener('loadedmetadata', () => { this.video.currentTime = Math.min(at, this.video.duration || at); if (was) this.video.play().catch(() => {}); }, { once: true });
    }
    this.badge.hidden = m === 'edit' || !this.src.base;
    this.badge.textContent = t('st.viewingOut'); this.badge.dataset.i18n = 'st.viewingOut';
    this.lastCap = null; this.lastGfx = ''; this.tick();
  }
  setMusic(url) {
    if (!url) { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); this.musicUrl = null; return; }
    if (url === this.musicUrl) return;
    this.musicUrl = url; this.audio.src = url; this.audio.load();
  }
  /** Nhả file (Windows giữ khoá file đang phát): trước khi server ghi đè base.mp4. */
  release() {
    this.video.pause(); this.video.removeAttribute('src'); this.video.load();
    this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); this.musicUrl = null;
    this.src = { base: null, out: null };
  }
  toggle() { if (!this.video.getAttribute('src')) return; if (this.video.paused || this.video.ended) this.video.play().catch(() => {}); else this.video.pause(); }
  pause() { this.video.pause(); }
  seek(tt) {
    const d = this.duration;
    const x = clamp(tt, 0, Math.max(0, d - 1 / FPS / 2));
    if (Number.isFinite(x)) this.video.currentTime = x;
    this.tick(x);
  }
  step(dt) { this.pause(); this.seek(Math.round((this.time + dt) * FPS) / FPS); }

  // ---- nhạc song song: âm lượng theo dB (gần đúng), tự hạ khi có lời ----
  musicVolume(tt) {
    const m = this.ctx.store.doc?.music; if (!m || m.source === 'none' || this.mode !== 'edit') return 0;
    let db = m.gainDb + 12; // nền tiếng gốc ~ −12 dBFS
    if (m.duck && this.ctx.store.lineAt(tt) >= 0) db -= this.ctx.store.view?.music?.duckDb || 10;
    const d = this.duration; if (m.fadeOut > 0 && tt > d - m.fadeOut) db += 20 * Math.log10(Math.max(0.001, (d - tt) / m.fadeOut));
    return clamp(10 ** (db / 20), 0, 1);
  }
  syncAudio(hard) {
    const a = this.audio; const m = this.ctx.store.doc?.music;
    if (!this.musicUrl || !m || m.source === 'none' || this.mode !== 'edit') { a.pause(); return; }
    const md = this.musicDur || a.duration || 0; if (!md) return;
    const want = (m.start + this.time) % md;
    if (hard || Math.abs(a.currentTime - want) > 0.25) a.currentTime = want;
    a.volume = this.musicVolume(this.time);
    const vg = this.ctx.store.doc?.voice?.gainDb || 0;
    this.video.volume = clamp(10 ** (Math.min(0, vg) / 20), 0, 1);
    if (!this.video.paused && a.paused) a.play().catch(() => {});
  }
  loop() {
    cancelAnimationFrame(this.raf);
    const f = () => { this.tick(); if (!this.video.paused && !this.video.ended) { this.syncAudio(false); this.raf = requestAnimationFrame(f); } };
    this.raf = requestAnimationFrame(f);
  }
  /** Vẽ mỗi khung: giờ, lớp chữ (chỉ khi đổi dòng), zoom CSS, đồ hoạ. */
  tick(at) {
    const tt = at ?? this.time;
    this.tmNow.textContent = fmtT(tt); this.tmDur.textContent = fmtT(this.duration);
    this.ctx.onTime?.(tt);
    const edit = this.mode === 'edit';
    const doc = this.ctx.store.doc;
    // zoom: nền đã có zoom của bản gốc → chỉ zoom mới/đổi mới phóng thêm bằng CSS
    let s = 1;
    if (edit && doc) {
      const orig = this.ctx.store.orig?.zooms || [];
      const fresh = doc.zooms.filter((z) => !orig.some((o) => o.n === z.n && Math.abs(o.at - z.at) < 0.005 && o.dur === z.dur && o.scale === z.scale && o.kind === z.kind));
      s = zoomScale(fresh, tt);
    }
    this.zoomWrap.style.transform = s > 1.0005 ? `scale(${s.toFixed(4)})` : '';
    this.paintCap(edit && doc ? doc.lines.findIndex((l) => tt >= l.start && tt < l.end) : -1);
    this.paintGfx(edit && doc ? doc.gfx.filter((g) => tt >= g.at && tt < g.until) : []);
    this.paintSel();
  }
  /** Khung chữ theo look: cỡ chữ (px trên 1080) × tỉ lệ khung đang hiện. */
  fit() {
    const w = this.box.clientWidth || 1;
    this.k = w / 1080;
    this.box.style.setProperty('--k', String(this.k));
    this.lastCap = null; this.lastGfx = '';
    this.tick();
  }
  lookCss() {
    const s = this.ctx.store; const id = s.doc?.look;
    return s.view?.captions.looks.find((l) => l.id === id)?.css || null;
  }
  paintCap(idx) {
    const s = this.ctx.store; const L = s.doc?.lines || [];
    const line = L[idx];
    const look = this.lookCss();
    const key = line ? `${line.u}|${line.text}|${s.doc.look}|${s.doc.hi}|${this.k}` : '';
    if (key === this.lastCap) return;
    this.lastCap = key;
    const box = this.capText;
    if (!line || !look) { box.replaceChildren(); box.hidden = true; return; }
    box.hidden = false;
    const k = this.k || 0.25;
    box.style.fontFamily = `${look.font}, 'Be Vietnam Pro', sans-serif`;
    box.style.fontWeight = String(look.weight);
    box.style.fontSize = `${Math.round(look.size * k * 10) / 10}px`;
    box.style.color = look.color;
    box.style.textTransform = look.upper ? 'uppercase' : 'none';
    box.style.top = `${look.cy * 100}%`;
    const sw = (look.stroke ?? 8) * k;
    box.style.webkitTextStroke = look.box ? '0' : `${sw.toFixed(2)}px rgba(0,0,0,.9)`;
    box.style.textShadow = look.shadow || `0 ${(4 * k).toFixed(1)}px ${(14 * k).toFixed(1)}px rgba(0,0,0,.55)`;
    box.classList.toggle('boxed', !!look.box);
    box.style.background = look.box ? look.box.bg : '';
    const kids = [];
    if (look.box?.tag) { const tg = el('span', 'tag', look.box.tag); tg.style.background = look.box.tagBg || '#E8202A'; kids.push(tg); }
    const ws = tokens(line.text);
    ws.forEach((w, i) => {
      if (i) kids.push(' ');
      const sp = el('span', null, w.w);
      if (w.hi && s.doc.hi) sp.style.color = look.hi;
      kids.push(sp);
    });
    box.replaceChildren(...kids);
  }
  /** Khung chọn quanh dòng chữ đang chọn (như mẫu) — chỉ khi dòng đó đang hiện. */
  paintSel() {
    const sel = this.ctx.getSel?.();
    const show = this.mode === 'edit' && sel?.kind === 'cap' && !this.capText.hidden && (this.lastCap || '').startsWith(sel.u + '|');
    this.capSel.hidden = !show;
    if (!show) return;
    const b = this.box.getBoundingClientRect(); const r = this.capText.getBoundingClientRect();
    this.capSel.style.transform = `translate(${(r.left - b.left - 6).toFixed(1)}px, ${(r.top - b.top - 4).toFixed(1)}px)`;
    this.capSel.style.width = `${(r.width + 12).toFixed(1)}px`; this.capSel.style.height = `${(r.height + 8).toFixed(1)}px`;
  }
  /** Thẻ đồ hoạ gần đúng (bản ra mới vẽ bằng HyperFrames): khung tối, tiêu đề, các dòng. */
  paintGfx(list) {
    const key = list.map((g) => `${g.id}|${JSON.stringify(g.data)}|${JSON.stringify(g.box)}`).join('#') + '|' + this.k;
    if (key === this.lastGfx) return;
    this.lastGfx = key;
    const k = this.k || 0.25;
    this.gfxLayer.replaceChildren(...list.map((g) => {
      const b = g.box || { x: 120, y: 200, w: 840, h: 300, scale: 1 };
      const c = el('div', 'st-gcard st-g-' + g.type);
      c.style.transform = `translate(${(b.x * k).toFixed(1)}px, ${(b.y * k).toFixed(1)}px)`;
      c.style.width = `${(b.w * k).toFixed(1)}px`; c.style.minHeight = `${(b.h * k * 0.6).toFixed(1)}px`;
      c.style.fontSize = `${(30 * b.scale * k).toFixed(2)}px`;
      const d = g.data || {};
      if (d.title || d.kicker) {
        const h = el('div', 'h'); if (d.kicker) h.append(el('span', 'kick', d.kicker + ' '));
        h.append(d.title || ''); if (d.unit) h.append(el('span', 'u', ' · ' + d.unit)); c.append(h);
      }
      const big = (txt) => c.append(el('div', 'big', txt));
      if (g.type === 'sticker') big(d.text || '');
      if (g.type === 'counter' || g.type === 'price_tag') { if (d.label) c.append(el('div', 'lbl', d.label)); big(`${d.prefix || ''}${d.value ?? ''}${d.suffix ? ' ' + d.suffix : ''}`); }
      for (const r of d.rows || []) { const row = el('div', 'row'); row.append(el('span', null, r.label ?? ''), el('b', null, r.value ?? (r.a != null ? `${r.a} · ${r.b}` : ''))); c.append(row); }
      for (const r of d.items || []) { const row = el('div', 'row'); row.append(el('span', null, (r.ok === false ? '✕ ' : r.ok ? '✓ ' : '') + (r.text ?? r.label ?? '')), el('b', null, r.value != null ? String(r.value) : '')); c.append(row); }
      for (const r of d.points || []) { const row = el('div', 'row'); row.append(el('span', null, r.label ?? ''), el('b', null, String(r.value ?? ''))); c.append(row); }
      return c;
    }));
  }
  destroy() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.release(); }
}
