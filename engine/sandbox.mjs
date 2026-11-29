// Khoá engine khi dựng cảnh do AI viết (THIET-KE gói mẫu, luật L1–L4).
//  - restrictMode(): cờ LUMREELS_RESTRICT = all | community | off (mặc định xem DEFAULT_RESTRICT).
//  - assertJail(): khi có LUMREELS_JAIL (runClaude đặt cho tiến trình Claude), thư mục cảnh và file ra của
//    preview/render phải nằm trong jail, sai thì thoát mã 2 (L3).
//  - withCsp(): chèn <meta CSP> + script chặn điều hướng/popup vào index.html trong lúc HyperFrames chạy,
//    xong trả lại nguyên bản + mtime (L4). Đây là lớp chặn Internet công khai.
//  - offlineEnv(): bật mạng hạn chế của HyperFrames: Chromium không tới được địa chỉ nội bộ (127.0.0.1 cổng khác,
//    LAN). KHÔNG chặn được Internet công khai qua http (ĐÃ THỬ, packs/test/t3-network.mjs).
import fs from 'node:fs';
import path from 'node:path';

/** Mặc định khi không đặt LUMREELS_RESTRICT. Đổi sau khi chạy 3 job đối chứng (THIET-KE §7, §9). */
export const DEFAULT_RESTRICT = 'all';
export const RESTRICT_MODES = ['all', 'community', 'off'];

/** 'all' (mọi mẫu chạy khoá) | 'community' (chỉ mẫu không phải gốc) | 'off' (như cũ, không khoá). */
export function restrictMode(env = process.env) {
  const v = String(env.LUMREELS_RESTRICT ?? '').trim().toLowerCase();
  return RESTRICT_MODES.includes(v) ? v : DEFAULT_RESTRICT;
}
/** Job của mẫu nguồn `source` ('builtin' | 'local' | 'pack') có chạy khoá không. Mẫu không phải gốc: luôn khoá, kể cả cờ = off. */
export function isRestrictedSource(source = 'builtin', env = process.env) {
  if (source !== 'builtin') return true;
  return restrictMode(env) === 'all';
}
/** CSP + Chromium không mạng có bật không: luôn bật, trừ khi cờ = off và cảnh không thuộc job chạy khoá. */
export function lockEngine(restricted = false, env = process.env) {
  return !!restricted || restrictMode(env) !== 'off';
}

export const CSP = "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'";
// CSP không chặn điều hướng (location=, window.open) và HyperFrames không khoá được Chromium khỏi Internet công khai
// (đã thử: PRODUCER_RESTRICT_PAGE_NETWORK chỉ chặn địa chỉ nội bộ; ảnh http công khai vẫn tải được) → thêm script chặn
// điều hướng bằng Navigation API + vô hiệu window.open, chạy TRƯỚC mọi script của cảnh.
const GUARD = `(function(){try{navigation.addEventListener('navigate',function(e){if(e.cancelable&&!e.hashChange)e.preventDefault();});}catch(_){}`
  + `var no=function(){return null;};try{Object.defineProperty(window,'open',{value:no,writable:false,configurable:false});}catch(_){}`
  + `try{Object.defineProperty(HTMLIFrameElement.prototype,'contentWindow',{get:function(){return null;},configurable:false});}catch(_){}`
  // iframe about:blank có window.open riêng (frames[0].open) → createElement('iframe'|'frame'|'object'|'embed') ra <div>.
  // Còn hở: iframe chèn bằng innerHTML; chặn thêm bằng lintScene (restricted) + khoá mạng nội bộ của HyperFrames.
  + `try{var ce=Document.prototype.createElement,bad=/^(i?frame|object|embed|portal|fencedframe)$/i;Object.defineProperty(Document.prototype,'createElement',{value:function(n,o){return ce.call(this,bad.test(String(n))?'div':n,o);},writable:false,configurable:false});}catch(_){}})();`;
