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
const requestStart = source.indexOf('const server = http.createServer(async (req, res) => {');
const requestEnd = source.indexOf('\n});', requestStart);
assert.ok(requestStart >= 0 && requestEnd > requestStart, 'main request handler must exist');
const requestHandler = source.slice(requestStart, requestEnd);
assert.ok(requestHandler.indexOf('try {') < requestHandler.indexOf('new URL(req.url'), 'URL parsing must be inside the request try/catch');
assert.ok(requestHandler.indexOf('new URL(req.url') < requestHandler.indexOf('decodeURIComponent(url.pathname)'), 'URL must be parsed before decoding the path');

assert.match(handler, /fs\.realpathSync\.native\(baseDir\)/, 'resolve the canonical served root');
assert.match(handler, /fs\.realpathSync\.native\(file\)/, 'resolve symlink targets');
assert.match(handler, /path\.relative\(realBase, realFile\)/, 'compare canonical paths');
assert.match(handler, /realRel\.startsWith\('\.\.' \+ path\.sep\)/, 'reject targets outside the served root');
assert.match(handler, /createReadStream\(realFile/, 'stream the checked canonical target, not the unresolved symlink');
const previewStart = source.indexOf("if (p === '/api/audio/preview' && req.method === 'GET')");
const previewEnd = source.indexOf("\n    }", previewStart);
assert.ok(previewStart >= 0 && previewEnd > previewStart, 'audio preview GET route must exist');
const preview = source.slice(previewStart, previewEnd);
assert.match(preview, /originOk\(req, ALLOWED_HOSTS\)/, 'protect side-effecting audio preview against hostile Origin');
assert.match(preview, /sec-fetch-site/, 'protect audio preview against cross-site no-cors requests');
assert.match(preview, /audioPreviewFile\(url\.searchParams\)/, 'keep audio preview route behavior');
console.log('PASS server guard: served symlinks stay in root; audio preview rejects cross-site requests');
