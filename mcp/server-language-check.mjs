#!/usr/bin/env node
// Verificação estática da exposição PT-BR pelo servidor MCP.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(fileURLToPath(new URL('./server.mjs', import.meta.url)), 'utf8');
assert.match(source, /guidanceLang:\s*z\.enum\(\['auto',\s*'vi',\s*'en',\s*'pt'\]\)/);
assert.match(source, /Idioma das instruções do template/);
assert.match(source, /edge:pt-BR-FranciscaNeural/);
assert.match(source, /edge:pt-BR-AntonioNeural/);
assert.match(source, /feminina/);
assert.match(source, /masculina/);
console.log('PASS MCP language: PT-BR guidance and Brazilian voice options');
