import { compare } from '../src/diff.js';
import { clean, labels, notes, versions, markdown, fieldLabels } from '../src/format.js';

const $ = selector => document.querySelector(selector);
const seed = JSON.parse($('#seed').textContent);
const icons = { added: '+', removed: '−', updated: '↻', moved: '↔', metadata: '•' };
const pageSize = 100;
let report;
let selected;
let category;
let flagged;
let visible;
let filtered;
let side;
let route;
let copyTimer;

function el(tag, className, value) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value !== undefined) item.textContent = clean(value);
  return item;
}

function symbol(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#' + name + '-icon');
  svg.append(use);
  return svg;
}

function toggle(title, pressed, click) {
  const button = el('button', '', title);
  button.setAttribute('aria-pressed', String(pressed));
  button.onclick = click;
  return button;
}

function reset(next, original = false) {
  report = next;
  category = 'all';
  flagged = false;
  selected = null;
  $('#query').value = '';
  $('#sample').hidden = !original || !seed.sample;
  $('#restore').hidden = original;
  const project = p => p.name + (p.version ? ' @ ' + p.version : '');
  $('#project').textContent = clean(project(report.before) + '  →  ' +
    (report.before.name === report.after.name && report.after.version
      ? report.after.version : project(report.after)));
  $('#flagged span').textContent = `${report.totals.flagged} flagged`;
  $('#filters').textContent = '';
  for (const key of ['all', 'added', 'updated', 'removed', 'moved', 'metadata']) {
    const count = key === 'all' ? report.changes.length : report.totals[key];
    if (!count && (key === 'moved' || key === 'metadata')) continue;
    const label = key[0].toUpperCase() + key.slice(1);
    const button = toggle(label, key === category, () => {
      category = key;
      filter();
    });
    button.dataset.type = key;
    button.append(el('span', '', count));
    $('#filters').append(button);
  }
  filter();
}

function matches(c, query) {
  if (!query) return true;
  for (const entry of [c.before, c.after]) {
    if (!entry) continue;
    if ([entry.package, entry.path, entry.version].some(v => v && v.toLowerCase().includes(query))) return true;
    if (entry.trails.some(steps => steps.some(s => s.name.toLowerCase().includes(query)))) return true;
  }
  return false;
}

function filter() {
  const q = $('#query').value.trim().toLowerCase();
  filtered = report.changes.filter(c => (category === 'all' || category === c.type)
    && (!flagged || c.flags.length) && matches(c, q));
  for (const btn of $('#filters').children) {
    btn.setAttribute('aria-pressed', String(btn.dataset.type === category));
  }
  $('#flagged').setAttribute('aria-pressed', String(flagged));
  visible = pageSize;
  if (!filtered.slice(0, visible).includes(selected)) selected = filtered[0];
  side = selected?.after ? 'after' : 'before';
  route = 0;
  $('#list').scrollTop = 0;
  listRows();
  inspect();
}

function listRows() {
  const list = $('#list');
  list.textContent = '';
  if (!filtered.length) {
    const empty = el('div', 'empty', report.changes.length ? 'No packages match these filters.' : 'No dependency changes detected.');
    if (report.changes.length) {
      const clear = el('button', '', 'Clear filters');
      clear.onclick = () => reset(report, $('#restore').hidden);
      empty.append(clear);
    }
    list.append(empty);
  }
  for (const c of filtered.slice(0, visible)) {
    const row = el('button', 'row');
    row.setAttribute('aria-pressed', String(selected === c));
    const name = el('span', 'pkg');
    const title = el('strong', '', c.name);
    title.title = clean((c.after || c.before).path);
    name.append(title);
    if (c.flags.length) {
      const flag = el('span', 'flag');
      flag.title = notes(c).join(', ');
      flag.setAttribute('aria-label', flag.title);
      flag.append(symbol('flag'));
      name.append(flag);
    }
    const version = el('span', 'versions', c.before && c.after
      ? versions(c) : (c.after || c.before).version ?? 'Unknown');
    version.title = version.textContent;
    const status = el('span', 'status ' + c.type);
    status.append(el('b', '', icons[c.type]), el('span', '', c.type));
    row.append(name, version, status);
    row.onclick = () => {
      selected = c;
      side = c.after ? 'after' : 'before';
      route = 0;
      for (const sibling of list.children) sibling.setAttribute('aria-pressed', String(row === sibling));
      inspect();
      if (window.innerWidth <= 820) {
        $('#inspector').focus({ preventScroll: true });
        $('#inspector').scrollIntoView({ block: 'start' });
      }
    };
    list.append(row);
  }
  $('#more').hidden = filtered.length <= visible;
  const shown = Math.min(visible, filtered.length);
  $('#count').textContent = `Showing ${shown} of ${filtered.length} changes`;
}

