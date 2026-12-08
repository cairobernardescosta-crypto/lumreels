// Khoá Anthropic người dùng nhập trong app (màn "Kiểm tra máy"), lưu ngoài repo: <LUMREELS_HOME|~/.lumreels>/credentials.json.
// Thứ tự ưu tiên (config.mjs áp lúc khởi động và mỗi lần lưu/xoá):
//   1. khoá nhập trong app (file này)  2. biến môi trường ANTHROPIC_API_KEY của tiến trình  3. ANTHROPIC_API_KEY trong .env ở gốc repo
// KHÔNG BAO GIỜ ghi khoá ra log/response: ra ngoài chỉ có 4 ký tự cuối (keyHint).
// File: POSIX chmod 600; Windows icacls bỏ quyền kế thừa, chỉ cấp cho người dùng hiện tại (+ SYSTEM).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const userHome = () => path.resolve(process.env.LUMREELS_HOME || path.join(os.homedir(), '.lumreels'));
export const credFile = () => path.join(userHome(), 'credentials.json');

/** Khoá trông hợp lệ về hình thức (không gọi mạng): 20–300 ký tự, không khoảng trắng, không ký tự điều khiển. */
export function keyShapeOk(k) {
  return typeof k === 'string' && /^[\x21-\x7e]{20,300}$/.test(k);
}
/** Chỉ 4 ký tự cuối, để người dùng nhận ra khoá nào đang dùng. */
export const keyHint = (k) => (k ? '…' + String(k).slice(-4) : null);
const fp = (k) => crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 16);

function readCred() {
  try { return JSON.parse(fs.readFileSync(credFile(), 'utf8')) || {}; } catch { return {}; }
}

/** Siết quyền file chỉ chủ sở hữu đọc/ghi. Trả true nếu làm được. */
function restrict(file) {
  if (process.platform !== 'win32') { try { fs.chmodSync(file, 0o600); return true; } catch { return false; } }
  const user = process.env.USERDOMAIN && process.env.USERNAME ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : process.env.USERNAME;
  if (!user) return false;
  const r = spawnSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:(R,W,D)`, '/grant:r', '*S-1-5-18:(F)'], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  // icacls can return 0 in restricted Windows containers without actually changing
  // inherited ACEs. Confirm the resulting ACL instead of trusting only the exit code.
  return r.status === 0 && credFileRestricted(file) === true;
}

/** File khoá có đang chỉ người dùng đọc được không: true | false | null (không có file / không kiểm được). */
export function credFileRestricted(file = credFile()) {
  if (!fs.existsSync(file)) return null;
  if (process.platform !== 'win32') { try { return (fs.statSync(file).mode & 0o077) === 0; } catch { return null; } }
  const r = spawnSync('icacls', [file], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  if (r.status !== 0) return null;
  const out = String(r.stdout || '');
  // còn quyền kế thừa (I) hoặc cấp cho nhóm rộng → chưa siết
  if (/\(I\)/.test(out) || /Everyone|\\Users:|Authenticated Users|BUILTIN\\/i.test(out) || /\*S-1-1-0|\*S-1-5-11|\*S-1-5-32-545/.test(out)) return false;
  return true;
}

/** Khoá đã lưu trong app, hoặc null. */
export function readUserKey() {
  const k = readCred().anthropicApiKey;
  return keyShapeOk(k) ? k : null;
}

/** Lưu khoá (ghi đè). Trả { hint, restricted }. */
export function saveUserKey(key) {
  const k = String(key || '').trim();
  if (!keyShapeOk(k)) throw new Error('Khoá không đúng dạng (20–300 ký tự, không có dấu cách)');
  fs.mkdirSync(userHome(), { recursive: true });
  const file = credFile();
  const data = { ...readCred(), anthropicApiKey: k, savedAt: new Date().toISOString() };
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  restrict(tmp);
  fs.renameSync(tmp, file);
  const restricted = restrict(file);
  return { hint: keyHint(k), restricted };
}

/** Xoá khoá đã lưu trong app (giữ các mục khác của credentials.json nếu có). */
export function removeUserKey() {
  const file = credFile();
  const data = readCred();
  if (!('anthropicApiKey' in data)) return false;
  delete data.anthropicApiKey; delete data.savedAt;
  if (Object.keys(data).length) { fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 }); restrict(file); }
  else fs.rmSync(file, { force: true });
  return true;
}

// ---- kiểm khoá bằng API rẻ nhất: GET /v1/models?limit=1 (không tốn token) ----
const cache = new Map(); // fingerprint → { at, result }
const CACHE_MS = 10 * 60 * 1000;

/**
 * Kiểm khoá với Anthropic. Trả { valid: true|false|null, status, code, checkedAt }
 *   valid null = không kết luận được (mất mạng, máy chủ lỗi, quá tải).
 *   code: ok | invalid (401) | forbidden (403) | rate_limited (429) | network | server | unknown
 * Không ném lỗi, không đưa khoá vào kết quả.
 */
export async function checkKey(key, { fresh = false, timeoutMs = 10000 } = {}) {
  if (!key) return { valid: false, status: null, code: 'missing', checkedAt: new Date().toISOString() };
  const f = fp(key);
  const hit = cache.get(f);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.result;
  const base = String(process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  let result;
  try {
    const r = await fetch(`${base}/v1/models?limit=1`, {
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const s = r.status;
    const code = s === 200 ? 'ok' : s === 401 ? 'invalid' : s === 403 ? 'forbidden' : s === 429 ? 'rate_limited' : s >= 500 ? 'server' : 'unknown';
    // 429: khoá đúng nhưng đang bị giới hạn → vẫn coi là hợp lệ
    result = { valid: s === 200 || s === 429 ? true : s === 401 || s === 403 ? false : null, status: s, code, checkedAt: new Date().toISOString() };
    try { await r.body?.cancel(); } catch { /* bỏ qua */ }
  } catch {
    result = { valid: null, status: null, code: 'network', checkedAt: new Date().toISOString() };
  }
  if (result.valid !== null) cache.set(f, { at: Date.now(), result });
  return result;
}
/** Kết quả kiểm gần nhất của 1 khoá (không gọi mạng), hoặc null. */
export function cachedCheck(key) {
  const hit = key && cache.get(fp(key));
  return hit && Date.now() - hit.at < CACHE_MS ? hit.result : null;
}
/** Ghi nhận khoá vừa bị API trả 401/403 lúc dựng (để Kiểm tra máy báo đúng mà không cần gọi lại). */
export function markKeyRejected(key, status) {
  if (key) cache.set(fp(key), { at: Date.now(), result: { valid: false, status, code: status === 403 ? 'forbidden' : 'invalid', checkedAt: new Date().toISOString() } });
}
