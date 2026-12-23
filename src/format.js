import { packageQuery } from './query.js';
import { scopeOf } from './diff.js';

// Prevent untrusted names from adding terminal escapes, line breaks or
// direction overrides to a human-readable report.
export function clean(value) {
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, '�');
}

export const labels = {
  major: 'Major change', script: 'New install script', source: 'Source changed',
  downgrade: 'Downgrade', alias: 'Alias target changed',
};
export const fieldLabels = {
  direct: 'Direct dependency status', dev: 'npm dev flag', path: 'Install path',
  optional: 'Optional status', devOptional: 'Development and optional use',
  parents: 'Requesting packages or dependency types',
  resolved: 'Resolved location', integrity: 'Integrity hash', package: 'Alias target',
  hasInstallScript: 'Install script', version: 'Version',
};

export function deltaLabel(delta) {
  if (!delta) return '';
  if (delta.direction === 'equal') return delta.level === 'build' ? 'Build metadata' : 'Version formatting';
  const level = delta.level[0].toUpperCase() + delta.level.slice(1);
  return level + ' ' + delta.direction;
}

export function remainingLabel({ count }) {
  if (!count) return 'No copies remain';
  return count === 1 ? '1 copy remains' : `${count} copies remain`;
}

export function remainingVersions({ versions, versionCount, unknown }) {
  const pieces = versions.map(clean);
  if (versionCount > versions.length) pieces.push(`+${versionCount - versions.length} more versions`);
  if (unknown) pieces.push(`${unknown} with unknown version`);
  return pieces.join(', ');
}

export function previousLabel({ before, previousVersion: counts }) {
  const spec = clean(before.package + '@' + before.version);
  const unit = counts.after === 1 ? 'copy' : 'copies';
  const unknown = counts.unknown
    ? ` · ${counts.unknown} unknown version${counts.unknown === 1 ? '' : 's'} in the new lockfile` : '';
  return `${spec} · ${counts.before} → ${counts.after} ${unit}${unknown}`;
}

export const bundleHint = 'A development dependency can still ship in a bundled app or VS Code extension.';

function devLabel(entry) {
  if (entry?.devOptional) return 'Dev and optional';
  return entry?.dev ? 'Dev in lockfile' : '';
}

export function lockfileLabels(entry) {
  const labels = [];
  const dev = devLabel(entry);
  if (dev) labels.push(dev);
  if (entry.optional && !entry.devOptional) labels.push('Optional');
  return labels;
}

export function notes(change) {
  const result = change.flags.filter(f => !change.delta || !['major', 'downgrade'].includes(f))
    .map(flag => labels[flag]);
  if (change.delta) result.push(deltaLabel(change.delta));
  if (change.fields.includes('direct')) result.push(change.after.direct ? 'Now direct' : 'No longer direct');
  if (change.fields.includes('parents')) result.push('Request changed');
  if (change.fields.includes('dev')) result.push(change.after.dev ? 'Dev flag added' : 'Dev flag removed');
  if (change.fields.includes('optional')) result.push(change.after.optional ? 'Now optional' : 'Optional flag removed');
  if (change.fields.includes('devOptional')) result.push('Development and optional use changed');
  if (change.before?.script && change.after && !change.after.script) result.push('Script removed');
  if (change.remaining) result.push(remainingLabel(change.remaining));
  return result;
}

export function inventoryNotes(entry) {
  const result = lockfileLabels(entry);
  if (entry.script) result.push('Install script');
  if (entry.versionCount > 1) result.push(`${entry.versionCount} versions`);
  return result;
}

export function versionText(side) {
  if (!side) return '–';
  const prefix = side.name === side.package ? '' : side.package + '@';
  return clean(prefix + (side.version ?? '?'));
}

export function versions(change) {
  const left = versionText(change.before);
  const right = versionText(change.after);
  return left === right ? left : left + ' → ' + right;
}

export function trailsText(side) {
  const rows = side.trails.map(steps => steps.map(({ name, kind }) =>
    clean(name) + (kind === 'runtime' ? '' : ` [${kind}]`)).join(' → '));
  if (side.omitted) rows.push(`${side.omitted} more route(s) omitted`);
  if (!rows.length) rows.push('No root route found');
  return rows;
}

export function parentList(side) {
  return side.parents.map(p => {
    const name = p.path === '' ? 'Project' : p.path === 'node_modules/' + p.name ? p.name : p.path;
    return clean(name) + ' [' + p.kind + ']';
  }).join(', ') || 'None recorded';
}

// A shortest route per direct dependency can skip intermediate requesters.
// Keep the list bounded even when hundreds of packages share one copy.
export function reportTrails(side) {
  const lines = trailsText(side);
  const visible = new Set(side.trails.map(steps => steps.at(-2)?.path ?? ''));
  if (side.parents.some(parent => !visible.has(parent.path))) {
    const parents = side.parents.slice(0, 12);
    const extra = side.parents.length - parents.length;
    lines.push('Requested by ' + parentList({ parents }) + (extra ? ` (+${extra} more)` : ''));
  }
  return lines;
}

