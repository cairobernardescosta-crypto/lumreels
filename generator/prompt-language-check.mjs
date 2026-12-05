#!/usr/bin/env node
// Testes de idioma na geração de cenas, sem chamar IA ou serviços externos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GUIDANCE_LANGS, normGuidanceLang, screenLang, screenTextCheck, screenLangRule, pickGuidance, audioRule } from './prompt.mjs';

const promptSource = fs.readFileSync(new URL('./prompt.mjs', import.meta.url), 'utf8');
assert.deepEqual(GUIDANCE_LANGS, ['auto', 'vi', 'en', 'pt']);
assert.equal(normGuidanceLang('pt'), 'pt');
assert.equal(normGuidanceLang(' PT '), 'pt');
assert.throws(() => normGuidanceLang('fr'), /auto\|vi\|en\|pt/);
assert.equal(screenLang({ content: 'Olá, tudo bem? Vamos falar sobre vendas.' }), 'pt');
assert.equal(screenLang({ content: 'Xin chào, bạn khỏe không?' }), 'vi');
assert.equal(screenLang({ content: 'Hello, how are you?' }), 'en');
assert.match(screenTextCheck('pt'), /PORTUGUÊS DO BRASIL/);
assert.match(screenLangRule('pt', 'vi'), /PORTUGUÊS DO BRASIL/);
assert.match(screenLangRule('pt', 'vi'), /Não deixe palavras em vietnamita ou inglês/);
assert.match(screenLangRule('en', 'vi'), /TIẾNG ANH/);
const ptGuidance = pickGuidance({ templateId: '001', content: 'Olá, tudo bem?', guidanceLang: 'pt' });
assert.equal(ptGuidance.want, 'pt');
assert.equal(ptGuidance.lang, 'pt');
assert.equal(ptGuidance.screen, 'pt');
assert.match(ptGuidance.md, /## 1\\. Em uma frase/);
const ptVoiceRule = audioRule({ voice: 'edge:pt-BR-AntonioNeural' }, 'Olá, tudo bem?');
assert.match(ptVoiceRule, /CÓ lời đọc/);
assert.match(ptVoiceRule, /português brasileiro natural/);
assert.match(ptVoiceRule, /edge:pt-BR-AntonioNeural/);
const autoPtVoiceRule = audioRule({ voice: 'auto' }, 'Olá, tudo bem?');
assert.match(autoPtVoiceRule, /pt-BR-FranciscaNeural/);
assert.match(promptSource, /se escolher uma voz específica, gerar narração mesmo que o frontmatter tenha/);
console.log('PASS prompt language: PT-BR, Vietnamese and English screen rules');