const CSP_TAG = `<meta http-equiv="Content-Security-Policy" content="${CSP}" data-lumreels-csp="1"><script data-lumreels-csp="1">${GUARD}</script>`;
const CSP_RE = /<meta[^>]*data-lumreels-csp="1"[^>]*><script data-lumreels-csp="1">[\s\S]*?<\/script>\s*/gi;

/**
 * Chèn thẻ CSP vào đầu tài liệu (ngay sau <!doctype>, trước mọi thẻ khác, kể cả script đặt trước <head>).
 * Trình duyệt áp mọi CSP cùng lúc (giao của các chính sách), nên cảnh tự thêm CSP lỏng hơn cũng không nới được.
 */
export function injectCsp(html) {
  const clean = html.replace(CSP_RE, '');
  const m = /^﻿?\s*<!doctype[^>]*>/i.exec(clean);
  if (m) return clean.slice(0, m[0].length) + '\n' + CSP_TAG + clean.slice(m[0].length);
  return CSP_TAG + '\n' + clean;
}

/** Chạy fn() trong lúc index.html của cảnh mang CSP; xong thì trả lại đúng byte + mtime cũ (Claude đang sửa file này). */
export async function withCsp(sceneDir, fn, on = true) {
  if (!on) return fn();
  const file = path.join(sceneDir, 'index.html');
  let orig = null;
  let st = null;
  try { orig = fs.readFileSync(file); st = fs.statSync(file); } catch { return fn(); }
  fs.writeFileSync(file, injectCsp(orig.toString('utf8')));
  try {
    return await fn();
  } finally {
    try { fs.writeFileSync(file, orig); fs.utimesSync(file, st.atime, st.mtime); } catch { /* bỏ qua */ }
  }
}

/** Biến môi trường cho HyperFrames để Chromium không ra mạng. on = lockEngine(restricted). */
export function offlineEnv(on = true) {
  if (!on) return {};
  return {
    PRODUCER_RESTRICT_PAGE_NETWORK: '1',
    // proxy ngược của HyperFrames chĩa vào cổng chết 9. ĐÃ THỬ (packs/test/t3): ảnh http lẫn https công khai VẪN tải được
    // (lệnh snapshot không đi qua proxy này) → lớp này chỉ chắc với địa chỉ nội bộ; chặn Internet công khai là việc của
    // CSP + script chặn (withCsp). Giữ biến này phòng khi bản HyperFrames sau tôn trọng nó.
    HYPERFRAMES_CAPTURE_PROXY: 'http://127.0.0.1:9',
  };
}

/** Mã thoát khi vi phạm jail (preview.mjs / render.mjs bắt lỗi này và process.exit(2)). */
export class JailError extends Error {
  constructor(msg) { super(msg); this.code = 'LUMREELS_JAIL'; }
}
function real(p) {
  // file chưa có (vd -o preview.jpg lần đầu): realpath thư mục cha gần nhất có thật + phần còn lại
  let cur = path.resolve(p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest.reverse()); } catch { /* chưa có */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    rest.push(path.basename(cur));
    cur = up;
  }
}
function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
/** Có LUMREELS_JAIL: mọi đường dẫn (thư mục cảnh, file ra) phải nằm trong jail sau realpath. Sai → JailError. */
export function assertJail(paths, env = process.env) {
  const jail = env.LUMREELS_JAIL;
  if (!jail) return;
  const j = real(jail);
  for (const p of paths.filter(Boolean)) {
    const r = real(p);
    if (!inside(r, j)) throw new JailError(`Đường dẫn ngoài thư mục job bị chặn: ${p}`);
  }
}

/** Biến môi trường mang bí mật: bỏ khỏi env của tiến trình Claude / HyperFrames (L2). */
export function stripSecrets(env = process.env, { keep = [] } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL/i.test(k) && !keep.includes(k)) continue;
    out[k] = v;
  }
  return out;
}
