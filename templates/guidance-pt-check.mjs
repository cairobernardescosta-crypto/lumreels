#!/usr/bin/env node
// Verificações estruturais das traduções de guidance PT-BR. Não substitui revisão linguística.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.join(root, 'guidance');
const ptDir = path.join(root, 'guidance-pt');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'catalog.json'), 'utf8'));
const expected = [
  'Em uma frase',
  'Para quais conteúdos funciona',
  'Campos de conteúdo',
  'Estilo visual',
  'Composição',
  'Linha do tempo',
  'Regras de movimento',
  'Como construir com código',
  'Som (sugestão)',
  'Quando o conteúdo passar de 8 segundos',
  'O que evitar',
  'Conferência final',
];
assert.ok(fs.existsSync(ptDir), 'Diretório guidance-pt ausente.');
const files = fs.readdirSync(ptDir).filter((name) => /^\d{3}\.md$/.test(name)).sort();
const catalogIds = new Set(catalog.map((item) => String(item.id).padStart(3, '0')));
const sourceIds = new Set(fs.readdirSync(sourceDir).filter((name) => /^\d{3}\.md$/.test(name)).map((name) => name.slice(0, 3)));
const seen = new Set();
for (const name of files) {
  const id = name.slice(0, 3);
  assert.ok(catalogIds.has(id), 'Guidance PT-BR sem modelo no catálogo: ' + id);
  assert.ok(sourceIds.has(id), 'Guidance PT-BR sem arquivo de origem: ' + id);
  assert.ok(!seen.has(id), 'ID duplicado: ' + id);
  seen.add(id);
  const pt = fs.readFileSync(path.join(ptDir, name), 'utf8').replace(/\r\n/g, '\n');
  const source = fs.readFileSync(path.join(sourceDir, name), 'utf8').replace(/\r\n/g, '\n');
  const fm = pt.match(/^---\n([\s\S]*?)\n---/);
  const sourceFm = source.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(fm, 'Frontmatter ausente: ' + id);
  assert.ok(sourceFm, 'Frontmatter de origem ausente: ' + id);
  assert.ok(fm[1].split('\n').includes('id: "' + id + '"'), 'ID do frontmatter incorreto: ' + id);
  for (const key of ['category', 'technique', 'difficulty', 'aspect', 'duration_s', 'narration']) {
    const value = (text) => text.match(new RegExp('^' + key + ':.*$', 'm'))?.[0];
    assert.equal(value(fm[1]), value(sourceFm[1]), 'Parâmetro técnico alterado (' + key + '): ' + id);
  }
  const headings = pt.split('\n').filter((line) => /^## /.test(line));
  const required = expected.map((title, index) => '## ' + (index + 1) + '. ' + title);
  assert.deepEqual(headings, required, 'Seções PT-BR incorretas: ' + id);
  for (const heading of required) {
    const start = pt.indexOf(heading) + heading.length;
    const end = pt.indexOf('\n## ', start);
    assert.ok(pt.slice(start, end < 0 ? undefined : end).trim().length >= 30, 'Seção sem conteúdo suficiente (' + heading + '): ' + id);
  }
  const sourceColors = [...new Set((source.match(/#[0-9a-f]{6}\b/gi) || []).map((value) => value.toUpperCase()))];
  const missingColors = sourceColors.filter((value) => !pt.toUpperCase().includes(value));
  assert.deepEqual(missingColors, [], 'Códigos de cor ausentes em ' + id + ': ' + missingColors.join(', '));
}
const missing = [...catalogIds].filter((id) => !seen.has(id)).sort();
console.log('Guidance PT-BR: ' + files.length + '/' + catalogIds.size + ' modelos traduzidos.');
console.log('Arquivos estruturais válidos: ' + files.length + '.');
console.log('Pendentes de tradução: ' + missing.length + (missing.length ? ' (' + missing.join(', ') + ')' : ''));
