// Verificações estáticas de cobertura PT-BR, painéis, HTML e integração do seletor.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('./', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const panelPaths = [
  'app.js', 'audio-panel.js', 'doctor-panel.js', 'voice-clone.js',
  'log-panel.js', 'packs-panel.js', 'learn-panel.js',
  'studio/create.js', 'studio/studio.js', 'studio/from-reel.js',
];
const [i18n, html, ...panels] = await Promise.all([
  read('i18n.js'), read('index.html'), ...panelPaths.map(read),
]);

function section(source, start, end) {
  const a = source.indexOf(start);
  assert.notEqual(a, -1, 'Seção ausente: ' + start);
  const b = source.indexOf(end, a);
  assert.notEqual(b, -1, 'Fim da seção ausente: ' + end);
  return source.slice(a, b);
}
function keys(source) {
  return [...source.matchAll(/'([a-z][\w-]*(?:\.[\w-]+)+)'\s*:/g)].map((m) => m[1]);
}

const english = section(i18n, '  const en = {', '  const PT_TRANSLATIONS = {');
const pt = section(i18n, '  const PT_TRANSLATIONS = {', '  const pt = {');
const enKeys = [...new Set(keys(english))];
const ptKeyList = keys(pt);
const ptKeys = new Set(ptKeyList);
const duplicatePtKeys = [...new Set(ptKeyList.filter((key, index) => ptKeyList.indexOf(key) !== index))];
assert.deepEqual(duplicatePtKeys, [], 'Chaves PT-BR duplicadas: ' + duplicatePtKeys.join(', '));
const missingCatalog = enKeys.filter((key) => !ptKeys.has(key));
assert.ok(enKeys.length >= 800, 'Catálogo inglês inesperadamente pequeno: ' + enKeys.length);
assert.equal(missingCatalog.length, 0, 'Chaves sem tradução própria PT-BR: ' + missingCatalog.join(', '));

const required = [
  'meta.title', 'lang.group', 'lang.pt', 'tabs.tpl', 'pick.h', 'compose.h',
  'dur.label', 'mode.label', 'jobs.h', 'ap.title', 'vc.title', 'ed.setupH',
  'lp.title', 'cr.title', 'st.back', 'ratio.label', 'glang.label', 'log.title',
  'dr.title', 'fv.h', 'log.titleServer', 'log.copy', 'log.fix.network',
];
for (const key of required) assert.ok(ptKeys.has(key), 'Tradução PT-BR obrigatória ausente: ' + key);

assert.ok(i18n.includes('const pt = { ...en, ...PT_TRANSLATIONS }'), 'O catálogo PT-BR deve ser construído com as traduções próprias.');
assert.ok(i18n.includes("if (next !== 'vi' && next !== 'en' && next !== 'pt') return;"), 'I18N.set deve aceitar PT-BR.');
assert.ok(i18n.includes("lang !== 'vi' && lang !== 'en' && lang !== 'pt'"), 'A validação do idioma salvo deve aceitar PT-BR.');
assert.ok(i18n.includes("lang === 'pt' ? 'pt-BR'"), 'Locale brasileiro deve ser pt-BR.');
assert.equal((i18n.match(/document\\.documentElement\\.lang = lang === 'pt' \? 'pt-BR' : lang;/g) || []).length, 2, 'O atributo lang do documento deve usar pt-BR nas duas atribuições.');
assert.ok(i18n.includes("/^pt\\b/i.test(navigator.language || '')"), 'Detecção do navegador deve reconhecer português.');
assert.ok(i18n.includes("window.dispatchEvent(new CustomEvent('lumreels:lang'"), 'A troca deve emitir o evento para atualizar os painéis.');
assert.ok(i18n.includes('const SRV_PT = {') && i18n.includes("if (lang === 'pt')"), 'Mensagens do servidor devem ter caminho PT-BR.');
assert.ok(html.includes('data-lang="pt"'), 'Seletor PT-BR ausente no HTML.');
assert.ok(html.includes('data-i18n-aria="lang.pt"'), 'Rótulo acessível PT-BR ausente.');
assert.ok(html.includes('<html lang="pt-BR">'), 'Idioma inicial do documento deve ser pt-BR.');

const doctorPanel = panels[panelPaths.indexOf('doctor-panel.js')];
const doctorCatalog = section(doctorPanel, 'I.extend({', '  });');
for (const key of keys(doctorCatalog)) {
  assert.ok(ptKeys.has(key), 'Tradução PT-BR ausente no painel de diagnóstico: ' + key);
}

const allUi = panels.map((source, index) => [panelPaths[index], source]).concat([['index.html', html]]);
const missingUi = [];
for (const [path, source] of allUi) {
  const used = new Set([...source.matchAll(/\bt\(\s*['"]([a-z][\w-]*(?:\.[\w-]+)+)['"]/g)].map((m) => m[1]));
  if (path.endsWith('.html')) {
    for (const match of source.matchAll(/data-i18n(?:-placeholder|-aria|-title)?="([^"]+)"/g)) used.add(match[1]);
  }
  for (const key of used) if (!ptKeys.has(key)) missingUi.push(path + ': ' + key);
}
assert.deepEqual(missingUi, [], 'Textos usados pela interface sem tradução PT-BR: ' + missingUi.join(', '));

for (const [key, placeholder] of [
  ['tpl.aria', 'v.id'], ['pk.err.first', '{e}'], ['vc.fileHint', '{max}'],
  ['ed.checksEdl', '{out}'], ['lp.cmpH', 'v.total'], ['st.publish', 'v.n'],
  ['log.loadErr', '{e}'], ['dr.sumMissing', 'v.n'],
]) {
  assert.ok(pt.includes("'" + key + "'"), 'Chave com parâmetro ausente: ' + key);
  assert.ok(pt.includes(placeholder), 'Parâmetro dinâmico não encontrado na região PT-BR: ' + key + ' / ' + placeholder);
}

console.log('PT-BR: ' + ptKeys.size + ' chaves próprias; ' + enKeys.length + ' chaves no catálogo inglês.');
console.log('OK: todas as chaves do catálogo base têm tradução própria PT-BR.');
console.log('OK: ' + allUi.length + ' arquivos de interface verificados; nenhuma chave estática sem tradução.');
console.log('OK: seletor, troca de idioma, locale pt-BR, evento, mensagens do servidor e parâmetros dinâmicos verificados estaticamente.');
