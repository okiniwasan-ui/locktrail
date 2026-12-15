import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, explore, fails, markdown, text } from '../src/index.js';
import { demo } from '../src/input.js';
import { explainPath, filterRows, initialSide, rowsFor, statusLabel } from '../web/view.js';

function lock(packages) {
  return { lockfileVersion: 3, packages: { '': {}, ...packages } };
}

test('scoped specs match the selected side, without matching dependents', () => {
  const rows = compare(...demo()).changes;
  const search = query => filterRows(rows, { query });
  const [row] = search(' @FOLIO/export@3.4.1 ');
  assert.equal(row.name, '@folio/export');
  assert.equal(initialSide(row, '@folio/export@3.4.1'), 'before');
  assert.equal(initialSide(row, '@folio/export@4.0.0'), 'after');
  assert.deepEqual(search('@folio/export@4.0.0'), [row]);
  assert.deepEqual(search('@folio/export@4.0'), []);
  assert.equal(search('@folio/export')[0], row);
  assert.ok(search('@folio/export').length > 1);
  assert.deepEqual(filterRows(rows, { query: '@folio/export', match: 'exact' }), [row]);
  assert.equal(search('node_modules/@folio/export')[0], row);
  assert.equal(initialSide(rows.find(r => r.type === 'added'), 'unrelated'), 'after');
});

test('a focused inventory traces only matching copies and keeps project size', () => {
  const report = explore(demo()[1], { why: 'color-math' });
  assert.equal(report.project.count, 11);
  assert.equal(report.totals.indirect, 2);
  assert.equal(report.totals.multiple, 2);
  assert.deepEqual(report.packages.map(p => p.version), ['2.3.1', '1.8.0']);
  assert.equal(report.packages[1].trails[0][0].name, 'test-pilot');
  assert.match(text(report), /2 of 11/);
  assert.match(markdown(report, 1), /Showing 1 of 2/);
  assert.throws(() => explore(demo()[1], { why: '  ' }), /package name/);
});

test('alias names and targets accept exact versions with case-sensitive prereleases', () => {
  const file = lock({
    'node_modules/compat': { version: '1.0.0-rc.A+1', name: '@lib/core' },
    'node_modules/@lib/core': { version: '2.0.0', name: 'other-target' },
  });
  for (const name of ['compat', '@lib/core']) {
    const spec = name + '@1.0.0-rc.A+1';
    assert.equal(explore(file, { why: spec }).packages[0].name, 'compat');
    assert.equal(explore(file, { why: spec.toLowerCase() }).packages.length, 0);
  }
  const rows = rowsFor(explore(file));
  assert.equal(filterRows(rows, { query: '@lib/core', match: 'exact' }).length, 2);
  const targets = filterRows(rows, { query: '@lib/core', match: 'target' });
  assert.deepEqual(targets.map(r => r.name), ['compat']);
});

test('a removal counts unchanged copies and aliases but excludes a different alias target', () => {
  const after = lock({
    'node_modules/pkg': { version: '2.0.0', name: 'other' },
    'node_modules/new': { name: 'pkg', version: '4.0.0' },
    'node_modules/app/node_modules/pkg': { version: '4.0.0' },
    'node_modules/alt/node_modules/pkg': {},
  });
  const before = structuredClone(after);
  before.packages['node_modules/app/node_modules/old'] = { name: 'pkg', version: '1.2.3' };
  const report = compare(before, after);
  assert.equal(report.changes.length, 1);
  const [removed] = report.changes;
  assert.deepEqual(removed.remaining, { count: 3, unknown: 1, versions: ['4.0.0'], versionCount: 1 });
  assert.equal(removed.before.copyCount, 4);
  assert.deepEqual(filterRows(report.changes, { reason: 'remaining' }), [removed]);
  assert.match(text(report), /3 copies remain/);
  assert.match(markdown(report), /Still installed · 4.0.0, 1 with unknown version/);
  const empty = compare(before, lock({}));
  assert.equal(filterRows(empty.changes, { reason: 'remaining' }).length, 0);
  assert.match(text(empty), /No copies remain/);
});

test('remaining version summaries are bounded, deterministic and escaped in Markdown', () => {
  const after = lock({});
  for (const version of ['5', '4', '2', '3', '1', '0|<tag>']) {
    after.packages['node_modules/alias' + version[0]] = { name: 'pkg', version };
  }
  const before = structuredClone(after);
  before.packages['node_modules/pkg'] = { version: '0' };
  const report = compare(before, after);
  assert.deepEqual(report.changes[0].remaining.versions, ['0|<tag>', '1', '2', '3']);
  assert.equal(report.changes[0].remaining.versionCount, 6);
  assert.ok(markdown(report).includes('0\\|<tag>'));
  assert.match(markdown(report), /\+2 more versions/);
});

test('alias switches trigger their own rule even at the same version', () => {
  const alias = name => lock({ 'node_modules/adapter': { name, version: '1.0.0' } });
  const report = compare(alias('parser'), alias('replacement'));
  assert.equal(fails(report, ['alias']), true);
  assert.equal(fails(report, ['major', 'source', 'downgrade']), false);
  assert.equal(report.totals.flagged, 1);
  assert.equal(filterRows(report.changes, { reason: 'alias' }).length, 1);
  assert.equal(statusLabel(report.changes[0]), 'Alias changed');
  assert.equal(initialSide(report.changes[0], 'parser'), 'before');
  assert.equal(text(report).match(/Alias target changed/g).length, 1);
  assert.equal(fails(compare(alias('parser'), alias('parser')), ['alias']), false);
});

test('unmatched paths without a version cannot be called a definite move', () => {
  const before = lock({ 'node_modules/thing': {} });
  const after = lock({ 'node_modules/app/node_modules/thing': {} });
  const { totals } = compare(before, after);
  assert.equal(totals.moved, 0);
  assert.equal(totals.added, 1);
  assert.equal(totals.removed, 1);
});

test('peers resolve to a sibling of a scoped consumer instead of a private child', () => {
  const host = 'node_modules/app/node_modules/';
  const file = lock({
    '': { dependencies: { app: '*' } },
    'node_modules/app': { dependencies: { '@scope/plugin': '*' } },
    [host + '@scope/plugin']: { peerDependencies: { peer: '*' } },
    [host + '@scope/plugin/node_modules/peer']: { version: 'private' },
    [host + 'peer']: { version: 'sibling' },
    'node_modules/peer': { version: 'root' },
  });
  const peers = explore(file, { why: 'peer' }).packages;
  assert.deepEqual(peers.filter(p => p.trails.length).map(p => p.version), ['sibling']);
  assert.equal(peers.find(p => p.version === 'sibling').parents[0].kind, 'peer');
});

test('the route explanation follows the selected requester and the selected side', () => {
  const file = lock({
    '': { dependencies: { leaf: '*', app: '*', tools: '*' } },
    'node_modules/app': { optionalDependencies: { leaf: '*' } },
    'node_modules/tools': { dependencies: { leaf: '*' } },
    'node_modules/leaf': { version: '1.0.0' },
  });
  const [leaf] = explore(file, { why: 'leaf' }).packages;
  assert.match(explainPath(leaf, false, 0), /directly/);
  assert.match(explainPath(leaf, false, 1), /is an optional dependency of app/);
  assert.match(explainPath(leaf, true, 2), /was a dependency of tools/);
});
