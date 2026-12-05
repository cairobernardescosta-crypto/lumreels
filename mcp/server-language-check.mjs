#!/usr/bin/env node
// Verificação estática da exposição PT-BR pelo servidor MCP.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(fileURLToPath(new URL('./server.mjs', import.meta.url)), 'utf8');
assert.equal((source.match(/guidanceLang:\s*z\.enum\(\['auto',\s*'vi',\s*'en',\s*'pt'\]\)/g) || []).length, 2, 'create_video e rewrite_script devem aceitar pt');
assert.match(source, /Idioma das instruções do template/);
assert.match(source, /edge:pt-BR-FranciscaNeural/);
assert.match(source, /edge:pt-BR-AntonioNeural/);
const submitStart = source.indexOf("server.registerTool('submit_scene'");
const submitEnd = source.indexOf("server.registerTool('preview_job'", submitStart);
const submitHandler = source.slice(submitStart, submitEnd);
assert.ok(submitHandler.indexOf('validateAudioSpec(audioSpec)') < submitHandler.indexOf('submitScene(jobId, html, brief)'), 'audio must validate before scene write');
assert.ok(submitHandler.indexOf('submitScene(jobId, html, brief)') < submitHandler.indexOf('saveAudioSpec(jobId, audioSpec)'), 'audio must persist only after scene lint passes');
const restServer = fs.readFileSync(fileURLToPath(new URL('../server/server.mjs', import.meta.url)), 'utf8');
const restStart = restServer.indexOf("if (ms && req.method === 'POST')", restServer.indexOf("p === '/api/jobs/"));
const restEnd = restServer.indexOf("ms = /^\\/api\\/jobs\\/", restStart);
const restHandler = restServer.slice(restStart, restEnd);
assert.ok(restHandler.indexOf('validateAudioSpec(audioSpec)') < restHandler.indexOf('submitScene(ms[1], body.html, body.brief)'), 'REST audio must validate before scene write');
assert.ok(restHandler.indexOf('submitScene(ms[1], body.html, body.brief)') < restHandler.indexOf('saveAudioSpec(ms[1], audioSpec)'), 'REST audio must persist only after scene lint passes');
const audioJob = fs.readFileSync(fileURLToPath(new URL('../generator/audio-job.mjs', import.meta.url)), 'utf8');
assert.match(audioJob, /if\s*\(!job\)\s*throw new Error/);
assert.match(audioJob, /fs\.renameSync\(tmp, f\)/);
assert.match(source, /feminina/);
assert.match(source, /masculina/);
console.log('PASS MCP language: PT-BR guidance and Brazilian voice options');
