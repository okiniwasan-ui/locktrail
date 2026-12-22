import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, fails, markdown, text } from '../src/index.js';
import { html } from '../src/html.js';
import { unresolvedGroups } from '../src/format.js';
import { filterRequests, viewMarkdown } from '../web/view.js';

test('unresolved requests are grouped by parent path, dependency name and kind without reordering JSON', () => {
  const before = lock('*');
  before.packages[''].dependencies.shared = '*';
  before.packages[''].dependencies.moved = '*';
  before.packages[''].devDependencies = { changed: '*' };
  const after = lock('*');
  after.packages[''].dependencies = { tool: '*', shared: '^1', changed: '*' };
  after.packages['node_modules/tool'].dependencies = { moved: '*' };
  const report = compare(before, after);
  const original = structuredClone(report);
  const groups = unresolvedGroups(report);
  assert.deepEqual(groups.map(g => g.items.map(r => [r.parent, r.name, r.kind])), [
    [['', 'changed', 'runtime'], ['node_modules/tool', 'moved', 'runtime']],
    [['', 'moved', 'runtime'], ['', 'changed', 'dev']],
    [['', 'shared', 'runtime']],
  ]);
  assert.deepEqual(report, original);
});

function lock(spec, version = '1.3.0') {
  return { lockfileVersion: 3, packages: {
    '': { dependencies: { tool: spec } },
    'node_modules/tool': { version },
  } };
}

test('pinning a request without changing the installation is visible and keeps CI policy stable', () => {
  const report = compare(lock('^1.0.0'), lock('1.3.0'));
  assert.deepEqual(report.changes, []);
  assert.equal(fails(report, ['any']), false);
  assert.deepEqual(report.requestChanges, [{
    parent: '', name: 'tool', kind: 'runtime', path: 'node_modules/tool',
    version: '1.3.0', before: '^1.0.0', after: '1.3.0',
  }]);
  for (const output of [text(report), markdown(report)]) {
    assert.match(output, /\^1\.0\.0 → 1\.3\.0/);
    assert.match(output, /No installation changes/);
    assert.doesNotMatch(output, /No dependency changes detected/);
  }
  assert.match(viewMarkdown(report, []), /\^1\.0\.0/);
});

test('workspace requests follow the nested installation and effective declaration', () => {
  const a = lock('^1');
  Object.assign(a.packages, {
    'node_modules/app': { link: true, resolved: 'packages/app' },
    'packages/app': { name: 'app', dependencies: { tool: '*' }, devDependencies: { tool: '~2.0' } },
    'packages/app/node_modules/tool': { version: '2.0.1' },
  });
  a.packages[''].workspaces = ['packages/*'];
  const b = structuredClone(a);
  b.packages['packages/app'].dependencies.tool = '^2';
  assert.equal(compare(a, b).requestChanges, undefined);
  b.packages['packages/app'].devDependencies.tool = '2.0.1';
  const report = compare(a, b);
  assert.deepEqual(report.requestChanges, [{
    parent: 'packages/app', name: 'tool', kind: 'dev', path: 'packages/app/node_modules/tool',
    version: '2.0.1', before: '~2.0', after: '2.0.1',
  }]);
  assert.match(markdown(report), /packages\/app/);
});

test('request comparison ignores missing, retargeted, upgraded or reclassified copies', () => {
  const a = lock('^1.0.0');
  for (const b of [lock('^2', '2.0.0'), lock(' ^1.0.0 ')]) {
    assert.equal(compare(a, b).requestChanges, undefined);
  }
  const b = lock('1.3.0');
  b.packages['node_modules/tool'].name = 'another';
  assert.equal(compare(a, b).requestChanges, undefined);
  delete b.packages['node_modules/tool'].name;
  b.packages[''].devDependencies = { tool: '1.3.0' };
  assert.equal(compare(a, b).requestChanges, undefined);
  delete b.packages['node_modules/tool'];
  assert.equal(compare(a, b).requestChanges, undefined);
});

test('private source requests never appear in serialized or rendered reports', () => {
  const report = compare(lock('https://private-token@example.invalid/tool'), lock('file:../private-folder'));
  assert.equal(report.requestChanges[0].before, null);
  assert.equal(report.requestChanges[0].after, null);
  for (const output of [JSON.stringify(report), html(report), text(report), markdown(report)]) {
    assert.doesNotMatch(output, /private-token|private-folder/);
  }
  assert.match(text(report), /hidden/i);
});

test('request details respect row limits and stay out of filtered installation exports', () => {
  const a = lock('^1.0.0');
  const b = lock('1.3.0');
  b.packages['node_modules/new'] = { version: '1' };
  b.packages['node_modules/next'] = { version: '2' };
  const report = compare(a, b);
  assert.match(markdown(report), /\^1\.0\.0/);
  assert.doesNotMatch(viewMarkdown(report, report.changes.slice(0, 1)), /\^1\.0\.0|request changed/);
  for (const output of [markdown(report, 2), text(report, 2)]) {
    assert.doesNotMatch(output, /\^1\.0\.0/);
    assert.match(output, /1 request changed/);
  }
});

test('a search can match just a request, without exporting unrelated changes', () => {
  const a = lock('^1');
  const b = lock('1.3.0');
  a.packages[''].dependencies.second = '~2';
  b.packages[''].dependencies.second = '2.0.1';
  for (const file of [a, b]) file.packages['node_modules/second'] = { version: '2.0.1' };
  b.packages['node_modules/unrelated'] = { version: '1' };
  const report = compare(a, b);
  const found = filterRequests(report, { query: 'tool@1.3.0' });
  assert.deepEqual(found.map(item => item.name), ['tool']);
  assert.equal(filterRequests(report, { query: '^1' }).length, 1);
  assert.equal(filterRequests(report, { group: 'added' }).length, 0);
  assert.equal(filterRequests(report, { reason: 'previous' }).length, 0);
  assert.equal(filterRequests(report, { query: 'tool@1.0.0' }).length, 0);
  const md = viewMarkdown(report, [], found);
  assert.match(md, /\^1 → 1.3.0/);
  assert.doesNotMatch(md, /second|unrelated|No installation changes detected/);
});

test('aliases stay searchable by the actual target while npm specs stay hidden', () => {
  const a = lock('npm:@lib/core@^1');
  const b = lock('npm:@lib/core@1.3.0');
  for (const file of [a, b]) file.packages['node_modules/tool'].name = '@lib/core';
  const result = compare(a, b);
  assert.equal(filterRequests(result, { query: '@lib/core@1.3.0', match: 'target' }).length, 1);
  assert.equal(filterRequests(result, { query: 'tool', match: 'target' }).length, 0);
  assert.match(markdown(result), /tool → @lib\/core/);
  assert.doesNotMatch(JSON.stringify(result), /npm:/);
});