const explanations = {
  script: 'npm reports an install hook for this package. Review the hook before installing.',
  major: 'The major version changed. Check the migration notes for breaking changes.',
  source: 'The resolved location or integrity hash changed at the same version.',
};

function tier(steps, last) {
  const row = el('div', 'tier' + (steps.length === 2 ? ' fork' : '') + (last ? ' target' : ''));
  for (const step of steps) {
    const node = el('div', 'node');
    node.title = clean(step.path);
    const name = el('strong', '', step.name);
    const info = [step.version || '?'];
    if (step.kind !== 'runtime') info.push(step.kind);
    node.append(name, el('span', '', info.join(' · ')));
    row.append(node);
  }
  return row;
}

function diagram(entry) {
  const { trails, omitted } = entry;
  const box = el('div', 'diagram');
  if (!trails.length) {
    box.append(el('div', 'untraced', omitted ? 'Route exceeds the display limit.' : 'No route to the project root was found.'));
    return box;
  }
  // Merge two roots only when every subsequent step is the same installed copy.
  const [a, b] = trails;
  const fork = trails.length === 2 && a.length > 1 && a.length === b.length &&
    a.slice(1).every((s, i) => s.path === b[i + 1].path && s.kind === b[i + 1].kind);
  if (!fork && trails.length > 1) {
    const choose = el('select', 'choose');
    choose.setAttribute('aria-label', 'Dependency route');
    trails.forEach((steps, i) => choose.append(new Option(`${i + 1}. Via ${clean(steps[0].name)}`, String(i))));
    choose.value = String(route);
    choose.onchange = () => { route = Number(choose.value); inspect(); $('#inspector select')?.focus(); };
    box.append(choose);
  }
  const steps = trails[route];
  steps.forEach((s, i) => {
    box.append(tier(fork && !i ? [a[0], b[0]] : [s], i === steps.length - 1));
  });
  if (omitted) box.append(el('small', '', `${omitted} more route(s) omitted`));
  return box;
}

function inspect() {
  const panel = $('#inspector');
  panel.textContent = '';
  if (!selected) {
    panel.append(el('p', 'empty', 'Select a change to trace its dependencies.'));
    return;
  }
  const c = selected;
  const entry = c[side];
  const head = el('div', 'detail-head');
  const title = el('h2');
  title.append(symbol('box'), el('span', '', c.name));
  head.append(title);
  const tags = [entry.direct ? 'Direct' : 'Transitive'];
  if (entry.dev) tags.push('Dev only');
  if (entry.package !== c.name) tags.push('Alias for ' + entry.package);
  const detailVersion = c.before && c.after ? versions(c)
    : (c.after ? 'Added ' : 'Removed ') + (entry.version || '?');
  head.append(el('div', 'sub', tags.join(' · ') + ' · ' + detailVersion));
  panel.append(head);
  for (const flag of c.flags) {
    const note = el('div', 'note');
    const label = el('strong');
    label.append(symbol('flag'), el('span', '', labels[flag]));
    note.append(label, el('p', '', explanations[flag]));
    panel.append(note);
  }
  if (c.after && c.before) {
    const tabs = el('div', 'switch');
    for (const name of ['before', 'after']) {
      tabs.append(toggle(name === 'before' ? 'Before' : 'After', side === name, () => {
        side = name;
        route = 0;
        inspect();
        panel.querySelector('[aria-pressed="true"]').focus();
      }));
    }
    panel.append(tabs);
  }
  const header = el('div', 'diagram-title');
  const n = entry.trails.length + entry.omitted;
  header.append(el('h3', '', 'Dependency paths'), el('span', '', `${n} route${n === 1 ? '' : 's'}`));
  panel.append(header, diagram(entry));
  const detail = el('div', 'details');
  detail.append(el('span', '', 'Installed at'), el('code', '', entry.path));
  if (c.fields.length) {
    detail.append(el('span', '', 'Changed fields'), el('div', '', c.fields.map(f => fieldLabels[f]).join(', ')));
  }
  panel.append(detail);
}

