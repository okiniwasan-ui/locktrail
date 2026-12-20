import { graph, trace } from './graph.js';
import { bundleHint, clean, diagnostics, lockfileLabels, previousLabel, trailsText } from './format.js';

// Several changed paths may refer to the same previous package and version.
// Count each target installation once, including unchanged and aliased copies.
export function remainingReport(report, target, limit, markdown) {
  const key = (name, version) => JSON.stringify([name, version]);
  const groups = new Map();
  let uncertain = false;
  for (const change of report.changes) {
    if (!change.previousVersion) continue;
    const { package: name, version } = change.before;
    if (change.previousVersion.unknown) uncertain = true;
    if (change.previousVersion.after) groups.set(key(name, version), change);
  }

  const lines = ['Locktrail · Previous versions still recorded in the new lockfile', ...diagnostics(report)];
  if (uncertain) {
    lines.push('Some copies have an unknown version and cannot be counted as exact matches.');
  }
  if (!groups.size) {
    lines.push('', 'No confirmed matches for previous versions of updated or removed installations.');
  } else {
    // Only trace visible paths. A scan per version would rebuild the entire
    // target graph for every distinct previous version in a large update.
    const { installed } = graph(target);
    let count = 0;
    for (const change of groups.values()) count += change.previousVersion.after;
    let shown = 0;
    let dev = false;
    for (const node of installed.values()) {
      const change = groups.get(key(node.info.name || node.name, node.info.version));
      if (!change) continue;
      const flags = lockfileLabels(node.info);
      dev ||= node.info.dev || node.info.devOptional;
      lines.push('', [previousLabel(change), ...flags].join(' · '), '  ' + clean(node.path));
      for (const route of trailsText(trace(node))) lines.push('  ' + route);
      if (++shown === limit) break;
    }
    if (count > limit) lines.push('', `Showing ${limit} of ${count} matching installations.`);
    if (dev) lines.push('', bundleHint + ' Check the build output to confirm.');
  }
  // Indent as Markdown code so paths and dependency names stay inert.
  const body = lines.join('\n') + '\n';
  return markdown ? body.replace(/^(?=.)/gm, '    ') : body;
}
