// Chế độ "claude": chạy Claude Code headless (claude -p) trong thư mục job với quyền hẹp.
// KHÔNG dùng cờ bỏ qua quyền. Tool được phép: Read, Write, Edit, và đúng 2 lệnh node preview/render.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

export function findClaude() {
  if (process.env.CLAUDE_BIN && fs.existsSync(process.env.CLAUDE_BIN)) return process.env.CLAUDE_BIN;
  const which = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8' });
  const hit = (which.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  if (hit) return hit;
  const home = os.homedir();
  const cands = [path.join(home, '.local', 'bin', 'claude.exe'), path.join(home, '.local', 'bin', 'claude')];
  return cands.find((c) => fs.existsSync(c)) || null;
}

export const ALLOWED_TOOLS = [
  'Read',
  'Write',
  'Edit',
  'Bash(node ../../engine/preview.mjs:*)',
  'Bash(node ../../engine/render.mjs:*)',
];

export function claudeArgs({ maxTurns = 40 } = {}) {
  return [
    '-p',
    '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'default',
    '--allowedTools', ...ALLOWED_TOOLS,
    '--disallowedTools', 'WebFetch', 'WebSearch', 'Agent', 'NotebookEdit',
    '--setting-sources', 'project',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--max-turns', String(maxTurns),
  ];
}

/** Chạy claude headless, prompt qua stdin. Trả {ok, error?, result?}. */
export function runClaude(cwd, prompt, log = console.log, { timeoutMs = 25 * 60 * 1000 } = {}) {
  const bin = findClaude();
  if (!bin) return Promise.resolve({ ok: false, error: 'Không tìm thấy lệnh claude (đặt CLAUDE_BIN hoặc thêm vào PATH)' });
  return new Promise((resolve) => {
    log(`claude: ${bin} (cwd ${cwd})`);
    const p = spawn(bin, claudeArgs(), { cwd, windowsHide: true, env: (({ ANTHROPIC_API_KEY, ...e }) => e)(process.env) });
    const raw = fs.createWriteStream(path.join(cwd, 'claude.stream.jsonl'));
    let buf = '';
    let result = null;
    let errText = '';
    const timer = setTimeout(() => { log('claude: quá thời gian, dừng'); p.kill(); }, timeoutMs);
    p.stdout.on('data', (d) => {
      raw.write(d);
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'assistant') {
            for (const c of ev.message?.content || []) {
              if (c.type === 'tool_use') log(`claude → ${c.name} ${JSON.stringify(c.input).slice(0, 140)}`);
              else if (c.type === 'text' && c.text.trim()) log('claude: ' + c.text.trim().slice(0, 300));
            }
          } else if (ev.type === 'result') result = ev;
        } catch { /* dòng không phải JSON */ }
      }
    });
    p.stderr.on('data', (d) => { errText += d.toString(); });
    p.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: 'spawn claude lỗi: ' + e.message }); });
    p.on('close', (code) => {
      clearTimeout(timer);
      raw.end();
      if (errText.trim()) log('claude stderr: ' + errText.trim().slice(-1500));
      const sceneOk = fs.existsSync(path.join(cwd, 'scene', 'index.html'));
      if (code !== 0 || result?.is_error) {
        return resolve({ ok: false, error: `claude thoát mã ${code}: ${(result?.result || errText || '').toString().trim().slice(-800)}` });
      }
      if (!sceneOk) return resolve({ ok: false, error: 'claude chạy xong nhưng không có scene/index.html' });
      resolve({ ok: true, result: result?.result });
    });
    p.stdin.end(prompt);
  });
}
