import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, explore, fails, markdown, text } from '../src/index.js';
import { demo } from '../src/input.js';

function lock(deps = {}, packages = {}, root = {}) {
  return { lockfileVersion: 3, packages: { '': { dependencies: deps, ...root }, ...packages } };
}
function pkg(version, dependencies = {}, more = {}) {
  return { version, dependencies, ...more };
}
function change(report, path) {
  return report.changes.find(c => (c.after || c.before).path === path);
}
const routes = side => side.trails.map(steps => steps.map(s => s.name));

test('demo reports ten changed locations, ordered with review flags first', () => {
  const report = compare(...demo());
  assert.deepEqual(report.totals, { added: 4, updated: 4, removed: 2, moved: 0, metadata: 0, flagged: 3 });
  assert.equal(report.changes.length, 10);
  const [script, major, downgrade] = report.changes;
  assert.deepEqual(downgrade.flags, ['downgrade']);
  assert.equal(downgrade.name, 'test-pilot');
  assert.deepEqual(script.flags, ['script']);
  assert.deepEqual(major.flags, ['major']);
  assert.deepEqual(routes(script.after), [
    ['@folio/export', 'image-core', 'pixel-engine'],
    ['@folio/preview', 'image-core', 'pixel-engine'],
  ]);
  assert.deepEqual(routes(change(report, 'node_modules/line-breaks').before),
    [['@folio/export', 'old-renderer', 'line-breaks']]);
});

test('v2 legacy tree and entry order do not affect the result', () => {
  const [, file] = demo();
  const v2 = { ...file, lockfileVersion: 2, packages: Object.fromEntries(Object.entries(file.packages).reverse()),
    dependencies: { discarded: { version: '1.0.0' } } };
  assert.deepEqual(compare(v2, file).changes, []);
  assert.deepEqual(compare(lock(), v2), compare(lock(), file));
  assert.match(text(compare(file, file)), /No dependency changes/);
});

test('nearest nested copy wins even for a scoped parent', () => {
  const file = lock({ '@lab/a': '*', b: '*' }, {
    'node_modules/@lab/a': pkg('1', { bridge: '*' }),
    'node_modules/@lab/a/node_modules/bridge': pkg('1', { leaf: '*' }),
    'node_modules/@lab/a/node_modules/leaf': pkg('1'),
    'node_modules/b': pkg('1', { leaf: '*' }),
    'node_modules/leaf': pkg('2'),
  });
  const report = compare(lock(), file);
  assert.deepEqual(routes(change(report, 'node_modules/leaf').after), [['b', 'leaf']]);
  assert.deepEqual(routes(change(report, 'node_modules/@lab/a/node_modules/leaf').after),
    [['@lab/a', 'bridge', 'leaf']]);
});

test('shortest route is stable with cycles, peers and a longer alternate path', () => {
  const file = lock({ app: '*' }, {
    'node_modules/app': pkg('1', { via: '*', target: '*' }),
    'node_modules/via': pkg('1', {}, { peerDependencies: { target: '*' } }),
    'node_modules/target': pkg('1', { via: '*', app: '*' }),
  });
  assert.deepEqual(routes(change(compare(lock(), file), 'node_modules/target').after), [['app', 'target']]);
});

test('a root development declaration takes precedence without inventing a dev flag', () => {
  // Like diff in npm/cli, the package is listed in both maps.
  const both = { dependencies: { diff: '^8.0.2' }, devDependencies: { diff: '^8.0.4' } };
  const file = lock({}, { 'node_modules/diff': pkg('8.0.4') }, both);
  const [item] = explore(file).packages;
  assert.equal(item.parents[0].kind, 'dev');
  assert.equal(item.trails[0][0].kind, 'dev');
  assert.equal(item.dev, false);
  const old = structuredClone(file);
  delete old.packages[''].devDependencies;
  assert.deepEqual(compare(old, file).changes[0].fields, ['parents']);
});

test('explicit root declarations preserve npm workspace links without duplicate paths', () => {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const file = lock({}, {
      'packages/app': { name: 'app', dependencies: { lib: '*' } },
      'node_modules/app': { link: true, resolved: 'packages/app' },
      'node_modules/lib': pkg('1.0.0'),
    }, { workspaces: ['packages/*'], [field]: { app: '*' } });
    const [lib] = explore(file).packages;
    assert.deepEqual(lib.trails.map(path => path.map(s => s.kind)), [['workspace', 'runtime']]);
  }
});

