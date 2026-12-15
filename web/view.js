import { scopeOf } from '../src/diff.js';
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
      ['all', 'All installs', report.project.count, 'layers'],
      ['direct', 'Direct', t.direct, 'box'],
      ['indirect', 'Indirect', t.indirect, 'route'],
      ['multiple', 'Multi-version', t.multiple, 'copy'],
      ['scripts', 'Install scripts', t.scripts, 'code'],
      ['untraced', 'Untraced', t.untraced, 'help'],
    ].filter(([key, , count]) => key !== 'untraced' || count);
  }
  return [
    ['all', 'All changes', report.changes.length, 'layers'],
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

export function matchesEntry(item, query) {
  if (!item) return false;
  if (!query) return true;
  const contains = text => text && text.toLowerCase().includes(query);
  return [item.package, item.path, item.version, item.name].some(contains) ||
    item.parents.some(parent => contains(parent.name)) ||
    item.trails.some(steps => steps.some(step => contains(step.name)));
}

export function filterRows(rows, { query = '', group = 'all', usage = '', scope = '', reason = '', sort = '' } = {}) {
  const q = query.trim().toLowerCase();
  const result = rows.filter(row => {
    const item = row.after || row.before;
    if (!inGroup(row, group)) return false;
    if (scope && scopeOf(item) !== scope) return false;
    if (usage === 'dev' && !item.dev) return false;
    if (usage === 'runtime' && item.dev) return false;
    if (usage === 'optional' && !item.optional && !item.devOptional) return false;
    if (reason === 'parents') {
      if (!row.fields.includes('parents') && !row.fields.includes('direct')) return false;
    } else if (reason && !row.flags.includes(reason)) return false;
    return matchesEntry(row.after, q) || matchesEntry(row.before, q);
  });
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

export function initialSide(row, query) {
  if (!row.after) return 'before';
  return matchesEntry(row.after, query.trim().toLowerCase()) ? 'after' : 'before';
}

export function statusLabel(row) {
  if (row.type === 'installed') {
    return { direct: 'Direct', indirect: 'Indirect', untraced: 'Untraced' }[scopeOf(row.after)];
  }
  if (row.delta?.direction === 'downgrade') return 'Downgrade';
  if (row.delta?.direction === 'upgrade') return deltaLabel(row.delta).split(' ')[0];
  if (row.fields.includes('parents') && row.type === 'metadata') return 'Usage';
  return row.type[0].toUpperCase() + row.type.slice(1);
}

export function explainPath(item, past = false) {
  const verb = past ? 'was' : 'is';
  if (item.direct) {
    const kind = item.parents.find(p => !p.path)?.kind;
    const type = { dev: 'a development dependency', optional: 'an optional dependency',
      peer: 'a peer dependency', runtime: 'a dependency' }[kind] || 'a dependency';
    return `This package ${verb} listed directly in your project as ${type}.`;
  }
  if (!item.trails.length) {
    return item.omitted ? 'All recorded paths exceed the display limit.'
      : 'No path leads here from the project or its workspaces. The lockfile may be incomplete.';
  }
  const [a, b] = item.trails;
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
  const other = roots > 1 ? ` ${roots - 1} other path${roots === 2 ? '' : 's'} recorded.` : '';
  return clean(`This ${verb} ${reason} of ${parent.name}.` + other);
}

export function viewMarkdown(report, visible) {
  const all = report.packages || report.changes;
  const subset = report.mode === 'explore'
    ? { packages: visible.map(row => row.after) }
    : { changes: visible };
  const note = visible.length === all.length ? ''
    : `**Filtered list · ${visible.length} of ${all.length} rows. Counts cover the full report.**\n\n`;
  return note + markdown({ ...report, ...subset });
}
