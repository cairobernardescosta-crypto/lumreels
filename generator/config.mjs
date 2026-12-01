// Đọc .env ở gốc (không ghi đè biến môi trường đã có). KHÔNG bao giờ in/log giá trị khoá.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyHint } from './user-key.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function loadEnvFile() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const raw of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
const keyFromEnv = !!process.env.ANTHROPIC_API_KEY;
loadEnvFile();
const keySource = process.env.ANTHROPIC_API_KEY ? (keyFromEnv ? 'env' : 'dotenv') : null;
/** { present, source: env|dotenv|null, hint: '…abcd' } — không bao giờ có khoá đầy đủ. */
export function keyInfo() {
  const k = process.env.ANTHROPIC_API_KEY;
  return { present: !!k, source: k ? keySource : null, hint: keyHint(k) };
}

export const config = {
  root: ROOT,
  hasApiKey: () => !!process.env.ANTHROPIC_API_KEY,
  genModel: () => process.env.GEN_MODEL || 'claude-haiku-5-5',
  reviewModel: () => process.env.REVIEW_MODEL || 'claude-opus-5-5',
  maxReviewRounds: () => Math.max(0, Math.min(2, Number(process.env.REVIEW_ROUNDS ?? 2))),
  outputDir: () => (process.env.OUTPUT_DIR ? path.resolve(ROOT, process.env.OUTPUT_DIR) : null),
};

// Giá USD / 1 triệu token (bảng giá Anthropic, cập nhật 2026-11). Model lạ → dùng giá Opus để ước trên.
export const PRICES = {
  'claude-haiku-5-5': { in: 0.10, out: 0.50, cacheRead: 0.01 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.10 },
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.20 },
  'claude-fable-5-2': { in: 8, out: 40, cacheRead: 0.20 },
};
// Model viết cảnh theo job. 'auto' = đề xuất theo mẫu: 3D/shader → Opus, 2D → Sonnet (rẻ hơn, đủ tốt cho DOM/SVG/Canvas).
export const MODEL_IDS = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };
export const MODEL_CHOICES = ['auto', 'opus', 'sonnet', 'haiku'];
export function isHeavyTechnique(technique = []) {
  return (Array.isArray(technique) ? technique : [technique]).some((t) => /three|webgl|shader/i.test(String(t)));
}
export function recommendModel(technique) { return isHeavyTechnique(technique) ? 'opus' : 'sonnet'; }
/** choice (auto|opus|sonnet|haiku|id đầy đủ) → { choice, alias, id, why } */
export function resolveModel(choice, technique) {
  const c = String(choice || 'auto').toLowerCase().trim();
  if (c === 'auto' || !c) {
    const alias = recommendModel(technique);
    return { choice: 'auto', alias, id: MODEL_IDS[alias], why: alias === 'opus' ? 'mẫu 3D/shader' : 'mẫu 2D' };
  }
  if (MODEL_IDS[c]) return { choice: c, alias: c, id: MODEL_IDS[c], why: 'người dùng chọn' };
  if (/^claude-[\w.-]+$/.test(c)) return { choice: c, alias: c, id: c, why: 'người dùng chọn' };
  throw new Error(`Model không hợp lệ: ${choice} (auto|opus|sonnet|haiku)`);
}

export function costOf(model, usage) {
  const p = PRICES[model] || PRICES['claude-opus-5-5'];
  const inTok = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25;
  const cr = usage.cache_read_input_tokens || 0;
  return (inTok * p.in + cr * p.cacheRead + (usage.output_tokens || 0) * p.out) / 1e6;
}
