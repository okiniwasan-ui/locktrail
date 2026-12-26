import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { compare, explore } from '../src/index.js';
import { html } from '../src/html.js';
import { demo } from '../src/input.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'bin/locktrail.js');
function invoke(args, cwd = root, input) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, input, encoding: 'utf8' });
}

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'locktrail test '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function repo(t) {
  const dir = temp(t);
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  const sub = join(dir, 'app folder');
  mkdirSync(sub);
  const path = join(sub, 'package-lock.json');
  const [before, after] = demo();
  writeFileSync(path, JSON.stringify(before));
  git('add', '.');
  git('-c', 'user.name=Local Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'baseline');
  writeFileSync(path, JSON.stringify(after));
  return { dir, sub };
}

test('equal unresolved counts can hide a different request, even with identical installations', t => {
  const dir = temp(t);
  for (const name of ['first', 'second']) {
    const dependencies = { common: '*', [name]: '*' };
    writeFileSync(join(dir, name), JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies } } }));
  }
  for (const args of [[], ['-f', 'markdown'], ['--remaining'], ['--fail-on', 'any', '--only-failures']]) {
    const result = invoke(['first', 'second', ...args], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Unresolved requests · 1 only after · 1 only before · 1 in both/);
    assert.doesNotMatch(result.stdout, /No dependency changes detected/);
  }
});

