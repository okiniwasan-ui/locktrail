// Edges follow the installed tree, so a hoisted package can have several parents.
// Lookups only touch the JSON index. They never read nodes from the filesystem.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInstalled = path => /(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+$/.test(path);
const installName = path => path.split(/(?:^|\/)node_modules\//).pop();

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
  // Match npm's load order. A root/workspace dev declaration wins when
  // the same name occurs in multiple maps, independently of the dev flag.
  const types = [
    ['peerDependencies', 'peer'],
    ['dependencies', 'runtime'],
    ['optionalDependencies', 'optional'],
    ...(includeDev ? [['devDependencies', 'dev']] : []),
  ];
  const deps = new Map();
  for (const [field, kind] of types) {
    if (!Object.prototype.hasOwnProperty.call(info, field)) continue;
    if (!record(info[field])) throw new Error(`Invalid ${field} map in lockfile.`);
    for (const key of Object.keys(info[field])) {
      if (typeof info[field][key] !== 'string') throw new Error(`Invalid entry in ${field}.`);
      deps.set(key, { kind, spec: info[field][key] });
    }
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
    for (const key of ['dev', 'optional', 'devOptional', 'link', 'hasInstallScript']) {
      if (key in info && typeof info[key] !== 'boolean') {
        throw new Error(`Invalid ${key} flag in lockfile package.`);
      }
    }
  }
}

