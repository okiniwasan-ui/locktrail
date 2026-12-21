import { graph, trace, requesters } from './graph.js';
import { versionDelta } from './version.js';
import { matchesPackage, packageQuery, versionSummary } from './query.js';

function snapshot(node) {
  if (!node) return null;
  return {
    path: node.path,
    name: node.name,
    package: node.info.name || node.name,
    version: node.info.version ?? null,
    dev: node.info.dev === true,
    optional: node.info.optional === true,
    devOptional: node.info.devOptional === true,
    versionCount: node.versionCount,
    copyCount: node.copyCount,
    parents: requesters(node),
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
    if (to.has(path) || !node.info.version) continue;
    const key = identity(node);
    groups.set(key, groups.has(key) ? null : node);
  }
  return groups;
}

// First compare occupied slots. Only pair a relocation when both sides
// have exactly one unmatched copy of the same install name, target and version.
export function* pairs(before, after) {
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

function sameRequesters(before, after) {
  const a = requesters(before);
  const b = requesters(after);
  return a.length === b.length && a.every((item, i) =>
    item.path === b[i].path && item.kind === b[i].kind && item.name === b[i].name);
}

function describe(before, after) {
  const a = before?.info;
  const b = after?.info;
  const flags = [];
  const fields = [];
  let delta = null;
  let type;
  if (b?.hasInstallScript && !a?.hasInstallScript) flags.push('script');
  if (!before) type = 'added';
  else if (!after) type = 'removed';
  else {
    const samePackage = (a.name || before.name) === (b.name || after.name);
    if (!samePackage) {
      fields.push('package');
      flags.push('alias');
    }
    if (a.version !== b.version) {
      fields.push('version');
      if (samePackage) delta = versionDelta(a.version, b.version);
      if (delta?.level === 'major') flags.push('major');
      if (delta?.direction === 'downgrade') flags.push('downgrade');
    } else if (samePackage && (a.resolved !== b.resolved || a.integrity !== b.integrity)) {
      flags.push('source');
      if (a.resolved !== b.resolved) fields.push('resolved');
      if (a.integrity !== b.integrity) fields.push('integrity');
    }
    for (const field of ['dev', 'optional', 'devOptional', 'hasInstallScript']) {
      if (Boolean(a[field]) !== Boolean(b[field])) fields.push(field);
    }
    if (Boolean(before.starts.length) !== Boolean(after.starts.length)) fields.push('direct');
    else if (!sameRequesters(before, after)) fields.push('parents');
    if (before.path !== after.path) fields.push('path');
    if (!fields.length) return null;
    type = fields.includes('path') ? 'moved'
      : fields.includes('version') || !samePackage ? 'updated' : 'metadata';
  }
  return {
    name: (after || before).name, type, flags, fields, delta,
    before: snapshot(before), after: snapshot(after),
  };
}

function priority(change) {
  if (change.flags.includes('script')) return 0;
  if (change.flags.includes('source') || change.flags.includes('alias')) return 1;
  if (change.flags.includes('major')) return 2;
  if (change.flags.includes('downgrade')) return 3;
  return 4;
}
const compareStrings = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Requests may contain private registry URLs, credentials or local paths.
// Only pass simple numeric version expressions through to public reports.
function displayRange(spec) {
  return spec.length <= 120 && /^[0-9vXx.*~^<>=| -]+$/.test(spec) ? spec : null;
}

export function compare(beforeLock, afterLock) {
  const requests = new Map();
  const requestChanges = [];
  const before = graph(beforeLock, (parent, name, kind, spec, node) => {
    requests.set(JSON.stringify([parent, name, kind]), { spec, node });
  });
  const after = graph(afterLock, (parent, name, kind, spec, node) => {
    const old = requests.get(JSON.stringify([parent, name, kind]));
    if (!old || old.spec === spec || old.node.path !== node.path || identity(old.node) !== identity(node)) return;
    requestChanges.push({
      parent, name, kind, path: node.path, version: node.info.version,
      ...(node.info.name && node.info.name !== name && { package: node.info.name }),
      before: displayRange(old.spec), after: displayRange(spec),
    });
  });
  requestChanges.sort((a, b) => compareStrings(a.parent, b.parent) || compareStrings(a.name, b.name));
  const changes = [];
  const remaining = new Map();
  const totals = { added: 0, updated: 0, removed: 0, moved: 0, metadata: 0, flagged: 0 };
  for (const [a, b] of pairs(before.installed, after.installed)) {
    const change = describe(a, b);
    if (!change) continue;
    // A changed slot says nothing about other copies. Count the old target
    // in both complete inventories, including unchanged paths and aliases.
    if (change.before?.version && (change.type === 'removed' || change.type === 'updated')) {
      const { package: name, version } = change.before;
      const group = after.copies.get(name);
      change.previousVersion = {
        before: before.copies.get(name).versions.get(version),
        after: group?.versions.get(version) || 0,
        unknown: group?.unknown || 0,
      };
    }
    if (change.type === 'removed') {
      const name = change.before.package;
      if (!remaining.has(name)) {
        const group = after.copies.get(name);
        // Bound repeated data in the serialized report when many copies disappear.
        remaining.set(name, {
          count: group?.count || 0, unknown: group?.unknown || 0,
          versionCount: group?.versions.size || 0,
          versions: group ? [...group.versions.keys()].sort().slice(0, 4) : [],
        });
      }
      change.remaining = remaining.get(name);
    }
    changes.push(change);
    totals[change.type]++;
    if (change.flags.length) totals.flagged++;
  }
  changes.sort((a, b) => priority(a) - priority(b) || compareStrings(a.name, b.name) ||
    compareStrings((a.after || a.before).path, (b.after || b.before).path));
  return { schemaVersion: 1, mode: 'compare', before: before.project, after: after.project, totals, changes,
    ...(requestChanges.length > 0 && { requestChanges }) };
}

export function scopeOf(entry) {
  if (entry.direct) return 'direct';
  return entry.trails.length || entry.omitted ? 'indirect' : 'untraced';
}

// A snapshot is not a diff against an empty project. In particular, a
// recorded install hook does not imply a newly introduced script.
export function explore(lock, { why } = {}) {
  const { installed, project } = graph(lock);
  const query = why === undefined ? null : packageQuery(why);
  if (query && !query.name) throw new Error('Provide a package name or name@version.');
  const packages = [];
  const alternatives = [];
  const nameOnly = query?.version === undefined ? null : { name: query.name };
  for (const node of installed.values()) {
    if (query) {
      const item = { name: node.name, package: node.info.name || node.name, version: node.info.version };
      if (!matchesPackage(item, nameOnly || query)) continue;
      if (nameOnly && item.version !== query.version) {
        if (!packages.length) alternatives.push(item);
        continue;
      }
    }
    packages.push(snapshot(node));
  }
  const totals = { direct: 0, indirect: 0, untraced: 0, dev: 0, scripts: 0, multiple: 0 };
  for (const entry of packages) {
    totals[scopeOf(entry)]++;
    if (entry.dev) totals.dev++;
    if (entry.script) totals.scripts++;
    if (entry.versionCount > 1) totals.multiple++;
  }
  packages.sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.path, b.path));
  return { schemaVersion: 1, mode: 'explore', project, totals, packages,
    ...(query && { why: why.trim() }),
    ...(!packages.length && alternatives.length && { otherVersions: versionSummary(alternatives) }) };
}

export const policies = ['any', 'added', 'major', 'script', 'source', 'alias', 'downgrade'];

export function fails(report, rules) {
  if (report.mode === 'explore') throw new Error('Change policies require a comparison.');
  for (const rule of rules) {
    if (!policies.includes(rule)) throw new Error(`Unknown --fail-on rule: ${rule}`);
  }
  return report.changes.some(c =>
    rules.some(rule => rule === 'any' || rule === c.type || c.flags.includes(rule)));
}
