#!/usr/bin/env node
// CLI cho người và AI agent.
//   node cli.mjs make --template 009 --content <file|chuỗi> [--duration 8] [--mode manual|agent|claude|api|auto] [--at 2026-11-28T07:00] [--json]
//   node cli.mjs run-due            (chạy các job hẹn giờ đã tới giờ — cho Windows Task Scheduler)
//   node cli.mjs render <jobId> [--quality draft|looks|delivery] [--audio file]
//   node cli.mjs audio <jobId> [--export]   (trộn + ghép tiếng theo scene/audio.json, không render lại hình)
//   node cli.mjs list [--json]
//   node cli.mjs show <jobId>
//   node cli.mjs templates [--json]
import fs from 'node:fs';
import { createJob, runJob, renderJob, runDue, listJobs, readJob, readLog, jobPaths, loadCatalog, hasGuidance, exportOutput } from './generator/jobs.mjs';
import { parseArgs, probe } from './engine/lib.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const { pos, opt } = parseArgs(rest);
const out = (o) => console.log(opt.json ? JSON.stringify(o, null, 2) : o);

function usage() {
  console.log(`LumReels CLI
  make --template <id> --content <file|chuỗi> [--duration 8] [--mode manual|claude|api|auto] [--at <giờ>] [--json]
       manual (mặc định): ghi jobs/<id>/PROMPT.md, job ở trạng thái waiting_agent. Agent viết
                          jobs/<id>/brief.json + scene/index.html rồi gọi: node cli.mjs render <id>
       claude: chạy Claude Code headless sinh cảnh, rồi tự render.
       api: gọi Anthropic API (ANTHROPIC_API_KEY trong .env). auto: api → claude → manual.
       --at 2026-11-28T07:00 : hẹn giờ (giờ máy). Job ở trạng thái scheduled; server đang bật tự chạy,
                              hoặc Task Scheduler gọi: node cli.mjs run-due
  run-due              chạy mọi job hẹn giờ đã tới giờ
  run <jobId>          chạy trọn 1 job (sinh cảnh + render), bỏ qua giờ hẹn
  render <jobId> [--quality draft|looks|delivery] [--audio file]   preview.jpg + out.mp4
                       (có scene/audio.json thì tự trộn nhạc + sfx + lời và ghép vào out.mp4)
  audio <jobId> [--export] [--json]   chỉ trộn tiếng theo scene/audio.json và ghép vào out.mp4 đã có,
                       KHÔNG render lại hình (bản không tiếng giữ ở out.silent.mp4). --export: chép ra OUTPUT_DIR
  list [--json]        danh sách job
  show <jobId>         trạng thái + log + đường dẫn
  templates [--json]   mẫu nào đã có guidance`);
}