test('linked workspaces resolve local installs, hoisting, and workspace dev dependencies', () => {
  const file = lock({}, {
    'packages/tool': { name: '@acme/tool', devDependencies: { lint: '*' }, dependencies: { lib: '*' } },
    'node_modules/@acme/tool': { link: true, resolved: './packages/tool' },
    'packages/tool/node_modules/lint': pkg('1', {}, { dev: true }),
    'node_modules/lib': pkg('2'),
  }, { workspaces: ['packages/*'] });
  const report = compare(lock(), file);
  assert.equal(report.after.count, 2);
  const lint = change(report, 'packages/tool/node_modules/lint').after;
  assert.deepEqual(lint.trails[0].map(s => s.kind), ['workspace', 'dev']);
  assert.deepEqual(routes(change(report, 'node_modules/lib').after), [['@acme/tool', 'lib']]);
});

test('workspace patterns exclude unrelated file links and negated folders', () => {
  const file = lock({}, { 'node_modules/leaf': pkg('1') }, {
    workspaces: { packages: ['./apps/**/kit-*', '!apps/team/kit-old'] },
  });
  for (const dir of ['apps/team/kit-old', 'apps/team/kit-next', 'fixtures/tool']) {
    const name = dir.split('/').pop();
    file.packages[dir] = { name, dependencies: { leaf: '*' } };
    file.packages['node_modules/' + name] = { link: true, resolved: dir };
  }
  const leaf = change(compare(lock(), file), 'node_modules/leaf').after;
  assert.deepEqual(routes(leaf), [['kit-next', 'leaf']]);
});

test('npm brace workspace patterns trace workspace development dependencies', () => {
  // npm expands this pattern and records both links in package-lock.json.
  const file = lock({}, {
    'packages/app': { version: '1.0.0', devDependencies: { leaf: 'file:../../vendor/leaf-1.0.0.tgz' } },
    'packages/lib': { version: '1.0.0' },
    'node_modules/app': { link: true, resolved: 'packages/app' },
    'node_modules/lib': { link: true, resolved: 'packages/lib' },
    'node_modules/leaf': pkg('1.0.0', {}, { dev: true }),
  }, { workspaces: ['packages/{app,lib}'] });
  const [leaf] = explore(file).packages;
  assert.deepEqual(leaf.trails.map(path => path.map(step => step.kind)), [['workspace', 'dev']]);
  assert.deepEqual(routes(leaf), [['app', 'leaf']]);
});

test('npm wildcard workspace patterns trace repeated stars and one-character matches', () => {
  const file = lock({}, {
    'packages/tool-a': { version: '1.0.0', dependencies: { leaf: '*' } },
    'packages/web-app-main': { version: '1.0.0', devDependencies: { leaf: '*' } },
    'node_modules/tool-a': { link: true, resolved: 'packages/tool-a' },
    'node_modules/web-app-main': { link: true, resolved: 'packages/web-app-main' },
    'node_modules/leaf': pkg('1.0.0'),
  }, { workspaces: ['packages/*-app-*', 'packages/tool-?'] });
  const [leaf] = explore(file).packages;
  assert.deepEqual(routes(leaf), [['tool-a', 'leaf'], ['web-app-main', 'leaf']]);
  assert.deepEqual(leaf.trails.map(path => path.map(step => step.kind)), [
    ['workspace', 'runtime'],
    ['workspace', 'dev'],
  ]);
});

test('a root dev dependency can reach an optional peer without installing it', () => {
  const file = lock({}, {
    'node_modules/lint': pkg('1', {}, { optionalDependencies: { maybe: '*', missing: '*' } }),
    'node_modules/maybe': pkg('1', {}, { peerDependencies: { peer: '*' } }),
    'node_modules/peer': pkg('1'),
  }, { devDependencies: { lint: '*' } });
  const peer = change(compare(lock(), file), 'node_modules/peer').after;
  assert.deepEqual(peer.trails[0].map(s => s.kind), ['dev', 'optional', 'peer']);
});