test('--remaining distinguishes unchanged, moved, missing and fully replaced versions', t => {
  const dir = temp(t);
  const before = { lockfileVersion: 3, packages: {
    '': {}, 'node_modules/a': { version: '1.0.0' },
    'node_modules/b': {}, 'node_modules/c': { version: '1.0.0' },
  } };
  const after = structuredClone(before);
  writeFileSync(join(dir, 'before'), JSON.stringify(before));
  function check() {
    writeFileSync(join(dir, 'after'), JSON.stringify(after));
    const result = invoke(['--remaining', 'before', 'after'], dir);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  assert.match(check(), /No installations were updated or removed/);
  after.packages['node_modules/c/node_modules/a'] = after.packages['node_modules/a'];
  delete after.packages['node_modules/a'];
  after.packages['node_modules/c'].dev = true;
  assert.match(check(), /No installations were updated or removed/);
  after.packages['node_modules/c'].version = '2.0.0';
  assert.match(check(), /No confirmed matches/);
  delete after.packages['node_modules/b'];
  const missing = check();
  assert.match(missing, /1 installation had no previous version/);
  assert.doesNotMatch(missing, /No installations were updated/);
  after.packages['node_modules/c'].version = '1.0.0';
  assert.match(check(), /No known previous versions to check/);
});

test('--remaining follows the previous alias target even when only its name changes', t => {
  const dir = temp(t);
  const before = { lockfileVersion: 3, packages: {
    '': { dependencies: { legacy: 'npm:old@1', old: '1' } },
    'node_modules/legacy': { name: 'old', version: '1.0.0' },
    'node_modules/old': { version: '1.0.0' },
  } };
  const after = structuredClone(before);
  after.packages[''].dependencies.legacy = 'npm:new@1';
  after.packages['node_modules/legacy'].name = 'new';
  writeFileSync(join(dir, 'before'), JSON.stringify(before));
  writeFileSync(join(dir, 'after'), JSON.stringify(after));
  const output = invoke(['--remaining', 'before', 'after'], dir);
  assert.equal(output.status, 0, output.stderr);
  assert.match(output.stdout, /old@1\.0\.0 · 2 → 1 copy/);
  assert.doesNotMatch(output.stdout, /node_modules\/legacy/);
});

test('--remaining traces each surviving path once across updates and removals', () => {
  for (const format of ['text', 'markdown']) {
    const result = invoke(['--remaining', 'examples/partial/before.json', 'examples/partial/after.json', '-f', format]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /color-math@1\.8\.0 · 3 → 1 copy/);
    assert.match(result.stdout, /preview → color-math/);
    assert.equal(result.stdout.match(/node_modules\/preview\/node_modules\/color-math/g)?.length, 1);
    assert.doesNotMatch(result.stdout, /exporter|2\.3\.1/);
  }
});

test('--remaining filters by previous package and version before limiting paths', t => {
  const dir = temp(t);
  const packages = {
    '': { dependencies: { legacy: 'npm:@scope/core@1', unrelated: '1', missing: '*' } },
    'node_modules/legacy': { name: '@scope/core', version: '1.0.0-rc.A' },
    'node_modules/another': { name: '@scope/core', version: '1.0.0-rc.A' },
    'node_modules/unknown': { name: '@scope/core' },
    'node_modules/old': { name: '@scope/core', version: '2' },
    'node_modules/other': { name: '@scope/core', version: '2' },
    'node_modules/unrelated': { version: '1' },
    'node_modules/aaa': { name: 'unrelated', version: '1' },
    'node_modules/zzz': { name: '@scope/core', version: '1.0.0-rc.A' },
  };
  const save = file => writeFileSync(join(dir, file), JSON.stringify({ lockfileVersion: 3, packages }));
  save('before');
  packages['node_modules/another'].name = 'different';
  delete packages['node_modules/old'];
  packages['node_modules/unrelated'].version = '2';
  save('after');
  const args = ['--remaining', 'before', 'after', '--package'];
  for (const format of ['text', 'markdown']) {
    const result = invoke([...args, '@scope/core@1.0.0-rc.A', '--limit', '1', '-f', format], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /@scope\/core@1\.0\.0-rc\.A · 3 → 2 copies/);
    assert.match(result.stdout, /node_modules\/legacy/);
    assert.match(result.stdout, /Showing 1 of 2 matching installations/);
    assert.match(result.stdout, /1 copy with unknown version/);
    assert.match(result.stdout, /After has 1 unresolved/);
    assert.doesNotMatch(result.stdout, /unrelated|@scope\/core@2|node_modules\/zzz/);
    if (format === 'markdown') assert.match(result.stdout, /^    Package · @scope\/core@1\.0\.0-rc\.A/m);
  }
  const both = invoke([...args, '@scope/core'], dir);
  assert.match(both.stdout, /@scope\/core@2 · 2 → 1 copy/);
  assert.match(both.stdout, /@scope\/core@1\.0\.0-rc\.A/);
  assert.doesNotMatch(both.stdout, /unrelated/);
  for (const query of ['legacy', '@scope/core@1.0.0-rc.a', 'different']) {
    assert.match(invoke([...args, query], dir).stdout, /No updated or removed installations matched/);
  }
});

test('--package requires one valid filter and explains unchanged versions', () => {
  for (const args of [['--package', 'foo'], ['--remaining', '--package', ' '],
    ['--remaining', '--package', 'foo@'], ['--remaining', '--package', 'foo', '--package', 'bar']]) {
    const result = invoke(['--demo', ...args]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--package/);
    assert.equal(result.stdout, '');
  }
  const result = invoke(['--demo', '--remaining', '--package', 'color-math@1.8.0']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No updated or removed installations matched/);
  assert.match(result.stdout, /Other versions present in both lockfiles/);
  assert.match(result.stdout, /color-math@1\.8\.0 · 1 → 1 copy/);
  assert.match(result.stdout, /test-pilot \[dev\] → color-math/);
  assert.match(result.stdout, /--demo --why color-math@1\.8\.0/);
  assert.doesNotMatch(result.stdout, /No confirmed matches|2\.3\.1/);
});

test('a focused review distinguishes replaced versions from other versions still present', t => {
  const dir = temp(t);
  const packages = {
    '': { dependencies: { reader: '1', parser: '2' } },
    'node_modules/reader': { version: '1', dependencies: { legacy: 'npm:parser@1' } },
    'node_modules/legacy': { name: 'parser', version: '1.0.0' },
    'node_modules/parser': { version: '2.0.0' },
    'node_modules/unknown': { name: 'parser' },
  };
  const save = file => writeFileSync(join(dir, file), JSON.stringify({ lockfileVersion: 3, packages }));
  save('before');
  packages['node_modules/parser'].version = '3.0.0';
  packages['node_modules/second'] = { name: 'parser', version: '1.0.0' };
  save('after');
  const args = ['--remaining', '--package', 'PARSER', 'before', 'after'];
  for (const format of ['text', 'markdown']) {
    const result = invoke([...args, '--limit', '1', '-f', format], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Other versions present in both lockfiles/);
    assert.match(result.stdout, /parser@1\.0\.0 · 1 → 2 copies/);
    assert.match(result.stdout, /reader → legacy/);
    assert.match(result.stdout, /1 copy with unknown version/);
    assert.match(result.stdout, /Showing 1 of 2/);
    assert.doesNotMatch(result.stdout, /No confirmed matches|node_modules\/second|parser@3\.0\.0/);
    if (format === 'markdown') assert.match(result.stdout, /^    Other versions/m);
  }
  packages['node_modules/previous'] = { name: 'parser', version: '2.0.0' };
  save('after');
  const limited = invoke([...args, '--limit', '1'], dir);
  assert.match(limited.stdout, /node_modules\/previous/);
  assert.match(limited.stdout, /parser@1\.0\.0/);
  assert.doesNotMatch(limited.stdout, /node_modules\/legacy|node_modules\/second/);
  const all = invoke(args, dir);
  assert.equal(all.stdout.match(/node_modules\/previous/g)?.length, 1);
  assert.match(all.stdout, /node_modules\/legacy/);
  assert.match(all.stdout, /node_modules\/second/);
  assert.doesNotMatch(invoke(['--remaining', 'before', 'after'], dir).stdout, /parser@1\.0\.0/);
});

test('focused reviews name versions with zero confirmed copies alongside surviving paths', t => {
  const dir = temp(t);
  const packages = {
    '': { dependencies: { core: '1' } },
    'node_modules/core': { version: '1.0.0' },
    'node_modules/a': { name: 'core', version: '1.0.0' },
    'node_modules/b': { name: 'core', version: '2.0.0' },
    'node_modules/c': { name: 'core', version: '2.0.0' },
    'node_modules/core-old': { name: 'other', version: '2.0.0' },
  };
  const save = file => writeFileSync(join(dir, file), JSON.stringify({ lockfileVersion: 3, packages }));
  save('before');
  delete packages['node_modules/a'];
  delete packages['node_modules/b'];
  packages['node_modules/c'].version = '3.0.0';
  delete packages['node_modules/core-old'];
  save('after');
  const args = ['--remaining', 'before', 'after', '--limit', '1'];
  for (const format of ['text', 'markdown']) {
    const result = invoke([...args, '--package', 'core', '-f', format], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Zero confirmed copies in the new lockfile/);
    assert.equal(result.stdout.match(/core@2\.0\.0 · 2 → 0 copies/g)?.length, 1);
    assert.match(result.stdout, /core@1\.0\.0 · 2 → 1 copy[\s\S]*node_modules\/core/);
    assert.doesNotMatch(result.stdout, /other@|core@3|Showing 1 of/);
    if (format === 'markdown') assert.match(result.stdout, /^    core@2/m);
  }
  const exact = invoke([...args, '--package', 'core@2.0.0'], dir);
  assert.match(exact.stdout, /core@2\.0\.0 · 2 → 0 copies/);
  assert.doesNotMatch(exact.stdout, /core@1|node_modules\/core/);
  assert.doesNotMatch(invoke(args, dir).stdout, /Zero confirmed copies|core@2/);
});

test('focused reviews distinguish unknown copies from zero and bound the list of versions', t => {
  const dir = temp(t);
  const packages = { '': {}, 'node_modules/unknown': { name: 'core' } };
  const save = file => writeFileSync(join(dir, file), JSON.stringify({ lockfileVersion: 3, packages }));
  save('same');
  for (let i = 0; i < 10; i++) {
    packages['node_modules/a' + i] = { name: 'core', version: i ? String(i) : '1\n\x1b' };
  }
  save('before');
  const args = ['--remaining', '--package', 'core', 'same'];
  const unknown = invoke([...args, 'same'], dir);
  assert.match(unknown.stdout, /1 installation had no previous version/);
  assert.match(unknown.stdout, /1 copy with unknown version · node_modules\/unknown/);
  assert.doesNotMatch(unknown.stdout, /Zero confirmed copies/);
  const exact = invoke(['--remaining', '--package', 'core@1', 'same', 'same'], dir);
  assert.match(exact.stdout, /--why core on the newer lockfile/);
  assert.doesNotMatch(exact.stdout, /Zero confirmed copies|--why core@1/);
  const output = invoke(['before', ...args, '-f', 'markdown'], dir).stdout;
  assert.match(output, /^    core@1�� · 1 → 0 copies/m);
  assert.equal(output.match(/→ 0 copies/g)?.length, 8);
  assert.match(output, /\+2 more versions/);
  assert.match(output, /1 copy with unknown version · node_modules\/unknown/);
  assert.doesNotMatch(output, /\x1b|core@9|No copies remain/);
});

test('--remaining shows shared requesters hidden by a single shortest route', t => {
  const dir = temp(t);
  const file = { lockfileVersion: 3, packages: {
    '': { dependencies: { editor: '1', other: '1' } },
    'node_modules/editor': { version: '1', dependencies: { parser: '1', plugin: '1' } },
    'node_modules/editor/node_modules/plugin': { version: '1', optionalDependencies: { parser: '1' } },
    'node_modules/parser': { version: '1.0.0' },
    'node_modules/other': { version: '1', dependencies: { parser: '1' } },
    'node_modules/other/node_modules/parser': { version: '1.0.0' },
  } };
  writeFileSync(join(dir, 'before'), JSON.stringify(file));
  file.packages['node_modules/other'].dependencies.parser = '2';
  file.packages['node_modules/other/node_modules/parser'].version = '2.0.0';
  writeFileSync(join(dir, 'after'), JSON.stringify(file));
  for (const format of ['text', 'markdown']) {
    const result = invoke(['--remaining', 'before', 'after', '-f', format, '--limit', '1'], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /parser@1\.0\.0 · 2 → 1 copy/);
    assert.match(result.stdout, /editor → parser/);
    assert.ok(result.stdout.includes('Requested by editor [runtime], node_modules/editor/node_modules/plugin [optional]'), result.stdout);
    assert.doesNotMatch(result.stdout, /other/);
  }
});

test('--remaining explains how to check unchanged versions in the same snapshot', t => {
  const result = invoke(['--demo', '--remaining']);
  assert.match(result.stdout, /No confirmed matches/);
  assert.match(result.stdout, /unchanged versions.*--demo --why color-math/i);
  const { sub } = repo(t);
  assert.match(invoke(['--remaining', '--staged'], sub).stdout, /--staged --why NAME/);
  assert.match(invoke(['--remaining', '--at', 'HEAD'], sub).stdout, /--at REF --why NAME/);
  assert.match(invoke(['--remaining', 'package-lock.json', 'package-lock.json'], sub).stdout,
    /--why NAME on the newer lockfile/);
});

test('--remaining uses the staged target, actual package and exact version before limiting paths', t => {
  const { sub } = repo(t);
  const path = join(sub, 'package-lock.json');
  const [, target] = demo();
  const p = target.packages;
  p[''].dependencies.legacy = 'npm:color-math@2.0.0';
  p['node_modules/legacy'] = { name: 'color-math', version: '2.0.0' };
  p['node_modules/other'] = { name: 'color-math', version: '2.0.0', dev: true };
  p['node_modules/alias/node_modules/color-math'] = { name: 'different', version: '2.0.0' };
  writeFileSync(path, JSON.stringify(target));
  execFileSync('git', ['add', 'package-lock.json'], { cwd: sub });
  rmSync(path);
  const result = invoke(['--staged', '--remaining'], sub);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /color-math@2\.0\.0 · 1 → 2 copies/);
  assert.match(result.stdout, /node_modules\/legacy/);
  assert.match(result.stdout, /node_modules\/other/);
  assert.match(result.stdout, /No root route found/);
  assert.doesNotMatch(result.stdout, /different|node_modules\/alias|1\.8\.0/);
  const limited = invoke(['--staged', '--remaining', '--limit', '1'], sub);
  assert.match(limited.stdout, /Showing 1 of 2/);
  assert.doesNotMatch(limited.stdout, /node_modules\/other/);
});

