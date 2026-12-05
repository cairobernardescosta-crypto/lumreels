#!/usr/bin/env node
// Verifica a integração visual das opções de voz PT-BR sem abrir o navegador.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const read = (url) => fs.readFileSync(fileURLToPath(new URL(url, import.meta.url)), 'utf8');
const panel = read('./audio-panel.js');
const i18n = read('./i18n.js');
const prefs = read('../../engine/audio/prefs.mjs');
assert.ok(panel.includes("String(v.name).split(' (')[0]"), 'O nome das vozes PT-BR deve preservar o nome próprio.');
assert.ok(panel.includes("${srv(v.gender)}, ${srv(v.region)}"), 'Gênero e região devem ser traduzidos para PT-BR.');
assert.match(panel, /srv\(v\.gender\), \$\{srv\(v\.region\)\}/);
assert.match(i18n, /'Português \(Brasil\)': 'Portuguese \(Brazil\)'/);
assert.match(i18n, /Install Edge TTS for Brazilian Portuguese voices/);
assert.match(prefs, /pt-BR-FranciscaNeural/);
assert.match(prefs, /pt-BR-AntonioNeural/);
assert.match(prefs, /name: 'Português \(Brasil\)'/);
assert.match(prefs, /sampleTextPt: VOICE_SAMPLE_TEXT_PT/);
console.log('PASS audio UI: PT-BR voices, language group and English labels');
