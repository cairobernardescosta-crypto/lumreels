// Số trong lời nói tiếng Việt: rút mọi giá trị số người nói THẬT SỰ nói ra (chữ số "12.990.000", "8GB", "6%",
// lẫn số đọc bằng chữ "mười hai triệu chín trăm", "một triệu rưỡi", "50 nghìn") để kiểm đồ hoạ không bịa số,
// và định dạng số kiểu Việt (1.234.567 · 12,99).

const DIGIT = { 'không': 0, 'một': 1, 'mốt': 1, 'hai': 2, 'ba': 3, 'bốn': 4, 'tư': 4, 'năm': 5, 'lăm': 5, 'nhăm': 5, 'sáu': 6, 'bảy': 7, 'bẩy': 7, 'tám': 8, 'chín': 9 };
const MULT = { 'nghìn': 1e3, 'ngàn': 1e3, 'k': 1e3, 'triệu': 1e6, 'tr': 1e6, 'củ': 1e6, 'tỷ': 1e9, 'tỉ': 1e9 };
const norm = (w) => String(w).toLowerCase().normalize('NFC').replace(/^[^\p{L}\p{N}%]+|[^\p{L}\p{N}%]+$/gu, '');

/** "12.990.000" → 12990000 · "12,99" → 12.99 · "1.5" → 1.5 · "4060" → 4060. null nếu không phải số. */
export function parseDigits(s) {
  const m = /^(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)/.exec(s);
  if (!m) return null;
  const raw = m[1];
  // nhóm nghìn: 12.990.000 / 300.000 / 1.500 (đúng 3 chữ số sau mỗi dấu); còn lại dấu là phần thập phân
  const v = /^\d{1,3}([.,]\d{3})+$/.test(raw) ? Number(raw.replace(/[.,]/g, '')) : Number(raw.replace(',', '.'));
  return Number.isFinite(v) ? { value: v, rest: s.slice(raw.length) } : null;
}

/**
 * Mọi giá trị số trong dãy chữ. Trả mảng {value, from, to} (chỉ số chữ trong mảng đầu vào).
 * Gồm: từng số đứng riêng, số ghép với hệ số (nghìn/triệu/tỷ/rưỡi), số đọc bằng chữ, và 2 số liền nhau ghép chữ số
 * ("40 60" → 4060, tên card hay bị máy nghe tách).
 */
export function extractNumbers(words) {
  const toks = words.map(norm);
  const out = [];
  const push = (value, from, to) => { if (Number.isFinite(value)) out.push({ value: +value.toPrecision(12), from, to }); };
  let k = 0;
  while (k < toks.length) {
    const t = toks[k];
    const d = parseDigits(t);
    const isWordNum = DIGIT[t] !== undefined || t === 'mười' || t === 'mươi' || t === 'trăm';
    if (!d && !isWordNum) { k++; continue; }
    // một cụm số: chữ số / chữ đọc số / hệ số liền nhau
    // prev: 'digit' (vừa có chữ số đơn) | 'tens' | 'hundred' | 'mult' | 'linh'
    let total = 0; let cur = 0; let last = 0; let lastMult = 0; let j = k; let any = false; let prev = '';
    for (; j < toks.length; j++) {
      const w = toks[j];
      const dg = parseDigits(w);
      if (dg) {
        if (any && prev === 'digit') break; // "40 60", "2 năm": 2 số liền nhau, không phải 1 cụm
        push(dg.value, j, j);
        cur += dg.value; last = dg.value; any = true; lastMult = 0; prev = 'digit';
        const unit = norm(dg.rest);
        if (MULT[unit]) { total = total < MULT[unit] ? (total + (cur || 1)) * MULT[unit] : total + (cur || 1) * MULT[unit]; cur = 0; lastMult = MULT[unit]; prev = 'mult'; }
        continue;
      }
      if (DIGIT[w] !== undefined) {
        if (any && prev === 'digit') break;
        if (w === 'năm' && !any) {
          // "năm" còn là "năm (year)": đứng đầu thì chỉ là số khi theo sau là mươi/trăm/hệ số
          const nx = toks[j + 1];
          if (!(nx in MULT || nx === 'mươi' || nx === 'trăm')) break;
        }
        if ((w === 'tư' || w === 'không') && !any) break;
        cur += DIGIT[w]; last = DIGIT[w]; any = true; lastMult = 0; prev = 'digit'; continue;
      }
      if (w === 'mười') { if (any && prev === 'digit') break; cur += 10; last = 10; any = true; lastMult = 0; prev = 'tens'; continue; }
      if (w === 'mươi' && prev === 'digit') { cur = cur - last + last * 10; last *= 10; prev = 'tens'; continue; }
      if (w === 'trăm' && prev === 'digit') { cur = cur - last + last * 100; last *= 100; lastMult = 100; prev = 'hundred'; continue; }
      if ((w === 'linh' || w === 'lẻ') && prev === 'hundred') { prev = 'linh'; continue; }
      if (MULT[w] && any && prev !== 'mult') {
        total = total < MULT[w] ? (total + cur) * MULT[w] : total + cur * MULT[w];
        cur = 0; last = 0; lastMult = MULT[w]; prev = 'mult'; continue;
      }
      if ((w === 'rưỡi' || w === 'rưởi') && lastMult) { total += lastMult / 2; lastMult = 0; prev = 'x'; continue; }
      if ((w === 'rưỡi' || w === 'rưởi') && prev === 'digit') { cur += 0.5; prev = 'x'; continue; } // "9 rưỡi" (triệu ngầm hiểu)
      break;
    }
    if (any) {
      const v = total + cur;
      push(v, k, Math.max(k, j - 1));
      if (cur && total) push(cur, k, j - 1);
    }
    // 2 số chữ số liền nhau → ghép ("40" "60" → 4060)
    const a = parseDigits(toks[k]); const b = parseDigits(toks[k + 1] || '');
    if (a && b && /^\d+$/.test(toks[k]) && /^\d+$/.test(toks[k + 1])) push(Number(toks[k] + toks[k + 1]), k, k + 1);
    k = Math.max(k + 1, j);
  }
  return out;
}

/** Số rút từ 1 chuỗi chữ (nhãn, ô bảng do LLM viết). */
export const numbersInText = (s) => extractNumbers(String(s).split(/\s+/).filter(Boolean)).map((x) => x.value);

/** v có "được nói ra" không: trùng 1 giá trị trong lời (cho phép đổi đơn vị nghìn/triệu/tỷ). */
export function spokenMatch(v, spoken) {
  if (!Number.isFinite(v)) return false;
  const eq = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
  for (const s of spoken) {
    if (eq(v, s)) return true;
    for (const m of [1e3, 1e6, 1e9]) if (eq(v * m, s) || eq(v, s * m)) return true;
  }
  return false;
}

/** Định dạng kiểu Việt: 12990000 → "12.990.000", 12.99 → "12,99". */
export function fmtVi(v, decimals = null) {
  if (!Number.isFinite(v)) return String(v);
  const dec = decimals ?? (Number.isInteger(v) ? 0 : Math.min(2, (String(v).split('.')[1] || '').length));
  const [i, f] = Math.abs(v).toFixed(dec).split('.');
  return (v < 0 ? '−' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (f ? ',' + f : '');
}
