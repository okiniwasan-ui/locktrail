import { scopeOf } from '../src/diff.js';
import { matchesPackage, packageQuery, versionSummary } from '../src/query.js';
import { clean, deltaLabel, markdown } from '../src/format.js';

// Wrap only the rows displayed in the UI. Downloads keep the CLI schema.
export function rowsFor(report) {
  if (report.mode !== 'explore') return report.changes;
  return report.packages.map(entry => ({
    name: entry.name, type: 'installed', after: entry, before: null, fields: [], flags: [],
  }));
}

export function categories(report) {
  const t = report.totals;
  if (report.mode === 'explore') {
    return [
      ['all', 'All installs', report.packages.length, 'layers'],
      ['direct', 'Direct', t.direct, 'box'],
      ['indirect', 'Indirect', t.indirect, 'route'],
      ['multiple', 'Multi-version', t.multiple, 'copy'],
      ['scripts', 'Install scripts', t.scripts, 'code'],
      ['untraced', 'Untraced', t.untraced, 'help'],
    ].filter(([key, , count]) => key !== 'untraced' || count);
  }
  return [
    ['all', report.requestChanges?.length ? 'Install changes' : 'All changes', report.changes.length, 'layers'],
    ['added', 'Added', t.added, 'plus'],
    ['updated', 'Updated', t.updated, 'update'],
    ['removed', 'Removed', t.removed, 'minus'],
    ['moved', 'Moved', t.moved, 'move'],
    ['metadata', 'Metadata', t.metadata, 'edit'],
    ['flagged', 'Flagged', t.flagged, 'flag'],
  ].filter(([key, , count]) => !['metadata', 'moved'].includes(key) || count);
}

function inGroup(row, group) {
  const item = row.after || row.before;
  switch (group) {
    case 'all': return true;
    case 'flagged': return row.flags.length > 0;
    case 'multiple': return item.versionCount > 1;
    case 'scripts': return item.script;
    case 'direct': case 'indirect': case 'untraced': return scopeOf(item) === group;
    default: return row.type === group;
  }
}

export function matchesEntry(item, input, match = '') {
  if (!item) return false;
  const spec = typeof input === 'string' ? packageQuery(input) : input;
  const query = spec.name;
  if (!query) return true;
  if (match || spec.version !== undefined) return matchesPackage(item, spec, match === 'target');
  const contains = text => text && text.toLowerCase().includes(query);
  return [item.package, item.path, item.version, item.name].some(contains) ||
    item.parents.some(parent => contains(parent.name)) ||
    item.trails.some(steps => steps.some(step => contains(step.name)));
}

// Only use a complete inventory here. An empty filtered list may hide
// an exact hit, in which case keep the version and clear the other filters.
export function recoverVersion(packages, query, match) {
  const spec = packageQuery(query);
  if (!spec.version) return null;
  const target = match === 'target';
  const nameOnly = { name: spec.name };
  const copies = packages.filter(item => matchesPackage(item, nameOnly, target));
  if (!copies.length) return null;
  if (copies.some(item => item.version === spec.version)) return { query, match };
  return { query: spec.name, match: target ? 'target' : 'exact', summary: versionSummary(copies) };
}

export function filterRows(rows, { query = '', match = '', group = 'all', usage = '', scope = '', reason = '', sort = '' } = {}) {
  const q = packageQuery(query);
  const result = rows.filter(row => {
    const item = row.after || row.before;
    if (!inGroup(row, group)) return false;
    if (scope && scopeOf(item) !== scope) return false;
    if (usage === 'dev' && !item.dev) return false;
    if (usage === 'runtime' && item.dev) return false;
    if (usage === 'optional' && !item.optional && !item.devOptional) return false;
    if (reason === 'previous') {
      if (!row.previousVersion?.after) return false;
    } else if (reason === 'remaining') {
      if (!row.remaining?.count) return false;
    } else if (reason === 'parents') {
      if (!row.fields.includes('parents') && !row.fields.includes('direct')) return false;
    } else if (reason && !row.flags.includes(reason)) return false;
    return matchesEntry(row.after, q, match) || matchesEntry(row.before, q, match);
  });
  if (q.name && !sort && !match && !q.version) {
    const exact = row => matchesPackage(row.after, q) || matchesPackage(row.before, q);
    result.sort((a, b) => Number(exact(b)) - Number(exact(a)));
  }
  if (sort === 'name') result.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === 'direct') {
    result.sort((a, b) => Number((b.after || b.before).direct) - Number((a.after || a.before).direct));
  }
  if (sort === 'routes') {
    const count = item => item.trails.length + item.omitted;
    result.sort((a, b) => count(b.after || b.before) - count(a.after || a.before));
  }
  return result;
}

