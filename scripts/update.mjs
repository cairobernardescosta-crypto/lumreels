#!/usr/bin/env node
// Kiểm bản mới trên GitHub trước khi chạy app (npm start gọi qua "prestart").
//   node scripts/update.mjs          : kiểm, có bản mới thì hỏi cập nhật (mặc định Có)
//   node scripts/update.mjs --json   : chỉ kiểm, in JSON (server dùng để hiện thông báo trong giao diện)
//   node scripts/update.mjs --yes    : có bản mới thì cập nhật luôn, không hỏi
// Bỏ qua: LUMREELS_SKIP_UPDATE=1. Máy không có mạng / không phải bản clone git thì bỏ qua êm, app vẫn chạy.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TRUSTED_REPOSITORY = 'https://github.com/cairobernardescosta-crypto/lumreels.git';
const gitAt = (cwd, args, timeout = 15000) => spawnSync('git', args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
const git = (args, timeout = 15000) => gitAt(ROOT, args, timeout);

export function normalizeGitRemote(value = '') {
  return String(value).trim()
    .replace(/^git@github\.com:/i, 'https://github.com/')
    .replace(/^ssh:\/\/git@github\.com\//i, 'https://github.com/')
    .replace(/^git\+https:\/\//i, 'https://')
    .replace(/\.git\/?$/i, '')
    .replace(/\/$/, '')
    .toLowerCase();
}
export function isTrustedUpdateRemote(value, trustedRepo = TRUSTED_REPOSITORY) {
  return !!value && normalizeGitRemote(value) === normalizeGitRemote(trustedRepo);
}
export function isAllowedUpdateBranch(branch, allowNonMain = process.env.LUMREELS_ALLOW_NON_MAIN_UPDATE === '1') {
  return branch === 'main' || (allowNonMain && /^[A-Za-z0-9._/-]+$/.test(branch));
}

export function checkUpdate({ fetch = true, root = ROOT, trustedRepo = TRUSTED_REPOSITORY, allowNonMain } = {}) {
  if (!fs.existsSync(path.join(root, '.git'))) return { ok: false, reason: 'Não é uma instalação Git, não é possível verificar atualizações' };
  const run = (args, timeout = 15000) => gitAt(root, args, timeout);
  if (run(['--version'], 5000).status !== 0) return { ok: false, reason: 'Máquina sem Git' };
  const remote = run(['remote', 'get-url', 'origin'], 5000);
  if (remote.status !== 0 || !isTrustedUpdateRemote(remote.stdout.trim(), trustedRepo)) {
    return { ok: false, reason: 'Origem do repositório não corresponde ao fork oficial configurado; atualização automática bloqueada' };
  }
  const current = run(['branch', '--show-current'], 5000);
  const branch = current.stdout.trim();
  if (current.status !== 0 || !branch || !isAllowedUpdateBranch(branch, allowNonMain)) {
    return { ok: false, reason: 'Atualização automática permitida somente na branch main; branches de desenvolvimento exigem autorização explícita' };
  }
  const upstream = run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], 5000);
  if (upstream.status !== 0 || upstream.stdout.trim() !== `origin/${branch}`) {
    return { ok: false, reason: 'A branch atual não acompanha a branch correspondente do remoto origin' };
  }
  if (fetch) {
    const f = run(['fetch', '--quiet', '--no-tags', 'origin'], 20000);
    if (f.status !== 0) return { ok: false, reason: 'Não foi possível buscar atualizações do fork configurado' };
  }
  const target = `origin/${branch}`;
  const behind = Number(run(['rev-list', '--count', `HEAD..${target}`]).stdout.trim()) || 0;
  const ahead = Number(run(['rev-list', '--count', `${target}..HEAD`]).stdout.trim()) || 0;
  const dirty = run(['status', '--porcelain', '--untracked-files=all']).stdout.trim().length > 0;
  const changes = behind ? run(['log', '--format=%s', '-n', '8', `HEAD..${target}`]).stdout.trim().split(/\r?\n/).filter(Boolean) : [];
  return { ok: true, branch, behind, ahead, dirty, upstream: upstream.stdout.trim(), changes, checkedAt: new Date().toISOString() };
}

export function applyUpdate(log = console.log, options = {}) {
  const root = options.root || ROOT;
  const state = checkUpdate({ ...options, root, fetch: false });
  if (!state.ok) return { ok: false, error: state.reason };
  if (state.dirty || state.ahead) return { ok: false, error: 'Há alterações locais ou commits próprios; atualização automática bloqueada' };
  if (!state.behind) return { ok: true, files: 0 };
  const run = (args, timeout = 15000) => gitAt(root, args, timeout);
  const before = run(['rev-parse', 'HEAD']).stdout.trim();
  const pull = run(['pull', '--ff-only', '--quiet', 'origin', state.branch], 120000);
  if (pull.status !== 0) return { ok: false, error: (pull.stderr || pull.stdout || '').trim().slice(-400) };
  const changed = run(['diff', '--name-only', before, 'HEAD']).stdout.split(/\r?\n/);
  if (changed.some((f) => f === 'package.json' || f === 'package-lock.json')) {
    log('Dependências alteradas, executando npm ci…');
    const npm = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', timeout: 15 * 60 * 1000 });
    if (npm.status !== 0) return { ok: false, error: 'npm ci falhou. Verifique package-lock.json e execute npm ci manualmente.' };
  }
  return { ok: true, files: changed.filter(Boolean).length };
}

function ask(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const t = setTimeout(() => { rl.close(); console.log('(không trả lời sau 30 giây, chạy bản hiện tại)'); resolve(false); }, 30000);
    rl.question(q, (a) => { clearTimeout(t); rl.close(); resolve(!/^\s*(n|no|k|không|khong)\s*$/i.test(a)); });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--json')) { process.stdout.write(JSON.stringify(checkUpdate())); return; }
  if (process.env.LUMREELS_SKIP_UPDATE === '1') return;
  console.log('LumReels: đang kiểm bản mới trên GitHub…');
  const r = checkUpdate();
  if (!r.ok) { console.log(`  Bỏ qua kiểm bản mới: ${r.reason}.`); return; }
  if (!r.behind) { console.log('  Đang dùng bản mới nhất.'); return; }
  console.log(`\n  ★ Có ${r.behind} cập nhật mới:`);
  for (const c of r.changes) console.log('    • ' + c);
  if (r.behind > r.changes.length) console.log(`    • … và ${r.behind - r.changes.length} thay đổi khác`);
  if (r.dirty || r.ahead) {
    console.log(`\n  Máy có ${r.dirty ? 'file đã sửa tay' : ''}${r.dirty && r.ahead ? ' và ' : ''}${r.ahead ? 'commit riêng chưa có trên GitHub' : ''}, nên không tự cập nhật.`);
    console.log('  Tự gộp bằng: git stash && git pull && git stash pop   (rồi npm install nếu cần)\n');
    return;
  }
  const yes = argv.includes('--yes') || process.env.LUMREELS_AUTO_UPDATE === '1' || (process.stdin.isTTY ? await ask('\n  Cập nhật ngay trước khi chạy? [Y/n] ') : false);
  if (!yes) { console.log('  Chạy bản hiện tại. Cập nhật sau bằng: git pull && npm install\n'); return; }
  const u = applyUpdate();
  if (u.ok) console.log(`  Đã cập nhật (${u.files} file). Đang khởi động bản mới…\n`);
  else console.log(`  Cập nhật lỗi: ${u.error}\n  Chạy bản hiện tại. Cập nhật tay: git pull && npm install\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.log('  Bỏ qua kiểm bản mới: ' + e.message); });
}
