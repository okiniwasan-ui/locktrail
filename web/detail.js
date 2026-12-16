import { scopeOf } from '../src/diff.js';
import { bundleHint, clean, deltaLabel, fieldLabels, labels, lockfileLabels, parentList, previousLabel, remainingLabel, remainingVersions, trailsText, versions, versionText } from '../src/format.js';
import { packageQuery } from '../src/query.js';
import { explainPath } from './view.js';
import { el, symbol, iconButton, press, copyOrSave } from './dom.js';

const explanations = {
  script: 'This package can run code during installation. Check its install script before running npm install.',
  major: 'The first version number changed. Check the release notes for breaking changes.',
  downgrade: 'The new version is older. Check that this rollback was intentional.',
  source: 'The download location or integrity hash changed without a version change. Check the source.',
};

function reviewNote(title, body) {
  const note = el('div', 'note');
  const label = el('strong');
  label.append(symbol('flag'), el('span', '', title));
  note.append(label, el('p', '', body));
  return note;
}

function tier(steps, last) {
  const row = el('div', 'tier' + (steps.length === 2 ? ' fork' : '') + (last ? ' target' : ''));
  for (const step of steps) {
    const node = el('div', 'node');
    node.title = clean(step.path);
    const info = [step.version || '?'];
    if (step.kind !== 'runtime') info.push(step.kind);
    node.append(el('strong', '', step.name), el('span', '', info.join(' · ')));
    row.append(node);
  }
  return row;
}

function diagram(entry, past, why) {
  const { trails, omitted } = entry;
  const box = el('div', 'diagram');
  why.textContent = explainPath(entry, past);
  if (!trails.length) {
    box.append(el('div', 'untraced', omitted ? 'Path exceeds 64 steps.' : 'No recorded path'));
    return box;
  }
  const [a, b] = trails;
  // A fork is only accurate when the two direct roots share an identical
  // suffix. Equal package names or versions alone do not establish this.
  const fork = trails.length === 2 && a.length > 1 && a.length === b.length &&
    a.slice(1).every((s, i) => s.path === b[i + 1].path && s.kind === b[i + 1].kind && s.name === b[i + 1].name);
  const drawing = el('div', 'drawing');
  function draw(index) {
    const steps = trails[index];
    if (!fork && trails.length > 1) why.textContent = explainPath(entry, past, index);
    drawing.textContent = '';
    steps.forEach((s, i) => {
      drawing.append(tier(fork && !i ? [a[0], b[0]] : [s], i === steps.length - 1));
    });
    drawing.scrollTop = 0;
  }
  if (!fork && trails.length > 1) {
    const choose = el('select', 'choose');
    choose.setAttribute('aria-label', 'Dependency path');
    trails.forEach((steps, i) => {
      const label = steps.length === 1 ? 'Direct' : 'Via ' + clean(steps[0].name);
      choose.append(new Option(`${i + 1}. ${label}`, String(i)));
    });
    choose.onchange = () => draw(Number(choose.value));
    box.append(choose);
  }
  draw(0);
  box.append(drawing);
  if (omitted) box.append(el('small', '', `${omitted} more ${omitted === 1 ? 'path exceeds' : 'paths exceed'} the display limits.`));
  return box;
}

function bundleCheck(entry) {
  const box = el('div', 'bundle-check');
  const check = el('details');
  const copy = el('button', '', 'Copy install path');
  copy.prepend(symbol('copy'));
  copy.onclick = () => copyOrSave(clean(entry.path), 'locktrail-install-path.txt', 'text/plain');
  check.append(el('summary', '', 'How to check this copy'),
    el('p', '', 'Look for files from this folder in your bundler’s report for the release build. Match the full path to tell copies apart.'),
    el('code', '', entry.path), copy);
  box.append(el('p', '', bundleHint), check);
  return box;
}

function facts(entry, row) {
  const details = el('details', 'facts');
  const changed = row.fields.includes('parents') || row.fields.includes('direct');
  details.open = (row.type === 'metadata' && !changed) || row.type === 'moved';
  details.append(el('summary', '', 'Installation details'));
  const list = el('dl');
  const fact = (key, value) => list.append(el('dt', '', key), el('dd', '', value));
  if (entry.package !== row.name) fact('Alias for', entry.package);
  if (row.type === 'moved') {
    fact('Old path', row.before.path);
    fact('New path', row.after.path);
  } else fact('Installed at', entry.path);
  if (!changed) fact('Requested by', parentList(entry));
  if (row.fields.length) fact('Changed fields', row.fields.map(key => fieldLabels[key]).join(', '));
  fact('Install script', entry.script ? 'Recorded by npm' : 'None recorded');
  details.append(list);
  return details;
}

