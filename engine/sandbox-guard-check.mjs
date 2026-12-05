#!/usr/bin/env node
// Verificação estática do ambiente herdado por utilitários locais.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(fileURLToPath(new URL('./lib.mjs', import.meta.url)), 'utf8');
const start = source.indexOf('export function run(cmd, args, opts = {})');
const end = source.indexOf('\nexport function parseArgs(', start);
assert.ok(start >= 0 && end > start, 'run() must exist');
const handler = source.slice(start, end);
assert.match(handler, /const \{ timeoutMs, env, \.\.\.rest \} = opts/, 'separate explicit child environment');
assert.match(handler, /stripSecrets\(process\.env\)/, 'strip inherited secret variables');
assert.match(handler, /\.\.\.(env \|\| \{\})/, 'preserve environment values explicitly supplied by the caller');
assert.match(handler, /env: childEnv/, 'spawn with the filtered environment');
console.log('PASS sandbox guard: utility processes do not inherit ambient secret variables');
