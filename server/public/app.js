// UI 1 trang: lưới mẫu, ô nội dung, danh sách job. Không framework. Chữ giao diện lấy từ i18n.js (window.I18N).
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const I = window.I18N;
  const t = (k, v) => I.t(k, v);
  const status = (s) => (['scheduled', 'queued', 'generating', 'waiting_agent', 'previewing', 'rendering', 'done', 'error'].includes(s) ? t('st.' + s) : s);
  const RUNNING = ['queued', 'generating', 'previewing', 'rendering'];
  const CATS = ['faceless', 'ads', 'multi-style', 'viet-nam'];
  const catName = (c) => (CATS.includes(c) ? t('cat.' + c) : c);
  const modeLabel = (m) => ({ auto: t('modeLabel.auto'), api: 'Claude API', claude: 'Claude Code', manual: t('modeLabel.manual') }[m]);
  const fmtTime = (iso) => new Date(iso).toLocaleString(I.locale, { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
  // datetime-local trả giờ máy không múi giờ → đổi sang ISO có múi giờ để server hiểu đúng.
  const runAtValue = () => { const v = $('#runAt').value; return v ? new Date(v).toISOString() : undefined; };

  // Thời lượng: số giây (90, 90s) hoặc phút:giây (1:30). Cùng luật với generator/jobs.mjs parseDuration.
  const DUR_MIN = 3, DUR_MAX = 600;
  function parseDur(v) {
    const s0 = String(v ?? '').trim().toLowerCase().replace(/\s+/g, '');
    if (!s0) return { error: t('dur.errEmpty') };
    let m, s;
    if ((m = /^(\d{1,4})(?:s|giây|giay)?$/.exec(s0))) s = Number(m[1]);
    else if ((m = /^(\d{1,2}):([0-5]\d)$/.exec(s0))) s = Number(m[1]) * 60 + Number(m[2]);
    else if ((m = /^(\d{1,2})(?:m|p|phút|phut)$/.exec(s0))) s = Number(m[1]) * 60;
    else return { error: t('dur.errFmt') };
    if (s < DUR_MIN) return { error: t('dur.errMin') };
    if (s > DUR_MAX) return { error: t('dur.errMax') };
    return { s };
  }
  const fmtDur = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
  // Khoảng thời gian ước tính: "40–120 giây", "4–11 phút", "2–5 giờ"… (đơn vị theo đầu trên)
  const dec = (x) => x.toFixed(1).replace('.', t('num.dec'));
  const fmtRange = (a, b) => (b < 120 ? `${Math.round(a)}–${Math.round(b)} ${t('unit.sec')}`
    : b < 7200 ? `${Math.max(1, Math.round(a / 60))}–${Math.round(b / 60)} ${t('unit.min')}` : `${dec(a / 3600)}–${dec(b / 3600)} ${t('unit.hour')}`);
  const durS = () => parseDur($('#duration').value).s;

  let templates = [];
  let templatesState = 'loading'; // loading | ok | error
  // Mẫu đang chọn (theo thứ tự bấm). Chế độ thường: tối đa 1. "Chọn nhiều mẫu": tối đa MAX_PICK, mỗi mẫu 1 job.
  const MAX_PICK = 12;
  let picks = [];
  let multi = false;
  const one = () => (picks.length === 1 ? picks[0] : null);
  const pickIndex = (id) => picks.findIndex((x) => x.id === id);
  let cat = '';
  let pollTimer = null;
  const JOB_PAGE = 6;
  let showAll = false;
  let allJobsCount = 0;

  // ---------- bản mới ----------
  let update = null;
  function renderUpdate() {
    const box = $('#update-banner');
    const u = update;
    if (!box || !u) return;
    const tx = box.querySelector('.ub-text');
    tx.textContent = '';
    // u.changes[0] là tiêu đề commit (dữ liệu git), giữ nguyên
    tx.append(t('update.text', { n: u.behind, first: u.changes && u.changes[0] ? u.changes[0] : '' }));
    const c = document.createElement('code'); c.textContent = 'npm start';
    tx.append(c, t('update.after'));
  }
  async function checkVersion(retry = 3) {
    let d;
    try { d = await (await fetch('/api/version')).json(); } catch { return; }
    const u = d && d.update;
    if (!u) { if (retry > 0) setTimeout(() => checkVersion(retry - 1), 8000); return; }
    const box = $('#update-banner');
    if (!box || !u.ok || !u.behind) return;
    const key = 'lumreels-hide-update-' + (u.upstream || '') + '-' + u.behind;
    try { if (localStorage.getItem(key)) return; } catch { /* bỏ qua */ }
    update = u;
    renderUpdate();
    box.hidden = false;
    box.querySelector('.ub-close').onclick = () => { box.hidden = true; try { localStorage.setItem(key, '1'); } catch { /* bỏ qua */ } };
  }
  setTimeout(checkVersion, 1500);

  // ---------- mẫu ----------
  async function loadTemplates() {
    templatesState = 'loading'; renderGrid();
    try {
      templates = await (await fetch('/api/templates')).json();
      templatesState = 'ok';
    } catch {
      templatesState = 'error';
    }
    renderGrid();
  }

  function renderGrid() {
    if (templatesState !== 'ok') {
      $('#grid').innerHTML = `<div class="empty-grid">${esc(t(templatesState === 'error' ? 'grid.loadErr' : 'grid.loading'))}</div>`;
      return;
    }
    const q = $('#q').value.trim().toLowerCase();
    const readyOnly = $('#readyOnly').checked;
    // "Của tôi" (cat = mine): mẫu tự tạo từ video (gói local.mine)
    const list = templates.filter((x) => (!cat || (cat === 'mine' ? x.source === 'local' : x.category === cat)) && (!readyOnly || x.hasGuidance) &&
      (!q || `${x.name} ${x.genre} ${x.blurb}`.toLowerCase().includes(q) || x.id.includes(q)));
    const ready = templates.filter((x) => x.hasGuidance).length;
    $('#tplCount').textContent = t('pick.count', { ready, total: templates.length });
    if (!list.length) {
      $('#grid').innerHTML = `<div class="empty-grid">${esc(t('grid.empty'))}</div>`;
      return;
    }
    const focusId = document.activeElement?.closest?.('#grid .tpl')?.dataset.id;
    $('#grid').classList.toggle('multi', multi);
    $('#grid').innerHTML = list.map((x) => { const k = pickIndex(x.id); return `
      <div class="tpl ${x.hasGuidance ? '' : 'off'} ${k >= 0 ? 'sel' : ''}" data-id="${x.id}"
           role="button" tabindex="0" aria-disabled="${!x.hasGuidance}" aria-pressed="${k >= 0}"
           aria-label="${esc(t('tpl.aria', { id: x.id, name: x.name, ready: x.hasGuidance, order: multi && k >= 0 ? k + 1 : 0 }))}">
        ${multi && k >= 0 ? `<span class="order" aria-hidden="true">${k + 1}</span>` : ''}
        ${x.thumb ? `<img class="thumb" src="${x.thumb}" alt="" loading="lazy" decoding="async" width="540" height="960">`
                  : `<div class="thumb ph">${esc(t('tpl.noThumb'))}</div>`}
        <span class="badge ${x.hasGuidance ? 'ready' : ''}">${esc(t(x.hasGuidance ? 'tpl.ready' : 'tpl.noGuide'))}</span>
        ${x.video ? `<button class="play" data-play="${x.id}" aria-label="${esc(t(x.videoKind === 'demo' ? 'tpl.playDemo' : 'tpl.playRef', { id: x.id }))}"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>` : ''}
        <div class="meta"><div class="id">${x.id} · ${esc(catName(x.category))}</div><div class="t">${esc(x.name)}</div></div>
      </div>`; }).join('');
    if (focusId) document.querySelector(`#grid .tpl[data-id="${focusId}"]`)?.focus({ preventScroll: true });
  }

  // Báo nhẹ (tự ẩn), vd chọn quá 12 mẫu.
  let noteTimer = null;
  function note(msg) {
    const el = $('#pickNote');
    el.textContent = msg;
    clearTimeout(noteTimer);
    if (msg) noteTimer = setTimeout(() => { el.textContent = ''; }, 4000);
  }

  function pick(id) {
    const x = templates.find((y) => y.id === id);
    if (!x || !x.hasGuidance) return;
    if (!multi) picks = [x];
    else {
      const k = pickIndex(id);
      if (k >= 0) picks.splice(k, 1);
      else if (picks.length >= MAX_PICK) { note(t('pick.max', { max: MAX_PICK })); return; }
      else picks.push(x);
    }
    note('');
    picksChanged();
  }
  function unpick(id) { const k = pickIndex(id); if (k >= 0) { picks.splice(k, 1); picksChanged(); } }
  function setMulti(on) {
    multi = on;
    $('#multiPick').checked = on;
    if (!on) picks = picks.slice(0, 1); // tắt: quay về chọn 1, giữ mẫu đầu tiên
    note('');
    picksChanged();
  }

  function picksChanged() {
    renderGrid();
    renderPicked();
    window.dispatchEvent(new Event('lumreels:picked'));
    updateWhen();
    updateGo();
  }

  function renderPicked() {
    const box = $('#picked');
    if (!picks.length) {
      box.className = 'picked empty';
      box.textContent = multi ? t('picked.noneMulti', { max: MAX_PICK }) : t('picked.none');
      return;
    }
    if (!multi) {
      const x = picks[0];
      box.className = 'picked';
      box.innerHTML = `${x.thumb ? `<img src="${x.thumb}" alt="">` : ''}<div><div class="t">${x.id} · ${esc(x.name)}</div><div class="d">${esc(x.blurb || x.genre || '')}</div></div>`;
      return;
    }
    box.className = 'picked multi';
    box.innerHTML = `<div class="pm-head"><span class="t">${esc(t('picked.count', { n: picks.length }))}</span>
        <button type="button" class="mini" data-clear>${esc(t('picked.clear'))}</button></div>
      <ul class="strip" aria-label="${esc(t('picked.strip'))}">${picks.map((x, i) => `
        <li class="pk" title="${x.id} · ${esc(x.name)}">
          ${x.thumb ? `<img src="${x.thumb}" alt="">` : '<span class="ph"></span>'}
          <span class="n" aria-hidden="true">${i + 1}</span>
          <button type="button" class="rm" data-unpick="${x.id}" aria-label="${esc(t('picked.remove', { id: x.id, name: x.name }))}">×</button>
        </li>`).join('')}</ul>`;
  }

  let viewing = null;
  function viewerDesc(x) {
    return (x.videoKind === 'demo' ? t('viewer.demo') : x.videoKind === 'ref' ? t('viewer.ref') : '') + (x.blurb || '');
  }
  function openViewer(id) {
    const x = templates.find((y) => y.id === id);
    if (!x) return;
    viewing = x;
    $('#vTitle').textContent = `${x.id} · ${x.name}`;
    $('#vDesc').textContent = viewerDesc(x);
    const v = $('#vVideo');
    v.hidden = !x.video;
    if (x.video) { v.src = x.video; v.play().catch(() => {}); }
    $('#viewer').showModal();
  }
  function closeViewer() { const v = $('#vVideo'); v.pause(); v.removeAttribute('src'); v.load(); $('#viewer').close(); viewing = null; }

  // ---------- form ----------
  function updateGo() {
    const n = $('#content').value.length;
    $('#chars').textContent = n;
    const enough = $('#content').value.trim().length >= 10;
    const dur = !!durS();
    const ok = picks.length > 0 && enough && dur;
    $('#go').disabled = !ok;
    $('#go').title = !picks.length ? t('go.needTpl') : !enough ? t('go.needText') : !dur ? t('go.badDur') : '';
    const rw = $('#rewrite');
    const many = picks.length > 1;
    rw.disabled = !ok || many || rwBusy;
    rw.title = rwBusy ? t('rw.busy') : !picks.length ? t('rw.needOne') : many ? t('rw.onlyOne') : !enough ? t('rw.needText') : !dur ? t('go.badDur') : '';
    rw.querySelector('span').textContent = t(rwBusy ? 'rw.btnBusy' : 'rw.btn');
    const hint = $('#rwHint');
    hint.classList.toggle('bad', many);
    hint.textContent = many ? t('rw.hintMany', { n: picks.length }) : t('rw.hint');
  }

  // ---------- thời lượng ----------
  function updateDur() {
    const r = parseDur($('#duration').value);
    $('#duration').setAttribute('aria-invalid', r.error ? 'true' : 'false');
    document.querySelectorAll('.pre').forEach((b) => b.classList.toggle('on', Number(b.dataset.dur) === r.s));
    const hint = $('#durHint');
    hint.classList.toggle('bad', !!r.error);
    hint.textContent = r.error ? r.error + '.' : r.s >= 60 ? t('dur.eqLong', { s: r.s, f: fmtDur(r.s) }) : t('dur.eq', { s: r.s });
    const warn = $('#durWarn');
    if (r.s > 60) {
      warn.hidden = false;
      warn.textContent = t('dur.warn', { f: fmtDur(r.s), range: fmtRange(r.s / 8 * 20, r.s / 8 * 60), scenes: Math.round(r.s / 8) });
    } else warn.hidden = true;
    updateGo();
  }

  // ---------- viết lại kịch bản ----------
  let rwBusy = false;
  let rwResult = null; // bản AI vừa viết, chưa dùng
  let rwUndo = null;   // nội dung trước khi bấm "Dùng bản này"
  let rwView = null;   // hàm vẽ lại ô kết quả (đổi ngôn ngữ thì gọi lại)
  function rwShow(cls, html) { const b = $('#rwBox'); b.className = 'rw ' + cls; b.innerHTML = html; b.hidden = !html; }
  function rwSet(fn) { rwView = fn; if (fn) fn(); else rwShow('', ''); }
  async function rewrite() {
    const selected = one();
    if (rwBusy || !selected) return;
    const dur = durS();
    rwBusy = true; rwResult = null;
    const btn = $('#rewrite');
    btn.classList.add('busy');
    updateGo();
    rwSet(() => rwShow('load', esc(t('rw.loading', { id: selected.id, d: fmtDur(dur) }))));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 100_000);
    try {
      const r = await fetch('/api/rewrite', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ templateId: selected.id, content: $('#content').value, durationS: dur }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || t('err.status', { s: r.status }));
      rwResult = j;
      const eng = j.engine === 'api' ? 'Claude API' : 'Claude Code';
      const cost = j.usage?.costUSD != null ? ` · ≈ $${Number(j.usage.costUSD).toFixed(3)}` : '';
      rwSet(() => rwShow('', `<div class="rw-h"><span>${esc(t('rw.title', { id: j.templateId, d: fmtDur(j.durationS) }))}</span><span class="eng">${eng}${cost}</span></div>
        <pre id="rwScript">${esc(j.script)}</pre>
        ${j.notes ? `<div class="rw-n">${esc(j.notes)}</div>` : ''}
        ${j.fallbackFrom ? `<div class="rw-n">${esc(t('rw.fallback', { why: j.fallbackFrom }))}</div>` : ''}
        <div class="rw-a"><button type="button" class="use" data-rw="use">${esc(t('rw.use'))}</button><button type="button" data-rw="drop">${esc(t('rw.drop'))}</button></div>`));
    } catch (e) {
      const msg = e.name === 'AbortError' ? null : e.message;
      rwSet(() => rwShow('err-box', esc(msg ?? t('rw.timeout'))));
    } finally {
      clearTimeout(timer);
      rwBusy = false;
      btn.classList.remove('busy');
      updateGo();
    }
  }
  $('#rwBox').addEventListener('click', (e) => {
    const a = e.target.closest('[data-rw]')?.dataset.rw;
    if (!a) return;
    if (a === 'use' && rwResult) {
      rwUndo = $('#content').value;
      $('#content').value = rwResult.script.slice(0, 4000);
      rwResult = null;
      rwSet(() => rwShow('', `<div class="rw-h"><span>${esc(t('rw.replaced'))}</span></div><div class="rw-a"><button type="button" data-rw="undo">${esc(t('rw.undo'))}</button><button type="button" data-rw="close">${esc(t('rw.close'))}</button></div>`));
    } else if (a === 'undo' && rwUndo !== null) {
      $('#content').value = rwUndo; rwUndo = null;
      rwSet(null);
    } else { rwResult = null; rwSet(null); }
    updateGo();
  });

  async function submit() {
    $('#formErr').textContent = '';
    const btn = $('#go');
    if (!picks.length) return;
    btn.disabled = true; btn.classList.add('busy'); btn.querySelector('span').textContent = t('go.sending');
    const batch = picks.length > 1;
    const common = { content: $('#content').value, durationS: durS(), mode: $('#mode').value, model: $('#model').value, runAt: runAtValue(), audio: window.LumAudio?.value() };
    try {
      const r = await fetch(batch ? '/api/jobs/batch' : '/api/jobs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch ? { templateIds: picks.map((x) => x.id), ...common } : { templateId: picks[0].id, ...common }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || t('form.jobErr'));
      const created = batch ? j.jobs : [j];
      if (created.length > JOB_PAGE) showAll = true; // cả lô đều hiện trong danh sách
      await loadJobs();
      document.getElementById('job-' + created[0].id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      $('#formErr').textContent = e.message + t('form.retry');
    } finally {
      btn.classList.remove('busy'); updateWhen(); updateGo();
    }
  }

  // ---------- jobs ----------
  async function loadJobs() {
    let jobs = [];
    try { jobs = await (await fetch('/api/jobs')).json(); } catch { return; }
    // log chi tiết cho job đang chạy
    allJobsCount = jobs.length;
    const detailed = await Promise.all(jobs.slice(0, showAll ? 60 : JOB_PAGE).map(async (j) =>
      (RUNNING.includes(j.status) || j.status === 'error' || j.status === 'waiting_agent')
        ? (await fetch('/api/jobs/' + j.id)).json().catch(() => j) : j));
    renderJobs(detailed);
    clearTimeout(pollTimer);
    if (jobs.some((j) => RUNNING.includes(j.status))) pollTimer = setTimeout(loadJobs, 2000);
    else if (jobs.some((j) => j.status === 'scheduled')) pollTimer = setTimeout(loadJobs, 10000);
  }

  function renderJobs(jobs) {
    const box = $('#jobs');
    if (!jobs.length) {
      box.innerHTML = `<div class="no-jobs">${t('jobs.empty')}</div>`;
      return;
    }
    // giữ video đang phát, không vẽ lại job không đổi (chữ ký có ngôn ngữ: đổi VI/EN thì vẽ lại chữ)
    const prev = new Map([...box.querySelectorAll('.job')].map((el) => [el.id, el.dataset.sig]));
    const html = jobs.map((j) => {
      const sig = `${j.status}|${j.updatedAt}|${I.lang}`;
      if (prev.get('job-' + j.id) === sig && j.status === 'done') return null;
      return { id: j.id, sig, html: jobHtml(j) };
    });
    const frag = [];
    jobs.forEach((j, i) => {
      const h = html[i];
      if (!h) frag.push(document.getElementById('job-' + j.id));
      else { const d = document.createElement('div'); d.innerHTML = h.html.trim(); const el = d.firstChild; el.dataset.sig = h.sig; frag.push(el); }
    });
    if (allJobsCount > frag.length) {
      const more = document.createElement('button');
      more.className = 'more'; more.type = 'button'; more.dataset.sig = 'more';
      more.textContent = showAll ? t('jobs.less') : t('jobs.more', { n: allJobsCount - frag.length });
      more.addEventListener('click', () => { showAll = !showAll; loadJobs(); });
      frag.push(more);
    } else if (showAll && allJobsCount > JOB_PAGE) {
      const less = document.createElement('button'); less.className = 'more'; less.type = 'button'; less.textContent = t('jobs.less');
      less.addEventListener('click', () => { showAll = false; loadJobs(); }); frag.push(less);
    }
    box.replaceChildren(...frag);
  }

  function jobHtml(j) {
    const running = RUNNING.includes(j.status);
    const media = j.links?.mp4
      ? `<video src="${j.links.mp4}" controls playsinline preload="metadata"></video>`
      : j.links?.preview ? `<img src="${j.links.preview}?v=${encodeURIComponent(j.updatedAt)}" alt="${esc(t('job.previewAlt'))}">`
      : `<span>${esc(t(running ? 'job.building' : j.status === 'waiting_agent' ? 'job.waitScene' : 'job.noImage'))}</span>`;
    const last = (j.log || []).slice(-1)[0] || '';
    const out = j.output ? `${j.output.width}×${j.output.height} · ${j.output.fps} · ${Number(j.output.duration).toFixed(1)}s` : '';
    return `<article class="job" id="job-${j.id}">
      <div class="media">${media}</div>
      <div>
        <div class="head"><span class="st ${j.status} ${running ? 'run' : ''}">${esc(status(j.status))}</span>
          <span class="tt">${esc(t('job.tpl', { id: j.templateId, name: j.templateTitle || '' }))}</span></div>
        <div class="jid">${j.id} · ${fmtDur(j.durationS)} · ${esc(modeLabel(j.engine || j.mode) || j.mode)}${j.model && j.model.alias && (j.engine || j.mode) !== 'manual' ? ' · ' + esc(j.model.alias) : ''} ${out ? '· ' + out : ''}</div>
        ${j.status === 'scheduled' ? `<div class="cost">${esc(t('job.at', { t: fmtTime(j.runAt) }))}</div>` : ''}
        ${j.usage ? `<div class="cost">${esc(t('job.api', { i: (j.usage.inputTokens / 1000).toFixed(1), o: (j.usage.outputTokens / 1000).toFixed(1), c: j.usage.costUSD.toFixed(3) }))}</div>` : ''}
        ${j.output?.exported ? `<div class="cost">${esc(t('job.exported', { p: j.output.exported }))}</div>` : ''}
        <div class="content">${esc(j.content)}</div>
        ${running && last ? `<div class="jid">${esc(last)}</div>` : ''}
        ${j.status === 'error' ? `<div class="errmsg">${esc(j.error || t('job.errUnknown'))}${esc(t('job.errTail'))}</div>` : ''}
        ${j.status === 'waiting_agent' ? `<div class="cmd">${esc(t('job.agent', { prompt: j.paths?.prompt, scene: j.paths?.scene, id: j.id }))}</div>` : ''}
        <div class="links">
          ${j.links?.mp4 ? `<a href="${j.links.mp4}" download>${esc(t('job.mp4'))}</a>` : ''}
          ${j.links?.preview ? `<a href="${j.links.preview}" target="_blank" rel="noopener">${esc(t('job.preview'))}</a>` : ''}
          <a href="${j.links?.prompt}" target="_blank" rel="noopener">Prompt</a>
          ${j.links?.brief ? `<a href="${j.links.brief}" target="_blank" rel="noopener">Brief</a>` : ''}
          ${['waiting_agent', 'error', 'done'].includes(j.status) ? `<button data-render="${j.id}">${esc(t(j.status === 'done' ? 'job.rerender' : 'job.render'))}</button>` : ''}
        </div>
        ${j.log?.length ? `<details class="log"><summary>${esc(t('job.log', { n: j.log.length }))}</summary><pre>${esc(j.log.join('\n'))}</pre></details>` : ''}
      </div>
    </article>`;
  }

  async function rerender(id) {
    await fetch(`/api/jobs/${id}/render`, { method: 'POST' });
    loadJobs();
  }

  // ---------- sự kiện ----------
  $('#grid').addEventListener('click', (e) => {
    const play = e.target.closest('[data-play]');
    if (play) { e.stopPropagation(); openViewer(play.dataset.play); return; }
    const card = e.target.closest('.tpl');
    if (card) pick(card.dataset.id);
  });
  $('#grid').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('tpl')) { e.preventDefault(); pick(e.target.dataset.id); }
  });
  $('#multiPick').addEventListener('change', (e) => setMulti(e.target.checked));
  $('#picked').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-unpick]');
    if (rm) { unpick(rm.dataset.unpick); ($('#picked [data-unpick]') || $('#multiPick')).focus(); return; }
    if (e.target.closest('[data-clear]')) { picks = []; picksChanged(); $('#multiPick').focus(); }
  });
  $('#q').addEventListener('input', renderGrid);
  $('#readyOnly').addEventListener('change', renderGrid);
  document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
    cat = c.dataset.cat;
    document.querySelectorAll('.chip').forEach((x) => { x.classList.toggle('on', x === c); x.setAttribute('aria-checked', x === c); });
    renderGrid();
  }));
  $('#content').addEventListener('input', updateGo);
  $('#rewrite').addEventListener('click', rewrite);
  $('#duration').addEventListener('input', updateDur);
  document.querySelectorAll('.pre').forEach((b) => b.addEventListener('click', () => { $('#duration').value = b.dataset.dur; updateDur(); }));
  $('#go').addEventListener('click', submit);
  $('#vClose').addEventListener('click', closeViewer);
  $('#viewer').addEventListener('cancel', (e) => { e.preventDefault(); closeViewer(); });
  $('#jobs').addEventListener('click', (e) => { const b = e.target.closest('[data-render]'); if (b) { b.disabled = true; rerender(b.dataset.render); } });

  function updateWhen() {
    const v = $('#runAt').value;
    const btn = $('#go').querySelector('span');
    if (!btn.closest('.busy')) btn.textContent = t(v ? 'go.schedule' : 'go.build', { n: picks.length });
    $('#clearAt').hidden = !v;
  }
  $('#runAt').addEventListener('input', updateWhen);
  $('#clearAt').addEventListener('click', () => { $('#runAt').value = ''; updateWhen(); });
  updateWhen();

  let cfg = {};
  const modeHint = () => {
    const m = $('#mode').value;
    $('#modeHint').textContent = {
      auto: t('mode.hintAuto', { m: modeLabel(cfg.autoResolves) || '…' }),
      api: t('mode.hintApi'),
      claude: t('mode.hintClaude'),
      manual: t('mode.hintManual'),
    }[m] + (cfg.outputDir ? t('mode.hintExport') : '');
  };
  $('#mode').addEventListener('change', modeHint);
  // Model: tự chọn = Opus cho mẫu 3D/shader, Sonnet cho mẫu 2D (rẻ hơn, đủ tốt cho DOM/SVG/Canvas)
  const MODEL_NAME = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
  const heavy = (x) => (x?.technique || []).some((y) => /three|webgl|shader/i.test(y));
  function modelHint() {
    if (picks.length > 1) return modelHintMany();
    const selected = one();
    const m = $('#model').value;
    const rec = selected ? (heavy(selected) ? 'opus' : 'sonnet') : null;
    const recTxt = rec ? t('model.rec', { heavy: heavy(selected), m: MODEL_NAME[rec] }) : t('model.pickFirst');
    const opt = $('#model').querySelector('[value=auto]');
    opt.textContent = rec ? t('model.autoRec', { m: MODEL_NAME[rec] }) : t('model.auto');
    const warn = m === 'haiku' && rec === 'opus' ? t('model.haikuWarn') : m !== 'auto' && rec && m !== rec ? t('model.override', { m: MODEL_NAME[m] }) : '';
    $('#modelHint').textContent = recTxt + warn + t('model.agentNote');
  }
  // Nhiều mẫu: "3 mẫu 2D → Sonnet, 1 mẫu 3D/shader → Opus" (mỗi job tự chọn theo mẫu của nó).
  function modelHintMany() {
    const m = $('#model').value;
    const nHeavy = picks.filter(heavy).length, nLight = picks.length - nHeavy;
    $('#model').querySelector('[value=auto]').textContent = t('model.autoMany');
    const parts = [];
    if (nLight) parts.push(t('model.manyLight', { n: nLight, m: MODEL_NAME.sonnet }));
    if (nHeavy) parts.push(t('model.manyHeavy', { n: nHeavy, m: MODEL_NAME.opus }));
    const txt = m === 'auto' ? t('model.manyAuto', { parts: parts.join(', ') })
      : t('model.manyFixed', { n: picks.length, m: MODEL_NAME[m], parts: parts.join(', ') }) + (m === 'haiku' && nHeavy ? t('model.haikuWarnMany') : '');
    $('#modelHint').textContent = txt + t('model.agentNote');
  }
  $('#model').addEventListener('change', modelHint);
  window.addEventListener('lumreels:picked', modelHint);
  modelHint();
  fetch('/api/config').then((r) => r.json()).then((c) => {
    cfg = c;
    $('#mode').value = c.defaultMode;
    if (!c.claudeAvailable) $('#mode').querySelector('[value=claude]').disabled = true;
    if (!c.apiAvailable) $('#mode').querySelector('[value=api]').disabled = true;
    modeHint();
  }).catch(() => {});

  // Đổi VI/EN: vẽ lại mọi chữ do JS sinh (chữ tĩnh trong HTML đã được i18n.js đổi).
  window.addEventListener('lumreels:lang', () => {
    renderGrid();
    renderPicked();
    updateDur(); // gọi luôn updateGo
    updateWhen();
    modeHint();
    modelHint();
    renderUpdate();
    if (rwView) rwView();
    if (viewing) $('#vDesc').textContent = viewerDesc(viewing);
    note(''); // báo nhẹ tự ẩn: bỏ luôn cho khỏi lẫn ngôn ngữ
    loadJobs();
  });

  // learn-panel.js vừa lưu 1 mẫu "Của tôi" → nạp lại danh sách, lọc Của tôi, chọn luôn mẫu đó
  window.addEventListener('lumreels:templates', async (e) => {
    await loadTemplates();
    const ref = e.detail?.pick;
    if (!ref) return;
    const chip = document.querySelector('.chip[data-cat="mine"]');
    if (chip) chip.click();
    if (multi) setMulti(false);
    pick(ref);
    document.querySelector(`#grid .tpl[data-id="${CSS.escape(ref)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  updateDur();
  loadTemplates();
  loadJobs();
})();