function copySummary(row, exploreCopies) {
  const { before, after, remaining, previousVersion: previous } = row;
  const box = el('div', 'copies');
  const actions = el('div', 'copy-actions');
  function action(label, query) {
    const button = el('button', '', label);
    button.append(symbol('arrow'));
    button.onclick = () => exploreCopies(query);
    actions.append(button);
  }
  const sameTarget = before?.package === after?.package;
  const showPrevious = previous && (previous.after || previous.unknown || (sameTarget && after.copyCount > 1));
  if (showPrevious) {
    const title = previous.after ? 'Previous version remains'
      : previous.unknown ? 'Some versions are unknown' : 'Previous version no longer listed';
    box.append(el('strong', '', title),
      el('p', '', previousLabel(row)));
    // Only offer a jump when the search can express this literal version.
    const query = before.package + '@' + before.version;
    const spec = packageQuery(query);
    if (exploreCopies && previous.after && spec.name === before.package.toLowerCase() && spec.version === before.version) {
      action(`Trace ${previous.after} ${previous.after === 1 ? 'copy' : 'copies'} of ${before.version}`, query);
    } else if (!exploreCopies && previous.after) {
      box.append(el('p', '', 'Open the newer lockfile in Explore to trace these copies.'));
    }
  }
  if (remaining && !showPrevious) {
    box.append(el('strong', '', remainingLabel(remaining) + ' in the new lockfile'));
    if (remaining.count) {
      const label = previous ? `${before.package}@${before.version} is no longer listed. Now installed` : before.package;
      box.append(el('p', '', label + ' · ' + remainingVersions(remaining)));
    } else box.append(el('p', '', `This was the last recorded installation of ${before.package}.`));
  } else if (remaining && remaining.count !== previous.after) {
    box.append(el('p', '', `All versions · ${remainingVersions(remaining)}`));
  } else if (after?.copyCount > 1 && !(sameTarget && showPrevious)) {
    box.append(el('strong', '', `${after.copyCount} copies of ${after.package} in the new lockfile`));
  }
  const count = remaining?.count ?? after.copyCount;
  if (exploreCopies && (remaining ? count > 0 : count > 1) &&
      !(remaining && count === previous?.after && actions.childElementCount)) {
    action(count === 1 ? 'Trace remaining copy' : `Explore all ${count} copies`, (after || before).package);
  }
  if (actions.childElementCount) box.append(actions);
  return box;
}

function versionsList(related, entry, select) {
  const section = el('details', 'facts');
  section.append(el('summary', '', `${entry.copyCount} copies in this lockfile · ${entry.versionCount} known version${entry.versionCount === 1 ? '' : 's'}`));
  for (const row of related) {
    const item = row.after;
    const button = el('button', 'version-link');
    button.append(el('strong', '', versionText(item)), el('span', '', item.path));
    button.disabled = entry === item;
    button.onclick = () => select(row);
    section.append(button);
  }
  return section;
}

export function renderDetail(panel, row, { side, changeSide, move, index, count, close, related, select, exploreCopies }) {
  panel.textContent = '';
  if (!row) {
    panel.append(el('div', 'empty', 'Package details will appear here when a row is available.'));
    return;
  }
  const entry = row[side];
  const inventory = row.type === 'installed';
  const head = el('div', 'detail-head');
  const title = el('h2');
  title.append(symbol('box'), el('span', '', row.name));
  title.setAttribute('aria-live', 'polite');
  const actions = el('div', 'actions');
  const prev = iconButton('left', 'Previous package', () => move(-1));
  const next = iconButton('right', 'Next package', () => move(1));
  prev.disabled = index === 0;
  next.disabled = index === count - 1;
  actions.append(prev, next);
  if (close) actions.append(iconButton('close', 'Close details', close));
  head.append(title, actions);
  panel.append(head);

  const meta = el('div', 'sub');
  const info = row.before && row.after ? versions(row) : versionText(entry);
  meta.append(el('code', '', info));
  const kind = { direct: 'Direct', indirect: 'Indirect', untraced: 'Untraced' }[scopeOf(entry)];
  meta.append(el('span', '', kind));
  for (const label of lockfileLabels(entry)) meta.append(el('span', '', label));
  if (row.delta && !row.flags.includes('major') && !row.flags.includes('downgrade')) {
    meta.append(el('span', '', deltaLabel(row.delta)));
  }
  panel.append(meta);
  if (entry.dev || entry.devOptional) panel.append(bundleCheck(entry));
  for (const flag of row.flags) {
    if (flag === 'major' && row.flags.includes('downgrade')) continue;
    const label = ['major', 'downgrade'].includes(flag) && row.delta ? deltaLabel(row.delta) : labels[flag];
    const message = flag === 'alias'
      ? `${row.name} now points to ${row.after.package} instead of ${row.before.package}. Check that you expected a different package.`
      : explanations[flag];
    panel.append(reviewNote(label, message));
  }
  if (!inventory && (row.remaining || row.after?.copyCount > 1 || row.previousVersion?.after || row.previousVersion?.unknown)) {
    panel.append(copySummary(row, exploreCopies));
  }
  if (inventory && entry.script) panel.append(reviewNote('Install script', explanations.script));
  if (row.fields.includes('parents') || row.fields.includes('direct')) {
    const summary = el('div', 'usage-change');
    summary.append(el('strong', '', 'Who needs this package?'),
      el('p', '', 'Before · ' + parentList(row.before)),
      el('p', '', 'After · ' + parentList(row.after)));
    panel.append(summary);
  }
  if (row.after && row.before) {
    const tabs = el('div', 'switch');
    for (const name of ['before', 'after']) {
      const tab = el('button', '', name === 'before' ? 'Before' : 'After');
      press(tab, name === side);
      tab.onclick = () => changeSide(name);
      tabs.append(tab);
    }
    panel.append(tabs);
  }
  if (inventory && related.length > 1) panel.append(versionsList(related, entry, select));
  const header = el('div', 'diagram-title');
  const n = entry.trails.length + entry.omitted;
  header.append(el('h3', '', side === 'before' ? 'Why was it installed?' : 'Why is it installed?'));
  if (entry.trails.length) {
    const copy = iconButton('copy', 'Copy dependency paths', () =>
      copyOrSave(trailsText(entry).join('\n'), 'locktrail-paths.txt', 'text/plain'));
    copy.append(el('span', '', n === 1 ? 'Copy path' : 'Copy paths'));
    header.append(copy);
  }
  const why = el('p', 'why');
  why.setAttribute('aria-live', 'polite');
  panel.append(header, why, diagram(entry, side === 'before', why), facts(entry, row));
}