test('--remaining summarizes versions beyond the path limit, including aliases', t => {
  const dir = temp(t);
  const packages = { '': { dependencies: {} } };
  for (const name of ['alpha', 'beta', 'gone']) {
    packages[''].dependencies[name] = '*';
    packages['node_modules/' + name] = { version: '1.0.0' };
  }
  const save = name => writeFileSync(join(dir, name), JSON.stringify({ lockfileVersion: 3, packages }));
  save('before');
  for (const name of ['alpha', 'beta', 'gone']) packages['node_modules/' + name].version = '2.0.0';
  for (const [alias, name] of [['first', 'alpha'], ['second', 'alpha'], ['third', 'beta']]) {
    packages[''].dependencies[alias] = 'npm:' + name + '@1.0.0';
    packages['node_modules/' + alias] = { name, version: '1.0.0' };
  }
  save('after');
  for (const format of ['text', 'markdown']) {
    const args = ['--remaining', 'before', 'after', '-f', format];
    const limited = invoke([...args, '--limit', '1'], dir);
    assert.equal(limited.status, 0, limited.stderr);
    assert.match(limited.stdout, /Matching copies · alpha@1\.0\.0 × 2 · beta@1\.0\.0 × 1/);
    assert.match(limited.stdout, /Showing 1 of 3/);
    assert.doesNotMatch(limited.stdout, /second|third|gone/);
    assert.doesNotMatch(invoke(args, dir).stdout, /Matching copies/);
  }
});

test('--remaining identifies uncertain targets once, separately from confirmed paths', t => {
  const dir = temp(t);
  const before = { lockfileVersion: 3, packages: {
    '': {}, 'node_modules/core': { version: '1' },
    'node_modules/legacy': { name: 'core', version: '2' },
    'node_modules/other': { version: '1' },
  } };
  const after = { lockfileVersion: 3, packages: {
    '': {}, 'node_modules/alias': { name: 'core', resolved: 'file:private' },
    'node_modules/core': {}, 'node_modules/unrelated': {},
    'node_modules/other': { version: '2' },
    'node_modules/tool/node_modules/other': { version: '1' },
  } };
  writeFileSync(join(dir, 'before'), JSON.stringify(before));
  writeFileSync(join(dir, 'after'), JSON.stringify(after));
  for (const format of ['text', 'markdown']) {
    const result = invoke(['--remaining', 'before', 'after', '--limit', '1', '-f', format], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /core · 2 copies with unknown version · example: node_modules\/alias/);
    assert.equal(result.stdout.match(/copies with unknown version/g)?.length, 1);
    assert.match(result.stdout, /other@1 · 1 → 1 copy/);
    assert.doesNotMatch(result.stdout, /unrelated|private|Showing|core@/);
    if (format === 'markdown') assert.match(result.stdout, /^    core ·/m);
  }
});

test('--remaining distinguishes unknown versions and preserves comparison warnings', t => {
  const dir = temp(t);
  const [before, after] = demo();
  after.packages['node_modules/mystery'] = { name: 'color-math' };
  after.packages[''].dependencies.absent = '*';
  writeFileSync(join(dir, 'old'), JSON.stringify(before));
  writeFileSync(join(dir, 'new'), JSON.stringify(after));
  const result = invoke(['old', 'new', '--remaining'], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No confirmed matches/);
  assert.match(result.stdout, /color-math · 1 copy with unknown version · node_modules\/mystery/);
  assert.match(result.stdout, /After has 1 unresolved/);
  for (const args of [['--why', 'x'], ['--explore'], ['--fail-on', 'any'], ['-f', 'json'], ['-f', 'html']]) {
    const invalid = invoke(['--demo', '--remaining', ...args]);
    assert.equal(invalid.status, 2);
    assert.match(invalid.stderr, /--remaining/);
    assert.equal(invalid.stdout, '');
  }
});

test('two-file and demo output agree, with predictable exit status', () => {
  const files = invoke(['examples/before.json', 'examples/after.json', '-f', 'json']);
  const sample = invoke(['--demo', '-f', 'json', '--fail-on', 'script']);
  assert.equal(files.status, 0, files.stderr);
  assert.equal(sample.status, 1, sample.stderr);
  assert.equal(sample.stdout, files.stdout);
  assert.deepEqual(JSON.parse(files.stdout), compare(...demo()));
});

test('limiting the output never suppresses a policy hit', () => {
  const r = invoke(['--demo', '-f', 'markdown', '--limit', '1', '--fail-on', 'major']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Showing 1 of 10/);
  assert.doesNotMatch(r.stdout, /Major (?:change|upgrade)/);
});

test('explore works outside Git with an explicit file or package-lock.json', t => {
  const dir = temp(t);
  const [, after] = demo();
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(after));
  for (const paths of [[], ['package-lock.json'], ['--demo']]) {
    const result = invoke(['--explore', ...paths, '-f', 'json'], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), explore(after));
  }
  const htmlFile = invoke(['--explore', '-f', 'html'], dir);
  assert.equal(htmlFile.status, 0, htmlFile.stderr);
  assert.match(htmlFile.stdout, /"mode":"explore"/);
  assert.match(htmlFile.stdout, /"sample":false,"alternate":null/);
});

