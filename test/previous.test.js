import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, explore, fails, markdown, text } from '../src/index.js';
import { filterRows, rowsFor, viewMarkdown } from '../web/view.js';

const lock = packages => ({ lockfileVersion: 3, packages: { '': {}, ...packages } });

test('a partial update counts exact versions across aliases, independent of flags and filters', () => {
  const before = lock({
    'node_modules/helper': { name: '@lib/core', version: '1.0.0-rc.A' },
    'node_modules/tool/node_modules/@lib/core': { version: '1.0.0-rc.A', dev: true },
    'node_modules/compat': { name: '@lib/core', version: '1.0.0-rc.a' },
    'node_modules/@lib/core': { name: 'other', version: '1.0.0-rc.A' },
    'node_modules/app/node_modules/@lib/core': { version: '1.0.0-rc.A' },
  });
  const after = structuredClone(before);
  after.packages['node_modules/helper'].version = '1.0.0';
  delete after.packages['node_modules/app/node_modules/@lib/core'];
  after.packages['node_modules/other'] = { version: '1.0.0-rc.A' };
  const result = compare(before, after);
  const visible = filterRows(result.changes, { reason: 'previous' });
  assert.equal(visible.length, 2);
  for (const row of visible) {
    assert.deepEqual(row.previousVersion, { before: 3, after: 1, unknown: 0 });
    const matches = filterRows(rowsFor(explore(after)), { query: '@lib/core@1.0.0-rc.A', match: 'target' });
    assert.deepEqual(matches.map(x => x.after.path), ['node_modules/tool/node_modules/@lib/core']);
  }
  assert.equal(result.totals.flagged, 0);
  assert.equal(fails(result, ['source', 'downgrade', 'major']), false);
  assert.match(text(result), /@lib\/core@1.0.0-rc.A · 3 → 1 copy/);
  assert.match(viewMarkdown(result, visible), /@lib\/core@1.0.0-rc.A · 3 → 1 copy/);
});

test('removing the last known copy of a version does not rule out unknown versions', () => {
  const before = lock({
    'node_modules/core': { version: '1.0.0' },
    'node_modules/nested/node_modules/core': { version: '2.0.0' },
    'node_modules/linked': { name: 'core' },
  });
  const after = structuredClone(before);
  delete after.packages['node_modules/core'];
  const result = compare(before, after);
  assert.deepEqual(result.changes[0].previousVersion, { before: 1, after: 0, unknown: 1 });
  assert.equal(filterRows(result.changes, { reason: 'remaining' }).length, 1);
  assert.equal(filterRows(result.changes, { reason: 'previous' }).length, 0);
  assert.match(text(result), /core@1\.0\.0 · 1 → 0 copies.*1 unknown version/);
  assert.match(markdown(result), /1 unknown version/);
});

test('retargeting an alias checks the old package, even if the version string stays the same', () => {
  const before = lock({
    'node_modules/adapter': { name: 'original', version: '1.0.0' },
    'node_modules/original': { version: '1.0.0' },
    'node_modules/other': { version: '2' },
    'node_modules/moved': { version: '3' },
  });
  const after = structuredClone(before);
  after.packages['node_modules/adapter'].name = 'replacement';
  after.packages['node_modules/other'].dev = true;
  after.packages['node_modules/x/node_modules/moved'] = after.packages['node_modules/moved'];
  delete after.packages['node_modules/moved'];
  const result = compare(before, after);
  assert.deepEqual(result.changes.filter(c => c.previousVersion).map(c => c.name), ['adapter']);
  assert.deepEqual(result.changes[0].previousVersion, { before: 2, after: 1, unknown: 0 });
  assert.match(markdown(result), /original@1.0.0 · 2 → 1 copy/);
});
