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
assert.match(handler, /stripSecrets\(\{ \.\.\.process\.env, \.\.\.\(env \|\| \{\}\) \}\)/, 'strip secrets from inherited and explicit environment values');
assert.match(handler, /env: childEnv/, 'spawn with the filtered environment');

const runHFStart = source.indexOf('export async function runHF(');
const runHFEnd = source.indexOf('\nexport function run(', runHFStart);
assert.ok(runHFStart >= 0 && runHFEnd > runHFStart, 'runHF() must exist');
const runHF = source.slice(runHFStart, runHFEnd);
assert.match(runHF, /stripSecrets\(\{ \.\.\.hfEnv\(\), \.\.\.\(env \|\| \{\}\) \}\)/, 'filter secrets after merging explicit HyperFrames environment values');
assert.match(runHF, /env: childEnv/, 'spawn HyperFrames with the filtered environment');
console.log('PASS sandbox guard: utility and HyperFrames processes filter inherited and explicit secret variables');