test('standard input supports lookups and either side of a local comparison', t => {
  const dir = temp(t);
  const [before, after] = demo();
  const data = '\uFEFF' + ' '.repeat(70000) + JSON.stringify(after);
  writeFileSync(join(dir, 'old'), JSON.stringify(before));
  writeFileSync(join(dir, 'new'), data);
  writeFileSync(join(dir, '-'), JSON.stringify(before));
  for (const mode of [['--explore'], ['--why', 'color-math@1.8.0']]) {
    const result = invoke([...mode, '-f', 'json', '-'], dir, data);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, invoke([...mode, '-f', 'json', 'new'], dir).stdout);
  }
  const policy = invoke(['old', '-', '--fail-on', 'script,downgrade', '-f', 'json'], dir, data);
  assert.equal(policy.status, 1, policy.stderr);
  assert.deepEqual(JSON.parse(policy.stdout), compare(before, after));
  const piped = invoke(['--remaining', '-', 'new'], dir, JSON.stringify(before));
  assert.equal(piped.status, 0, piped.stderr);
  assert.equal(piped.stdout, invoke(['--remaining', './-', 'new'], dir).stdout);
});

test('invalid stdin fails privately and never falls back to a file on disk', t => {
  const dir = temp(t);
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(demo()[1]));
  for (const [args, input, hint] of [
    [['--explore', '-'], '', /standard input.*empty/],
    [['-', 'package-lock.json'], '<<<<<<< private-data', /Before file.*merge conflict/],
    [['package-lock.json', '-'], '{"private-data":', /After file.*valid JSON/],
    [['-', '-'], '{}', /only once/],
    [['--why', 'foo', '--staged', '-'], '{}', /standard input/],
    [['-'], '{}', /--explore/],
  ]) {
    const result = invoke(args, dir, input);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, hint);
    assert.doesNotMatch(result.stderr, /private-data/);
  }
});

test('standard input enforces the same 32 MiB byte limit before parsing', t => {
  const dir = temp(t);
  const file = join(dir, 'large.json');
  writeFileSync(file, '{}');
  truncateSync(file, 32 * 1024 * 1024 + 1);
  const fd = openSync(file, 'r');
  t.after(() => closeSync(fd));
  const result = spawnSync(process.execPath, [cli, '--explore', '-'], {
    cwd: dir, encoding: 'utf8', stdio: [fd, 'pipe', 'pipe'],
  });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /standard input.*32 MiB/);
  assert.equal(result.stdout, '');
});

test('a single file outside Git suggests exploration without changing comparison semantics', t => {
  const dir = temp(t);
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(demo()[1]));
  for (const args of [[], ['package-lock.json'], ['--fail-on', 'any']]) {
    const result = invoke(args, dir);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Git repository/);
    assert.match(result.stderr, /locktrail --explore/);
    assert.match(result.stderr, /locktrail BEFORE.json AFTER.json/);
  }
  assert.equal(invoke(['--explore'], dir).status, 0);
});

test('missing local files identify the input and give a next step without raw filesystem errors', t => {
  const dir = temp(t);
  writeFileSync(join(dir, 'before.json'), JSON.stringify(demo()[0]));
  for (const [args, expected] of [
    [['--why', 'color-math'], /package-lock.json.*--demo/],
    [['--explore', 'my file.json'], /my file.json/],
    [['old.json', 'new.json'], /Before file.*old.json/],
    [['before.json', 'new.json'], /After file.*new.json/],
  ]) {
    const result = invoke(args, dir);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, expected);
    assert.doesNotMatch(result.stderr, /ENOENT|stat '/);
  }
});

test('explore rejects comparison arguments and a downgrade can fail CI', t => {
  const dir = temp(t);
  for (const args of [['a', 'b'], ['--base', 'HEAD'], ['--fail-on', 'any']]) {
    const result = invoke(['--explore', ...args], dir);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /require a comparison/);
  }
  const result = invoke(['--demo', '--fail-on', 'downgrade'], dir);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Patch downgrade/);
});

test('both demo views embed the other mode for offline switching', () => {
  for (const args of [[], ['--explore']]) {
    const result = invoke(['--demo', '-f', 'html', ...args]);
    assert.equal(result.status, 0, result.stderr);
    const seed = JSON.parse(result.stdout.match(/type="application\/json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(seed.sample, true);
    assert.equal(seed.report.mode, args.length ? 'explore' : 'compare');
    assert.equal(seed.alternate.mode, args.length ? 'compare' : 'explore');
  }
});

test('wrong CLI inputs identify the side and explain which npm file to choose', t => {
  const dir = temp(t);
  writeFileSync(join(dir, 'good'), JSON.stringify(demo()[1]));
  writeFileSync(join(dir, 'manifest'), '{"name":"private-data","dependencies":{}}');
  writeFileSync(join(dir, 'old'), '{"lockfileVersion":1,"name":"private-data"}');
  writeFileSync(join(dir, 'hidden'), '{"lockfileVersion":3,"packages":{"node_modules/private-data":{}}}');
  for (const [args, hint] of [
    [['--why', 'zod', 'manifest'], /Lockfile.*package-lock\.json.*package\.json/],
    [['good', 'manifest'], /After file.*package-lock\.json.*package\.json/],
    [['--remaining', 'old', 'good'], /Before file.*v1.*v2 or v3/],
    [['good', 'hidden'], /After file.*root.*node_modules/],
    [['--explore', '.'], /directory.*package-lock\.json/],
  ]) {
    const result = invoke(args, dir);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, hint);
    assert.doesNotMatch(result.stderr, /private-data/);
  }
});

test('Git input hints stay with the selected snapshot and keep conflict contents private', t => {
  const { sub } = repo(t);
  const file = join(sub, 'package-lock.json');
  writeFileSync(file, '{"lockfileVersion":1,"name":"private-data"}');
  execFileSync('git', ['add', 'package-lock.json'], { cwd: sub });
  writeFileSync(file, '\uFEFF{\r\n<<<<<<< private-data\r\n=======\r\n>>>>>>> other-side\r\n}');
  for (const [args, hint] of [
    [['--staged'], /Staged lockfile.*v1/],
    [[], /Current lockfile.*merge conflict.*line 2/],
  ]) {
    const result = invoke(args, sub);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, hint);
    assert.doesNotMatch(result.stderr, /private-data|other-side/);
  }
  writeFileSync(file, JSON.stringify({ ...demo()[1], name: '<<<<<<< private-data' }));
  assert.equal(invoke(['--explore'], sub).status, 0);
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Legacy snapshot'], { cwd: sub });
  assert.match(invoke(['--at', 'HEAD', '--explore'], sub).stderr, /Target lockfile.*v1/);
  assert.match(invoke(['--allow-missing-base'], sub).stderr, /Base lockfile.*v1/);
});

test('bad options and invalid JSON exit 2 without echoing file fragments', t => {
  const dir = temp(t);
  writeFileSync(join(dir, 'a'), '{"sensitive":');
  for (const options of [['a', 'a'], ['--demo', '--base', 'main'], ['--demo', '--fail-on', 'bad'],
    ['--limit', '0'], ['--demo', '--format', 'web'], ['--demo', '-f', 'json', '--limit', '2']]) {
    const r = invoke(options, dir);
    assert.equal(r.status, 2);
    assert.doesNotMatch(r.stderr, /sensitive/);
    assert.equal(r.stdout, '');
  }
});