// Compare recorded requests, not version ranges or inferred install outcomes.
// graph() emits at most one request per parent path and dependency name.
export function unresolvedGroups(report) {
  if (report.mode === 'explore') return [{ label: '', items: report.project.unresolved || [] }];
  const key = r => JSON.stringify([r.parent, r.name, r.kind]);
  const before = new Map((report.before.unresolved || []).map(r => [key(r), r]));
  const added = [], shared = [];
  for (const request of report.after.unresolved || []) {
    if (before.delete(key(request))) shared.push(request);
    else added.push(request);
  }
  return [
    { label: 'Only after', items: added },
    { label: 'Only before', items: [...before.values()] },
    { label: 'In both', items: shared },
  ];
}

export function diagnostics(report, groups = unresolvedGroups(report)) {
  const inputs = report.mode === 'explore' ? [['Lockfile', report.project]]
    : [['Before', report.before], ['After', report.after]];
  const warnings = [];
  for (const [label, project] of inputs) {
    const count = project.unresolved?.length;
    if (count) warnings.push(`${label} has ${count} unresolved dependency request${count === 1 ? '' : 's'}. Some paths may be incomplete.`);
  }
  if (warnings.length && report.mode !== 'explore') {
    warnings.push('Unresolved requests · ' + groups.map(({ label, items }) =>
      items.length + ' ' + label.toLowerCase()).join(' · '));
  }
  return warnings;
}

function summary(report) {
  const t = report.totals;
  if (report.mode === 'explore') {
    const count = report.project.count;
    if (report.why) {
      const matches = t.direct + t.indirect + t.untraced;
      return `Matches · ${matches} of ${count} installations · ${t.direct} direct · ${t.indirect} indirect · ${t.untraced} untraced`;
    }
    return `${count} install${count === 1 ? '' : 's'} · ${t.direct} direct · ${t.indirect} indirect · ${t.untraced} untraced · ${t.scripts} with scripts · ${t.multiple} with multiple versions`;
  }
  return `${t.added} added · ${t.updated} updated · ${t.removed} removed · ${t.moved} moved · ${t.metadata} metadata · ${t.flagged} flagged`;
}

// Count installations, not routes. A lookup can match both an alias and
// other installations of its target, so keep actual package names distinct.
function lookupCounts(report, format) {
  if (!report.why || report.packages.length < 2) return [];
  const groups = new Map();
  for (const { package: name, version } of report.packages) {
    const key = JSON.stringify([name, version || null]);
    if (!groups.has(key)) groups.set(key, { name, version, count: 0 });
    groups.get(key).count++;
  }
  const parts = [];
  for (const { name, version, count } of groups.values()) {
    const spec = version ? name + '@' + version : name + ' (unknown version)';
    parts.push(format(spec + ' × ' + count));
    if (parts.length === 8) break;
  }
  if (groups.size > parts.length) {
    const more = groups.size - parts.length;
    parts.push('+' + more + (more === 1 ? ' more group' : ' more groups'));
  }
  return ['Copies by version · ' + parts.join(' · ')];
}

function reportRows(report, limit) {
  if (report.mode === 'explore') {
    return report.packages.slice(0, limit).map(entry => ({
      type: scopeOf(entry), item: entry, version: versionText(entry),
      details: inventoryNotes(entry), lines: reportTrails(entry),
    }));
  }
  return report.changes.slice(0, limit).map(c => {
    const item = c.after || c.before;
    const changedParents = c.fields.includes('parents') || c.fields.includes('direct');
    const lines = changedParents ? trailsText(item) : reportTrails(item);
    if (c.previousVersion?.after || c.previousVersion?.unknown) {
      lines.push('Previous version · ' + previousLabel(c));
    }
    if (c.remaining?.count) lines.push('Still installed · ' + remainingVersions(c.remaining));
    if (changedParents) {
      lines.push('Previously requested by ' + parentList(c.before),
        'Now requested by ' + parentList(c.after));
    }
    const details = notes(c);
    const dev = devLabel(item);
    if (dev && !c.fields.includes('dev') && !c.fields.includes('devOptional')) details.push(dev);
    return { type: c.type, item, before: c.before, version: versions(c), details, lines,
      previousPath: c.type === 'moved' ? c.before.path : null };
  });
}

// Use the displayed rows, including the old side when a dev flag disappears.
function bundleNotes(rows) {
  return rows.some(row => devLabel(row.item) || devLabel(row.before))
    ? [bundleHint + ' Check the build output to confirm.'] : [];
}

function moreLines(report, limit) {
  const count = (report.packages || report.changes).length;
  const what = report.mode === 'explore' ? 'installations' : 'changes';
  return limit < count
    ? [`Showing ${limit} of ${count} ${what}. Totals include all ${what}.`] : [];
}

export function requestLabel(count) {
  return `${count} request${count === 1 ? '' : 's'} changed · Same locked ${count === 1 ? 'version' : 'versions'}`;
}

