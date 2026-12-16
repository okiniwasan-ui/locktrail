import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('hosted examples link to each other and distinguish the two Zod copies', t => {
  const dir = mkdtempSync(join(tmpdir(), 'locktrail-demo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build-demo.js', import.meta.url)), dir]);
  const home = readFileSync(join(dir, 'index.html'), 'utf8');
  const expo = readFileSync(join(dir, 'expo.html'), 'utf8');
  assert.ok(home.includes('href="./expo.html"'));
  assert.ok(expo.includes('href="./"'));
  for (const page of [home, expo]) {
    assert.ok(page.includes("default-src 'none'"));
    assert.doesNotMatch(page, /<script src=|fetch\(/);
    assert.doesNotMatch(page, /dev[- ]only/i);
    assert.match(page, /How to check this copy/);
    assert.match(page, /Copy install path/);
  }
  const { report, alternate } = JSON.parse(expo.match(/type="application\/json">([\s\S]+?)<\/script>/)[1]);
  const removed = report.changes.find(item => item.name === 'zod');
  assert.equal(removed.type, 'removed');
  assert.equal(removed.before.version, '3.25.76');
  assert.deepEqual(removed.remaining, { count: 1, unknown: 0, versionCount: 1, versions: ['4.6.7'] });
  assert.ok(expo.includes('data-start="zod"'));
  assert.ok(home.includes('data-query="color-math"'));
  assert.deepEqual(removed.before.trails[0].map(s => s.name), ['mobile', 'expo', '@expo/cli', 'zod']);
  assert.equal(alternate.packages.find(p => p.name === 'zod').version, '4.6.7');
  assert.deepEqual(removed.previousVersion, { before: 1, after: 0, unknown: 0 });
  const patch = report.changes.find(c => c.name === 'semver');
  assert.equal(patch.before.version, '7.8.5');
  assert.equal(patch.after.version, '7.8.6');
  assert.deepEqual(patch.previousVersion, { before: 3, after: 2, unknown: 0 });
  const old = alternate.packages.filter(p => p.package === 'semver' && p.version === '7.8.5');
  assert.deepEqual(old.map(p => p.trails[0][0].name), ['patch-package', 'sharp']);
  assert.match(expo, /data-query="semver"/);
  assert.equal(report.after.unresolved.length + report.before.unresolved.length, 0);
});
