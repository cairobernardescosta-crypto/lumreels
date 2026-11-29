// Tab "Edit video của bạn": tải video tự quay lên, chọn kiểu edit, dựng, xem tiến độ, sửa bằng lời.
// API: GET /api/edit-options, GET/POST /api/edits, GET /api/edits/:id, POST /api/edits/:id/revise (edit/http.mjs)
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtMB = (b) => (b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB');
  const I = window.I18N;
  const t = (k, v) => I.t(k, v);
  const stLabel = (s) => (['queued', 'running', 'done', 'error'].includes(s) ? t('ed.st.' + s) : s);

  const state = { opts: null, style: null, video: null, music: null, current: null, timer: null, uploading: false, view: null, list: null, noServer: false };

  // ---- tab ------------------------------------------------------------------------------------------------------
  const tabs = document.querySelectorAll('.tab');
  function show(which) {
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === which)));
    $('main.layout').hidden = which !== 'tpl';
    $('#editTab').hidden = which !== 'edit';
    try { localStorage.setItem('lumreels.tab', which); } catch { /* bỏ qua */ }
    if (which === 'edit' && !state.opts) init();
  }
  tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.tab)));
  document.addEventListener('keydown', (e) => {
    if (!e.target.closest?.('.tabs') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const list = [...tabs]; const i = list.indexOf(document.activeElement);
    const n = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length]; n.focus(); n.click();
  });

  // ---- form ------------------------------------------------------------------------------------------------------
  async function init() {
    try {
      state.opts = await fetch('/api/edit-options').then((r) => r.json());
    } catch { state.noServer = true; $('#edSetup').hidden = false; $('#edSetupText').textContent = t('ed.noServer'); return; }
    const o = state.opts;
    if (!o.ready) {
      $('#edSetup').hidden = false;
      $('#edSetupText').textContent = t('ed.setupText');
      $('#edSetupCmd').textContent = o.setup;
      // đang cài dở (vd. tải lại trang giữa chừng) → hiện lại tiến độ
      fetch('/api/edit-setup').then((r) => r.json()).then((st) => { if (st.running) watchInstall(); }).catch(() => {});
    } else $('#edSetup').hidden = true;
    state.style = o.styles[0]?.id || null;
    renderStyles();
    renderMusic();
    refreshGo();
    loadList();
  }
  // ---- lưới thẻ kiểu edit: ảnh minh hoạ dọc + tên (theo ngôn ngữ); tóm tắt kiểu đang chọn hiện dưới lưới ------------
  const styleName = (s) => (I.lang === 'en' && s.nameEn ? s.nameEn : s.name);
  const styleSummary = (s) => (I.lang === 'en' && s.summaryEn ? s.summaryEn : s.summary);
  const styleById = (id) => (state.opts?.styles || []).find((s) => s.id === id);
  // Thẻ cách dựng dựng bằng DOM: tên/tóm tắt của cách dựng trong gói là chữ người lạ (L9) → chỉ textContent.
  const SRC = ['builtin', 'local', 'pack'];
  const srcOf = (s) => (SRC.includes(s?.source) ? s.source : 'builtin');
  const HEX = /^#[0-9A-Fa-f]{6}$/;
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function styleCard(s) {
    const on = s.id === state.style;
    const b = el('button', 'sty');
    b.type = 'button';
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1;
    b.dataset.id = s.id;
    b.setAttribute('aria-label', t('ed.styleAria', { name: styleName(s), summary: styleSummary(s) }) + ' · ' + t('src.' + srcOf(s)));
    const pic = el('span', 'pic');
    if (s.thumb) {
      const img = el('img'); img.src = s.thumb; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.width = 360; img.height = 640;
      pic.append(img);
    } else {
      const ph = el('span', 'ph', styleName(s));
      ph.style.setProperty('--sty-acc', HEX.test(String(s.accent || '')) ? s.accent : '#FCE802');
      pic.append(ph);
    }
    const src = el('span', 'src src-' + srcOf(s), t('src.' + srcOf(s)));
    b.append(pic, el('span', 'n', styleName(s)), src);
    return b;
  }
  function renderStyles() {
    const list = state.opts?.styles || [];
    $('#edStyles').replaceChildren(...list.map(styleCard));
    $('#edStyleCount').textContent = list.length > 6 ? t('ed.styleHint', { n: list.length }) : '';
    renderStyleDesc();
  }
  function renderStyleDesc() { const s = styleById(state.style); $('#edStyleDesc').textContent = s ? styleSummary(s) : ''; }

  window.addEventListener('lumreels:packs', async () => {
    if (!state.opts) return; // chưa mở tab Edit: lần mở đầu sẽ tải
    try {
      const o = await fetch('/api/edit-options').then((r) => r.json());
      state.opts = { ...state.opts, styles: o.styles };
      if (!styleById(state.style)) state.style = o.styles[0]?.id || null;
      renderStyles(); refreshGo();
    } catch { /* bỏ qua */ }
  });

  // ---- nút "Cài ngay": server chạy edit/setup.mjs, trang hỏi tiến độ mỗi 1,5 giây -----------------------------
  const INSTALL_FAIL = new Set(['NEED_PYTHON', 'NEED_FFMPEG', 'NEED_NETWORK', 'NEED_NPM']);
  let installTimer = null;
  let lastInstall = null;
  function paintInstall(st) {
    lastInstall = st;
    const prog = $('#edInstallProg'); const step = $('#edInstallStep'); const btn = $('#edInstall');
    prog.hidden = false;
    const mm = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    step.className = 'ed-install-step';
    if (st.running) {
      step.textContent = t('ed.installStep', { step: st.step ? I.srv(st.step) : t('ed.installStepDefault'), t: mm(st.elapsedS || 0) });
      btn.disabled = true; btn.textContent = t('ed.installing');
    } else if (st.ok) {
      step.classList.add('ok'); step.textContent = t('ed.installDone', { t: mm(st.elapsedS || 0) });
    } else {
      step.classList.add('bad'); step.textContent = INSTALL_FAIL.has(st.word) ? t('ed.fail.' + st.word) : t('ed.installFail');
      btn.disabled = false; btn.textContent = t('ed.installRetry');
    }
    prog.classList.toggle('stop', !st.running);
    $('#edInstallHint').hidden = !st.hint; $('#edInstallHint').textContent = st.hint || '';
    const log = $('#edInstallLog'); const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
    log.textContent = (st.log || []).join(String.fromCharCode(10));
    if (atEnd) log.scrollTop = log.scrollHeight;
  }
  function watchInstall() {
    clearTimeout(installTimer);
    const tick = async () => {
      let st;
      try { st = await fetch('/api/edit-setup').then((r) => r.json()); } catch { installTimer = setTimeout(tick, 3000); return; }
      paintInstall(st);
      if (st.running) { installTimer = setTimeout(tick, 1500); return; }
      if (st.ok && st.ready) setTimeout(() => { state.opts = null; $('#edSetup').hidden = true; init(); }, 1200);
    };
    tick();
  }
  $('#edInstall').addEventListener('click', async () => {
    $('#edInstall').disabled = true;
    try {
      const r = await fetch('/api/edit-setup', { method: 'POST' });
      if (!r.ok && r.status !== 409) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
      watchInstall();
    } catch (e) {
      $('#edInstall').disabled = false;
      $('#edInstallProg').hidden = false; $('#edInstallStep').className = 'ed-install-step bad';
      $('#edInstallStep').textContent = t('ed.installCantStart', { e: e.message });
    }
  });

  // danh sách nhạc (vẽ lại khi đổi ngôn ngữ, giữ lựa chọn)
  function renderMusic() {
    const sel = $('#edMusic'), keep = sel.value;
    sel.innerHTML = `<option value="none">${esc(t('ed.noMusic'))}</option>`
      + (state.opts?.music || []).map((m) => `<option value="${esc(m.id)}">${esc(t('ed.musicSynth', { id: m.id, desc: I.srv(m.desc) }))}</option>`).join('')
      + `<option value="file">${esc(t('ed.musicFile'))}</option>`;
    if (keep && [...sel.options].some((o) => o.value === keep)) sel.value = keep;
  }
  // radiogroup: bấm hoặc mũi tên chọn kiểu; chỉ nút đang chọn nằm trong thứ tự Tab (roving tabindex)
  function pickStyle(b, focus) {
    state.style = b.dataset.id;
    document.querySelectorAll('#edStyles .sty').forEach((x) => { x.setAttribute('aria-checked', String(x === b)); x.tabIndex = x === b ? 0 : -1; });
    renderStyleDesc();
    if (focus) { b.focus(); b.scrollIntoView({ block: 'nearest' }); }
  }
  $('#edStyles').addEventListener('click', (e) => { const b = e.target.closest('.sty'); if (b) pickStyle(b); });
  $('#edStyles').addEventListener('keydown', (e) => {
    const list = [...document.querySelectorAll('#edStyles .sty')];
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    const cols = Math.max(1, getComputedStyle($('#edStyles')).gridTemplateColumns.split(' ').length);
    const step = { ArrowDown: cols, ArrowRight: 1, ArrowUp: -cols, ArrowLeft: -1 }[e.key];
    if (step) { e.preventDefault(); pickStyle(list[(i + step + list.length) % list.length], true); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); pickStyle(e.key === 'Home' ? list[0] : list[list.length - 1], true); }
  });
  // nhạc: chọn "Tải file…" mà huỷ hộp chọn file → trả select về lựa chọn trước
  let musicPrev = 'none';
  $('#edMusic').addEventListener('focus', () => { musicPrev = $('#edMusic').value; });
  $('#edMusic').addEventListener('change', () => {
    const v = $('#edMusic').value;
    if (v === 'file') {
      const inp = $('#edMusicFile');
      const onFocusBack = () => setTimeout(() => { if (!inp.files.length && !state.music) $('#edMusic').value = musicPrev; }, 400);
      window.addEventListener('focus', onFocusBack, { once: true });
      inp.addEventListener('cancel', () => { if (!state.music) $('#edMusic').value = musicPrev; }, { once: true });
      inp.click();
    } else { state.music = null; $('#edMusicName').textContent = ''; musicPrev = v; }
  });
  $('#edMusicFile').addEventListener('change', (e) => {
    state.music = e.target.files[0] || null;
    if (!state.music) $('#edMusic').value = musicPrev;
    $('#edMusicName').textContent = state.music ? `${state.music.name} · ${fmtMB(state.music.size)}` : '';
  });

  const drop = $('#edDrop');
  const pickVideo = (f) => {
    if (!f) return;
    if (!/^video\//.test(f.type) && !/\.(mp4|mov|m4v|mkv|webm|avi|3gp)$/i.test(f.name)) { setErr(t('ed.notVideo')); return; }
    if (state.opts && f.size > state.opts.maxUploadBytes) { setErr(t('ed.tooBig', { size: fmtMB(f.size) })); return; }
    state.video = f; setErr('');
    renderDrop();
    refreshGo();
  };
  // ô thả video: chưa chọn → chữ hướng dẫn; đã chọn → tên file (giữ nguyên) + cỡ
  function renderDrop() {
    const f = state.video;
    drop.classList.toggle('has', !!f);
    $('.big', drop).textContent = f ? f.name : t('ed.dropBig');
    $('.small', drop).textContent = f ? t('ed.changeFile', { size: fmtMB(f.size) }) : t('ed.dropSmall');
  }
  drop.addEventListener('click', () => $('#edVideo').click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#edVideo').click(); } });
  $('#edVideo').addEventListener('change', (e) => pickVideo(e.target.files[0]));
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => pickVideo(e.dataTransfer.files[0]));

  const setErr = (t) => { $('#edErr').textContent = t; };
  function refreshGo() { $('#edGo').disabled = !(state.opts?.ready && state.video && state.style) || state.uploading; }

  $('#edGo').addEventListener('click', () => {
    if ($('#edMusic').value === 'file' && !state.music) { setErr(t('ed.needMusic')); return; }
    const fd = new FormData();
    fd.append('style', state.style);
    fd.append('content', $('#edNotes').value.trim());
    fd.append('names', $('#edNames').value.trim());
    fd.append('draft', $('#edDraft').checked ? '1' : '0');
    const mv = $('#edMusic').value;
    if (mv !== 'file') fd.append('musicStyle', mv);
    if (mv === 'file' && state.music) fd.append('music', state.music, state.music.name);
    fd.append('video', state.video, state.video.name); // file sau cùng: trường chữ tới server trước
    state.uploading = true; refreshGo(); setErr('');
    const goLabel = $('#edGo span');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/edits');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) goLabel.textContent = t('ed.uploading', { p: Math.round((e.loaded / e.total) * 100) }); };
    xhr.onload = () => {
      state.uploading = false; goLabel.textContent = t('ed.go'); refreshGo();
      let j = {}; try { j = JSON.parse(xhr.responseText); } catch { /* bỏ qua */ }
      if (xhr.status !== 202) { setErr(j.error || t('err.status', { s: xhr.status })); return; }
      select(j.id, j); loadList();
    };
    xhr.onerror = () => { state.uploading = false; goLabel.textContent = t('ed.go'); refreshGo(); setErr(t('ed.uploadCut')); };
    xhr.send(fd);
  });

  // ---- bản đang xem ------------------------------------------------------------------------------------------------
  async function loadList() {
    let list = [];
    try { list = await fetch('/api/edits').then((r) => r.json()); } catch { return; }
    state.list = list;
    renderList();
    if (!state.current && list[0]) select(list[0].id, list[0]);
  }
  const viewStyleName = (v) => { const s = styleById(v.style); return s ? styleName(s) : v.styleName || v.style; };
  function renderList() {
    const list = state.list || [];
    // tên cách dựng có thể là chữ của gói (L9): dựng bằng DOM
    $('#edList').replaceChildren(...(list.length ? list.map((v) => {
      const b = el('button', 'ed-item' + (v.id === state.current ? ' sel' : ''));
      b.type = 'button'; b.dataset.id = v.id;
      const info = el('span');
      info.append(el('span', 't', v.sourceName || v.id), el('br'), el('span', 's', `${viewStyleName(v)} · ${v.id}`));
      b.append(info, el('span', 'st ' + (v.status === 'done' ? 'done' : v.status === 'error' ? 'error' : 'run'), stLabel(v.status)));
      return b;
    }) : [el('div', 'hint', t('ed.listEmpty'))]));
  }
  $('#edList').addEventListener('click', (e) => { const b = e.target.closest('.ed-item'); if (b) select(b.dataset.id); });

  function select(id, view) {
    state.current = id;
    document.querySelectorAll('.ed-item').forEach((b) => b.classList.toggle('sel', b.dataset.id === id));
    if (view) render(view);
    poll();
  }
  async function poll() {
    clearTimeout(state.timer);
    const id = state.current; if (!id) return;
    let v;
    try { v = await fetch(`/api/edits/${encodeURIComponent(id)}`).then((r) => r.json()); } catch { state.timer = setTimeout(poll, 3000); return; }
    if (id !== state.current) return;
    render(v);
    if (['queued', 'running'].includes(v.status)) state.timer = setTimeout(poll, 1500);
    else loadList();
  }

  let lastOut = null;
  function render(v) {
    state.view = v;
    $('#edEmpty').hidden = true; $('#edView').hidden = false;
    const busy = ['queued', 'running'].includes(v.status);
    $('#edTitle').textContent = v.sourceName || v.id;
    $('#edId').textContent = `${viewStyleName(v)} · ${v.id}`;
    const st = $('#edStatus');
    st.className = 'st ' + (v.status === 'done' ? 'done' : v.status === 'error' ? 'error' : 'run');
    st.textContent = busy ? t(v.status === 'queued' ? 'ed.waitTurn' : v.action === 'revise' ? 'ed.revising' : v.action === 'manual' ? 'man.running' : 'ed.st.running') : stLabel(v.status);
    // bước (sửa bằng lời bắt đầu từ "LLM lập EDL"; chỉnh tay từ "render nền" hoặc "phụ đề")
    const steps = v.steps || [];
    const from = v.action === 'revise' ? 2 : v.action === 'manual' ? (v.stepFrom ?? 4) : 0;
    $('#edSteps').innerHTML = steps.map((s, i) => {
      let cls = '';
      if (i < from) cls = 'done';
      else if (v.status === 'done') cls = 'done';
      else if (busy && i < v.stepIndex) cls = 'done';
      else if (busy && i === v.stepIndex) cls = 'now';
      return `<li class="${cls}"><span>${esc(I.srv(s))}</span><span class="pc">${cls === 'now' ? `${v.pct || 0}%` : ''}</span></li>`;
    }).join('');
    const doneSteps = v.status === 'done' ? steps.length : Math.max(0, v.stepIndex) + (v.pct || 0) / 100;
    $('#edBar').style.width = `${Math.min(100, (doneSteps / Math.max(1, steps.length)) * 100)}%`;
    $('#edBarWrap').hidden = !busy;
    $('#edNote').textContent = busy ? (v.note || '') : '';
    // lỗi
    $('#edViewErr').textContent = v.status === 'error' ? (v.error || t('ed.err')) : v.reviseError ? t('ed.reviseErr', { e: v.reviseError }) : '';
    // video
    const media = $('#edMedia');
    if (v.links?.out && v.links.out !== lastOut) {
      lastOut = v.links.out;
      media.innerHTML = `<video controls playsinline preload="metadata" src="${esc(v.links.out)}"></video>`;
    } else if (!v.links?.out) {
      lastOut = null;
      media.innerHTML = v.links?.preview ? `<img src="${esc(v.links.preview)}" alt="${esc(t('ed.previewAlt'))}">` : `<span>${esc(t('ed.mediaEmpty'))}</span>`;
    }
    $('#edLinks').innerHTML = [
      v.links?.out ? `<a href="${esc(v.links.out)}" download>${esc(t('ed.mp4'))}</a>` : '',
      v.links?.previewFinal ? `<a href="${esc(v.links.previewFinal)}" target="_blank" rel="noopener">${esc(t('ed.gridOut'))}</a>` : '',
      v.links?.edl ? `<a href="${esc(v.links.edl)}" target="_blank" rel="noopener">EDL</a>` : '',
    ].join('');
    // chữ LLM sửa
    const fx = v.fixes || [];
    $('#edFixes').hidden = !fx.length;
    $('#edFixList').innerHTML = fx.map((f) => `<li><s>${esc(f.heard)}</s> → <b>${f.text ? esc(f.text) : esc(t('ed.hidden'))}</b></li>`).join('');
    // số không chắc (không in lên đồ hoạ)
    const figs = v.checks?.figures || [];
    $('#edFigures').hidden = !figs.length;
    $('#edFigureList').innerHTML = figs.map((f) => `<li title="${esc(f.why)}"><b>${esc(f.text)}</b>${f.at != null ? ` · ${esc(t('ed.figAt', { s: f.at.toFixed(1) }))}` : ''} · <s>${esc(f.said)}</s>${f.heard ? ` → ${esc(t('ed.figHeard', { h: f.heard }))}` : ''}</li>`).join('');
    // kiểm
    const c = v.checks || {};
    const bits = [];
    if (c.edl) bits.push(esc(t('ed.checksEdl', { out: c.edl.outSeconds ?? '', rm: c.edl.removedSeconds, z: c.edl.zooms })));
    if (c.overcut) bits.push(c.overcut.lost?.length || c.overcut.chopped?.length ? `<span class="bad">${esc(t('ed.overcut', { v: c.overcut.verdict }))}</span>` : `<span class="ok">${esc(t('ed.noOvercut'))}</span>`);
    if (c.cutRepairs?.length) bits.push(esc(t('ed.cutRepairs', { n: c.cutRepairs.length })));
    if (c.loudness) bits.push(`${c.loudness.lufs} LUFS`);
    if (c.qc?.fails?.length) bits.push(`qc: ${esc(c.qc.fails.join('; '))}`);
    $('#edChecks').innerHTML = bits.join(' · ');
    // sửa bằng lời
    $('#edReviseBtn').disabled = busy || v.status !== 'done';
    $('#edDelete').disabled = busy;
    $('#edRevise').hidden = !(v.links?.out || v.status === 'done');
    const revs = v.revisions || [];
    $('#edHist').hidden = !revs.length;
    const play = (u) => (u ? ` <a href="${esc(u)}" target="_blank" rel="noopener">${esc(t('man.watch'))}</a>` : '');
    $('#edHistList').innerHTML = (v.originalUrl && revs.length ? `<li class="orig">${esc(t('man.original'))}${play(v.originalUrl)}</li>` : '')
      + revs.map((r) => `<li${r.manual ? ' class="man"' : ''}>${r.manual ? `<span class="tag">${esc(t('man.tag'))}</span> ${esc(r.instruction)}` : `"${esc(r.instruction)}"`}${r.notes ? ` — ${esc(r.notes)}` : ''}${r.manual && r.seconds ? ` · ${esc(t('man.took', { s: Math.round(r.seconds) }))}` : ''}${play(r.url)}</li>`).join('');
    Man.onView(v, busy);
    $('#edLog').textContent = (v.log || []).join('\n');
  }

  async function revise(text) {
    if (!state.current || !text) return;
    $('#edReviseBtn').disabled = true;
    try {
      const r = await fetch(`/api/edits/${encodeURIComponent(state.current)}/revise`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ instruction: text }) });
      const j = await r.json();
      if (!r.ok) { $('#edViewErr').textContent = j.error || t('err.status', { s: r.status }); $('#edReviseBtn').disabled = false; return; }
      $('#edReviseText').value = '';
      render(j); poll();
    } catch { $('#edViewErr').textContent = t('ed.sendFail'); $('#edReviseBtn').disabled = false; }
  }
  $('#edDelete').addEventListener('click', async () => {
    const id = state.current; if (!id) return;
    if (!confirm(t('ed.confirmDel'))) return;
    const r = await fetch(`/api/edits/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { $('#edViewErr').textContent = j.error || t('err.status', { s: r.status }); return; }
    clearTimeout(state.timer);
    state.current = null; lastOut = null; state.view = null;
    $('#edView').hidden = true; $('#edEmpty').hidden = false;
    loadList();
  });
  $('#edReviseForm').addEventListener('submit', (e) => { e.preventDefault(); revise($('#edReviseText').value.trim()); });
  $('#edPresets').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) $('#edReviseText').value = b.textContent; $('#edReviseText').focus(); });

  // ---- chỉnh tay (GET/POST /api/edits/:id/manual, POST /api/edits/:id/music) ------------------------------------
  // Bảng dòng phụ đề (giây bản ra), nhạc, giọng, sfx, zoom, đồ hoạ. Sửa trong trang (bản nháp cục bộ), bấm Áp dụng
  // thì gửi một bản vá chỉ gồm phần đã đổi; server dựng lại lớp cần thiết ra out-r<n>.mp4.
  const Man = (() => {
    const M = { id: null, outKey: null, orig: null, cur: null, loading: false };
    const clone = (x) => JSON.parse(JSON.stringify(x));
    const sec = (x) => (Math.round(x * 100) / 100).toFixed(2);
    const db = (x) => `${x > 0 ? '+' : ''}${x} dB`;
    const video = () => $('#edMedia video');
    const isBusy = () => !!state.view && ['queued', 'running'].includes(state.view.status);

    async function load(id) {
      M.loading = true;
      try {
        const r = await fetch(`/api/edits/${encodeURIComponent(id)}/manual`);
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
        if (id !== M.id) return;
        M.orig = j; M.cur = clone(j); $('#edManErr').textContent = '';
        paint();
      } catch (e) { if (id === M.id) $('#edManErr').textContent = t('man.loadErr', { e: I.srv(e.message) }); } finally { M.loading = false; paintDirty(); }
    }
    // gọi mỗi lần vẽ bản edit: tải lại khi đổi bản hoặc có video ra mới
    function onView(v, busy) {
      const ready = v.status === 'done' && !!v.links?.out;
      if (v.id !== M.id) { M.id = v.id; M.orig = M.cur = null; M.outKey = null; $('#edManErr').textContent = ''; }
      $('#edMan').hidden = !M.orig && !ready;
      if (M.orig) paintDirty();
      if (!ready || busy) return;
      const key = `${v.id}|${v.links.out}`;
      if (key === M.outKey) return;
      M.outKey = key; load(v.id);
    }

    // ---- vẽ ----
    const musicLabel = (name) => (!name ? '' : name.startsWith('synth:') ? t('man.synth', { id: name.slice(6) }) : name);
    function paint() {
      const c = M.cur; if (!c) return;
      $('#edMan').hidden = false;
      $('#edManLook').innerHTML = c.captions.looks.map((l) => `<option value="${esc(l.id)}">${esc(I.lang === 'en' ? l.nameEn : l.name)}</option>`).join('');
      $('#edManLook').value = c.captions.look;
      $('#edManHi').checked = c.captions.highlights;
      $('#edManDraft').hidden = !c.draft;
      $('#edManLook').disabled = !!c.draft; $('#edManHi').disabled = !!c.draft;
      paintLines();
      const mu = c.music;
      const opts = [];
      if (M.orig.music.on) opts.push(`<option value="keep">${esc(t('man.musicKeep', { name: musicLabel(M.orig.music.name) }))}</option>`);
      opts.push(`<option value="none">${esc(t('ed.noMusic'))}</option>`);
      for (const s of mu.synth) opts.push(`<option value="synth:${esc(s)}">${esc(t('man.synth', { id: s }))}</option>`);
      for (const u of mu.uploads) opts.push(`<option value="upload:${esc(u.file)}">${esc(t('man.uploaded', { name: u.name }))}</option>`);
      opts.push(`<option value="file">${esc(t('ed.musicFile'))}</option>`);
      $('#edManMusic').innerHTML = opts.join('');
      $('#edManMusic').value = mu.source || (M.orig.music.on ? 'keep' : 'none');
      $('#edManGain').value = mu.gainDb; $('#edManDuck').checked = mu.duck; $('#edManFade').value = mu.fadeOut; $('#edManStart').value = mu.start;
      $('#edManVoice').value = c.voice.gainDb;
      $('#edManSfx').checked = c.sfx.on; $('#edManSfx').disabled = !c.sfx.count;
      $('#edManSfxL').textContent = t('man.sfx', { n: c.sfx.count });
      paintAudioOut();
      const rm = (on, what) => `<button type="button" class="ed-mx" aria-pressed="${on}" aria-label="${esc(on ? t('man.undoN', { what }) : t('man.removeN', { what }))}">${esc(on ? t('man.undo') : t('man.remove'))}</button>`;
      $('#edManZooms').innerHTML = c.zooms.length ? c.zooms.map((z) => `<li data-n="${z.n}" class="${z.gone ? 'gone' : ''}"><button type="button" class="ed-tm" data-t="${z.at}" aria-label="${esc(t('man.jump', { s: sec(z.at) }))}">${sec(z.at)}</button><span>${esc(t('man.zoomKind', { kind: z.kind, scale: z.scale.toFixed(2) }))}</span>${rm(!!z.gone, `zoom ${sec(z.at)} s`)}</li>`).join('') : `<li class="none">${esc(t('man.noZoom'))}</li>`;
      $('#edManGfx').innerHTML = c.graphics.length ? c.graphics.map((g) => `<li data-id="${esc(g.id)}" class="${g.gone ? 'gone' : ''}"><button type="button" class="ed-tm" data-t="${g.at}" aria-label="${esc(t('man.jump', { s: sec(g.at) }))}">${sec(g.at)}</button><span>${esc(g.type)}${g.title ? ` · ${esc(String(g.title).slice(0, 40))}` : ''}</span>${rm(!!g.gone, `${g.type} ${sec(g.at)} s`)}</li>`).join('') : `<li class="none">${esc(t('man.noGfx'))}</li>`;
      paintDirty();
    }
    function paintAudioOut() {
      $('#edManGainV').textContent = db(Number($('#edManGain').value));
      $('#edManFadeV').textContent = `${Number($('#edManFade').value)} s`;
      $('#edManVoiceV').textContent = db(Number($('#edManVoice').value));
      $('#edManMusicBox').hidden = $('#edManMusic').value === 'none';
      if (M.cur) M.cur.music.source = $('#edManMusic').value;
    }
    function lineErrors(lines) {
      const bad = new Map();
      lines.forEach((l, k) => {
        if (!(l.end - l.start >= 0.1)) bad.set(k, t('man.errShort'));
        else if (l.start >= M.cur.duration) bad.set(k, t('man.errAfter', { d: sec(M.cur.duration) }));
        else if (k && l.start < lines[k - 1].end - 1e-6) bad.set(k, t('man.errOverlap'));
        else if (!l.text.replace(/\*/g, '').trim()) bad.set(k, t('man.errEmpty'));
      });
      return bad;
    }
    function paintLines() {
      const c = M.cur; const lines = c.captions.lines;
      const bad = lineErrors(lines);
      const dis = c.draft ? ' disabled' : '';
      $('#edLines').innerHTML = lines.length ? lines.map((l, k) => `<li data-k="${k}"${bad.has(k) ? ' class="bad"' : ''}>
        <button type="button" class="ed-tm" data-t="${l.start}" aria-label="${esc(t('man.jump', { s: sec(l.start) }))}">${sec(l.start)}</button>
        <input class="ed-in ed-ltext" value="${esc(l.text)}" maxlength="200" aria-label="${esc(t('man.lineText', { n: k + 1 }))}"${dis} />
        <span class="ed-ltime">
          <input class="ed-in ed-num" data-f="start" type="number" step="0.05" min="0" inputmode="decimal" value="${sec(l.start)}" aria-label="${esc(t('man.lineStart', { n: k + 1 }))}"${dis} />
          <span aria-hidden="true">→</span>
          <input class="ed-in ed-num" data-f="end" type="number" step="0.05" min="0" inputmode="decimal" value="${sec(l.end)}" aria-label="${esc(t('man.lineEnd', { n: k + 1 }))}"${dis} />
        </span>
        <span class="ed-lact">
          <button type="button" data-a="split" aria-label="${esc(t('man.splitN', { n: k + 1 }))}"${dis}>${esc(t('man.split'))}</button>
          <button type="button" data-a="merge" aria-label="${esc(t('man.mergeN', { n: k + 1 }))}"${k + 1 < lines.length ? dis : ' disabled'}>${esc(t('man.merge'))}</button>
          <button type="button" data-a="del" class="del" aria-label="${esc(t('man.delN', { n: k + 1 }))}"${dis}>×</button>
        </span>
        ${bad.has(k) ? `<span class="ed-lerr">${esc(bad.get(k))}</span>` : ''}
      </li>`).join('') : `<li class="none">${esc(t('man.noLines'))}</li>`;
    }

    // ---- bản vá = phần khác bản đang có ----
    function patch() {
      const o = M.orig; const c = M.cur; if (!o || !c) return {};
      const p = {}; const cap = {};
      const ls = (x) => JSON.stringify(x.map((l) => [Math.round(l.start * 100), Math.round(l.end * 100), l.text.trim()]));
      if (ls(o.captions.lines) !== ls(c.captions.lines)) cap.lines = c.captions.lines.map((l) => ({ start: +sec(l.start), end: +sec(l.end), text: l.text.trim() }));
      if (o.captions.highlights !== c.captions.highlights) cap.highlights = c.captions.highlights;
      if (o.captions.look !== c.captions.look) cap.look = c.captions.look;
      if (Object.keys(cap).length) p.captions = cap;
      const mu = {}; const src0 = o.music.on ? 'keep' : 'none'; const src = c.music.source || src0;
      if (src !== src0) mu.source = src;
      if (src !== 'none') {
        for (const k of ['gainDb', 'duck', 'fadeOut', 'start']) if (c.music[k] !== o.music[k] || mu.source) mu[k] = c.music[k];
      }
      if (Object.keys(mu).length) p.music = mu;
      if (c.voice.gainDb !== o.voice.gainDb) p.voice = { gainDb: c.voice.gainDb };
      if (c.sfx.on !== o.sfx.on) p.sfx = { on: c.sfx.on };
      const zr = c.zooms.filter((z) => z.gone).map((z) => z.n); if (zr.length) p.zooms = { remove: zr };
      const gr = c.graphics.filter((g) => g.gone).map((g) => g.id); if (gr.length) p.graphics = { remove: gr };
      return p;
    }
    function paintDirty() {
      const p = patch(); const n = Object.values(p).reduce((s, v) => s + Object.keys(v).length, 0);
      const bad = M.cur ? lineErrors(M.cur.captions.lines).size : 0;
      const what = [...new Set([(p.captions || p.graphics) && t('man.wCap'), (p.music || p.voice || p.sfx) && t('man.wAud'), (p.zooms || p.graphics) && t('man.wBase')].filter(Boolean))];
      const el = $('#edManDirty');
      el.textContent = bad ? t('man.fixFirst', { n: bad }) : n ? t('man.dirty', { n, what: what.join(' + ') }) : t('man.clean');
      el.classList.toggle('bad', !!bad);
      $('#edManApply').disabled = !n || !!bad || isBusy() || M.loading;
      $('#edManApply').textContent = isBusy() && state.view?.action === 'manual' ? t('man.applying') : t('man.apply');
      $('#edManReset').disabled = !n || isBusy();
    }

    // ---- sự kiện ----
    const tabsEl = [...document.querySelectorAll('.ed-mtabs [role="tab"]')];
    function pickTab(b, focus) {
      tabsEl.forEach((x) => { const on = x === b; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; $('#' + x.getAttribute('aria-controls')).hidden = !on; });
      if (focus) b.focus();
    }
    tabsEl.forEach((b) => b.addEventListener('click', () => pickTab(b)));
    $('.ed-mtabs').addEventListener('keydown', (e) => {
      const i = tabsEl.indexOf(document.activeElement); if (i < 0) return;
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) { e.preventDefault(); pickTab(tabsEl[(i + step + tabsEl.length) % tabsEl.length], true); }
    });
    // bấm mốc giờ → video nhảy tới đúng giây (dòng phụ đề, zoom, đồ hoạ)
    $('#edMan').addEventListener('click', (e) => {
      const tm = e.target.closest('.ed-tm'); if (!tm) return;
      const v = video(); if (!v) return;
      v.currentTime = Math.max(0, Number(tm.dataset.t) + 0.02);
      v.play().catch(() => {});
    });
    $('#edLines').addEventListener('input', (e) => {
      const li = e.target.closest('li[data-k]'); if (!li || !M.cur) return;
      const l = M.cur.captions.lines[Number(li.dataset.k)];
      if (e.target.classList.contains('ed-ltext')) l.text = e.target.value;
      else if (e.target.dataset.f) { const x = Number(e.target.value); if (Number.isFinite(x)) l[e.target.dataset.f] = x; }
      const bad = lineErrors(M.cur.captions.lines);
      document.querySelectorAll('#edLines li[data-k]').forEach((x) => {
        const k = Number(x.dataset.k); x.classList.toggle('bad', bad.has(k));
        let er = x.querySelector('.ed-lerr');
        if (bad.has(k)) { if (!er) { er = document.createElement('span'); er.className = 'ed-lerr'; x.append(er); } er.textContent = bad.get(k); } else er?.remove();
        const tb = x.querySelector('.ed-tm'); const ln = M.cur.captions.lines[k];
        if (tb && ln) { tb.dataset.t = ln.start; tb.textContent = sec(ln.start); }
      });
      paintDirty();
    });
    $('#edLines').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-a]'); if (!b || !M.cur) return;
      const lines = M.cur.captions.lines; const k = Number(b.closest('li').dataset.k); const l = lines[k];
      if (b.dataset.a === 'del') lines.splice(k, 1);
      else if (b.dataset.a === 'merge' && lines[k + 1]) { const n = lines[k + 1]; lines.splice(k, 2, { start: l.start, end: n.end, text: `${l.text} ${n.text}`.trim() }); }
      else if (b.dataset.a === 'split') {
        const ws = l.text.trim().split(/\s+/);
        if (ws.length < 2) { $('#edManErr').textContent = t('man.cantSplit'); return; }
        const cut = Math.ceil(ws.length / 2); const a = ws.slice(0, cut).join(' '); const z = ws.slice(cut).join(' ');
        const mid = Math.round((l.start + (l.end - l.start) * (a.length / (a.length + z.length))) * 100) / 100;
        lines.splice(k, 1, { start: l.start, end: mid, text: a }, { start: mid, end: l.end, text: z });
      }
      $('#edManErr').textContent = '';
      paintLines(); paintDirty();
      $(`#edLines li[data-k="${Math.min(k, lines.length - 1)}"] .ed-ltext`)?.focus();
    });
    // dòng đang phát sáng lên theo giờ video
    $('#edMedia').addEventListener('timeupdate', (e) => {
      if (!M.cur || e.target.tagName !== 'VIDEO') return;
      const tt = e.target.currentTime;
      document.querySelectorAll('#edLines li[data-k]').forEach((x) => {
        const l = M.cur.captions.lines[Number(x.dataset.k)];
        x.classList.toggle('now', !!l && tt >= l.start && tt < l.end);
      });
    }, true);
    $('#edManLook').addEventListener('change', (e) => { M.cur.captions.look = e.target.value; paintDirty(); });
    $('#edManHi').addEventListener('change', (e) => { M.cur.captions.highlights = e.target.checked; paintDirty(); });
    const num = (id, f) => $(id).addEventListener('input', (e) => { const x = Number(e.target.value); if (Number.isFinite(x) && M.cur) f(x); paintAudioOut(); paintDirty(); });
    num('#edManGain', (x) => { M.cur.music.gainDb = x; });
    num('#edManFade', (x) => { M.cur.music.fadeOut = x; });
    num('#edManStart', (x) => { M.cur.music.start = Math.min(600, Math.max(0, x)); });
    num('#edManVoice', (x) => { M.cur.voice.gainDb = x; });
    $('#edManDuck').addEventListener('change', (e) => { M.cur.music.duck = e.target.checked; paintDirty(); });
    $('#edManSfx').addEventListener('change', (e) => { M.cur.sfx.on = e.target.checked; paintDirty(); });
    let musicPrev = null;
    $('#edManMusic').addEventListener('focus', (e) => { musicPrev = e.target.value; });
    $('#edManMusic').addEventListener('change', (e) => {
      if (e.target.value === 'file') { e.target.value = musicPrev || M.cur.music.source || 'keep'; $('#edManMusicFile').click(); return; }
      musicPrev = e.target.value;
      paintAudioOut(); paintDirty();
    });
    $('#edManMusicFile').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f || !M.id) return;
      const msg = $('#edManMusicMsg'); msg.textContent = t('man.uploading', { name: f.name, size: fmtMB(f.size) });
      const fd = new FormData(); fd.append('music', f, f.name);
      try {
        const r = await fetch(`/api/edits/${encodeURIComponent(M.id)}/music`, { method: 'POST', body: fd });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
        for (const x of [M.cur, M.orig]) x.music.uploads.push({ file: j.file, name: j.name });
        M.cur.music.source = `upload:${j.file}`;
        msg.textContent = t('man.uploadOk', { name: j.name });
        paint();
      } catch (err) { msg.textContent = t('man.uploadErr', { e: I.srv(err.message) }); }
    });
    const toggleGone = (list, li, find) => { const x = list.find(find); if (x) x.gone = !x.gone; paint(); li && $(`#${li}`)?.focus(); };
    $('#edManZooms').addEventListener('click', (e) => { const b = e.target.closest('.ed-mx'); if (b) toggleGone(M.cur.zooms, null, (x) => x.n === Number(b.closest('li').dataset.n)); });
    $('#edManGfx').addEventListener('click', (e) => { const b = e.target.closest('.ed-mx'); if (b) toggleGone(M.cur.graphics, null, (x) => x.id === b.closest('li').dataset.id); });
    $('#edManReset').addEventListener('click', () => { if (M.orig) { M.cur = clone(M.orig); $('#edManErr').textContent = ''; $('#edManMusicMsg').textContent = ''; paint(); } });
    $('#edManApply').addEventListener('click', async () => {
      const p = patch(); if (!M.id || !Object.keys(p).length) return;
      $('#edManApply').disabled = true; $('#edManErr').textContent = '';
      try {
        const r = await fetch(`/api/edits/${encodeURIComponent(M.id)}/manual`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { $('#edManErr').textContent = I.srv(j.error || t('err.status', { s: r.status })); paintDirty(); return; }
        render(j); poll();
      } catch { $('#edManErr').textContent = t('man.sendFail'); paintDirty(); }
    });
    return { onView, repaint: () => { if (M.cur) paint(); } };
  })();

  // Đổi VI/EN: vẽ lại phần JS sinh (chữ tĩnh do i18n.js đổi). Lỗi/ghi chú server giữ nguyên.
  window.addEventListener('lumreels:lang', () => {
    if (state.noServer) $('#edSetupText').textContent = t('ed.noServer');
    else if (state.opts && !state.opts.ready) $('#edSetupText').textContent = t('ed.setupText');
    if (lastInstall) paintInstall(lastInstall);
    if (state.opts) { renderMusic(); const had = document.activeElement?.closest?.('#edStyles'); renderStyles(); if (had) $('#edStyles .sty[aria-checked="true"]')?.focus(); }
    renderDrop();
    if (!state.uploading) $('#edGo span').textContent = t('ed.go');
    if (state.list) renderList();
    document.querySelectorAll('.ed-item').forEach((b) => b.classList.toggle('sel', b.dataset.id === state.current));
    if (state.view) render(state.view);
    Man.repaint();
  });
  renderDrop();

  // mở lại tab đã chọn lần trước
  let saved = 'tpl';
  try { saved = localStorage.getItem('lumreels.tab') || 'tpl'; } catch { /* bỏ qua */ }
  if (location.hash === '#edit') saved = 'edit';
  show(saved);
})();
