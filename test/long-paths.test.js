import test from 'node:test';
import assert from 'node:assert/strict';
import { graph, trace } from '../src/graph.js';

function chain(size, circular = false) {
  const packages = {
    '': circular ? {} : { dependencies: { a: '*', b: '*' } },
    'node_modules/a': { dependencies: { n0: '*' } },
    'node_modules/b': { dependencies: { n0: '*' } },
  };
  if (circular) {
    delete packages['node_modules/a'];
    delete packages['node_modules/b'];
  }
  for (let i = 0; i < size; i++) {
    const name = 'n' + ((i + 1) % size);
    packages['node_modules/n' + i] = circular || i < size - 1 ? { dependencies: { [name]: '*' } } : {};
  }
  const { installed } = graph({ lockfileVersion: 3, packages });
  return Array.from({ length: size }, (_, i) => installed.get('node_modules/n' + i));
}

test('deep chains preserve both roots without walking every hidden ancestor for each copy', () => {
  const nodes = chain(512);
  // Bound the work deterministically, without relying on machine speed.
  let reads = 0;
  for (const node of nodes) {
    const parents = node.parents;
    Object.defineProperty(node, 'parents', { get() { reads++; return parents; } });
  }
  for (const node of nodes.slice().reverse()) {
    const { trails, omitted } = trace(node);
    assert.equal(trails.length + omitted, 2);
  }
  assert.deepEqual(trace(nodes[62]).trails.map(path => path.length), [64, 64]);
  assert.deepEqual(trace(nodes[63]), { trails: [], omitted: 2 });
  assert.ok(reads < nodes.length * 200, 'work should scale with the 64-step cap');
});

test('a long cycle without a project root stays untraced', () => {
  const nodes = chain(170, true);
  for (const node of nodes) assert.deepEqual(trace(node), { trails: [], omitted: 0 });
});
