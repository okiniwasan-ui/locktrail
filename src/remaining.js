import { graph, requesters, trace } from './graph.js';
import { pairs } from './diff.js';
import { packageQuery } from './query.js';
import { bundleHint, clean, diagnostics, lockfileLabels, previousLabel, reportTrails } from './format.js';

// Several changed paths may refer to the same previous package and version.
// Count each target installation once, including unchanged and aliased copies.
export function remainingReport(beforeLock, afterLock, limit, markdown, source = {}) {
  const before = graph(beforeLock);
  const after = graph(afterLock);
  const filter = source.package ? packageQuery(source.package) : null;
  const key = (name, version) => JSON.stringify([name, version]);
  const groups = new Map();
  const other = new Map();
  const uncertain = new Set();
  let skipped = 0;
  let count = 0;
  // Use the same relocation matching as compare(), without building traces
  // for every changed installation just to discard them before printing.
  for (const [old, current] of pairs(before.installed, after.installed)) {
    if (!old) continue;
    const name = old.info.name || old.name;
    const version = old.info.version;
    // Select by the previous target. A folder can be an alias that now
    // points elsewhere, and surviving copies can use different aliases.
    if (filter && name.toLowerCase() !== filter.name) continue;
    if (filter?.version && version && version !== filter.version) continue;
    const same = current && name === (current.info.name || current.name) && version === current.info.version;
    if (same && (!filter || !version)) continue;
    if (!version) {
      skipped++;
      continue;
    }
    const id = key(name, version);
    if (groups.has(id) || (same && other.has(id))) continue;
    const copies = after.copies.get(name);
    const previousVersion = {
      before: before.copies.get(name).versions.get(version),
      after: copies?.versions.get(version) || 0,
      unknown: copies?.unknown || 0,
    };
    if (previousVersion.unknown) uncertain.add(name);
    const group = { before: { package: name, version }, previousVersion };
    if (same) {
      other.set(id, group);
    } else {
      // A later path may update the same version. Give that group priority
      // regardless of the order of the entries in the old lockfile.
      other.delete(id);
      count += previousVersion.after;
      groups.set(id, group);
    }
  }

  const lines = ['Locktrail · Previous versions still recorded in the new lockfile',
    ...(filter ? ['Package · ' + clean(source.package)] : []),
    ...diagnostics({ before: before.project, after: after.project })];
  if (skipped) {
    const noun = skipped === 1 ? 'installation' : 'installations';
    lines.push(`${skipped} ${noun} had no previous version recorded and could not be checked.`);
  }
  if (uncertain.size) {
    lines.push('', 'Unknown versions in the new lockfile · excluded from exact matches');
    // Multiple previous versions may refer to the same unknown copies.
    // Show one path per target without consuming the confirmed path limit.
    let shown = 0;
    for (const node of after.installed.values()) {
      const name = node.info.name || node.name;
      if (node.info.version || !uncertain.delete(name)) continue;
      const n = after.copies.get(name).unknown;
      const label = n === 1 ? '1 copy with unknown version · ' : n + ' copies with unknown version · example: ';
      lines.push(clean(name) + ' · ' + label + clean(node.path));
      if (!uncertain.size || ++shown === 8) break;
    }
    if (uncertain.size) lines.push('+' + uncertain.size + (uncertain.size === 1 ? ' more package' : ' more packages'));
    lines.push('Use --why NAME without a version on the same target to inspect all copies.');
  }
  if (!groups.size) {
    lines.push('', skipped && !other.size ? 'No known previous versions to check.'
      : filter ? 'No updated or removed installations matched this package filter.'
      : 'No installations were updated or removed.');
  } else if (!count) {
    const noun = groups.size === 1 ? 'version' : 'versions';
    lines.push('', other.size
      ? `Updated or removed versions checked · ${groups.size} · 0 confirmed copies left from those versions`
      : `Checked ${groups.size} previous package ${noun}. No confirmed matches in the new lockfile.`);
  }
  let shown = 0;
  let dev = false;
  function showCopies(selected, total) {
    if (!total) return;
    // A path limit can hide entire packages. Count from the complete
    // inventory without tracing any of the omitted installations.
    if (total > limit - shown) {
      const parts = [];
      let matches = 0;
      for (const { before, previousVersion } of selected.values()) {
        if (!previousVersion.after) continue;
        matches++;
        if (parts.length < 8) {
          parts.push(clean(before.package + '@' + before.version) + ' × ' + previousVersion.after);
        }
      }
      const extra = matches - parts.length;
      if (extra) parts.push('+' + extra + (extra === 1 ? ' more group' : ' more groups'));
      if (matches > 1 || shown === limit) lines.push('Matching copies · ' + parts.join(' · '));
    }
    if (shown === limit) return;
    for (const node of after.installed.values()) {
      const change = selected.get(key(node.info.name || node.name, node.info.version));
      if (!change) continue;
      const flags = lockfileLabels(node.info);
      dev ||= node.info.dev || node.info.devOptional;
      lines.push('', [previousLabel(change), ...flags].join(' · '), '  ' + clean(node.path));
      const routes = reportTrails({ ...trace(node), parents: requesters(node) });
      for (const route of routes) lines.push('  ' + route);
      if (++shown === limit) break;
    }
  }
  showCopies(groups, count);
  let total = count;
  if (other.size) {
    lines.push('', 'Other versions present in both lockfiles');
    for (const group of other.values()) total += group.previousVersion.after;
    showCopies(other, total - count);
  }
  if (total > limit) lines.push('', `Showing ${limit} of ${total} matching installations.`);
  if (dev) lines.push('', bundleHint + ' Check the build output to confirm.');
  if (!count) {
    // Keep the same snapshot without echoing user-supplied paths or refs.
    const spec = source.package || (source.demo ? 'color-math' : 'NAME');
    const lookup = source.demo ? `--demo --why ${spec}`
      : source.staged ? `--staged --why ${spec} with the same target path`
      : source.at !== undefined ? `--at REF --why ${spec} with the same target revision and path`
      : `--why ${spec} on the newer lockfile`;
    const hint = other.size ? 'To inspect the target separately' : 'To include unchanged versions';
    lines.push(hint + ', use locktrail ' + lookup + '.');
  }
  // Indent as Markdown code so paths and dependency names stay inert.
  const body = lines.join('\n') + '\n';
  return markdown ? body.replace(/^(?=.)/gm, '    ') : body;
}
