// Tuỳ chọn âm thanh của job (dùng chung CLI / REST / MCP / UI):
//   audio: { music: <style>|"auto"|"none", voice: <tên giọng>|"auto"|"none", sfx: true|false }
// "auto" = để AI chọn theo §9 guidance và viết scene/audio.json. Lúc trộn, tuỳ chọn cố định ghi đè audio.json.
import { spawnSync } from 'node:child_process';
import { MUSIC_STYLES, MUSIC_LIST } from './music.mjs';

const PY = process.env.LUMREELS_PYTHON || 'python';

/** Giọng VieNeu v3 Turbo có sẵn (preset). */
export const VIENEU_VOICES = [
  ['Hải Đăng', 'nam', 'Bắc', 'tự nhiên (mặc định)'], ['Thiện Minh', 'nam', 'Bắc', 'kể chuyện, trầm'], ['Xuân Vĩnh', 'nam', 'Bắc', 'tự nhiên'],
  ['Quốc Tuấn', 'nam', 'Bắc', 'tự nhiên'], ['Phạm Tuyên', 'nam', 'Bắc', 'tự nhiên'], ['Adam bựa', 'nam', 'Bắc', 'lầy'],
  ['Minh Đức', 'nam', 'Bắc', 'tin tức'], ['Thanh Bình', 'nam', 'Bắc', 'kể chuyện'], ['Quang Sơn', 'nam', 'Trung', 'tự nhiên'],
  ['Thái Sơn', 'nam', 'Nam', 'kể chuyện'], ['Đức Trí', 'nam', 'Nam', 'đọc truyện'],
  ['Trúc Ly', 'nữ', 'Bắc', 'tự nhiên'], ['Ngọc Huyền', 'nữ', 'Bắc', 'tự nhiên'], ['Đoan Trang', 'nữ', 'Bắc', 'tự nhiên'],
  ['Mai Anh', 'nữ', 'Bắc', 'tin tức'], ['Ngọc Linh', 'nữ', 'Bắc', 'kể chuyện'], ['Quỳnh Anh', 'nữ', 'Bắc', 'đọc truyện'],
  ['Ngọc Trân', 'nữ', 'Trung', 'tự nhiên'], ['Thùy Dung', 'nữ', 'Nam', 'tin tức'], ['Mỹ Duyên', 'nữ', 'Nam', 'đọc truyện'],
].map(([name, gender, region, style]) => ({ id: name, name, gender, region, style, engine: 'vieneu' }));
export const EDGE_VOICES = [
  { id: 'edge:vi-VN-HoaiMyNeural', name: 'Hoài My (edge-tts)', gender: 'nữ', region: 'Bắc', style: 'cần mạng', engine: 'edge' },
  { id: 'edge:vi-VN-NamMinhNeural', name: 'Nam Minh (edge-tts)', gender: 'nam', region: 'Bắc', style: 'cần mạng', engine: 'edge' },
];
export const VOICE_SAMPLE_TEXT = 'Xin chào, đây là giọng đọc thử của Lumfin.';

const hasPyModule = (m) => spawnSync(PY, ['-c', `import importlib.util,sys;sys.exit(0 if importlib.util.find_spec('${m}') else 1)`], { windowsHide: true, timeout: 20000 }).status === 0;
let tools = null;
/** Máy có VieNeu / edge-tts không (kiểm 1 lần mỗi tiến trình). */
export function ttsAvailable(refresh = false) {
  if (!tools || refresh) tools = { vieneu: hasPyModule('vieneu'), edge: hasPyModule('edge_tts') };
  return tools;
}

/** { engine, speaker } cho 1 giá trị voice. VieNeu không có trên máy → rơi về edge-tts cùng giới. */
export function voiceEngine(voice) {
  if (String(voice).startsWith('edge:')) return { engine: 'edge', speaker: voice.slice(5) };
  if (!ttsAvailable().vieneu) {
    const v = VIENEU_VOICES.find((x) => x.id === voice);
    return { engine: 'edge', speaker: v?.gender === 'nữ' ? 'vi-VN-HoaiMyNeural' : 'vi-VN-NamMinhNeural' };
  }
  return { engine: 'vieneu', speaker: voice };
}

