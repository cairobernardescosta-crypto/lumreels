#!/usr/bin/env node
// Testes de idioma na geração de cenas, sem chamar IA ou serviços externos.
import assert from 'node:assert/strict';
import { GUIDANCE_LANGS, normGuidanceLang, screenLang, screenTextCheck, screenLangRule, pickGuidance } from './prompt.mjs';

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
const ptFallback = pickGuidance({ templateId: '009', content: 'Olá, tudo bem?', guidanceLang: 'pt' });
assert.equal(ptFallback.want, 'pt');
assert.equal(ptFallback.lang, 'en');
assert.equal(ptFallback.screen, 'pt');
console.log('PASS prompt language: PT-BR, Vietnamese and English screen rules');
