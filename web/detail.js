import { scopeOf } from '../src/diff.js';
import { clean, deltaLabel, fieldLabels, labels, parentList, trailsText, versions, versionText } from '../src/format.js';
import { explainPath } from './view.js';
import { el, symbol, iconButton, press, copyOrSave } from './dom.js';

const explanations = {
  script: 'npm records a script that can run during installation. Check what it does before installing.',
  major: 'The first version number changed. Check the release notes for compatibility changes.',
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

function diagram(entry) {
  const { trails, omitted } = entry;
  const box = el('div', 'diagram');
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
  function draw(steps) {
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
    choose.onchange = () => draw(trails[Number(choose.value)]);
    box.append(choose);
  }
  draw(a);
  box.append(drawing);
  if (omitted) box.append(el('small', '', `${omitted} additional path(s) exceed the display limits.`));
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

function versionsList(related, entry, select) {
  const section = el('details', 'facts');
  section.append(el('summary', '', `${entry.versionCount} versions in this lockfile`));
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

export function renderDetail(panel, row, { side, changeSide, move, index, count, close, related, select }) {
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
  if (entry.dev) meta.append(el('span', '', 'Dev only'));
  if (entry.devOptional) meta.append(el('span', '', 'Dev and optional'));
  else if (entry.optional) meta.append(el('span', '', 'Optional'));
  if (row.delta) meta.append(el('span', '', deltaLabel(row.delta)));
  panel.append(meta);
  for (const flag of row.flags) {
    if (flag === 'major' && row.flags.includes('downgrade')) continue;
    const label = flag === 'downgrade' && row.flags.includes('major') ? 'Major downgrade' : labels[flag];
    panel.append(reviewNote(label, explanations[flag]));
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
  if (inventory && entry.versionCount > 1) panel.append(versionsList(related, entry, select));
  const header = el('div', 'diagram-title');
  const n = entry.trails.length + entry.omitted;
  header.append(el('h3', '', side === 'before' ? 'Why was it installed?' : 'Why is it installed?'));
  if (entry.trails.length) {
    const copy = iconButton('copy', 'Copy dependency paths', () =>
      copyOrSave(trailsText(entry).join('\n'), 'locktrail-paths.txt', 'text/plain'));
    copy.append(el('span', '', n === 1 ? 'Copy path' : 'Copy paths'));
    header.append(copy);
  }
  panel.append(header, el('p', 'why', explainPath(entry, side === 'before')), diagram(entry), facts(entry, row));
}