test('working tree mode reads the current subdirectory and explicit Git refs', t => {
  const { dir, sub } = repo(t);
  const local = invoke([], sub);
  assert.equal(local.status, 0, local.stderr);
  assert.equal(local.stdout, invoke(['--base', 'HEAD', 'app folder/package-lock.json'], dir).stdout);
  assert.match(local.stdout, /4 added/);
  assert.equal(invoke(['--base', 'missing'], sub).status, 2);
  assert.equal(invoke(['../outside.json'], dir).status, 2);
});

test('Git mode rejects a lockfile symlink pointing outside the checkout', { skip: process.platform === 'win32' }, t => {
  const { sub } = repo(t);
  const path = join(sub, 'package-lock.json');
  rmSync(path);
  symlinkSync(join(root, 'package-lock.json'), path);
  const r = invoke([], sub);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /outside/);
});

test('composite action writes a summary even on policy failure', { skip: process.platform === 'win32' }, t => {
  const { dir } = repo(t);
  const summary = join(dir, 'review.md');
  const run = (rules, at = '') => spawnSync('bash', [join(root, 'scripts/summary.sh')], {
    cwd: dir, encoding: 'utf8', env: {
      ...process.env, GITHUB_ACTION_PATH: root, GITHUB_STEP_SUMMARY: summary,
      LOCKTRAIL_FILE: 'app folder/package-lock.json', LOCKTRAIL_BASE: 'HEAD',
      LOCKTRAIL_LIMIT: '2', LOCKTRAIL_RULES: rules, LOCKTRAIL_AT: at,
    },
  });
  assert.equal(run('source').status, 0);
  const result = run('script,major');
  assert.equal(result.status, 1, result.stderr);
  const body = readFileSync(summary, 'utf8');
  assert.equal(body.match(/## Locktrail/g).length, 2);
  assert.match(body, /New install script/);
  assert.match(body, /Showing 2 of 10/);
  assert.equal(run('script', 'HEAD').status, 0);
  assert.match(readFileSync(summary, 'utf8').slice(body.length), /No dependency changes detected/);
  assert.equal(run('script', 'no-such-branch').status, 2);
});

test('offline HTML contains a parseable viewer, a valid script hash and inert report data', () => {
  const report = compare(...demo());
  report.after.name = '</script><p>example</p><script>';
  const page = html(report);
  const data = page.match(/type="application\/json">([\s\S]*?)<\/script>/)[1];
  const script = page.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.equal(JSON.parse(data).report.after.name, report.after.name);
  assert.equal(data.includes('<'), false);
  assert.doesNotThrow(() => new Script(script));
  const hash = createHash('sha256').update(script).digest('base64');
  assert.ok(page.includes(`script-src 'sha256-${hash}'`));
  assert.doesNotMatch(page, /<script src=|<link rel=|fetch\(/);
});

test('--why works in a directory without Git, reports no matches clearly and rejects policies', t => {
  const dir = temp(t);
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(demo()[1]));
  const args = ['--why', 'color-math@1.8.0'];
  const result = invoke([...args, '-f', 'json'], dir);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.why, args[1]);
  assert.deepEqual(report.packages.map(p => p.path), ['node_modules/test-pilot/node_modules/color-math']);
  assert.equal(report.totals.dev, 1);
  const missing = invoke(['--why', 'missing'], dir);
  assert.equal(missing.status, 0);
  assert.match(missing.stdout, /No installation matches/);
  assert.match(missing.stdout, /0 of 11/);
  for (const invalid of [['--why', ' '], [...args, '--fail-on', 'any'], [...args, 'a', 'b']]) {
    assert.equal(invoke(invalid, dir).status, 2);
  }
});

test('--why identifies unresolved requests for this name without inferring a version', t => {
  const dir = temp(t);
  const packages = {
    '': { devDependencies: { '@lib/parser': 'file:private-dir', unrelated: '*' } },
    'node_modules/editor': { dependencies: { '@lib/parser': '^1' } },
  };
  const save = () => writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
  save();
  for (const format of ['text', 'markdown']) {
    const result = invoke(['--why', '@LIB/parser@1.0.0', '-f', format], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Matches · 0 of 1/);
    assert.match(result.stdout, /Unresolved requests for this name · 2/);
    assert.match(result.stdout, /Project \[dev\] → @lib\/parser/);
    assert.match(result.stdout, /node_modules\/editor \[runtime\] → @lib\/parser/);
    assert.match(result.stdout, /cannot confirm a version/);
    assert.doesNotMatch(result.stdout, /private-dir|unrelated|\^1/);
  }
  assert.doesNotMatch(invoke(['--why', 'parser'], dir).stdout, /Unresolved requests for this name/);
  packages['node_modules/editor/node_modules/@lib/parser'] = { version: '1.0.0' };
  save();
  const partial = invoke(['--why', '@lib/parser'], dir);
  assert.match(partial.stdout, /Matches · 1 of 2/);
  assert.match(partial.stdout, /Unresolved requests for this name · 1/);
  assert.doesNotMatch(partial.stdout, /editor \[runtime\] → @lib\/parser/);
  assert.equal(JSON.parse(invoke(['--why', '@lib/parser', '-f', 'json'], dir).stdout).project.unresolved.length, 2);
});

test('--why bounds and quotes unresolved requester paths in Markdown', t => {
  const dir = temp(t);
  const packages = { '': {} };
  for (let i = 0; i < 7; i++) {
    packages['node_modules/<tag>\n# heading' + i] = { dependencies: { parser: '*' } };
  }
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
  const result = invoke(['--why', 'parser', '--limit', '1', '-f', 'markdown'], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Unresolved requests for this name · 7/);
  assert.match(result.stdout, /^    node_modules\/<tag>�# heading0/m);
  assert.doesNotMatch(result.stdout, /^# heading|heading1/m);
  assert.match(result.stdout, /6 more/);
});

test('--why HTML opens a reversible exact search and keeps the full inventory', () => {
  const result = invoke(['--demo', '--why', '@folio/export@4.0.0', '-f', 'html']);
  assert.equal(result.status, 0, result.stderr);
  const seed = JSON.parse(result.stdout.match(/type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(seed.focus, '@folio/export@4.0.0');
  assert.equal(seed.report.packages.length, 11);
  assert.equal(seed.report.mode, 'explore');
  assert.equal(seed.alternate.mode, 'compare');
});

test('--fail-on alias can gate a retargeted package', t => {
  const dir = temp(t);
  for (const name of ['old', 'new']) {
    const lock = { lockfileVersion: 2, packages: {
      '': {}, 'node_modules/example': { name, version: '1.2.3' },
    } };
    writeFileSync(join(dir, name), JSON.stringify(lock));
  }
  const result = invoke(['old', 'new', '--fail-on', 'alias'], dir);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Alias target changed/);
});

test('staged review checks the index even when local edits undo a policy hit', t => {
  const { dir, sub } = repo(t);
  const path = join(sub, 'package-lock.json');
  const [before, after] = demo();
  execFileSync('git', ['add', 'package-lock.json'], { cwd: sub });
  writeFileSync(path, JSON.stringify(before));
  const args = ['--fail-on', 'script', '-f', 'json'];
  assert.equal(invoke(args, sub).status, 0);
  const staged = invoke(['--staged', ...args], sub);
  assert.equal(staged.status, 1, staged.stderr);
  assert.deepEqual(JSON.parse(staged.stdout), compare(before, after));
  assert.equal(invoke(['--base', 'HEAD', '--staged', ...args, 'app folder/package-lock.json'], dir).stdout,
    staged.stdout);
  assert.deepEqual(JSON.parse(readFileSync(path)), before);
  rmSync(path);
  const lookup = invoke(['--staged', '--why', 'pixel-engine', '-f', 'json'], sub);
  assert.equal(lookup.status, 0, lookup.stderr);
  assert.deepEqual(JSON.parse(lookup.stdout), explore(after, { why: 'pixel-engine' }));
});

test('conflicting Git inputs cannot silently replace the snapshot under review', t => {
  const { sub } = repo(t);
  const git = (...args) => execFileSync('git', args, { cwd: sub, stdio: 'pipe' });
  git('add', 'package-lock.json');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'update');
  const policy = ['--fail-on', 'source', '--fail-on', 'script'];
  for (const [option, args] of [
    ['--base', ['--base=HEAD^', '-b', 'HEAD']],
    ['--at', ['--base', 'HEAD^', '--at', 'HEAD', '--at=HEAD^']],
    ['--base-path', ['--base-path', 'private/old.json', '--base-path', 'package-lock.json']],
  ]) {
    const result = invoke([...args, ...policy], sub);
    assert.equal(result.status, 2, result.stdout);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.includes(option), result.stderr);
    assert.doesNotMatch(result.stderr, /private/);
  }
  const repeated = invoke(['-b', 'HEAD^', '--base=HEAD^', ...policy], sub);
  assert.equal(repeated.status, 1, repeated.stderr);
  assert.match(repeated.stdout, /Policy failed · script/);
});

test('--why never silently drops the first lookup', () => {
  const result = invoke(['--demo', '--why', 'color-math@1.8.0', '--why=pixel-engine', '-f', 'json']);
  assert.equal(result.status, 2, result.stdout);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /--why.*separate/i);
  assert.doesNotMatch(result.stderr, /color-math|pixel-engine/);
  const same = invoke(['--demo', '--why', 'color-math', '--why=color-math']);
  assert.equal(same.status, 0, same.stderr);
  assert.match(same.stdout, /Matches · 2 of 11/);
});

test('ambiguous Git names cannot hide policy failures or select the wrong inventory', t => {
  const { sub } = repo(t);
  const git = (...args) => execFileSync('git', args, { cwd: sub, stdio: 'pipe' });
  git('branch', 'review', 'HEAD');
  git('add', 'package-lock.json');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'update');
  git('tag', 'review');
  git('config', 'core.warnAmbiguousRefs', 'false');
  const policy = ['--fail-on', 'script'];
  for (const args of [['--base', 'review', ...policy], ['--at', 'review', '--why', 'pixel-engine'],
    ['--remaining', '--base', 'review^']]) {
    const result = invoke(args, sub);
    assert.equal(result.status, 2, result.stdout);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, args.includes('--at') ? /--at.*ambiguous/ : /--base.*ambiguous/);
    assert.match(result.stderr, /refs\/heads\/.*refs\/tags\//);
  }
  assert.equal(invoke(['--base', 'refs/heads/review', ...policy], sub).status, 1);
  assert.equal(invoke(['--base', 'refs/tags/review', ...policy], sub).status, 0);
  assert.equal(git('config', 'core.warnAmbiguousRefs').toString().trim(), 'false');
});

