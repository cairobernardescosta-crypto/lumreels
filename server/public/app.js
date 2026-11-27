// UI 1 trang: lưới mẫu, ô nội dung, danh sách job. Không framework.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = {
    scheduled: 'Đã hẹn', queued: 'Đang chờ', generating: 'AI đang viết cảnh', waiting_agent: 'Chờ agent viết cảnh',
    previewing: 'Đang dựng preview', rendering: 'Đang render', done: 'Xong', error: 'Lỗi',
  };
  const RUNNING = ['queued', 'generating', 'previewing', 'rendering'];
  const CAT = { faceless: 'Faceless', ads: 'Quảng cáo', 'multi-style': 'Đa phong cách' };
  const MODE_LABEL = { auto: 'tự động', api: 'Claude API', claude: 'Claude Code', manual: 'agent ngoài' };
  const fmtTime = (iso) => new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
  // datetime-local trả giờ máy không múi giờ → đổi sang ISO có múi giờ để server hiểu đúng.
  const runAtValue = () => { const v = $('#runAt').value; return v ? new Date(v).toISOString() : undefined; };

  let templates = [];
  let selected = null;
  let cat = '';
  let pollTimer = null;
  const JOB_PAGE = 6;
  let showAll = false;
  let allJobsCount = 0;

  // ---------- mẫu ----------
  async function loadTemplates() {
    $('#grid').innerHTML = '<div class="empty-grid">Đang tải mẫu…</div>';
    try {
      templates = await (await fetch('/api/templates')).json();
      renderGrid();
    } catch {
      $('#grid').innerHTML = '<div class="empty-grid">Không tải được danh sách mẫu. Kiểm tra server rồi tải lại trang.</div>';
    }
  }

  function renderGrid() {
    const q = $('#q').value.trim().toLowerCase();
    const readyOnly = $('#readyOnly').checked;
    const list = templates.filter((t) => (!cat || t.category === cat) && (!readyOnly || t.hasGuidance) &&
      (!q || `${t.name} ${t.genre} ${t.blurb}`.toLowerCase().includes(q) || t.id.includes(q)));
    const ready = templates.filter((t) => t.hasGuidance).length;
    $('#tplCount').textContent = `${ready}/${templates.length} mẫu dùng được`;
    if (!list.length) {
      $('#grid').innerHTML = '<div class="empty-grid">Không có mẫu khớp. Thử bỏ lọc hoặc đổi từ khoá.</div>';
      return;
    }
    $('#grid').innerHTML = list.map((t) => `
      <div class="tpl ${t.hasGuidance ? '' : 'off'} ${selected?.id === t.id ? 'sel' : ''}" data-id="${t.id}"
           role="button" tabindex="0" aria-disabled="${!t.hasGuidance}" aria-pressed="${selected?.id === t.id}"
           aria-label="Mẫu ${t.id}: ${esc(t.name)}${t.hasGuidance ? '' : ' (chưa có guidance, chưa dùng được)'}">
        ${t.thumb ? `<img class="thumb" src="${t.thumb}" alt="" loading="lazy" decoding="async" width="540" height="960">`
                  : '<div class="thumb ph">chưa có ảnh</div>'}
        <span class="badge ${t.hasGuidance ? 'ready' : ''}">${t.hasGuidance ? 'Sẵn sàng' : 'Chưa có guidance'}</span>
        ${t.video ? `<button class="play" data-play="${t.id}" aria-label="${t.videoKind === 'demo' ? 'Xem video demo' : 'Xem video tham chiếu'} mẫu ${t.id}"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>` : ''}
        <div class="meta"><div class="id">${t.id} · ${esc(CAT[t.category] || t.category)}</div><div class="t">${esc(t.name)}</div></div>
      </div>`).join('');
  }

  function pick(id) {
    const t = templates.find((x) => x.id === id);
    if (!t || !t.hasGuidance) return;
    selected = t;
    renderGrid();
    $('#picked').className = 'picked';
    $('#picked').innerHTML = `${t.thumb ? `<img src="${t.thumb}" alt="">` : ''}<div><div class="t">${t.id} · ${esc(t.name)}</div><div class="d">${esc(t.blurb || t.genre || '')}</div></div>`;
    updateGo();
  }

  function openViewer(id) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    $('#vTitle').textContent = `${t.id} · ${t.name}`;
    $('#vDesc').textContent = (t.videoKind === 'demo' ? 'Video demo dựng bằng LumReels. ' : t.videoKind === 'ref' ? 'Video tham chiếu trên máy mày (không có trong repo). ' : '') + (t.blurb || '');
    const v = $('#vVideo');
    v.hidden = !t.video;
    if (t.video) { v.src = t.video; v.play().catch(() => {}); }
    $('#viewer').showModal();
  }
  function closeViewer() { const v = $('#vVideo'); v.pause(); v.removeAttribute('src'); v.load(); $('#viewer').close(); }

  // ---------- form ----------
  function updateGo() {
    const n = $('#content').value.length;
    $('#chars').textContent = n;
    const ok = !!selected && $('#content').value.trim().length >= 10;
    $('#go').disabled = !ok;
    $('#go').title = !selected ? 'Chọn 1 mẫu trước' : ok ? '' : 'Nội dung tối thiểu 10 ký tự';
  }

  async function submit() {
    $('#formErr').textContent = '';
    const btn = $('#go');
    btn.disabled = true; btn.classList.add('busy'); btn.querySelector('span').textContent = 'Đang gửi';
    try {
      const r = await fetch('/api/jobs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: selected.id, content: $('#content').value, durationS: Number($('#duration').value), mode: $('#mode').value, runAt: runAtValue() }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Tạo job lỗi');
      await loadJobs();
      document.getElementById('job-' + j.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      $('#formErr').textContent = e.message + '. Sửa rồi bấm lại.';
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
      box.innerHTML = '<div class="no-jobs">Chưa có video nào. Chọn mẫu, dán nội dung rồi bấm <b>Dựng video</b>.</div>';
      return;
    }
    // giữ video đang phát, không vẽ lại job không đổi
    const prev = new Map([...box.querySelectorAll('.job')].map((el) => [el.id, el.dataset.sig]));
    const html = jobs.map((j) => {
      const sig = `${j.status}|${j.updatedAt}`;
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
      more.textContent = showAll ? 'Thu gọn' : `Xem thêm (${allJobsCount - frag.length} video cũ hơn)`;
      more.addEventListener('click', () => { showAll = !showAll; loadJobs(); });
      frag.push(more);
    } else if (showAll && allJobsCount > JOB_PAGE) {
      const less = document.createElement('button'); less.className = 'more'; less.type = 'button'; less.textContent = 'Thu gọn';
      less.addEventListener('click', () => { showAll = false; loadJobs(); }); frag.push(less);
    }
    box.replaceChildren(...frag);
  }

  function jobHtml(j) {
    const running = RUNNING.includes(j.status);
    const media = j.links?.mp4
      ? `<video src="${j.links.mp4}" controls playsinline preload="metadata" ${j.links.preview ? '' : ''}></video>`
      : j.links?.preview ? `<img src="${j.links.preview}?v=${encodeURIComponent(j.updatedAt)}" alt="Preview 16 khung">`
      : `<span>${running ? 'Đang dựng…' : j.status === 'waiting_agent' ? 'Chờ cảnh' : 'Chưa có hình'}</span>`;
    const last = (j.log || []).slice(-1)[0] || '';
    const out = j.output ? `${j.output.width}×${j.output.height} · ${j.output.fps} · ${Number(j.output.duration).toFixed(1)}s` : '';
    return `<article class="job" id="job-${j.id}">
      <div class="media">${media}</div>
      <div>
        <div class="head"><span class="st ${j.status} ${running ? 'run' : ''}">${STATUS[j.status] || j.status}</span>
          <span class="tt">Mẫu ${j.templateId} · ${esc(j.templateTitle || '')}</span></div>
        <div class="jid">${j.id} · ${j.durationS}s · ${MODE_LABEL[j.engine || j.mode] || j.mode} ${out ? '· ' + out : ''}</div>
        ${j.status === 'scheduled' ? `<div class="cost">Hẹn dựng lúc ${fmtTime(j.runAt)}</div>` : ''}
        ${j.usage ? `<div class="cost">API: ${(j.usage.inputTokens / 1000).toFixed(1)}k vào · ${(j.usage.outputTokens / 1000).toFixed(1)}k ra · ≈ $${j.usage.costUSD.toFixed(3)}</div>` : ''}
        ${j.output?.exported ? `<div class="cost">Đã chép ra: ${esc(j.output.exported)}</div>` : ''}
        <div class="content">${esc(j.content)}</div>
        ${running && last ? `<div class="jid">${esc(last)}</div>` : ''}
        ${j.status === 'error' ? `<div class="errmsg">${esc(j.error || 'Lỗi không rõ')}. Xem log, sửa cảnh rồi bấm Render lại.</div>` : ''}
        ${j.status === 'waiting_agent' ? `<div class="cmd">Agent đọc: ${esc(j.paths?.prompt)}\nViết: ${esc(j.paths?.scene)}\nRồi chạy: node cli.mjs render ${j.id}</div>` : ''}
        <div class="links">
          ${j.links?.mp4 ? `<a href="${j.links.mp4}" download>Tải MP4</a>` : ''}
          ${j.links?.preview ? `<a href="${j.links.preview}" target="_blank" rel="noopener">Preview 16 khung</a>` : ''}
          <a href="${j.links?.prompt}" target="_blank" rel="noopener">Prompt</a>
          ${j.links?.brief ? `<a href="${j.links.brief}" target="_blank" rel="noopener">Brief</a>` : ''}
          ${['waiting_agent', 'error', 'done'].includes(j.status) ? `<button data-render="${j.id}">${j.status === 'done' ? 'Render lại' : 'Render'}</button>` : ''}
        </div>
        ${j.log?.length ? `<details class="log"><summary>Log (${j.log.length} dòng)</summary><pre>${esc(j.log.join('\n'))}</pre></details>` : ''}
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
  $('#q').addEventListener('input', renderGrid);
  $('#readyOnly').addEventListener('change', renderGrid);
  document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
    cat = c.dataset.cat;
    document.querySelectorAll('.chip').forEach((x) => { x.classList.toggle('on', x === c); x.setAttribute('aria-checked', x === c); });
    renderGrid();
  }));
  $('#content').addEventListener('input', updateGo);
  $('#go').addEventListener('click', submit);
  $('#vClose').addEventListener('click', closeViewer);
  $('#viewer').addEventListener('cancel', (e) => { e.preventDefault(); closeViewer(); });
  $('#jobs').addEventListener('click', (e) => { const b = e.target.closest('[data-render]'); if (b) { b.disabled = true; rerender(b.dataset.render); } });

  function updateWhen() {
    const v = $('#runAt').value;
    const btn = $('#go').querySelector('span');
    if (!btn.closest('.busy')) btn.textContent = v ? 'Hẹn dựng video' : 'Dựng video';
    $('#clearAt').hidden = !v;
  }
  $('#runAt').addEventListener('input', updateWhen);
  $('#clearAt').addEventListener('click', () => { $('#runAt').value = ''; updateWhen(); });
  updateWhen();

  let cfg = {};
  const modeHint = () => {
    const m = $('#mode').value;
    $('#modeHint').textContent = {
      auto: `Tự động: đang dùng ${MODE_LABEL[cfg.autoResolves] || '…'}.`,
      api: 'Gọi Claude API bằng khoá trong .env (tốn tiền theo token, ghi chi phí vào job).',
      claude: 'Chạy Claude Code trên máy này (dùng gói Claude của mày).',
      manual: 'Chỉ tạo đề bài; agent bên ngoài (MCP/CLI) viết cảnh rồi gọi render.',
    }[m] + (cfg.outputDir ? ' Xong sẽ chép MP4 ra thư mục xuất.' : '');
  };
  $('#mode').addEventListener('change', modeHint);
  fetch('/api/config').then((r) => r.json()).then((c) => {
    cfg = c;
    $('#mode').value = c.defaultMode;
    if (!c.claudeAvailable) $('#mode').querySelector('[value=claude]').disabled = true;
    if (!c.apiAvailable) $('#mode').querySelector('[value=api]').disabled = true;
    modeHint();
  }).catch(() => {});
  loadTemplates();
  loadJobs();
})();
