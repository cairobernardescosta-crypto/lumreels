#!/usr/bin/env node
// Testes de idioma, fallback Edge TTS e preparação do texto para PT-BR.
import assert from 'node:assert/strict';
import { detectLang, voiceLang, edgeVoiceFor, toSpeech, DEFAULT_VOICE_PT } from './voice.mjs';
import { defaultVoiceFor, EDGE_VOICES, sampleTextFor, voiceEngine, normalizeAudioPrefs } from './prefs.mjs';

assert.equal(detectLang('Olá, tudo bem?'), 'pt');
assert.equal(detectLang('Não perca esta promoção com 10% de desconto.'), 'pt');
assert.equal(detectLang('Crie um vídeo sobre marketing digital.'), 'pt');
assert.equal(detectLang('A vida é bela.'), 'pt');
assert.equal(detectLang('Café e música brasileira.'), 'pt');
assert.equal(detectLang('Bom dia, como vai?'), 'pt');
assert.equal(detectLang('Xin chào, bạn khỏe không?'), 'vi');
assert.equal(detectLang('Tên công ty của tôi.'), 'vi');
assert.equal(detectLang('Hãy xem nội dung này.'), 'vi');
assert.equal(detectLang('Hello, how are you today?'), 'en');
assert.equal(detectLang(''), 'vi');

assert.equal(voiceLang('edge:pt-BR-FranciscaNeural'), 'pt');
assert.equal(voiceLang('pt-BR-AntonioNeural'), 'pt');
assert.equal(voiceLang('af_heart'), 'en');
assert.equal(voiceLang('Hải Đăng'), 'vi');

assert.equal(edgeVoiceFor(DEFAULT_VOICE_PT), 'pt-BR-FranciscaNeural');
assert.equal(edgeVoiceFor('edge:pt-BR-AntonioNeural'), 'pt-BR-AntonioNeural');
assert.equal(edgeVoiceFor('af_heart'), 'en-US-AvaMultilingualNeural');
assert.equal(defaultVoiceFor('pt'), DEFAULT_VOICE_PT);
assert.equal(EDGE_VOICES.filter((v) => v.lang === 'pt').length, 2);
const ptVoices = EDGE_VOICES.filter((v) => v.lang === 'pt');
assert.equal(ptVoices.find((v) => v.id.endsWith('FranciscaNeural')).gender, 'nữ');
assert.equal(ptVoices.find((v) => v.id.endsWith('AntonioNeural')).gender, 'nam');
assert.deepEqual(voiceEngine('edge:pt-BR-AntonioNeural'), { engine: 'edge', speaker: 'pt-BR-AntonioNeural', lang: 'pt' });
assert.match(sampleTextFor(DEFAULT_VOICE_PT), /^Olá/);
assert.deepEqual(voiceEngine(DEFAULT_VOICE_PT), { engine: 'edge', speaker: 'pt-BR-FranciscaNeural', lang: 'pt' });
assert.equal(normalizeAudioPrefs({ voice: DEFAULT_VOICE_PT }).voice, DEFAULT_VOICE_PT);

assert.equal(toSpeech('LumReels & Lumtek', 'pt'), 'Lum Riu e Lum Téch');
assert.equal(toSpeech('Oferta de R$ 1.299,90 e 10% OFF', 'pt'), 'Oferta de 1299 reais e 90 centavos e 10 por cento OFF');
assert.match(toSpeech('Economize 10% agora', 'pt'), /10 por cento/);
console.log('PASS voice language: PT-BR, vietnamita, inglês, vozes e leitura de moeda/porcentagem');