/** Chuẩn hoá + kiểm tuỳ chọn. Thiếu trường → auto / auto / true. */
export function normalizeAudioPrefs(a) {
  if (a === undefined || a === null || a === '') return { music: 'auto', voice: 'auto', sfx: true };
  if (typeof a !== 'object') throw new Error('audio phải là object { music, voice, sfx }');
  const music = String(a.music ?? 'auto').trim() || 'auto';
  if (!['auto', 'none', ...MUSIC_STYLES].includes(music)) throw new Error(`audio.music "${music}" không có (auto | none | ${MUSIC_STYLES.join(' | ')})`);
  const voice = String(a.voice ?? 'auto').trim() || 'auto';
  const known = ['auto', 'none', ...VIENEU_VOICES.map((v) => v.id), ...EDGE_VOICES.map((v) => v.id)];
  if (!known.includes(voice) && !/^edge:vi-VN-\w+Neural$/.test(voice)) throw new Error(`audio.voice "${voice}" không có (auto | none | tên giọng: ${VIENEU_VOICES.map((v) => v.id).join(', ')})`);
  const sfx = a.sfx === undefined ? true : !(a.sfx === false || a.sfx === 'false' || a.sfx === 0 || a.sfx === '0');
  return { music, voice, sfx };
}

/** Đoán style nhạc từ §9 "Âm thanh" của guidance (dùng khi AI không viết audio.json). */
export function styleFromGuidance(md = '') {
  const s = (String(md).match(/##\s*9\.[^\n]*\n([\s\S]*?)(\n##\s|$)/) || [, String(md)])[1].toLowerCase();
  if (/8-?bit|chiptune|pixel|game cũ/.test(s)) return 'retro-8bit';
  if (/trailer|dàn dây|trống trận|hùng tráng|điện ảnh|epic|orchestr/.test(s)) return 'epic';
  if (/căng|hồi hộp|drone|bí ẩn|rùng|kinh dị|thriller|suspense/.test(s)) return 'tense';
  if (/lo-?fi|piano|ấm|nhẹ nhàng|chill|thư giãn|acoustic/.test(s)) return 'chill';
  if (/vui nhộn|tung tăng|marimba|hoạt hình|ukulele|trẻ con|hài|playful|xylophone/.test(s)) return 'playful';
  return 'upbeat';
}

/**
 * Áp tuỳ chọn lên spec audio.json (spec có thể null = AI chưa viết). Trả spec mới hoặc null nếu không có gì để trộn.
 * prefs.fallbackStyle: style dùng khi music "auto" mà spec không có nhạc.
 */
export function applyAudioPrefs(spec, prefs) {
  if (!prefs) return spec;
  const p = normalizeAudioPrefs(prefs);
  const out = spec ? JSON.parse(JSON.stringify(spec)) : { music: null, sfx: [], voice: null };
  if (p.music === 'none') out.music = null;
  else if (p.music !== 'auto') out.music = { ...(out.music || {}), style: p.music };
  else if (!out.music && !spec && prefs.fallbackStyle) out.music = { style: prefs.fallbackStyle };
  if (!p.sfx) out.sfx = [];
  if (p.voice === 'none') out.voice = null;
  else if (p.voice !== 'auto' && out.voice?.lines?.length) {
    const ve = voiceEngine(p.voice);
    out.voice = { ...out.voice, speaker: ve.speaker, engine: ve.engine };
  }
  if (!out.music && !(out.sfx || []).length && !out.voice?.lines?.length) return null;
  return out;
}

/** Danh sách cho UI / API. */
export function audioOptions() {
  const t = ttsAvailable();
  return {
    music: [{ id: 'auto', name: 'Tự chọn theo mẫu' }, { id: 'none', name: 'Không nhạc' }, ...MUSIC_LIST.map((m) => ({ id: m.name, name: m.name, desc: m.desc }))],
    voices: [{ id: 'auto', name: 'Theo mẫu (chỉ đọc khi mẫu có lời)' }, { id: 'none', name: 'Không lời đọc' },
      ...(t.vieneu ? VIENEU_VOICES : []), ...(t.edge ? EDGE_VOICES : [])],
    vieneu: t.vieneu, edgeTts: t.edge,
    hint: t.vieneu ? null : `Cài giọng đọc: pip install vieneu${t.edge ? ' (đang dùng edge-tts, cần mạng)' : ' (hoặc pip install edge-tts)'}`,
    sampleText: VOICE_SAMPLE_TEXT,
  };
}