try {
  if (cmd === 'make') {
    if (!opt.template || !opt.content) { usage(); process.exit(2); }
    const c = String(opt.content);
    const content = fs.existsSync(c) && fs.statSync(c).isFile() ? fs.readFileSync(c, 'utf8') : c;
    const mode = opt.mode || process.env.VIDEOAI_CLI_MODE || 'manual';
    const job = createJob({ templateId: String(opt.template), content, durationS: Number(opt.duration) || 8, mode, runAt: opt.at, source: 'cli' });
    const p = jobPaths(job.id);
    const done = await runJob(job.id);
    if (opt.json) out({ ...done, paths: p });
    else {
      console.log(`job: ${job.id}  trạng thái: ${done.status}`);
      if (done.status === 'scheduled') console.log(`Hẹn chạy lúc: ${new Date(done.runAt).toLocaleString('vi-VN')} — server đang bật sẽ tự chạy, hoặc: node cli.mjs run-due`);
      else if (done.status === 'waiting_agent') {
        console.log(`Prompt: ${p.prompt}\nViết: ${p.scene}\\index.html (+ brief.json)\nRồi chạy: node cli.mjs render ${job.id}`);
      } else if (done.status === 'done') console.log(`MP4: ${p.mp4}\nPreview: ${p.preview}`);
      else if (done.error) console.log('Lỗi: ' + done.error);
    }
    process.exit(done.status === 'error' ? 1 : 0);
  } else if (cmd === 'render') {
    if (!pos[0]) { usage(); process.exit(2); }
    const done = await renderJob(pos[0], { quality: opt.quality || 'looks', audio: opt.audio });
    const p = jobPaths(pos[0]);
    if (opt.json) out({ ...done, paths: p });
    else {
      console.log(`job: ${done.id}  trạng thái: ${done.status}${done.error ? '  lỗi: ' + done.error : ''}`);
      if (done.status === 'done') console.log(`MP4: ${p.mp4}\nPreview: ${p.preview}`);
    }
    process.exit(done.status === 'done' ? 0 : 1);
  } else if (cmd === 'audio') {
    // Chỉ trộn + ghép tiếng theo scene/audio.json vào video đã render, KHÔNG render lại hình.
    if (!pos[0]) { usage(); process.exit(2); }
    const p = jobPaths(pos[0]);
    const silent = p.mp4.replace(/\.mp4$/i, '.silent.mp4');
    if (!fs.existsSync(p.mp4) && !fs.existsSync(silent)) { console.error(`Chưa có ${p.mp4}: render trước (node cli.mjs render ${pos[0]})`); process.exit(1); }
    // out.mp4 chưa có tiếng (vừa render xong) → nó là bản hình mới nhất: chép thành out.silent.mp4
    const hasAudio = fs.existsSync(p.mp4) && (await probe(p.mp4))?.streams?.some((s) => !s.width);
    if (fs.existsSync(p.mp4) && (!hasAudio || !fs.existsSync(silent))) fs.copyFileSync(p.mp4, silent);
    const { addAudio } = await import('./engine/audio/mix.mjs');
    const res = await addAudio(p.scene, silent, p.mp4, { log: (l) => console.log(l), seedKey: pos[0] });
    if (opt.export) { const j = readJob(pos[0]); if (j) exportOutput(j, (l) => console.log(l)); }
    if (opt.json) out({ ...res, silent });
    else console.log(`MP4: ${p.mp4}\nKhông tiếng: ${silent}${res.warnings.length ? `\n${res.warnings.length} cảnh báo âm thanh (xem trên)` : ''}`);
    process.exit(0);
  } else if (cmd === 'run') {
    // Chạy trọn 1 job (sinh cảnh theo chế độ + render). MCP dùng lệnh này ở tiến trình tách riêng.
    if (!pos[0]) { usage(); process.exit(2); }
    const done = await runJob(pos[0], { force: true });
    if (opt.json) out(done); else console.log(`job: ${done.id}  trạng thái: ${done.status}${done.error ? '  lỗi: ' + done.error : ''}`);
    process.exit(done.status === 'error' ? 1 : 0);
  } else if (cmd === 'run-due') {
    const res = await runDue({ log: (l) => console.log(l) });
    if (opt.json) out(res); else if (!res.length) console.log('Không có job hẹn giờ nào tới giờ.'); else for (const r of res) console.log(`${r.id}  ${r.status}${r.error ? '  ' + r.error : ''}`);
    process.exit(res.some((r) => r.status === 'error') ? 1 : 0);
  } else if (cmd === 'list') {
    const jobs = listJobs();
    if (opt.json) out(jobs);
    else for (const j of jobs) console.log(`${j.id}  ${j.status.padEnd(13)} ${j.templateId}  ${j.content.slice(0, 50).replace(/\s+/g, ' ')}`);
  } else if (cmd === 'show') {
    const j = readJob(pos[0] || '');
    if (!j) { console.error('Không thấy job'); process.exit(1); }
    out({ ...j, paths: jobPaths(j.id), log: readLog(j.id, 40) });
  } else if (cmd === 'templates') {
    const list = loadCatalog().map((t) => ({ id: t.id, name: t.name, category: t.category, genre: t.genre, technique: t.technique, difficulty: t.difficulty, guidance: hasGuidance(t.id) }));
    if (opt.json) out(list);
    else for (const t of list) console.log(`${t.id} ${t.guidance ? '✓' : ' '} [${t.category}] ${t.name}`);
  } else usage();
} catch (e) {
  console.error('Lỗi: ' + e.message);
  process.exit(1);
}
