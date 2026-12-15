// A control character in an untrusted package name should never become a
// terminal escape, a line break in a CI summary, or a direction override.
export function clean(value) {
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, '�');
}

export const labels = {
  major: 'Major change', script: 'New install script', source: 'Source changed',
};
export const fieldLabels = {
  direct: 'Direct dependency status', dev: 'Dev-only status', path: 'Install path',
  resolved: 'Resolved location', integrity: 'Integrity hash', package: 'Alias target',
  hasInstallScript: 'Install script', version: 'Version',
};

export function notes(change) {
  const result = change.flags.map(flag => labels[flag]);
  if (change.fields.includes('direct')) result.push(change.after.direct ? 'Now direct' : 'Now transitive');
  if (change.fields.includes('dev')) result.push(change.after.dev ? 'Now dev-only' : 'No longer dev-only');
  if (change.before?.script && change.after && !change.after.script) result.push('Script removed');
  if (change.fields.includes('package')) result.push('Alias target changed');
  return result;
}

function versionText(side) {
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

function summary(report) {
  const t = report.totals;
  return `${t.added} added · ${t.updated} updated · ${t.removed} removed · ${t.moved} moved · ${t.metadata} metadata · ${t.flagged} flagged`;
}

function moreLines(report, limit) {
  return limit < report.changes.length
    ? [`Showing ${limit} of ${report.changes.length} changes. Totals include all changes.`] : [];
}

export function text(report, limit = Infinity) {
  const lines = [
    `Locktrail  ${clean(report.before.name)} → ${clean(report.after.name)}`,
    summary(report),
  ];
  if (!report.changes.length) lines.push('', 'No dependency changes detected.');
  for (const c of report.changes.slice(0, limit)) {
    const why = notes(c);
    lines.push('', `${c.type.toUpperCase().padEnd(8)}  ${clean(c.name)}  ${versions(c)}` +
      (why.length ? '  • ' + why.join(', ') : ''));
    const side = c.after || c.before;
    for (const row of trailsText(side)) lines.push('  ' + row);
    if (c.type === 'moved') lines.push(`  ${clean(c.before.path)} → ${clean(c.after.path)}`);
    else if (side.path !== 'node_modules/' + c.name) lines.push('  ' + clean(side.path));
  }
  return lines.concat(moreLines(report, limit)).join('\n') + '\n';
}

// Inline code prevents package names from becoming @mentions, links or HTML.
function inline(value) {
  return '`' + clean(value).replace(/`/g, 'ˋ').replace(/\\/g, '＼').replace(/\|/g, '\\|') + '`';
}

export function markdown(report, limit = Infinity) {
  const lines = ['## Locktrail · dependency review', '', summary(report), ''];
  if (!report.changes.length) return lines.join('\n') + '\nNo dependency changes detected.\n';
  lines.push('| Change | Package | Version | Route from project | Review |', '|---|---|---|---|---|');
  for (const c of report.changes.slice(0, limit)) {
    const side = c.after || c.before;
    let pkg = inline(c.name);
    if (c.type === 'moved') pkg += '<br>' + inline(c.before.path) + ' → ' + inline(c.after.path);
    else if (side.path !== 'node_modules/' + c.name) pkg += '<br>' + inline(side.path);
    const routes = trailsText(side).map(inline).join('<br>');
    lines.push(`| ${c.type} | ${pkg} | ${inline(versions(c))} | ${routes} | ${notes(c).join(', ') || '—'} |`);
  }
  lines.push('', 'Routes use the new lockfile, or the old one for removals.', ...moreLines(report, limit));
  return lines.join('\n') + '\n';
}