export function initialSide(row, query, match = '') {
  if (!row.after) return 'before';
  if (!row.before || !query.trim()) return 'after';
  const q = packageQuery(query);
  if (matchesPackage(row.before, q, match === 'target') && !matchesPackage(row.after, q, match === 'target')) return 'before';
  return matchesEntry(row.after, q, match) ? 'after' : 'before';
}

export function statusLabel(row) {
  if (row.type === 'installed') {
    return { direct: 'Direct', indirect: 'Indirect', untraced: 'Untraced' }[scopeOf(row.after)];
  }
  if (row.flags.includes('alias')) return 'Alias changed';
  if (row.delta?.direction === 'downgrade') return 'Downgrade';
  if (row.delta?.direction === 'upgrade') return deltaLabel(row.delta).split(' ')[0];
  if (row.fields.includes('parents') && row.type === 'metadata') return 'Usage';
  return row.type[0].toUpperCase() + row.type.slice(1);
}

export function explainPath(item, past = false, chosen) {
  const verb = past ? 'was' : 'is';
  const route = item.trails[chosen];
  if (route ? route.length === 1 : item.direct) {
    const kind = route?.[0].kind || item.parents.find(p => !p.path)?.kind;
    const type = { dev: 'a development dependency', optional: 'an optional dependency',
      peer: 'a peer dependency', runtime: 'a dependency' }[kind] || 'a dependency';
    return `This package ${verb} listed directly in your project as ${type}.`;
  }
  if (!item.trails.length) {
    return item.omitted ? 'All recorded paths exceed the display limit.'
      : 'No path leads here from the project or its workspaces. The lockfile may be incomplete.';
  }
  const [a, b] = route ? [route] : item.trails;
  const roots = item.trails.length + item.omitted;
  const parent = a[a.length - 2];
  if (roots === 2 && b && a.length === 2 && b.length === 2 &&
      a[1].kind === 'runtime' && b[1].kind === 'runtime') {
    return clean(`${a[0].name} and ${b[0].name} both ${past ? 'required' : 'require'} this package.`);
  }
  if (roots === 2 && b && a.length === 3 && b.length === 3 &&
      parent.path === b[1].path && parent.name === b[1].name &&
      a[1].kind === 'runtime' && b[1].kind === 'runtime' &&
      a[2].kind === 'runtime' && b[2].kind === 'runtime') {
    return clean(`${a[0].name} and ${b[0].name} both ${past ? 'used' : 'use'} ${parent.name}, which ${past ? 'required' : 'requires'} this package.`);
  }
  const reason = { optional: 'an optional dependency', peer: 'a peer dependency',
    dev: 'a development dependency' }[a[a.length - 1].kind] || 'a dependency';
  const other = !route && roots > 1 ? ` ${roots - 1} other path${roots === 2 ? '' : 's'} recorded.` : '';
  return clean(`This ${verb} ${reason} of ${parent.name}.` + other);
}

// Installation filters do not apply to edits that kept the same version.
export function filterRequests(report, { query = '', match = '', group = 'all', usage, scope, reason } = {}) {
  if (!report.requestChanges || group !== 'all' || usage || scope || reason) return [];
  const q = packageQuery(query);
  if (!q.name) return report.requestChanges;
  return report.requestChanges.filter(r => {
    const target = r.package || r.name;
    if (match || q.version) return matchesPackage({ ...r, package: target }, q, match === 'target');
    return [r.name, target, r.parent, r.path, r.version, r.before, r.after]
      .some(value => value?.toLowerCase().includes(q.name));
  });
}

export function viewMarkdown(report, visible, requests) {
  const all = report.packages || report.changes;
  const subset = report.mode === 'explore'
    ? { packages: visible.map(row => row.after) }
    : { changes: visible };
  const requestChanges = requests ?? (visible.length === all.length ? report.requestChanges : []);
  const total = report.requestChanges?.length || 0;
  const count = requestChanges?.length || 0;
  const edits = total ? ` · ${count} of ${total} request edit${total === 1 ? '' : 's'}` : '';
  const note = visible.length === all.length && total === count ? ''
    : `**Filtered list · ${visible.length} of ${all.length} ${total ? 'installation rows' : 'rows'}${edits}. Counts cover the full report.**\n\n`;
  return note + markdown({ ...report, ...subset, requestChanges });
}