// npm expands brace lists in workspace globs. Keep expansion bounded because
// lockfiles can be untrusted input and a pattern may contain many alternatives.
function expandWorkspacePattern(pattern, limit = 64) {
  const open = pattern.indexOf('{');
  if (open === -1) return [pattern];
  let depth = 0;
  let close = -1;
  for (let i = open; i < pattern.length; i++) {
    if (pattern[i] === '{') depth++;
    else if (pattern[i] === '}' && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close === -1) return [pattern];
  const body = pattern.slice(open + 1, close);
  const choices = [];
  let start = 0;
  depth = 0;
  for (let i = 0; i <= body.length; i++) {
    if (body[i] === '{') depth++;
    else if (body[i] === '}') depth--;
    else if ((body[i] === ',' && depth === 0) || i === body.length) {
      choices.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (choices.length < 2) return [pattern];
  const expanded = [];
  for (const choice of choices) {
    for (const result of expandWorkspacePattern(
      pattern.slice(0, open) + choice + pattern.slice(close + 1), limit - expanded.length,
    )) {
      expanded.push(result);
      if (expanded.length >= limit) return expanded;
    }
  }
  return expanded;
}

// Match npm's common segment wildcards without building a regular expression
// from untrusted lockfile text. The latest `*` is the only backtracking point;
// `workspaceMatch` handles a whole `**` segment separately.
function workspaceSegmentMatch(pattern, value) {
  let patternIndex = 0;
  let valueIndex = 0;
  let starIndex = -1;
  let starValueIndex = -1;
  while (valueIndex < value.length) {
    if (patternIndex < pattern.length &&
        (pattern[patternIndex] === '?' || pattern[patternIndex] === value[valueIndex])) {
      patternIndex++;
      valueIndex++;
    } else if (pattern[patternIndex] === '*') {
      starIndex = patternIndex++;
      starValueIndex = valueIndex;
    } else if (starIndex !== -1) {
      patternIndex = starIndex + 1;
      valueIndex = ++starValueIndex;
    } else {
      return false;
    }
  }
  while (pattern[patternIndex] === '*') patternIndex++;
  return patternIndex === pattern.length;
}

// Match literal folders, wildcard segments and globstars. A link to a
// local file: dependency outside these patterns is not a workspace root.
function workspaceMatch(patterns, path) {
  const parts = path.split('/');
  let include = false;
  for (const pattern of patterns) {
    if (typeof pattern !== 'string') continue;
    const negative = pattern.startsWith('!');
    const value = negative ? pattern.slice(1) : pattern;
    const matched = expandWorkspacePattern(value).some(expanded => {
      const segments = normalizeTarget(expanded).split('/');
      let positions = [0];
      for (const word of segments) {
        if (!positions.length) break;
        if (word === '**') {
          const start = positions[0];
          positions = Array.from({ length: parts.length - start + 1 }, (_, i) => start + i);
          continue;
        }
        positions = positions.filter(i => {
          if (i >= parts.length) return false;
          return workspaceSegmentMatch(word, parts[i]);
        }).map(i => i + 1);
      }
      return positions.includes(parts.length);
    });
    if (matched) include = !negative;
  }
  return include;
}

export function graph(lock, onRequest) {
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
    const node = { path, name, info, parents: [], starts: [], local: !pkg, workspace: false };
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
      target.workspace = true;
      target.starts.push({ name: installName(path), kind: 'workspace' });
    }
  }

  // Do not attribute a dependency to the project through an external
  // file: library's own development tools. Workspaces are project roots.
  const unresolved = [];
  function connect(parent, info) {
    const project = !parent || parent.workspace;
    for (const [name, { kind, spec }] of declarations(info, project)) {
      // An installed package's peer is supplied beside it or above it.
      // A private dependency inside that package cannot provide its peer.
      const from = parent?.path || '';
      const peer = kind === 'peer' && parent && !parent.local;
      const child = lookup(nodes, peer ? from.slice(0, Math.max(0, from.lastIndexOf('/node_modules/'))) : from, name);
      if (!child) {
        if (kind === 'runtime' || kind === 'dev') {
          unresolved.push({ parent: parent?.path || '', name, kind });
        }
        continue;
      }
      if (child === parent) continue;
      if (onRequest && project && !child.local && child.info.version) {
        onRequest(from, name, kind, spec.trim(), child);
      }
      if (parent) child.parents.push({ parent, kind, name });
      else if (!child.starts.some(start => start.name === name)) {
        // An explicit dependency on a linked workspace keeps its workspace edge.
        child.starts.push({ name, kind });
      }
    }
  }
  connect(null, root);
  for (const node of new Set(nodes.values())) connect(node, node.info);

  // Index actual package names once, including npm aliases and nested copies.
  const copies = new Map();
  for (const node of installed.values()) {
    const key = node.info.name || node.name;
    if (!copies.has(key)) copies.set(key, { count: 0, versions: new Map(), unknown: 0 });
    const group = copies.get(key);
    group.count++;
    const version = node.info.version;
    if (version) group.versions.set(version, (group.versions.get(version) || 0) + 1);
    else group.unknown++;
  }
  for (const node of installed.values()) {
    const group = copies.get(node.info.name || node.name);
    node.versionCount = group.versions.size;
    node.copyCount = group.count;
  }
  const name = root.name || (typeof lock.name === 'string' && lock.name) || 'project';
  const version = root.version || (typeof lock.version === 'string' && lock.version) || null;
  return { installed, copies, project: { name, version, count: installed.size, unresolved } };
}

// Compare the immediate edges independently of the 12 displayed trails.
// A parent's version bump alone does not change which package requested us.
export function requesters(node) {
  return [
    ...node.starts.map(({ kind }) => ({ name: null, path: '', kind })),
    ...node.parents.map(({ parent, kind }) => ({ name: parent.name, path: parent.path, kind })),
  ];
}

const maxSteps = 64;
// Graph nodes are unique to a single lockfile read. Weak keys let a
// discarded graph go away without retaining the user's data.
const rootCounts = new WeakMap();

// One reverse breadth-first search finds a shortest trail for each direct
// dependency. Storing the next hop avoids copying every possible route in a
// diamond or walking cycles forever. Break ties by sorted installation path.
export function trace(target) {
  const queue = [target];
  const next = new Map([[target, null]]);
  const trails = [];
  let omitted = 0;
  let linear = 0;
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    const parents = node.parents;
    // Until the first root or fork, every node reaches the exact same
    // roots. Past the display limit we only need their count. Never add
    // cached counts from separate branches, which could share a root.
    if (i === linear && !node.starts.length && parents.length === 1) {
      if (i >= maxSteps && rootCounts.has(node)) {
        omitted = rootCounts.get(node);
        break;
      }
      linear++;
    }
    for (const start of node.starts) {
      if (trails.length >= 12) {
        omitted++;
        continue;
      }
      const steps = [];
      let edge = { child: node, ...start };
      while (edge && steps.length < maxSteps) {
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
    for (const { parent, kind, name } of parents) {
      if (next.has(parent)) continue;
      next.set(parent, { child: node, kind, name });
      queue.push(parent);
    }
  }
  if (linear >= maxSteps) {
    for (let i = 0; i < linear; i++) rootCounts.set(queue[i], omitted);
  }
  return { trails, omitted };
}
