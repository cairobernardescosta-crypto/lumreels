#!/usr/bin/env node
// Verificação estática das proteções do instalador PowerShell. Não executa instalação Windows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const file = fileURLToPath(new URL('./install.ps1', import.meta.url));
const source = fs.readFileSync(file, 'utf8');
assert.match(source, /\$Repo = 'https:\/\/github\.com\/cairobernardescosta-crypto\/lumreels\.git'/);
assert.match(source, /function Normalize-GitRemote/);
assert.match(source, /function Test-InstallOrigin/);
assert.match(source, /function Test-InstallRef/);
assert.match(source, /StartsWith\('-'\)/);
assert.match(source, /check-ref-format', '--branch'/);
assert.match(source, /refs\/tags\/\$ref/);
assert.match(source, /if \(\$want -and -not \(Test-InstallRef \$want\)\)/);
assert.match(source, /remote', 'get-url', 'origin'/);
assert.match(source, /if \(-not \(Test-InstallOrigin\)\) \{ return 1 \}/);
assert.match(source, /'pull', '--ff-only', 'origin', 'main'/);
assert.doesNotMatch(source, /github\.com\/lumtekvn\/lumreels/);
console.log('PASS installer guard: fork padrão, validação de origin/ref e pull explícito');
