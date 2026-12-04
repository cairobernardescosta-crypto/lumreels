// Verificações estáticas do catálogo PT-BR e integração do seletor.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [i18n, html] = await Promise.all([
  readFile(new URL('./i18n.js', import.meta.url), 'utf8'),
  readFile(new URL('./index.html', import.meta.url), 'utf8'),
]);

function section(source, start, end) {
  const a = source.indexOf(start);
  assert.notEqual(a, -1, `Seção ausente: ${start}`);
  const b = source.indexOf(end, a);
  assert.notEqual(b, -1, `Fim da seção ausente: ${end}`);
  return source.slice(a, b);
}
function keys(source) {
  return [...source.matchAll(/'([^']+)'\\s*:/g)].map((m) => m[1]);
}
const english = section(i18n, '  const en = {', '  const PT_TRANSLATIONS = {');
const pt = section(i18n, '  const PT_TRANSLATIONS = {', '  const pt = {');
const enKeys = keys(english);
const ptKeys = keys(pt);
const required = [
  'meta.title', 'lang.group', 'lang.pt', 'tabs.tpl', 'pick.h', 'compose.h',
  'dur.label', 'mode.label', 'jobs.h', 'ap.title', 'vc.title', 'ed.setupH',
  'lp.title', 'cr.title', 'st.back', 'ratio.label', 'glang.label', 'log.title',
];

assert.ok(enKeys.length >= 700, `Catálogo inglês inesperadamente pequeno: ${enKeys.length}`);
assert.ok(ptKeys.length >= 200, `Catálogo PT-BR inesperadamente pequeno: ${ptKeys.length}`);
for (const key of required) assert.ok(ptKeys.includes(key), `Tradução PT-BR obrigatória ausente: ${key}`);
assert.ok(i18n.includes('const pt = { ...en, ...PT_TRANSLATIONS }'), 'PT-BR deve preservar cobertura de chaves herdando o catálogo base');
assert.ok(i18n.includes("lang !== 'vi' && lang !== 'en' && lang !== 'pt'"), 'I18N.set deve aceitar PT-BR');
assert.ok(i18n.includes("lang === 'pt' ? 'pt-BR'"), 'Locale brasileiro deve ser pt-BR');
assert.ok(i18n.includes("(/^pt\\\\b/i.test(navigator.language || '')") || i18n.includes("/^pt\\b/i.test(navigator.language || '')"), 'Detecção do idioma do navegador deve reconhecer português');
assert.ok(i18n.includes("window.dispatchEvent(new CustomEvent('lumreels:lang'"), 'A troca deve emitir o evento para atualizar os painéis');
assert.ok(i18n.includes('const SRV_PT = {') && i18n.includes("if (lang === 'pt')"), 'Mensagens fixas do servidor devem ter caminho PT-BR');
assert.ok(html.includes('data-lang="pt"'), 'Seletor PT-BR ausente no HTML');
assert.ok(html.includes('data-i18n-aria="lang.pt"'), 'Rótulo acessível PT-BR ausente');
assert.ok(html.includes('<html lang="pt-BR">'), 'Idioma inicial do documento deve ser pt-BR');

const inherited = enKeys.filter((key) => !ptKeys.includes(key));
console.log(`PT-BR: ${ptKeys.length} traduções próprias; ${enKeys.length} chaves no catálogo base.`);
console.log(`Cobertura de chaves: completa por herança; chaves ainda com texto inglês de fallback: ${inherited.length}.`);
console.log('OK: seletor, persistência/código de idioma, locale e eventos PT-BR verificados estaticamente.');
