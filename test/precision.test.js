import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, fails, markdown, text } from '../src/index.js';
import { versionDelta } from '../src/version.js';
import { filterRows, initialSide, statusLabel } from '../web/view.js';

function one(version, extra = {}) {
  return { lockfileVersion: 3, packages: {
    '': { dependencies: { label: '*' } },
    'node_modules/label': { version, ...extra },
  } };
}

test('version levels and direction handle numeric components and long identifiers', () => {
  for (const [a, b, level] of [
    ['v1.12.0', '2.0.0-rc.1', 'major'],
    ['0.9.9', '0.10.0', 'minor'],
    ['1.1.9', '1.1.10', 'patch'],
    ['1.1.0-beta.2', '1.1.0-beta.10', 'prerelease'],
    ['1.1.0-9007199254740992', '1.1.0-9007199254740993', 'prerelease'],
    ['1.1.9007199254740992', '1.1.9007199254740993', 'patch'],
  ]) {
    assert.deepEqual(versionDelta(a, b), { level, direction: 'upgrade' });
    assert.deepEqual(versionDelta(b, a), { level, direction: 'downgrade' });
  }
});

test('prerelease identifiers follow SemVer ordering before the final release', () => {
  const ordered = ['alpha', 'alpha.1', 'alpha.beta', 'beta', 'beta.2', 'beta.11', 'rc.1']
    .map(v => '1.0.0-' + v).concat('1.0.0');
  for (let i = 1; i < ordered.length; i++) {
    assert.equal(versionDelta(ordered[i - 1], ordered[i]).direction, 'upgrade');
    assert.equal(versionDelta(ordered[i], ordered[i - 1]).direction, 'downgrade');
  }
});

test('build and formatting changes are reported without a direction or policy hit', () => {
  for (const [after, level] of [['1.2.3+01', 'build'], ['v1.2.3', 'format']]) {
    const report = compare(one('1.2.3'), one(after));
    assert.deepEqual(report.changes[0].delta, { level, direction: 'equal' });
    assert.equal(report.changes[0].type, 'updated');
    assert.equal(fails(report, ['downgrade', 'major']), false);
  }
});

test('do not infer version order from nonversions, malformed identifiers or different targets', () => {
  for (const v of [null, 'latest', '1.2', '1.2.03', '1.0.0-01', '1.2.3-.x', '1.0.0-a..b', '1.0.0+', ' 1.0.0']) {
    assert.equal(versionDelta('2.0.0', v), null);
  }
  const report = compare(one('4.0.0', { name: 'first' }), one('1.0.0', { name: 'other' }));
  assert.deepEqual(report.changes[0].fields, ['package', 'version']);
  assert.equal(report.changes[0].delta, null);
  assert.equal(fails(report, ['downgrade', 'major']), false);
});

test('a major rollback is one flagged change matching two independent rules', () => {
  const report = compare(one('2.0.0'), one('1.9.9'));
  assert.equal(report.totals.flagged, 1);
  for (const rule of ['major', 'downgrade']) assert.equal(fails(report, [rule]), true);
  assert.equal(statusLabel(report.changes[0]), 'Downgrade');
  assert.match(text(report), /Major downgrade/);
  const patch = compare(one('1.0.0'), one('1.0.0-rc.1'));
  assert.equal(fails(patch, ['downgrade']), true);
  assert.equal(fails(patch, ['major']), false);
});

function changeOwner(owner, kind = 'dependencies', version = '1.0.0') {
  const packages = { '': { dependencies: { first: '*', second: '*' } },
    'node_modules/first': { version }, 'node_modules/second': { version: '1.0.0' },
    'node_modules/leaf': { version: '1.0.0' } };
  packages['node_modules/' + owner][kind] = { leaf: '*' };
  return { lockfileVersion: 3, packages };
}

test('switching immediate parents is visible at an unchanged path and version', () => {
  const report = compare(changeOwner('first'), changeOwner('second'));
  assert.equal(report.totals.metadata, 1);
  const [leaf] = report.changes;
  assert.deepEqual(leaf.fields, ['parents']);
  assert.equal(leaf.before.parents[0].name, 'first');
  assert.equal(leaf.after.parents[0].name, 'second');
  assert.match(markdown(report), /Previously requested by first \[runtime\].*Now requested by second \[runtime\]/);
  assert.deepEqual(filterRows(report.changes, { query: 'FIRST', reason: 'parents' }), [leaf]);
  assert.equal(initialSide(leaf, 'first'), 'before');
  assert.equal(initialSide(leaf, 'second'), 'after');
  assert.equal(fails(report, ['any']), true);
  assert.equal(fails(report, ['downgrade']), false);
});

test('dependency kind matters while a parent version alone produces no extra leaf change', () => {
  const before = changeOwner('first');
  const kind = compare(before, changeOwner('first', 'optionalDependencies'));
  assert.equal(kind.changes[0].after.parents[0].kind, 'optional');
  const upgrade = compare(before, changeOwner('first', 'dependencies', '1.1.0'));
  assert.deepEqual(upgrade.changes.map(c => c.name), ['first']);
  assert.equal(statusLabel(upgrade.changes[0]), 'Minor');
  const dev = one('1.0.0');
  dev.packages[''] = { devDependencies: { label: '*' } };
  assert.deepEqual(compare(one('1.0.0'), dev).changes[0].fields, ['parents']);
});

test('requesters outside the twelve visible routes are still compared', () => {
  const lock = changeOwner('first');
  for (let i = 0; i < 15; i++) {
    const name = 'app-' + i;
    lock.packages[''].dependencies[name] = '*';
    lock.packages['node_modules/' + name] = { version: '1.0.0', dependencies: { leaf: '*' } };
  }
  const after = structuredClone(lock);
  delete after.packages['node_modules/first'].dependencies;
  const [leaf] = compare(lock, after).changes;
  assert.deepEqual(leaf.before.trails, leaf.after.trails);
  assert.deepEqual(leaf.fields, ['parents']);
  assert.equal(leaf.before.parents.length, 16);
  assert.equal(leaf.after.omitted, 3);
});

test('optional flags are tracked independently and malformed flags rejected', () => {
  for (const field of ['devOptional', 'optional']) {
    const report = compare(one('1.0.0'), one('1.0.0', { [field]: true }));
    assert.deepEqual(report.changes[0].fields, [field]);
    assert.equal(filterRows(report.changes, { usage: 'optional' }).length, 1);
    assert.throws(() => compare(one('1.0.0'), one('1.0.0', { [field]: 'true' })), /flag/);
  }
});
