import { graph, requesters, trace } from './graph.js';
import { pairs } from './diff.js';
import { bundleHint, clean, diagnostics, lockfileLabels, parentList, previousLabel, trailsText } from './format.js';

// Several changed paths may refer to the same previous package and version.
// Count each target installation once, including unchanged and aliased copies.
export function remainingReport(beforeLock, afterLock, limit, markdown, source = {}) {
  const before = graph(beforeLock);
  const after = graph(afterLock);
  const key = (name, version) => JSON.stringify([name, version]);
  const groups = new Map();
  let uncertain = false;
  let skipped = 0;
  let count = 0;
  // Use the same relocation matching as compare(), without building traces
  // for every changed installation just to discard them before printing.
  for (const [old, current] of pairs(before.installed, after.installed)) {
    if (!old) continue;
    const name = old.info.name || old.name;
    const version = old.info.version;
    if (current && name === (current.info.name || current.name) && version === current.info.version) continue;
    if (!version) {
      skipped++;
      continue;
    }
    const id = key(name, version);
    if (groups.has(id)) continue;
    const copies = after.copies.get(name);
    const previousVersion = {
      before: before.copies.get(name).versions.get(version),
      after: copies?.versions.get(version) || 0,
      unknown: copies?.unknown || 0,
    };
    if (previousVersion.unknown) uncertain = true;
    count += previousVersion.after;
    groups.set(id, { before: { package: name, version }, previousVersion });
  }

  const lines = ['Locktrail · Previous versions still recorded in the new lockfile',
    ...diagnostics({ before: before.project, after: after.project })];
  if (skipped) {
    const noun = skipped === 1 ? 'installation' : 'installations';
    lines.push(`${skipped} ${noun} had no previous version recorded and could not be checked.`);
  }
  if (uncertain) {
    lines.push('Some copies in the new lockfile have an unknown version and cannot be counted as exact matches.');
  }
  if (!groups.size) {
    lines.push('', skipped ? 'No known previous versions to check.' : 'No installations were updated or removed.');
  } else if (!count) {
    const noun = groups.size === 1 ? 'version' : 'versions';
    lines.push('', `Checked ${groups.size} previous package ${noun}. No confirmed matches in the new lockfile.`);
  } else {
    let shown = 0;
    let dev = false;
    for (const node of after.installed.values()) {
      const change = groups.get(key(node.info.name || node.name, node.info.version));
      if (!change) continue;
      const flags = lockfileLabels(node.info);
      dev ||= node.info.dev || node.info.devOptional;
      lines.push('', [previousLabel(change), ...flags].join(' · '), '  ' + clean(node.path));
      const routes = trace(node);
      for (const route of trailsText(routes)) lines.push('  ' + route);
      // One shortest route per root can hide additional immediate requesters.
      const visible = new Set(routes.trails.map(steps => steps.at(-2)?.path ?? ''));
      const parents = requesters(node);
      if (parents.some(parent => !visible.has(parent.path))) {
        const shownParents = parents.slice(0, 12);
        const extra = parents.length - shownParents.length;
        lines.push('  Requested by ' + parentList({ parents: shownParents }) +
          (extra ? ` (+${extra} more)` : ''));
      }
      if (++shown === limit) break;
    }
    if (count > limit) lines.push('', `Showing ${limit} of ${count} matching installations.`);
    if (dev) lines.push('', bundleHint + ' Check the build output to confirm.');
  }
  if (!count) {
    // Keep the same snapshot without echoing user-supplied paths or refs.
    const lookup = source.demo ? '--demo --why color-math'
      : source.staged ? '--staged --why NAME with the same target path'
      : source.at !== undefined ? '--at REF --why NAME with the same target revision and path'
      : '--why NAME on the newer lockfile';
    lines.push('To include unchanged versions, use locktrail ' + lookup + '.');
  }
  // Indent as Markdown code so paths and dependency names stay inert.
  const body = lines.join('\n') + '\n';
  return markdown ? body.replace(/^(?=.)/gm, '    ') : body;
}