test('revision comparisons and inventories are independent of local files and the index', t => {
  const { sub } = repo(t);
  const git = (...args) => execFileSync('git', args, { cwd: sub, stdio: 'pipe' });
  git('add', 'package-lock.json');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'update');
  git('rm', '-q', 'package-lock.json');
  const status = git('status', '--porcelain');
  const report = invoke(['--base', 'HEAD^', '--at', 'HEAD', '-f', 'json'], sub);
  assert.equal(report.status, 0, report.stderr);
  assert.deepEqual(JSON.parse(report.stdout), compare(...demo()));
  const inventory = invoke(['--explore', '--at', 'HEAD^', '-f', 'json'], sub);
  assert.equal(inventory.status, 0, inventory.stderr);
  assert.deepEqual(JSON.parse(inventory.stdout), explore(demo()[0]));
  const html = invoke(['--why', 'pixel-engine', '--at', 'HEAD', '-f', 'html'], sub);
  assert.equal(html.status, 0, html.stderr);
  assert.match(html.stdout, /"focus":"pixel-engine"/);
  assert.deepEqual(git('status', '--porcelain'), status);
});

test('an unresolved index fails even with a valid working lockfile', t => {
  const { dir } = repo(t);
  const file = 'app folder/package-lock.json';
  const object = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const before = object('rev-parse', 'HEAD:' + file);
  const after = object('hash-object', '-w', file);
  execFileSync('git', ['update-index', '--index-info'], {
    cwd: dir,
    input: `0 ${'0'.repeat(before.length)}\t${file}\n100644 ${before} 2\t${file}\n100644 ${after} 3\t${file}\n`,
  });
  const result = invoke(['--staged', file], dir);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /index.*conflicts/);
  assert.equal(result.stdout, '');
});

test('staged inventory works before the first commit and never falls back to disk', t => {
  const dir = temp(t);
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  const file = join(dir, 'package-lock.json');
  writeFileSync(file, '{"private-data":');
  git('add', 'package-lock.json');
  writeFileSync(file, JSON.stringify(demo()[1]));
  const args = ['--explore', '--staged'];
  const bad = invoke(args, dir);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Staged lockfile is not valid JSON/);
  assert.doesNotMatch(bad.stderr, /private-data/);
  git('add', 'package-lock.json');
  assert.equal(invoke(args, dir).stdout, invoke(['--explore'], dir).stdout);
  assert.equal(invoke(['--staged'], dir).status, 2);
});

test('missing files and bad revisions identify which input needs attention', t => {
  const { sub } = repo(t);
  execFileSync('git', ['rm', '-f', '--cached', 'package-lock.json'], { cwd: sub });
  const staged = invoke(['--staged'], sub);
  assert.equal(staged.status, 2);
  assert.match(staged.stderr, /index/);
  assert.match(invoke(['--at', 'missing'], sub).stderr, /--at/);
  rmSync(join(sub, 'package-lock.json'));
  const missing = invoke([], sub);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /working tree/);
  assert.doesNotMatch(missing.stderr, /ENOENT|lstat/);
});

test('incompatible input modes and paths outside Git are rejected', t => {
  const { dir } = repo(t);
  for (const args of [['--at', 'HEAD', '--staged'], ['--staged', '--demo'],
    ['--at', 'HEAD', '--demo'], ['--staged', 'a', 'b'], ['--at', 'HEAD', 'a', 'b'],
    ['--explore', '--staged', '--base', 'HEAD'], ['--at', 'HEAD', '../x'],
    ['--staged', '--why', 'a', '../x']]) {
    const result = invoke(args, dir);
    assert.equal(result.status, 2, String(args));
    assert.equal(result.stdout, '');
  }
});

