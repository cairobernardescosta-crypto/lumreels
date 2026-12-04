#!/usr/bin/env node
// Testes locais do bloqueio de atualização. Não acessa a internet.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkUpdate, applyUpdate, normalizeGitRemote, isTrustedUpdateRemote, isAllowedUpdateBranch, TRUSTED_REPOSITORY } from './update.mjs';

assert.equal(normalizeGitRemote('git@github.com:cairobernardescosta-crypto/lumreels.git'), normalizeGitRemote(TRUSTED_REPOSITORY));
assert.equal(normalizeGitRemote('ssh://git@github.com/cairobernardescosta-crypto/lumreels.git'), normalizeGitRemote(TRUSTED_REPOSITORY));
assert.equal(isTrustedUpdateRemote(TRUSTED_REPOSITORY), true);
assert.equal(isTrustedUpdateRemote('https://github.com/lumtekvn/lumreels.git'), false);
assert.equal(isAllowedUpdateBranch('main', false), true);
assert.equal(isAllowedUpdateBranch('feat/pt-br-implementation', false), false);
assert.equal(isAllowedUpdateBranch('feat/pt-br-implementation', true), true);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumreels-update-guard-'));
const work = path.join(tmp, 'work');
const bare = path.join(tmp, 'origin.git');
const git = (cwd, args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
};
try {
  fs.mkdirSync(work);
  git(tmp, ['init', '--bare', '--initial-branch=main', bare]);
  git(work, ['init', '--initial-branch=main']);
  git(work, ['config', 'user.name', 'LumReels Test']);
  git(work, ['config', 'user.email', 'test@example.invalid']);
  fs.writeFileSync(path.join(work, 'README.md'), 'guard test\n');
  git(work, ['add', 'README.md']);
  git(work, ['commit', '-m', 'test base']);
  git(work, ['remote', 'add', 'origin', bare]);
  git(work, ['push', '-u', 'origin', 'main']);

  const localRemote = git(work, ['remote', 'get-url', 'origin']);
  const trusted = checkUpdate({ root: work, trustedRepo: localRemote, fetch: true });
  assert.equal(trusted.ok, true, trusted.reason);
  assert.equal(trusted.branch, 'main');
  assert.equal(trusted.upstream, 'origin/main');

  const other = path.join(tmp, 'upstream-work');
  git(tmp, ['clone', bare, other]);
  git(other, ['config', 'user.name', 'LumReels Test']);
  git(other, ['config', 'user.email', 'test@example.invalid']);
  fs.writeFileSync(path.join(other, 'update.txt'), 'fast-forward only\n');
  git(other, ['add', 'update.txt']);
  git(other, ['commit', '-m', 'upstream update']);
  git(other, ['push', 'origin', 'main']);
  const pending = checkUpdate({ root: work, trustedRepo: localRemote, fetch: true });
  assert.equal(pending.behind, 1);
  const applied = applyUpdate(() => {}, { root: work, trustedRepo: localRemote });
  assert.equal(applied.ok, true, applied.error);
  assert.equal(applied.files, 1);
  assert.equal(fs.readFileSync(path.join(work, 'update.txt'), 'utf8').trim(), 'fast-forward only');

  git(work, ['remote', 'set-url', 'origin', 'https://github.com/lumtekvn/lumreels.git']);
  const wrongRemote = checkUpdate({ root: work, trustedRepo: localRemote, fetch: false });
  assert.equal(wrongRemote.ok, false);
  assert.match(wrongRemote.reason, /não corresponde/);

  git(work, ['remote', 'set-url', 'origin', bare]);
  git(work, ['checkout', '-b', 'feat/test']);
  git(work, ['push', '-u', 'origin', 'feat/test']);
  const devBranch = checkUpdate({ root: work, trustedRepo: bare, fetch: false });
  assert.equal(devBranch.ok, false);
  assert.match(devBranch.reason, /somente na branch main/);
  console.log('PASS update guard: valida remote e branch, atualiza somente por fast-forward do origin confiável');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
