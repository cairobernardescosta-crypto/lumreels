#!/usr/bin/env node
// Verificação estática do isolamento de arquivos servidos pelo servidor local.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(fileURLToPath(new URL('./server.mjs', import.meta.url)), 'utf8');
const start = source.indexOf('function serveFile(');
const end = source.indexOf('\nfunction readBody(', start);
assert.ok(start >= 0 && end > start, 'serveFile must exist');
const handler = source.slice(start, end);
assert.match(handler, /fs\.realpathSync\.native\(baseDir\)/, 'resolve the canonical served root');
assert.match(handler, /fs\.realpathSync\.native\(file\)/, 'resolve symlink targets');
assert.match(handler, /path\.relative\(realBase, realFile\)/, 'compare canonical paths');
assert.match(handler, /realRel\.startsWith\('\.\.' \+ path\.sep\)/, 'reject targets outside the served root');
assert.match(handler, /createReadStream\(realFile/, 'stream the checked canonical target, not the unresolved symlink');
console.log('PASS server guard: symlink targets cannot escape served roots');