test('Git root paths retain trailing spaces', { skip: process.platform === 'win32' }, t => {
  const repoDir = join(temp(t), 'project ');
  mkdirSync(repoDir);
  execFileSync('git', ['init', '-q'], { cwd: repoDir });
  writeFileSync(join(repoDir, 'package-lock.json'), JSON.stringify(demo()[1]));
  execFileSync('git', ['add', '.'], { cwd: repoDir });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'baseline'], { cwd: repoDir });
  const result = invoke([], repoDir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No dependency changes/);
});

test('a staged pin survives JSON, HTML and Markdown without tripping installation policies', t => {
  const { sub } = repo(t);
  const [base] = demo();
  const file = join(sub, 'package-lock.json');
  base.packages[''].dependencies['tiny-router'] = '1.1.0';
  writeFileSync(file, JSON.stringify(base));
  execFileSync('git', ['add', 'package-lock.json'], { cwd: sub });
  writeFileSync(file, '{}');
  const run = format => {
    const result = invoke(['--staged', '--fail-on', 'any', '-f', format], sub);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const json = JSON.parse(run('json'));
  assert.equal(json.changes.length, 0);
  assert.equal(json.requestChanges[0].name, 'tiny-router');
  assert.match(run('markdown'), /\^1\.1\.0 → 1\.1\.0/);
  const data = JSON.parse(run('html').match(/type="application\/json">([\s\S]+?)<\/script>/)[1]);
  assert.deepEqual(data.report, json);
});

test('a missing baseline gives mode-specific recovery without silently approving additions', t => {
  const { dir } = repo(t);
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  const path = 'package-lock.json';
  writeFileSync(join(dir, path), JSON.stringify(demo()[1]));
  git('add', path);
  function error(...args) {
    const result = invoke(args, dir);
    assert.equal(result.status, 2, result.stdout);
    assert.equal(result.stdout, '');
    return result.stderr;
  }
  for (const args of [[], ['--staged', '--fail-on', 'script']]) {
    const message = error(...args);
    assert.match(message, /package-lock\.json.*absent.*base commit/);
    assert.match(message, /--base-path/);
    assert.match(message, /--allow-missing-base/);
    assert.doesNotMatch(message, /32 MiB/);
  }
  assert.match(error('--staged'), /--explore --staged/);
  assert.match(error('--remaining'), /--base-path/);
  assert.doesNotMatch(error('--remaining'), /--allow-missing-base/);
  assert.doesNotMatch(error('--base-path', 'wrong.json'), /--allow-missing-base/);
  for (const args of [['--base', 'bad-ref'], ['--at', 'HEAD'], ['--base-path', 'app folder']]) {
    assert.doesNotMatch(error(...args), /absent|--allow-missing-base/);
  }
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'new lockfile');
  assert.match(error('--base', 'HEAD^', '--at', 'HEAD'), /--explore --at REF/);
});

test('before the first Git commit, suggest inspecting the requested snapshot', t => {
  const dir = temp(t);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(demo()[1]));
  execFileSync('git', ['add', 'package-lock.json'], { cwd: dir });
  for (const args of [[], ['--staged']]) {
    const result = invoke(args, dir);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /first commit/);
    assert.match(result.stderr, args.length ? /--explore --staged/ : /--explore\b/);
    assert.doesNotMatch(result.stderr, /--allow-missing-base/);
    assert.equal(invoke(['--explore', ...args], dir).status, 0);
  }
});

test('a moved lockfile uses the explicit base path for disk, index and commit reviews', t => {
  const { dir, sub } = repo(t);
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  const old = 'app folder/package-lock.json';
  git('mv', old, 'package-lock.json');
  const missing = invoke([], dir);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--base-path/);

  const expected = compare(...demo());
  const check = (cwd, ...args) => {
    const result = invoke([...args, '--fail-on', 'script', '-f', 'json'], cwd);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), expected);
  };
  check(dir, '--base-path', old);
  git('add', 'package-lock.json');
  writeFileSync(join(dir, 'package-lock.json'), '{}');
  check(sub, '--staged', '--base-path', 'package-lock.json', '../package-lock.json');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'move and update');
  const status = git('status', '--porcelain');
  check(dir, '--base', 'HEAD^', '--base-path', old, '--at', 'HEAD');
  assert.deepEqual(git('status', '--porcelain'), status);
});

test('the base path must be a file within the repository and requires a Git comparison', t => {
  const { dir } = repo(t);
  const path = 'app folder/package-lock.json';
  for (const args of [['--base-path=', path], ['--base-path', '../outside', path],
    ['--base-path', 'missing', path], ['--base-path', path, '--why', 'x'],
    ['--base-path', path, '--demo'], ['--base-path', path, path, path]]) {
    const result = invoke(args, dir);
    assert.equal(result.status, 2, String(args));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /--base-path/);
  }
});

