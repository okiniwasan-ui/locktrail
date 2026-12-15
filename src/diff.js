import { graph, trace } from './graph.js';

function snapshot(node) {
  if (!node) return null;
  return {
    path: node.path,
    name: node.name,
    package: node.info.name || node.name,
    version: node.info.version ?? null,
    dev: node.info.dev === true,
    script: node.info.hasInstallScript === true,
    direct: node.starts.length !== 0,
    ...trace(node),
  };
}

function identity(node) {
  return JSON.stringify([node.name, node.info.name || node.name, node.info.version ?? null]);
}

function uniqueUnmatched(from, to) {
  const groups = new Map();
  for (const [path, node] of from) {
    if (to.has(path)) continue;
    const key = identity(node);
    groups.set(key, groups.has(key) ? null : node);
  }
  return groups;
}

// First compare occupied slots. Only pair a relocation when both sides
// have exactly one unmatched copy of the same install name, target and version.
function* pairs(before, after) {
  const missing = uniqueUnmatched(before, after);
  const fresh = uniqueUnmatched(after, before);
  const moved = new Set();
  for (const [path, node] of before) {
    let other = after.get(path);
    if (!other && missing.get(identity(node)) === node) {
      other = fresh.get(identity(node));
      if (other) moved.add(other);
    }
    yield [node, other];
  }
  for (const [path, node] of after) {
    if (!before.has(path) && !moved.has(node)) yield [null, node];
  }
}

function major(version) {
  return /^v?(\d+)\.\d+\.\d+(?:[-+].*)?$/.exec(version ?? '')?.[1];
}

function describe(before, after) {
  const a = before?.info;
  const b = after?.info;
  const flags = [];
  const fields = [];
  let type;
  if (b?.hasInstallScript && !a?.hasInstallScript) flags.push('script');
  if (!before) type = 'added';
  else if (!after) type = 'removed';
  else {
    const samePackage = (a.name || before.name) === (b.name || after.name);
    if (!samePackage) fields.push('package');
    if (a.version !== b.version) {
      fields.push('version');
      const from = major(a.version);
      const to = major(b.version);
      if (samePackage && from && to && from !== to) flags.push('major');
    } else if (samePackage && (a.resolved !== b.resolved || a.integrity !== b.integrity)) {
      flags.push('source');
      if (a.resolved !== b.resolved) fields.push('resolved');
      if (a.integrity !== b.integrity) fields.push('integrity');
    }
    if (Boolean(a.dev) !== Boolean(b.dev)) fields.push('dev');
    if (Boolean(a.hasInstallScript) !== Boolean(b.hasInstallScript)) fields.push('hasInstallScript');
    if (Boolean(before.starts.length) !== Boolean(after.starts.length)) fields.push('direct');
    if (before.path !== after.path) fields.push('path');
    if (!fields.length) return null;
    type = fields.includes('path') ? 'moved'
      : fields.includes('version') || !samePackage ? 'updated' : 'metadata';
  }
  return {
    name: (after || before).name, type, flags, fields,
    before: snapshot(before), after: snapshot(after),
  };
}

function priority(change) {
  if (change.flags.includes('script')) return 0;
  if (change.flags.includes('source')) return 1;
  if (change.flags.includes('major')) return 2;
  return 3;
}
const compareStrings = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export function compare(beforeLock, afterLock) {
  const before = graph(beforeLock);
  const after = graph(afterLock);
  const changes = [];
  const totals = { added: 0, updated: 0, removed: 0, moved: 0, metadata: 0, flagged: 0 };
  for (const [a, b] of pairs(before.installed, after.installed)) {
    const change = describe(a, b);
    if (!change) continue;
    changes.push(change);
    totals[change.type]++;
    if (change.flags.length) totals.flagged++;
  }
  changes.sort((a, b) => priority(a) - priority(b) || compareStrings(a.name, b.name) ||
    compareStrings((a.after || a.before).path, (b.after || b.before).path));
  return { schemaVersion: 1, before: before.project, after: after.project, totals, changes };
}

export const policies = ['any', 'added', 'major', 'script', 'source'];

export function fails(report, rules) {
  for (const rule of rules) {
    if (!policies.includes(rule)) throw new Error(`Unknown --fail-on rule: ${rule}`);
  }
  return report.changes.some(c =>
    rules.some(rule => rule === 'any' || rule === c.type || c.flags.includes(rule)));
}
