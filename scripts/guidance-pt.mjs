#!/usr/bin/env node
// Prepara e valida traduções PT-BR dos guidances nativos. Não chama serviços externos.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GUIDANCE_DIR, GUIDANCE_PT_DIR } from '../packs/registry.mjs';

const TITLES = [
  'Em uma frase', 'Para quais conteúdos funciona', 'Campos de conteúdo', 'Estilo visual',
  'Composição', 'Linha do tempo', 'Regras de movimento', 'Como construir com código',
  'Som (sugestão)', 'Quando o conteúdo passar de 8 segundos', 'O que evitar', 'Conferência final',
];
const SYSTEM = [
  'Traduza o guidance de vídeo do vietnamita para português brasileiro natural.',
  'Retorne somente o Markdown traduzido, sem comentários nem cercas de código.',
  'Preserve a ordem do frontmatter. Traduza apenas title e genre; copie id, category, technique, difficulty, aspect, duration_s e narration.',
  'Use as 12 seções exatamente nesta ordem: ' + TITLES.map((x, i) => (i + 1) + '. ' + x).join(' | ') + '.',
  'Na seção 3, preserve os identificadores técnicos da primeira coluna da tabela. Traduza as descrições e exemplos.',
  'Preserve códigos hexadecimais, identificadores CSS/JS, nomes de fontes, caminhos, nomes de arquivos, referências AUTHORING, medidas, percentuais e tempos técnicos.',
  'Adapte exemplos para português brasileiro neutro. Não invente marcas, pessoas, preços ou fatos.',
  'Mantenha tabelas, listas, sequência temporal e instruções técnicas completas. Não simplifique o conteúdo.',
].join('\n');
const norm = (value) => String(value).replace(/\r\n/g, '\n');
const ids = () => fs.readdirSync(GUIDANCE_DIR).filter((name) => /^\d{3}\.md$/.test(name)).map((name) => name.slice(0, 3)).sort();
const source = (id) => fs.readFileSync(path.join(GUIDANCE_DIR, id + '.md'), 'utf8');
const target = (id) => path.join(GUIDANCE_PT_DIR, id + '.md');
const selected = () => {
  const index = process.argv.indexOf('--ids');
  if (index < 0) return ids();
  return process.argv[index + 1].split(',').map((id) => id.trim().padStart(3, '0')).filter((id) => ids().includes(id));
};
function checkPair(original, translated) {
  const errors = [];
  const fm = (text) => (norm(text).match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
  const originalFm = fm(original), translatedFm = fm(translated);
  for (const key of ['id', 'category', 'technique', 'difficulty', 'aspect', 'duration_s', 'narration']) {
    const value = (text) => (text.match(new RegExp('^' + key + ':.*$', 'm')) || [''])[0];
    if (value(originalFm) !== value(translatedFm)) errors.push('frontmatter alterado: ' + key);
  }
  const headings = norm(translated).split('\n').filter((line) => /^## /.test(line));
  const expected = TITLES.map((title, index) => '## ' + (index + 1) + '. ' + title);
  if (headings.join('\n') !== expected.join('\n')) errors.push('títulos ou ordem das 12 seções incorretos');
  const slots = (text) => {
    const section = norm(text).split(/^(?=## )/m).find((part) => /^## 3\.\s/.test(part)) || '';
    return section.split('\n').filter((line) => /^\|/.test(line) && !/^\|\s*-/.test(line)).slice(1)
      .map((line) => line.split('|')[1].replace(/`/g, '').replace(/\s+\([^)]*\)/g, '').trim()).join('|');
  };
  if (slots(original) !== slots(translated)) errors.push('identificadores dos campos da seção 3 foram alterados');
  const colors = (text) => [...new Set((text.match(/#[0-9a-f]{6}\b/gi) || []).map((value) => value.toUpperCase()))];
  const missing = colors(original).filter((color) => !colors(translated).includes(color));
  if (missing.length) errors.push('códigos de cor ausentes: ' + missing.join(', '));
  for (const [index, title] of TITLES.entries()) {
    const heading = '## ' + (index + 1) + '. ' + title;
    const start = norm(translated).indexOf(heading) + heading.length;
    const end = norm(translated).indexOf('\n## ', start);
    if (start < heading.length || norm(translated).slice(start, end < 0 ? undefined : end).trim().length < 30) {
      errors.push('seção sem conteúdo suficiente: ' + (index + 1));
    }
  }
  return errors;
}
const main = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
const command = main ? process.argv[2] : null;
if (command === 'prep') {
  const index = process.argv.indexOf('--out');
  const output = index > 0 ? process.argv[index + 1] : path.join('tmp', 'guidance-pt-in.jsonl');
  const todo = selected().filter((id) => process.argv.includes('--all') || !fs.existsSync(target(id)));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, todo.map((id) => JSON.stringify({ id, system: SYSTEM, prompt: source(id) })).join('\n') + '\n');
  console.log(todo.length + ' arquivos preparados em ' + output);
} else if (command === 'apply') {
  const input = process.argv[3];
  if (!input) throw new Error('Informe o arquivo JSONL de tradução.');
  fs.mkdirSync(GUIDANCE_PT_DIR, { recursive: true });
  let written = 0, rejected = 0;
  for (const line of fs.readFileSync(input, 'utf8').split('\n').filter((value) => value.trim())) {
    const item = JSON.parse(line), id = String(item.id).padStart(3, '0');
    if (!item.ok || !item.output) { console.log('REJEITADO ' + id + ': saída ausente'); rejected++; continue; }
    if (fs.existsSync(target(id)) && !process.argv.includes('--force')) { console.log('IGNORADO ' + id + ': arquivo já existe'); continue; }
    const translated = norm(item.output).trim() + '\n';
    const errors = checkPair(source(id), translated);
    if (errors.length) { console.log('REJEITADO ' + id + ': ' + errors.join('; ')); rejected++; continue; }
    fs.writeFileSync(target(id), translated);
    console.log('OK ' + id); written++;
  }
  console.log('Gravados: ' + written + '; rejeitados: ' + rejected);
  process.exit(rejected ? 1 : 0);
} else if (command === 'check') {
  let checked = 0, rejected = 0;
  for (const id of selected()) {
    if (!fs.existsSync(target(id))) continue;
    checked++;
    const errors = checkPair(source(id), fs.readFileSync(target(id), 'utf8'));
    console.log(errors.length ? 'FAIL ' + id + ': ' + errors.join('; ') : 'PASS ' + id);
    if (errors.length) rejected++;
  }
  console.log(checked + ' traduções verificadas; ' + rejected + ' com problemas.');
  process.exit(rejected ? 1 : 0);
} else if (main) {
  console.log('Uso: node scripts/guidance-pt.mjs prep|apply <saida.jsonl>|check [--ids 001,002] [--all]');
}