test('the action compares a renamed lockfile including spaces and preserves policy failures',
  { skip: process.platform === 'win32' }, t => {
    const { dir } = repo(t);
    const summary = join(dir, 'review.md');
    const old = 'app folder/package-lock.json';
    execFileSync('git', ['mv', old, 'package-lock.json'], { cwd: dir });
    const result = spawnSync('bash', [join(root, 'scripts/summary.sh')], {
      cwd: dir, encoding: 'utf8', env: {
        ...process.env, GITHUB_ACTION_PATH: root, GITHUB_STEP_SUMMARY: summary,
        LOCKTRAIL_BASE: 'HEAD', LOCKTRAIL_BASE_PATH: old, LOCKTRAIL_FILE: 'package-lock.json',
        LOCKTRAIL_LIMIT: '1', LOCKTRAIL_RULES: 'downgrade', LOCKTRAIL_AT: '',
      },
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(readFileSync(summary, 'utf8'), /Showing 1 of 10/);
    assert.match(readFileSync(summary, 'utf8'), /Matches only beyond the row limit · downgrade/);
  });

test('repeated --fail-on options combine with lists and validate every occurrence', () => {
  for (const args of [
    ['--fail-on', 'downgrade', '--fail-on', 'source'],
    ['--fail-on=source, alias', '--fail-on=downgrade'],
    ['--fail-on=alias, downgrade', '--fail-on', 'source'],
  ]) {
    const result = invoke(['--demo', ...args]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /^Policy failed · downgrade$/m);
  }
  for (const invalid of ['typo', '', 'script,']) {
    const result = invoke(['--demo', '--fail-on=' + invalid, '--fail-on', 'script']);
    assert.equal(result.status, 2, invalid);
    assert.match(result.stderr, /Unknown --fail-on rule/);
    assert.equal(result.stdout, '');
  }
});

test('policy summaries distinguish matches outside the limit without leaking hidden rows', () => {
  for (const format of ['text', 'markdown']) {
    const args = ['--demo', '-f', format, '--limit', '1'];
    const limited = invoke([...args, '--fail-on', 'script,major,source', '--fail-on', 'script,downgrade']);
    assert.equal(limited.status, 1, limited.stderr);
    assert.match(limited.stdout, /Policy failed · script, major, downgrade\n/);
    assert.match(limited.stdout, /Matches only beyond the row limit · major, downgrade\n/);
    assert.match(limited.stdout, /add --only-failures/);
    assert.doesNotMatch(limited.stdout, /test-pilot|Major upgrade/);
    const pass = invoke([...args, '--fail-on', 'alias', '--fail-on', 'source']);
    assert.equal(pass.status, 0);
    assert.equal(pass.stdout, invoke(args).stdout);
  }
});

test('multiple rules preserve JSON and offline HTML exactly', () => {
  for (const format of ['json', 'html']) {
    const args = ['--demo', '-f', format];
    const result = invoke([...args, '--fail-on', 'script', '--fail-on', 'alias']);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, invoke(args).stdout);
  }
});

test('opt-in first lockfile reviews check disk, index and commits without weakening normal comparisons', t => {
  const { dir } = repo(t);
  const path = 'new app [1]/package-lock.json';
  mkdirSync(join(dir, 'new app [1]'));
  writeFileSync(join(dir, path), JSON.stringify(demo()[1]));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  const args = ['--allow-missing-base', '--fail-on', 'script', '-f', 'json'];
  assert.equal(invoke([path], dir).status, 2);
  const first = invoke([...args, path], dir);
  assert.equal(first.status, 1, first.stderr);
  const report = JSON.parse(first.stdout);
  assert.equal(report.before.count, 0);
  assert.match(report.before.name, /No base lockfile/);
  assert.equal(report.totals.added, 11);
  assert.equal(report.changes[0].name, 'pixel-engine');
  assert.equal(report.changes[0].after.trails.length, 2);
  const htmlReport = invoke(['--allow-missing-base', '-f', 'html', path], dir);
  assert.equal(htmlReport.status, 0, htmlReport.stderr);
  assert.equal(htmlReport.stdout, html(report));

  git('--literal-pathspecs', 'add', '--', path);
  writeFileSync(join(dir, path), 'invalid');
  assert.equal(invoke([...args, '--staged', path], dir).stdout, first.stdout);
  assert.equal(invoke([...args, path], dir).status, 2);
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Add new app');
  assert.equal(invoke([...args, '--base', 'HEAD^', '--at', 'HEAD', path], dir).stdout, first.stdout);
  const existing = invoke([...args, '--at', 'HEAD', path], dir);
  assert.equal(existing.status, 0, existing.stderr);
  assert.equal(JSON.parse(existing.stdout).changes.length, 0);
});

test('missing-base permission never masks bad inputs or an unreadable base', t => {
  const { dir, sub } = repo(t);
  const flag = '--allow-missing-base';
  for (const args of [['--base', 'missing'], ['--at', 'missing'], ['missing.json'],
    ['--base-path', 'old.json'], ['--explore'], ['--why', 'pixel-engine'], ['--demo'],
    ['package-lock.json', 'package-lock.json']]) {
    const result = invoke([flag, ...args], sub);
    assert.equal(result.status, 2, String(args));
    assert.equal(result.stdout, '');
  }
  writeFileSync(join(dir, 'package-lock.json'), '{"private-data":');
  writeFileSync(join(sub, 'null.json'), 'null');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Invalid baseline'], { cwd: dir });
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(demo()[1]));
  const invalid = invoke([flag], dir);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Base lockfile is not valid JSON/);
  assert.doesNotMatch(invalid.stderr, /private-data/);
  // A parsed JSON null is an invalid lockfile, never evidence of a missing path.
  writeFileSync(join(sub, 'null.json'), JSON.stringify(demo()[1]));
  const badShape = invoke([flag, 'null.json'], sub);
  assert.equal(badShape.status, 2);
  assert.match(badShape.stderr, /Expected an npm lockfile/);
});

test('the action identifies a first lockfile and still enforces policy', { skip: process.platform === 'win32' }, t => {
  const { dir } = repo(t);
  const summary = join(dir, 'review.md');
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(demo()[1]));
  const run = value => spawnSync('bash', [join(root, 'scripts/summary.sh')], {
    cwd: dir, encoding: 'utf8', env: {
      ...process.env, GITHUB_ACTION_PATH: root, GITHUB_STEP_SUMMARY: summary,
      LOCKTRAIL_FILE: 'package-lock.json', LOCKTRAIL_BASE: 'HEAD', LOCKTRAIL_LIMIT: '1',
      LOCKTRAIL_RULES: 'script', LOCKTRAIL_ALLOW_MISSING_BASE: value,
    },
  });
  assert.equal(run('false').status, 2);
  assert.equal(run('typo').status, 2);
  const result = run('true');
  assert.equal(result.status, 1, result.stderr);
  const body = readFileSync(summary, 'utf8');
  assert.match(body, /No lockfile at this path in the base commit/);
  assert.match(body, /11 added/);
  assert.match(body, /New install script/);
  assert.match(body, /Policy failed · script/);
});

test('--only-failures selects matching installations before limiting text and Markdown', t => {
  const { sub } = repo(t);
  execFileSync('git', ['add', 'package-lock.json'], { cwd: sub });
  for (const format of ['text', 'markdown']) {
    const args = ['--staged', '--only-failures', '--limit', '1', '-f', format];
    const result = invoke([...args, '--fail-on', 'downgrade'], sub);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /Policy matches · 1 of 10 installation changes/);
    assert.match(result.stdout, /test-pilot.*4\.6\.2 → 4\.6\.1/);
    assert.match(result.stdout, /Policy failed · downgrade/);
    assert.doesNotMatch(result.stdout, /pixel-engine|tiny-router|beyond the row limit/);

    const combined = invoke([...args, '--fail-on', 'added,script', '--fail-on', 'downgrade'], sub);
    assert.equal(combined.status, 1, combined.stderr);
    assert.match(combined.stdout, /Policy matches · 5 of 10 installation changes/);
    assert.match(combined.stdout, /pixel-engine/);
    assert.match(combined.stdout, /Showing 1 of 5 changes/);
    assert.match(combined.stdout, /Matches only beyond the row limit · downgrade\n/);
    assert.doesNotMatch(combined.stdout, /test-pilot|tiny-router|add --only-failures/);
  }
});

test('--only-failures distinguishes a passing policy from an unchanged lockfile', t => {
  const dir = temp(t);
  const [before, after] = demo();
  after.packages[''].dependencies.absent = '1.0.0';
  writeFileSync(join(dir, 'before'), JSON.stringify(before));
  writeFileSync(join(dir, 'after'), JSON.stringify(after));
  for (const format of ['text', 'markdown']) {
    const result = invoke(['before', 'after', '--only-failures', '--fail-on', 'source', '-f', format], dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No policy matches · source/);
    assert.match(result.stdout, /10 installation changes/);
    assert.match(result.stdout, /After has 1 unresolved dependency request/);
    assert.doesNotMatch(result.stdout, /No dependency changes|Policy failed|pixel-engine|tiny-router/);
  }
});

test('--only-failures requires a comparison, valid policy and human-readable rows', () => {
  for (const options of [[], ['--why', 'foo'], ['--fail-on', 'script,bad'],
    ['--fail-on', 'any', '-f', 'json'], ['--fail-on', 'any', '-f', 'html']]) {
    const result = invoke(['--demo', '--only-failures', ...options]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--only-failures requires|Unknown --fail-on rule/);
    assert.equal(result.stdout, '');
  }
});
