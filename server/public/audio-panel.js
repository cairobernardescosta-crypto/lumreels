// Khối "Âm thanh": (1) trong form dựng — chọn nhạc nền, giọng đọc, tiếng động (có nút nghe thử);
// (2) trong mỗi video đã dựng — đổi nhạc/giọng/tiếng động rồi trộn bản tiếng mới (không dựng lại hình), xem/tải các bản.
// Tự chứa: tự nạp CSS, tự gắn vào #audioPanel và các thẻ .job trong #jobs. app.js chỉ đọc window.LumAudio.value().
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = '/audio-panel.css';
  document.head.appendChild(css);

  let opts = null;
  const optsP = fetch('/api/audio/options').then((r) => r.json()).then((o) => (opts = o)).catch(() => null);

  // ---------- nghe thử (1 trình phát chung) ----------
  const player = new Audio();
  let playingBtn = null;
  const ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>';
  const ICON_STOP = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
  function setBtn(btn, state) {
    if (!btn) return;
    btn.dataset.state = state;
    btn.innerHTML = state === 'play' ? ICON_STOP : state === 'load' ? '<span class="ap-spin" aria-hidden="true"></span>' : ICON_PLAY;
    btn.setAttribute('aria-label', state === 'play' ? 'Dừng nghe thử' : state === 'load' ? 'Đang tạo bản nghe thử' : btn.dataset.label);
  }
  player.addEventListener('ended', () => { setBtn(playingBtn, 'idle'); playingBtn = null; });
  async function preview(btn, url, note) {
    if (playingBtn === btn) { player.pause(); setBtn(btn, 'idle'); playingBtn = null; return; }
    if (playingBtn) { player.pause(); setBtn(playingBtn, 'idle'); }
    playingBtn = btn; setBtn(btn, 'load');
    if (note) note.textContent = url.includes('voice=') ? 'Đang tạo giọng mẫu… (lần đầu nạp mô hình có thể mất vài phút)' : '';
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'không tạo được bản nghe thử');
      const blob = await r.blob();
      if (playingBtn !== btn) return;
      player.src = URL.createObjectURL(blob);
      await player.play();
      setBtn(btn, 'play');
      if (note) note.textContent = '';
    } catch (e) {
      setBtn(btn, 'idle'); playingBtn = null;
      if (note) note.textContent = 'Nghe thử lỗi: ' + e.message;
    }
  }

  // ---------- 3 điều khiển dùng chung ----------
  let uid = 0;
  function controlsHtml(cur = {}, { keepLabel = false } = {}) {
    const id = 'ap' + (++uid);
    const keep = keepLabel ? '<option value="">Giữ như hiện tại</option>' : '';
    const music = (opts?.music || [{ id: 'auto', name: 'Tự chọn theo mẫu' }]).map((m) =>
      `<option value="${esc(m.id)}" ${cur.music === m.id ? 'selected' : ''}>${esc(m.id === 'auto' || m.id === 'none' ? m.name : m.id + ' — ' + (m.desc || ''))}</option>`).join('');
    // giọng nhóm theo ngôn ngữ (<optgroup> Tiếng Việt / English); auto/none đứng đầu, không nhóm.
    // Giọng Anh đã có vùng + giới trong tên ("Heart (US, nữ)") nên chỉ thêm kiểu giọng.
    const vOpt = (v) => `<option value="${esc(v.id)}" ${cur.voice === v.id ? 'selected' : ''}>${esc(!v.engine ? v.name
      : v.lang === 'en' ? `${v.name} · ${v.style}` : `${v.name} · ${v.gender}, ${v.region} · ${v.style}`)}</option>`;
    const allV = opts?.voices || [{ id: 'auto', name: 'Theo mẫu' }];
    const langs = opts?.langs || [{ id: 'vi', name: 'Tiếng Việt' }, { id: 'en', name: 'English' }];
    const voices = allV.filter((v) => !v.engine).map(vOpt).join('') + langs.map((l) => {
      const vs = allV.filter((v) => v.engine && (v.lang || 'vi') === l.id);
      return vs.length ? `<optgroup label="${esc(l.name)}">${vs.map(vOpt).join('')}</optgroup>` : '';
    }).join('');
    return `
      <label class="field" for="${id}m">Nhạc nền</label>
      <div class="ap-row"><select id="${id}m" data-ap="music">${keep}${music}</select>
        <button type="button" class="ap-play" data-prev="music" data-label="Nghe thử nhạc nền" aria-label="Nghe thử nhạc nền">${ICON_PLAY}</button></div>
      <label class="field" for="${id}v">Giọng đọc</label>
      <div class="ap-row"><select id="${id}v" data-ap="voice">${keep}${voices}</select>
        <button type="button" class="ap-play" data-prev="voice" data-label="Nghe thử giọng đọc" aria-label="Nghe thử giọng đọc">${ICON_PLAY}</button></div>
      <label class="ap-switch"><input type="checkbox" data-ap="sfx" ${cur.sfx === false ? '' : 'checked'} /><span class="ap-knob" aria-hidden="true"></span> Tiếng động gắn theo chuyển động</label>
      ${(opts?.hints || (opts?.hint ? [opts.hint] : [])).map((h) => `<div class="hint ap-hint">${esc(h)}</div>`).join('')}
      <div class="hint ap-note" aria-live="polite"></div>`;
  }
  function readControls(box) {
    const m = $('[data-ap="music"]', box).value, v = $('[data-ap="voice"]', box).value;
    return { music: m || undefined, voice: v || undefined, sfx: $('[data-ap="sfx"]', box).checked };
  }
  function wirePreview(box) {
    box.addEventListener('click', (e) => {
      const b = e.target.closest('.ap-play'); if (!b) return;
      const note = $('.ap-note', box);
      if (b.dataset.prev === 'music') {
        const s = $('[data-ap="music"]', box).value;
        if (!s || s === 'auto' || s === 'none') { note.textContent = 'Chọn 1 kiểu nhạc cụ thể để nghe thử.'; return; }
        preview(b, '/api/audio/preview?style=' + encodeURIComponent(s), note);
      } else {
        const v = $('[data-ap="voice"]', box).value;
        if (!v || v === 'auto' || v === 'none') { note.textContent = 'Chọn 1 giọng cụ thể để nghe thử.'; return; }
        preview(b, '/api/audio/preview?voice=' + encodeURIComponent(v), note);
      }
    });
  }

  // ---------- (1) form dựng ----------
  const mount = document.getElementById('audioPanel');
  if (mount) {
    mount.classList.add('ap');
    mount.innerHTML = '<div class="ap-title">Âm thanh</div><div class="hint">Đang tải lựa chọn…</div>';
    optsP.then(() => { mount.innerHTML = '<div class="ap-title">Âm thanh</div>' + controlsHtml({ music: 'auto', voice: 'auto', sfx: true }); });
    wirePreview(mount);
  }
  window.LumAudio = {
    /** Giá trị cho POST /api/jobs: { music, voice, sfx }. */
    value: () => (mount && $('[data-ap="music"]', mount) ? readControls(mount) : undefined),
  };

  // ---------- (2) mỗi video đã dựng ----------
  const VOICE_NAME = (id) => (id === 'auto' ? 'giọng theo mẫu' : id === 'none' ? 'không lời' : (opts?.voices || []).find((v) => v.id === id)?.name || id);
  function versionsHtml(j) {
    const vs = j.versions || [];
    if (vs.length < 2) return '';
    return `<div class="ap-vers"><div class="ap-sub">Các bản (${vs.length})</div>${vs.map((v) => `
      <div class="ap-ver ${v.current ? 'cur' : ''}"><span>Bản ${v.n}${v.current ? ' · mới nhất' : ''}${v.audio ? ` · ${esc(v.audio.music)} · ${esc(VOICE_NAME(v.audio.voice))}${v.audio.sfx === false ? ' · không sfx' : ''}` : ''}</span>
        <button type="button" class="mini" data-ver="${esc(v.url)}">Xem</button><a class="mini" href="${esc(v.url)}" download>Tải</a></div>`).join('')}</div>`;
  }
  async function fillJob(details, id) {
    await optsP;
    const j = await (await fetch('/api/jobs/' + id)).json();
    const body = $('.ap-body', details);
    body.innerHTML = controlsHtml(j.audio && typeof j.audio === 'object' ? j.audio : {}, { keepLabel: false })
      + `<button type="button" class="ap-go" data-mix>Trộn tiếng mới</button>
         <div class="hint">Không dựng lại hình. Bản cũ được giữ lại; chọn giọng mà video chưa có lời thì AI viết lời ngắn.</div>`
      + (j.audioStatus === 'error' && j.audioError ? `<div class="errmsg">Lần trộn trước lỗi: ${esc(j.audioError)}</div>` : '')
      + `<div class="ap-verbox">${versionsHtml(j)}</div>`;
    body.dataset.ready = '1';
    if (j.audioBusy || j.audioStatus === 'mixing') watch(details, id);
  }
  function watch(details, id) {
    const btn = $('[data-mix]', details), note = $('.ap-note', details);
    if (btn) { btn.disabled = true; btn.textContent = 'Đang trộn tiếng…'; }
    if (note) note.textContent = 'Đang trộn (giọng VieNeu có thể mất vài phút)…';
    const tick = async () => {
      const j = await (await fetch('/api/jobs/' + id)).json().catch(() => null);
      if (j && (j.audioBusy || j.audioStatus === 'mixing')) return setTimeout(tick, 3000);
      if (btn) { btn.disabled = false; btn.textContent = 'Trộn tiếng mới'; }
      if (!j) return;
      if (j.audioStatus === 'error') { if (note) note.textContent = 'Lỗi: ' + (j.audioError || 'không rõ'); return; }
      if (note) note.textContent = 'Xong — đang phát bản mới nhất.';
      const card = document.getElementById('job-' + id), vid = card && $('.media video', card);
      if (vid) { vid.src = `/jobs/${id}/out.mp4?v=${Date.now()}`; vid.load(); }
      const vb = $('.ap-verbox', details); if (vb) vb.innerHTML = versionsHtml(j);
    };
    setTimeout(tick, 2000);
  }
  function enhance(card) {
    if (card.querySelector('.ap-job')) return;
    const id = card.id.replace(/^job-/, '');
    const hasVideo = card.querySelector('.media video');
    if (!hasVideo) return;
    const d = document.createElement('details');
    d.className = 'ap-job';
    d.innerHTML = '<summary>Âm thanh · đổi nhạc, giọng đọc</summary><div class="ap-body"><div class="hint">Đang tải…</div></div>';
    d.addEventListener('toggle', () => { if (d.open && !$('.ap-body', d).dataset.ready) fillJob(d, id); });
    wirePreview(d);
    d.addEventListener('click', async (e) => {
      const ver = e.target.closest('[data-ver]');
      if (ver) { const vid = $('.media video', card); if (vid) { vid.src = ver.dataset.ver + '?v=' + Date.now(); vid.play().catch(() => {}); } return; }
      if (!e.target.closest('[data-mix]')) return;
      const note = $('.ap-note', d);
      try {
        const r = await fetch(`/api/jobs/${id}/audio`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(readControls(d)) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'lỗi');
        watch(d, id);
      } catch (err) { note.textContent = 'Không trộn được: ' + err.message; }
    });
    const host = card.querySelector('.links') || card.lastElementChild;
    host.insertAdjacentElement('afterend', d);
  }
  const jobs = document.getElementById('jobs');
  if (jobs) {
    const scan = () => jobs.querySelectorAll('article.job').forEach(enhance);
    new MutationObserver(scan).observe(jobs, { childList: true });
    scan();
  }
})();
