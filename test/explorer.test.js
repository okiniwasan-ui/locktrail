import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, explore, fails, markdown, scopeOf, text } from '../src/index.js';
import { demo } from '../src/input.js';
import { categories, explainPath, filterRows, rowsFor, viewMarkdown } from '../web/view.js';

function single(packages) {
  return explore({ lockfileVersion: 3, packages });
}

test('one shortest route can hide a peer requester in a lookup or filtered export', () => {
  const lock = { lockfileVersion: 3, packages: {
    '': { dependencies: { app: '1' } },
    'node_modules/app': { version: '1', dependencies: { server: '1', adapter: '1' } },
    'node_modules/adapter': { version: '1', peerDependencies: { server: '*' } },
    'node_modules/server': { version: '1.0.0' },
  } };
  const lookup = explore(lock, { why: 'server@1.0.0' });
  const full = explore(lock);
  const filtered = viewMarkdown(full, filterRows(rowsFor(full), { query: 'server', match: 'exact' }));
  const next = structuredClone(lock);
  next.packages['node_modules/server'].version = '1.0.1';
  const update = compare(lock, next);
  for (const output of [text(lookup), markdown(lookup), filtered, text(update), markdown(update)]) {
    assert.match(output, /app → server/);
    assert.match(output, /Requested by app \[runtime\], adapter \[peer\]|Requested by adapter \[peer\], app \[runtime\]/);
  }
  assert.equal(lookup.packages.length, 1);
  assert.equal(lookup.packages[0].trails.length, 1);
  assert.doesNotMatch(text(explore(lock, { why: 'adapter' })), /Requested by/);
  delete next.packages['node_modules/adapter'].peerDependencies;
  const changed = text(compare(lock, next));
  assert.match(changed, /Previously requested by/);
  assert.doesNotMatch(changed, /Requested by/);
});

test('one file lists all installed copies without treating every installation as new', () => {
  const report = explore(demo()[1]);
  assert.equal(report.mode, 'explore');
  assert.equal(report.project.count, 11);
  assert.deepEqual(report.totals, { direct: 4, indirect: 7, untraced: 0, dev: 3, scripts: 1, multiple: 2 });
  assert.throws(() => fails(report, ['any']), /comparison/);
  assert.match(text(report), /INDIRECT +pixel-engine +1\.0\.2 +• Install script/);
  assert.doesNotMatch(text(report), /New install script/);
  assert.match(markdown(report, 2), /Showing 2 of 11 installations/);
  assert.match(markdown(single({ '': {} })), /No package installations/);
});

test('group sizes always agree with the rows shown, including untraced and changed metadata', () => {
  const missing = single({ '': {}, 'node_modules/lost': { version: '2' } });
  const changed = structuredClone(demo()[1]);
  changed.packages['node_modules/tiny-router'].optional = true;
  for (const report of [compare(...demo()), explore(demo()[1]), missing, compare(demo()[1], changed)]) {
    const rows = rowsFor(report);
    for (const [group, , total] of categories(report)) {
      assert.equal(filterRows(rows, { group }).length, total, group);
    }
  }
  assert.equal(missing.totals.untraced, 1);
  assert.equal(scopeOf(missing.packages[0]), 'untraced');
  assert.match(explainPath(missing.packages[0]), /No path/);
});

test('aliases and nested copies count distinct versions of the same underlying package', () => {
  const lock = { '': { dependencies: { base: '*', alt: 'npm:base@2', other: '*' } },
    'node_modules/base': { version: '1.0.0' },
    'node_modules/alt': { name: 'base', version: '2.0.0' },
    'node_modules/other': { dependencies: { base: '*' } },
    'node_modules/other/node_modules/base': { version: '1.0.0' } };
  const report = single(lock);
  const multi = filterRows(rowsFor(report), { group: 'multiple', query: 'base' });
  assert.deepEqual(multi.map(r => r.after.versionCount), [2, 2, 2]);
  assert.equal(report.totals.multiple, 3);
  lock['node_modules/alt'].version = '1.0.0';
  assert.equal(single(lock).totals.multiple, 0);
});

test('missing required dependencies warn, absent optional and peer requests stay quiet', () => {
  const report = single({ '': { dependencies: { app: '*', absent: '*' }, optionalDependencies: { optional: '*' } },
    'node_modules/app': { dependencies: { lost: '*' }, peerDependencies: { peer: '*' } } });
  assert.deepEqual(report.project.unresolved, [
    { parent: '', name: 'absent', kind: 'runtime' },
    { parent: 'node_modules/app', name: 'lost', kind: 'runtime' },
  ]);
  assert.match(text(report), /2 unresolved dependency requests/);
  assert.match(markdown(report), /paths may be incomplete/);
});

test('a local link outside a workspace cannot introduce its own development dependencies', () => {
  const report = single({
    '': { dependencies: { tools: 'file:tools' } },
    'node_modules/tools': { link: true, resolved: 'tools' },
    tools: { dependencies: { base: '*' }, devDependencies: { test: '*' } },
    'node_modules/base': { version: '1' }, 'node_modules/test': { version: '1' },
  });
  assert.equal(report.totals.indirect, 1);
  assert.equal(report.totals.untraced, 1);
  assert.deepEqual(report.packages.map(scopeOf), ['indirect', 'untraced']);
});

test('a path past the length cap is still an indirect dependency', () => {
  const entries = { '': { dependencies: { n0: '*' } } };
  for (let i = 0; i <= 64; i++) {
    entries['node_modules/n' + i] = { dependencies: i === 64 ? {} : { ['n' + (i + 1)]: '*' } };
  }
  const report = single(entries);
  const last = report.packages.find(p => p.name === 'n64');
  assert.equal(last.omitted, 1);
  assert.deepEqual(last.trails, []);
  assert.equal(scopeOf(last), 'indirect');
  assert.match(explainPath(last), /display limit/);
});

test('search, usage and group filters combine without changing the original report', () => {
  const report = explore(demo()[1]);
  const rows = rowsFor(report);
  const subset = filterRows(rows, { group: 'multiple', usage: 'dev', query: 'TEST-PILOT' });
  assert.equal(subset.length, 1);
  assert.equal(subset[0].after.version, '1.8.0');
  const md = viewMarkdown(report, subset);
  assert.match(md, /Filtered list · 1 of 11/);
  assert.match(md, /test-pilot.*color-math/);
  assert.doesNotMatch(md, /2\.3\.1/);
  assert.equal(report.packages.length, 11);
  assert.equal(filterRows(rows, { query: 'image-core' }).length, 3);
  assert.equal(filterRows(rows, { query: '2.3.1' }).length, 1);
  assert.equal(filterRows(rows, { usage: 'runtime' }).length, 8);
  const version = filterRows(rows, { query: '2.3.1' })[0].after;
  assert.match(explainPath(version), /@folio\/export and @folio\/preview both require/);
});

test('review filters, sorting and export agree on the selected comparison results', () => {
  const report = compare(...demo());
  const rows = rowsFor(report);
  const subset = filterRows(rows, { group: 'flagged', scope: 'direct', reason: 'downgrade' });
  assert.deepEqual(subset.map(r => r.name), ['test-pilot']);
  assert.match(viewMarkdown(report, subset), /Patch downgrade/);
  assert.doesNotMatch(viewMarkdown(report, subset), /pixel-engine/);
  assert.equal(filterRows(rows, { sort: 'direct' })[0].after.direct, true);
  assert.equal(filterRows(rows, { sort: 'routes' })[0].after.trails.length, 2);
  assert.equal(report.changes[0].name, 'pixel-engine');
});
