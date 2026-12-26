import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('the npm tarball runs the quick start outside the checkout with an empty cache', t => {
  const dir = mkdtempSync(join(tmpdir(), 'locktrail consumer '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, npm_config_cache: join(dir, 'cache') },
    stdio: 'pipe',
  };
  function npm(...args) {
    // Use npm's JS entry point under npm test, including on Windows.
    const flags = ['--offline', '--ignore-scripts', ...args];
    return process.env.npm_execpath
      ? execFileSync(process.execPath, [process.env.npm_execpath, ...flags], options)
      : execFileSync('npm', flags, options);
  }

  const [archive] = JSON.parse(npm('pack', root, '--json'));
  const run = (...args) => npm('exec', '--yes', '--', './' + archive.filename, ...args);
  assert.equal(run('--version').trim(), archive.version);
  assert.throws(() => run('--explore', join(root, 'package.json')),
    error => error.status === 2 && /Lockfile.*package-lock\.json beside package\.json/.test(error.stderr));
  assert.match(run('--demo', '--why', 'color-math@1.8.0'), /test-pilot \[dev\] → color-math/);
  assert.throws(() => run('--demo', '--why', 'color-math', '--why', 'pixel-engine'),
    error => error.status === 2 && !error.stdout && /Conflicting values for --why/.test(error.stderr));
  writeFileSync(join(dir, 'gap.json'), JSON.stringify({ lockfileVersion: 3, packages: {
    '': { dependencies: { editor: '1' } },
    'node_modules/editor': { version: '1.0.0', dependencies: { parser: '^1' } },
  } }));
  const gap = run('--why', 'parser@1.0.0', 'gap.json');
  assert.match(gap, /Matches · 0 of 1/);
  assert.match(gap, /node_modules\/editor \[runtime\] → parser/);
  assert.throws(() => run('--demo', '--limit', '1', '--fail-on', 'downgrade', '--only-failures'),
    error => error.status === 1 && /test-pilot.*4\.6\.2 → 4\.6\.1/.test(error.stdout));
  const partial = join(root, 'examples', 'partial');
  options.input = readFileSync(join(partial, 'before.json'));
  const piped = run('--remaining', '-', join(partial, 'after.json'));
  delete options.input;
  assert.match(piped, /color-math@1\.8\.0 · 3 → 1 copy[\s\S]*preview → color-math/);
  for (const name of ['before.json', 'after.json']) {
    assert.ok(archive.files.some(file => file.path === 'examples/partial/' + name));
  }
  assert.match(run('--remaining', join(partial, 'before.json'), join(partial, 'after.json')), /preview → color-math/);
  const focused = run('--remaining', '--package', 'color-math@1.8.0', '--limit', '1',
    join(partial, 'before.json'), join(partial, 'after.json'));
  assert.match(focused, /Package · color-math@1\.8\.0[\s\S]*3 → 1 copy[\s\S]*preview → color-math/);
  assert.match(run('--demo', '--remaining'), /Checked 6 previous package versions\. No confirmed matches/);
  const surviving = run('--demo', '--remaining', '--package', 'color-math');
  assert.match(surviving, /color-math@2\.0\.0 · 1 → 0 copies/);
  assert.match(surviving, /color-math@1\.8\.0 · 1 → 1 copy[\s\S]*test-pilot \[dev\] → color-math/);
  assert.doesNotMatch(surviving, /No confirmed matches|color-math@2\.3\.1/);
  const packages = { '': { dependencies: {} }, 'node_modules/parser': { version: '1' } };
  for (let i = 0; i < 15; i++) {
    packages[''].dependencies['tool' + i] = '1';
    packages['node_modules/tool' + i] = { version: '1', dependencies: { parser: '1' } };
  }
  const save = name => writeFileSync(join(dir, name), JSON.stringify({ lockfileVersion: 3, packages }));
  packages[''].dependencies.old = 'npm:parser@1';
  packages['node_modules/old'] = { name: 'parser', version: '1' };
  save('before.json');
  delete packages[''].dependencies.old;
  delete packages['node_modules/old'];
  save('after.json');
  const shared = run('--remaining', 'before.json', 'after.json', '--limit', '1');
  assert.match(shared, /Requested by .*\(\+3 more\)/);
  assert.equal(shared.match(/\[runtime\]/g)?.length, 12);
  for (let i = 0; i < 10; i++) {
    packages['node_modules/tool' + i].version = '2';
    packages['node_modules/old' + i] = { name: 'tool' + i, version: '1' };
  }
  save('many.json');
  const many = run('--remaining', 'after.json', 'many.json', '--limit', '1');
  assert.match(many, /Matching copies · tool0@1 × 1 .*tool7@1 × 1 · \+2 more groups/);
  assert.match(many, /Showing 1 of 10 matching installations/);
  for (let i = 0; i < 10; i++) delete packages['node_modules/old' + i].version;
  save('unknown.json');
  const unknown = run('--remaining', 'after.json', 'unknown.json', '--limit', '1');
  assert.match(unknown, /tool0 · 1 copy with unknown version · node_modules\/old0/);
  assert.equal(unknown.match(/1 copy with unknown version/g)?.length, 8);
  assert.match(unknown, /\+2 more packages/);
  assert.match(unknown, /No confirmed matches/);
  assert.match(run('--why', 'tool0', 'unknown.json'), /node_modules\/old0|old0  tool0@\?/);
  const lookup = run('--why', 'parser@1', 'after.json');
  assert.match(lookup, /Requested by .*\(\+3 more\)/);
  assert.equal(lookup.match(/\[runtime\]/g)?.length, 12);
  const current = run('--demo', '--why', 'color-math');
  const limited = run('--demo', '--why', 'color-math', '--limit', '1');
  assert.match(limited, /Copies by version · color-math@2\.3\.1 × 1 · color-math@1\.8\.0 × 1/);
  assert.match(limited, /Showing 1 of 2/);
  assert.match(current, /2\.3\.1/);
  assert.match(current, /1\.8\.0/);
  const miss = run('--demo', '--why', 'color-math@2.0.0');
  assert.match(miss, /0 of 11 installations/);
  assert.match(miss, /color-math@2.3.1, color-math@1.8.0/);
  assert.equal(run('--demo', '--format', 'html'), readFileSync(join(root, 'locktrail.html'), 'utf8'));
});
