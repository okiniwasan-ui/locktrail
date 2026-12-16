import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, explore, markdown, text } from '../src/index.js';
import { lockfileLabels, notes } from '../src/format.js';
import { demo } from '../src/input.js';
import { filterRows, rowsFor, viewMarkdown } from '../web/view.js';

test('package labels distinguish npm flags from change alerts', () => {
  assert.deepEqual(lockfileLabels({ dev: true, optional: true }), ['Dev in lockfile', 'Optional']);
  assert.deepEqual(lockfileLabels({ devOptional: true }), ['Dev and optional']);
  assert.deepEqual(lockfileLabels({}), []);
  const downgrade = compare(...demo()).changes.find(row => row.name === 'test-pilot');
  assert.deepEqual(lockfileLabels(downgrade.after), ['Dev in lockfile']);
  assert.deepEqual(notes(downgrade), ['Patch downgrade']);
});

// An extension can bundle its language client while leaving its linter behind.
// Both paths have the same npm classification.
test('two dev copies keep their own paths and share one bundle reminder', () => {
  const packages = {
    '': { devDependencies: { lint: '*', client: '*' } },
    'node_modules/lint': { dev: true, dependencies: { match: '2' } },
    'node_modules/client': { dev: true, dependencies: { match: '1' } },
    'node_modules/match': { version: '2', dev: true },
    'node_modules/client/node_modules/match': { version: '1', dev: true },
  };
  const report = explore({ lockfileVersion: 3, packages }, { why: 'match' });
  assert.equal(report.totals.dev, 2);
  for (const output of [text(report), markdown(report)]) {
    assert.equal(output.match(/Dev in lockfile/g)?.length, 2);
    assert.equal(output.match(/can still ship/g)?.length, 1);
    assert.match(output, /lint \[dev\] → match/);
    assert.match(output, /client \[dev\] → match/);
    assert.doesNotMatch(output, /dev[- ]only/i);
  }
});

test('bundle advice follows the visible rows in filtered exports and limited reports', () => {
  for (const report of [compare(...demo()), explore(demo()[1])]) {
    const rows = rowsFor(report);
    const dev = filterRows(rows, { usage: 'dev' });
    const rest = filterRows(rows, { usage: 'runtime' });
    assert.match(viewMarkdown(report, dev), /can still ship/);
    assert.doesNotMatch(viewMarkdown(report, rest), /can still ship/);
    assert.equal(rows[0].after.dev, false);
    for (const format of [text, markdown]) {
      assert.doesNotMatch(format(report, 1), /can still ship/);
      assert.match(format(report), /can still ship/);
    }
  }
});

test('flag transitions and removed dev copies never imply a change to the shipped bundle', () => {
  const lock = flags => ({ lockfileVersion: 2, packages: {
    '': {}, ...(flags && { 'node_modules/pkg': { version: '1', ...flags } }),
  } });
  const dev = lock({ dev: true });
  for (const format of [text, markdown]) {
    assert.match(format(compare(lock({}), dev)), /Dev flag added/);
    assert.match(format(compare(dev, lock({}))), /Dev flag removed/);
    assert.match(format(compare(dev, lock({}))), /can still ship/);
    assert.match(format(compare(dev, lock(null))), /Dev in lockfile/);
    assert.match(format(explore(lock({ devOptional: true }))), /can still ship/);
    assert.doesNotMatch(format(explore(lock({ optional: true }))), /can still ship/);
  }
});