export function requestDelta({ before, after }) {
  if (before === null && after === null) return 'Request changed (values hidden)';
  return (before ?? 'hidden') + ' → ' + (after ?? 'hidden');
}

function requestLines(report, limit, md = false) {
  const entries = report.requestChanges;
  if (!entries?.length) return [];
  const shown = entries.slice(0, Math.max(0, limit - report.changes.length));
  const lines = ['', (md ? '### ' : '') + requestLabel(entries.length), ''];
  for (const r of shown) {
    const label = r.package ? r.name + ' → ' + r.package : r.name;
    const value = `${r.parent || 'Project'} [${r.kind}] · ${label} · ${requestDelta(r)} · locked ${r.version}`;
    lines.push(md ? '- ' + inline(value) : '  ' + clean(value));
  }
  if (shown.length < entries.length) lines.push(`Showing ${shown.length} of ${entries.length} request edits.`);
  return lines;
}

export function versionHint(summary, targetOnly = false) {
  const count = summary.count === 1 ? '1 copy' : summary.count + ' copies';
  return `Found ${count} by ${targetOnly ? 'actual package' : 'name or alias'} · ${remainingVersions(summary)}`;
}

function emptyText(report, md = false) {
  if (report.otherVersions) {
    const { name } = packageQuery(report.why);
    const hint = versionHint(report.otherVersions);
    const safeName = /^(?:@[a-z0-9._-]+\/)?[a-z0-9_][a-z0-9._-]*$/.test(name);
    const option = safeName ? '--why ' + name : '--why';
    return 'No exact version match. ' + (md ? inline(hint) : hint) +
      '. Run ' + (md ? inline(option) : option) + ' without the version to trace the copies.';
  }
  if (report.requestChanges?.length) return Object.values(report.totals).some(Boolean)
    ? 'No installation changes in this selection.' : 'No installation changes detected.';
  if (report.why) return 'No installation matches this query. Check the package name or run --explore to list all copies.';
  if (report.mode === 'explore') return 'No package installations found.';
  return report.before.unresolved?.length || report.after.unresolved?.length
    ? 'No installation changes detected. Check the unresolved requests above.'
    : 'No dependency changes detected.';
}

export function text(report, limit = Infinity) {
  const title = report.mode === 'explore' ? clean(report.project.name)
    : `${clean(report.before.name)} → ${clean(report.after.name)}`;
  const lines = ['Locktrail  ' + title, summary(report), ...lookupCounts(report, clean), ...diagnostics(report)];
  if (report.why) lines.splice(1, 0, 'Package · ' + clean(report.why));
  const rows = reportRows(report, limit);
  if (!rows.length) lines.push('', emptyText(report));
  for (const row of rows) {
    const { type, item, version, previousPath, details } = row;
    lines.push('', `${type.toUpperCase().padEnd(8)}  ${clean(item.name)}  ${version}` +
      (details.length ? '  • ' + details.join(', ') : ''));
    for (const line of row.lines) lines.push('  ' + line);
    if (previousPath) lines.push(`  ${clean(previousPath)} → ${clean(item.path)}`);
    else if (item.path !== 'node_modules/' + item.name) lines.push('  ' + clean(item.path));
  }
  return lines.concat(moreLines(report, limit), bundleNotes(rows), requestLines(report, limit)).join('\n') + '\n';
}

// Inline code prevents package names from becoming @mentions, links or HTML.
function inline(value) {
  return '`' + clean(value).replace(/`/g, 'ˋ').replace(/\\/g, '＼').replace(/\|/g, '\\|') + '`';
}

export function markdown(report, limit = Infinity) {
  const inventory = report.mode === 'explore';
  const title = inventory ? 'package inventory' : 'dependency review';
  const lines = ['## Locktrail · ' + title, '', summary(report)];
  const counts = lookupCounts(report, inline);
  if (counts.length) lines.push('', ...counts);
  lines.push(...diagnostics(report), '');
  if (report.why) lines.splice(2, 0, 'Package · ' + inline(report.why), '');
  const rows = reportRows(report, limit);
  if (!rows.length) return [...lines, emptyText(report, true), ...requestLines(report, limit, true), ''].join('\n');
  lines.push(`| ${inventory ? 'Scope' : 'Change'} | Package | Version | Route from project | Review |`,
    '|---|---|---|---|---|');
  for (const { type, item, version, previousPath, details, lines: routes } of rows) {
    let pkg = inline(item.name);
    if (previousPath) pkg += '<br>' + inline(previousPath) + ' → ' + inline(item.path);
    else if (item.path !== 'node_modules/' + item.name) pkg += '<br>' + inline(item.path);
    lines.push(`| ${type} | ${pkg} | ${inline(version)} | ${routes.map(inline).join('<br>')} | ${details.join(', ') || '—'} |`);
  }
  lines.push('');
  if (!inventory) lines.push('Routes use the new lockfile, or the old one for removals.');
  return lines.concat(moreLines(report, limit), bundleNotes(rows), requestLines(report, limit, true)).join('\n') + '\n';
}