function download(data, name, type) {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$('#json').onclick = () => download(JSON.stringify(report, null, 2) + '\n', 'locktrail.json', 'application/json');
$('#copy').onclick = async () => {
  const md = markdown(report);
  const label = $('#copy span');
  try {
    await navigator.clipboard.writeText(md);
    label.textContent = 'Copied';
  } catch {
    download(md, 'locktrail.md', 'text/markdown');
    label.textContent = 'Saved Markdown';
  }
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { label.textContent = 'Copy Markdown'; }, 2200);
};
const small = window.matchMedia('(max-width: 620px)');
function updateSearchHint() {
  $('#query').placeholder = small.matches ? 'Search packages' : 'Find a package or dependency path';
}
small.addEventListener('change', updateSearchHint);
updateSearchHint();
$('#query').oninput = filter;
$('#flagged').onclick = () => { flagged = !flagged; filter(); };
$('#more').onclick = () => { visible += pageSize; listRows(); };
$('#restore').onclick = () => reset(seed.report, true);
document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !$('#picker').open &&
      event.target !== $('#query')) {
    event.preventDefault();
    $('#query').focus();
  }
});

const files = { old: null, new: null };
const picker = $('#picker');
function updateSlots() {
  for (const id of ['old', 'new']) {
    $('#' + id + '-name').textContent = clean(files[id]?.name || 'Choose or drop file');
    $('#' + id).parentNode.classList.toggle('filled', Boolean(files[id]));
  }
  $('#error').textContent = '';
  $('#run').disabled = !files.old || !files.new;
}

$('#open').onclick = () => {
  files.old = files.new = null;
  updateSlots();
  picker.showModal();
};
$('#close').onclick = () => picker.close();
$('#swap').onclick = () => {
  [files.old, files.new] = [files.new, files.old];
  updateSlots();
};
for (const id of ['old', 'new']) {
  const input = $('#' + id);
  const slot = input.parentNode;
  input.onchange = () => {
    if (input.files[0]) files[id] = input.files[0];
    input.value = '';
    updateSlots();
  };
  slot.ondragover = event => { event.preventDefault(); slot.classList.add('hover'); };
  slot.ondragleave = () => slot.classList.remove('hover');
  slot.ondrop = event => {
    event.preventDefault();
    slot.classList.remove('hover');
    if (event.dataTransfer.files[0]) files[id] = event.dataTransfer.files[0];
    updateSlots();
  };
}

async function loadFile(file, label) {
  if (file.size > 32 * 1024 * 1024) throw new Error(label + ' file exceeds 32 MiB.');
  try { return JSON.parse(await file.text()); }
  catch { throw new Error(label + ' file could not be read as JSON.'); }
}

$('#run').onclick = async () => {
  const [oldFile, newFile] = [files.old, files.new];
  $('#run').disabled = true;
  try {
    const pair = await Promise.all([loadFile(oldFile, 'Before'), loadFile(newFile, 'After')]);
    if (!picker.open || oldFile !== files.old || newFile !== files.new) return;
    reset(compare(...pair));
    picker.close();
  } catch (error) {
    $('#error').textContent = clean(error.message);
  } finally {
    $('#run').disabled = !files.old || !files.new;
  }
};
reset(seed.report, true);