test('alias retargets at the same version are updates', () => {
  const alias = name => lock({ a: 'npm:' + name }, { 'node_modules/a': { version: '2.1.1', name } });
  const [c] = compare(alias('foo'), alias('bar')).changes;
  assert.equal(c.type, 'updated');
  assert.deepEqual(c.fields, ['package']);
  assert.equal(c.name, 'a');
  assert.equal(c.after.package, 'bar');
});

test('one unmatched copy moved, ambiguous moves remain added and removed', () => {
  const leaf = pkg('1.0.0');
  const left = lock({}, { 'node_modules/base/node_modules/leaf': leaf });
  const right = lock({ leaf: '*' }, { 'node_modules/leaf': leaf });
  assert.equal(compare(left, right).changes[0].type, 'moved');
  left.packages['node_modules/another/node_modules/leaf'] = leaf;
  const { totals } = compare(left, right);
  assert.equal(totals.moved, 0);
  assert.equal(totals.added, 1);
  assert.equal(totals.removed, 2);
});

test('source changes are reviewable without exposing raw URLs or integrity data', () => {
  const left = lock({ a: '*' }, { 'node_modules/a': pkg('1.0.0', {}, { integrity: 'secret1' }) });
  const right = lock({ a: '*' }, { 'node_modules/a': pkg('1.0.0', {}, {
    resolved: 'file:secret2', integrity: 'secret3', hasInstallScript: true,
  }) });
  const report = compare(left, right);
  assert.equal(report.totals.metadata, 1);
  assert.deepEqual(report.changes[0].flags, ['script', 'source']);
  assert.doesNotMatch(JSON.stringify(report) + text(report) + markdown(report), /secret/);
  right.packages['node_modules/a'].version = '1.0.1';
  assert.equal(fails(compare(left, right), ['source']), false);
});

test('script removal, dev-only and direct status changes do not trigger new-script policy', () => {
  const a = lock({ a: '*' }, { 'node_modules/a': { version: '1', hasInstallScript: true } });
  const b = lock({}, { 'node_modules/a': { version: '1', dev: true } });
  const report = compare(a, b);
  assert.equal(fails(report, ['script']), false);
  assert.deepEqual(report.changes[0].fields, ['dev', 'hasInstallScript', 'direct']);
  assert.match(text(report), /No root route found/);
});

test('a downgrade across majors also counts and non-semver changes do not', () => {
  const a = version => lock({ a: '*' }, { 'node_modules/a': { version } });
  assert.ok(fails(compare(a('2.4.0'), a('0.5.3-beta.1')), ['major']));
  assert.ok(!fails(compare(a('main'), a('2.0.0')), ['major']));
});

test('policy rules are explicit and disjunctive', () => {
  const report = compare(...demo());
  assert.ok(fails(report, ['any']));
  assert.ok(fails(report, ['source', 'added']));
  assert.ok(!fails(report, ['source']));
  assert.ok(!fails(compare(lock(), lock()), ['any']));
  assert.throws(() => fails(report, ['any', 'typo']), /Unknown/);
});

test('route limit is deterministic and counted', () => {
  const file = lock({}, { 'node_modules/shared': pkg('1') });
  for (let i = 0; i < 15; i++) {
    file.packages[''].dependencies['root' + i] = '*';
    file.packages['node_modules/root' + i] = pkg('1', { shared: '*' });
  }
  const entry = change(compare(lock(), file), 'node_modules/shared').after;
  assert.equal(entry.trails.length, 12);
  assert.equal(entry.omitted, 3);
});

test('a missing or malformed package map is a diagnostic, never a clean comparison', () => {
  for (const bad of [null, { lockfileVersion: 1 }, { lockfileVersion: 3, packages: {} },
    lock({}, { 'node_modules/a': null }), lock({}, {}, { devDependencies: [] }),
    lock({}, { 'node_modules/a': { version: {} } })]) {
    assert.throws(() => compare(lock(), bad), /Expected|Invalid/);
  }
});

test('terminal output neutralizes control characters and Markdown contains no extra table rows', () => {
  const name = 'x|a`\n\u001b[31m';
  const report = compare(lock(), lock({ [name]: '*' }, { ['node_modules/' + name]: pkg('1') }));
  assert.doesNotMatch(text(report), /\u001b/);
  assert.equal(markdown(report).split('\n').filter(s => s.startsWith('|')).length, 3);
  assert.ok(markdown(report).includes('x\\|aˋ'));
});
