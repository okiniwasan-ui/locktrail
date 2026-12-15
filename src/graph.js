// Edges follow the installed tree, so a hoisted package can have several parents.
// Lookups only touch the JSON index. They never read nodes from the filesystem.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInstalled = path => /(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+$/.test(path);
const installName = path => path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);

function normalizeTarget(path) {
  const parts = [];
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else parts.push(segment);
  }
  return parts.join('/');
}

function lookup(nodes, from, name) {
  // Resolve from a package's real location, ascending as Node does.
  let dir = from;
  while (true) {
    if (dir !== 'node_modules' && !dir.endsWith('/node_modules')) {
      const key = (dir ? dir + '/' : '') + 'node_modules/' + name;
      if (nodes.has(key)) return nodes.get(key);
    }
    if (!dir || dir === '..') return undefined;
    dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/')));
  }
}

function declarations(info, includeDev) {
  const types = [
    ['peerDependencies', 'peer'],
    ...(includeDev ? [['devDependencies', 'dev']] : []),
    ['dependencies', 'runtime'],
    ['optionalDependencies', 'optional'],
  ];
  const deps = new Map();
  for (const [field, kind] of types) {
    if (!Object.prototype.hasOwnProperty.call(info, field)) continue;
    if (!record(info[field])) throw new Error(`Invalid ${field} map in lockfile.`);
    for (const key of Object.keys(info[field])) deps.set(key, kind);
  }
  return deps;
}

function validate(lock) {
  if (!record(lock) || ![2, 3].includes(lock.lockfileVersion) ||
      !record(lock.packages) || !record(lock.packages[''])) {
    throw new Error('Expected an npm lockfile v2 or v3 with a packages[""] root entry.');
  }
  for (const info of Object.values(lock.packages)) {
    if (!record(info)) throw new Error('Invalid entry in lockfile packages.');
    for (const key of ['version', 'name', 'resolved', 'integrity']) {
      if (key in info && typeof info[key] !== 'string') {
        throw new Error(`Invalid ${key} in lockfile package.`);
      }
    }
    for (const key of ['dev', 'link', 'hasInstallScript']) {
      if (key in info && typeof info[key] !== 'boolean') {
        throw new Error(`Invalid ${key} flag in lockfile package.`);
      }
    }
  }
}

// Match literal folders, single-star segments and globstars. A link to a
// local file: dependency outside these patterns is not a workspace root.
function workspaceMatch(patterns, path) {
  const parts = path.split('/');
  let include = false;
  for (const pattern of patterns) {
    if (typeof pattern !== 'string') continue;
    const negative = pattern.startsWith('!');
    const segments = normalizeTarget(negative ? pattern.slice(1) : pattern).split('/');
    let positions = [0];
    for (const word of segments) {
      if (!positions.length) break;
      if (word === '**') {
        const start = positions[0];
        positions = Array.from({ length: parts.length - start + 1 }, (_, i) => start + i);
        continue;
      }
      const star = word.indexOf('*');
      positions = positions.filter(i => {
        if (i >= parts.length) return false;
        if (star === -1) return parts[i] === word;
        return parts[i].length >= word.length - 1 && parts[i].startsWith(word.slice(0, star)) &&
          parts[i].endsWith(word.slice(star + 1));
      }).map(i => i + 1);
    }
    if (positions.includes(parts.length)) include = !negative;
  }
  return include;
}

export function graph(lock) {
  validate(lock);
  const root = lock.packages[''];
  const nodes = new Map();
  const installed = new Map();
  const entries = Object.entries(lock.packages).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);

  const workspaces = Array.isArray(root.workspaces) ? root.workspaces : root.workspaces?.packages;
  for (const [path, info] of entries) {
    if (!path || info.link) continue;
    const pkg = isInstalled(path);
    const name = pkg ? installName(path) : info.name || path;
    const node = { path, name, info, parents: [], starts: [], local: !pkg };
    nodes.set(path, node);
    if (pkg) installed.set(path, node);
  }

  for (const [path, info] of entries) {
    if (!info.link || !info.resolved) continue;
    const target = nodes.get(normalizeTarget(info.resolved));
    if (!target) continue;
    nodes.set(path, target);
    if (Array.isArray(workspaces) && target.local && !target.path.startsWith('../') &&
        workspaceMatch(workspaces, target.path) &&
        path === 'node_modules/' + installName(path)) {
      target.starts.push({ name: installName(path), kind: 'workspace' });
    }
  }

  function connect(parent, info) {
    for (const [name, kind] of declarations(info, !parent || parent.local)) {
      const child = lookup(nodes, parent?.path || '', name);
      if (!child || child === parent) continue;
      if (parent) child.parents.push({ parent, kind, name });
      else {
        const existing = child.starts.findIndex(start => start.name === name);
        if (existing !== -1) child.starts.splice(existing, 1);
        child.starts.push({ name, kind });
      }
    }
  }
  connect(null, root);
  for (const node of new Set(nodes.values())) connect(node, node.info);

  const name = root.name || (typeof lock.name === 'string' && lock.name) || 'project';
  return { installed, project: { name, version: root.version ?? null, count: installed.size } };
}

// One reverse breadth-first search finds a shortest trail for each direct
// dependency. Storing the next hop avoids copying every possible route in a
// diamond or walking cycles forever. Break ties by sorted installation path.
export function trace(target) {
  const queue = [target];
  const next = new Map([[target, null]]);
  const trails = [];
  let omitted = 0;
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    for (const start of node.starts) {
      if (trails.length >= 12) {
        omitted++;
        continue;
      }
      const steps = [];
      let edge = { child: node, ...start };
      while (edge && steps.length < 64) {
        steps.push({
          name: edge.name, path: edge.child.path,
          version: edge.child.info.version ?? null,
          kind: edge.kind,
        });
        edge = next.get(edge.child);
      }
      if (edge) omitted++;
      else trails.push(steps);
    }
    for (const { parent, kind, name } of node.parents) {
      if (next.has(parent)) continue;
      next.set(parent, { child: node, kind, name });
      queue.push(parent);
    }
  }
  return { trails, omitted };
}
