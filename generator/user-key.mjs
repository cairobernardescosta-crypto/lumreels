// Kiểm khoá Anthropic cho màn "Kiểm tra máy". KHÔNG BAO GIỜ ghi khoá ra log/response: ra ngoài chỉ có 4 ký tự cuối (keyHint).
import crypto from 'node:crypto';

/** Chỉ 4 ký tự cuối, để người dùng nhận ra khoá nào đang dùng. */
export const keyHint = (k) => (k ? '…' + String(k).slice(-4) : null);
const fp = (k) => crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 16);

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
