import { clean, diagnostics, lockfileLabels, notes, requestDelta, requestLabel, unresolvedGroups, versionHint, versions, versionText } from '../src/format.js';
import { packageQuery } from '../src/query.js';
import { categories, filterRequests, filterRows, initialSide, recoverVersion, rowsFor, statusLabel } from './view.js';
import { $, el, press, symbol } from './dom.js';
import { setupPicker, setupExports } from './files.js';
import { renderDetail } from './detail.js';

const seed = JSON.parse($('#seed').textContent);
const pageSize = 50;
const mobile = window.matchMedia('(max-width: 880px)');
const sheet = $('#sheet');
const panel = $('#inspector');
const options = ['usage', 'scope', 'reason', 'sort'];
let report;
let rows;
let filtered;
let requests;
let currentFile;
let alternate;
let original;
let inventory;
let category;
let selected;
let retainedChanges;
let versioned;
let side;
let page;
let views = new WeakMap();

function rememberView() {
  views.set(report, {
    query: $('#query').value, match: $('#match').value, group: category, side,
    path: (selected?.after || selected?.before)?.path, expanded: !$('#options').hidden,
    scroll: $('#list').scrollTop,
    ...Object.fromEntries(options.map(key => [key, $('#' + key).value])),
  });
}

setupExports(() => ({ visible: filtered, requests, report, sample: original && seed.sample, alternate }));
const openPicker = setupPicker((next, file, focus) => {
  const previous = currentFile === file && report.mode !== next.mode ? report : null;
  if (previous) rememberView();
  reset(next, false, file, previous, focus);
});

function describeProject() {
  const a = report.before;
  const b = report.project || report.after;
  const label = p => p.name + (p.version ? ' ' + p.version : '');
  let title = label(b);
  if (a && a.name !== b.name) title = label(a) + ' → ' + label(b);
  else if (a && a.version !== b.version) title = b.name + ' ' + (a.version || '?') + ' → ' + (b.version || '?');
  $('#project').textContent = clean(title);
  $('#installs').textContent = (a ? a.count + ' → ' : '') + b.count + (b.count === 1 ? ' install' : ' installs');
  const alerts = $('#warnings');
  alerts.textContent = '';
  const groups = unresolvedGroups(report);
  for (const warning of diagnostics(report, groups)) alerts.append(el('p', '', warning));
  if (a?.unresolved.length || b.unresolved.length) {
    const details = el('details');
    details.append(el('summary', '', 'Show unresolved requests'));
    for (const { label, items } of groups) {
      if (!items.length) continue;
      if (label) details.append(el('strong', '', label));
      for (const { name, parent, kind } of items.slice(0, 10)) {
        details.append(el('p', '', clean(name) + ' (' + kind + ') requested by ' + clean(parent || 'the project')));
      }
      if (items.length > 10) {
        details.append(el('p', '', 'Showing 10 of ' + items.length + '. Export JSON for the full list.'));
      }
    }
    alerts.append(details);
  }
  if (a && a.name !== b.name) alerts.append(el('p', '', 'Project names differ. Check that both files belong to the same project.'));
}

function showRequests(entries, query) {
  const box = $('#requests');
  const list = $('#requests ul');
  const more = $('#requests button');
  list.replaceChildren();
  more.onclick = null;
  box.hidden = !entries.length;
  box.open = entries.length > 0 && (!rows.length || Boolean(query));
  if (!entries.length) return;
  $('#requests summary').textContent = requestLabel(entries.length);
  function appendPage() {
    const start = list.childElementCount;
    for (const r of entries.slice(start, start + pageSize)) {
      const li = el('li');
      const name = el('div');
      const label = r.package ? r.name + ' → ' + r.package : r.name;
      name.append(el('strong', '', label), el('small', '', (r.parent || 'Project') + ' · ' + r.kind));
      li.append(name, el('code', '', requestDelta(r)), el('span', '', 'Locked at ' + r.version));
      list.append(li);
    }
    more.hidden = list.childElementCount === entries.length;
    if (start) {
      list.children[start].tabIndex = -1;
      list.children[start].focus();
    }
  }
  more.onclick = appendPage;
  appendPage();
}

function groupButtons() {
  const group = $('#groups');
  const metrics = categories(report);
  group.classList.toggle('extra', metrics.length > 5);
  group.classList.toggle('six', metrics.length === 6);
  group.classList.toggle('large', metrics.some(([, , count]) => count >= 1000));
  group.textContent = '';
  for (const [key, label, count, icon] of metrics) {
    const button = el('button', 'metric ' + key);
    button.dataset.type = key;
    const mark = el('span', 'mark');
    mark.append(symbol(icon));
    button.append(mark, el('span', 'metric-name', label), el('strong', '', count));
    button.onclick = () => {
      category = category === key ? 'all' : key;
      filter();
    };
    group.append(button);
  }
}

function showFilters(show) {
  $('#filters').setAttribute('aria-expanded', String(show));
  $('#options').hidden = !show;
}

function applyView(state = {}) {
  category = state.group || 'all';
  $('#query').value = state.query || '';
  $('#match').value = state.match || '';
  for (const key of options) $('#' + key).value = state[key] || '';
  filter(state);
}

function clearFilters() {
  applyView();
}

function reset(next, isOriginal, file = null, other = null, focus) {
  report = next;
  alternate = other;
  currentFile = file;
  original = isOriginal;
  inventory = next.mode === 'explore';
  rows = rowsFor(report);
  retainedChanges = inventory ? 0 : rows.filter(row => row.previousVersion?.after).length;
  $('#previous span').textContent = `Review ${retainedChanges} change${retainedChanges === 1 ? '' : 's'} where the previous version remains`;
  selected = null;
  $('#title').textContent = inventory ? 'Package explorer' : 'Dependency changes';
  $('#sample').hidden = !original || !seed.sample;
  if ($('#story')) $('#story').hidden = $('#sample').hidden;
  $('#restore').hidden = original;
  $('#restore').textContent = seed.sample ? 'Back to demo' : 'Reset report';
  $('#last-col').textContent = inventory ? 'Type' : 'Change';
  $('#reason').parentNode.hidden = inventory;
  $('#scope').parentNode.hidden = inventory;
  $('#sort').options[0].textContent = inventory ? 'Default order' : 'Review priority';
  press($('#explore'), inventory);
  press($('#compare'), !inventory);
  describeProject();
  $('#groups').hidden = $('#filters').hidden = !rows.length;
  groupButtons();
  const state = focus || views.get(next) || {};
  if (!state.path && original && !inventory && $('#story')?.dataset.start) {
    selected = rows.find(row => row.name === $('#story').dataset.start);
  }
  showFilters(Boolean(state.expanded));
  applyView(state);
  // Let the file picker close before moving focus into the new results.
  if (focus?.trace) queueMicrotask(showMatches);
}

function showMatches() {
  if (mobile.matches && filtered.length === 1) selectRow(filtered[0], 'click');
  else {
    const target = $('#list .row') || $('#query');
    target.focus({ preventScroll: true });
    if (mobile.matches) $('.tools').scrollIntoView({ block: 'start' });
  }
}

function filter(state = {}) {
  const query = $('#query').value.trim();
  versioned = packageQuery(query).version !== undefined;
  const searchIn = $('#match');
  if (!query) searchIn.value = '';
  searchIn.hidden = !query;
  // A versioned search always uses exact names. Keep the alias/target
  // choice visible, including after a jump from a comparison.
  searchIn.options[0].textContent = versioned ? 'Name or alias' : 'Names & paths';
  searchIn.options[0].hidden = versioned && searchIn.value === 'exact';
  searchIn.options[1].hidden = versioned && searchIn.value !== 'exact';
  const match = searchIn.value;
  const settings = { query, group: category, match };
  const active = [];
  for (const key of options) {
    const select = $('#' + key);
    settings[key] = select.value;
    if (select.value) active.push(select.selectedOptions[0].textContent);
  }
  for (const button of $('#groups').children) press(button, button.dataset.type === category);
  $('#filters span').textContent = active.length ? `Filters (${active.length})` : 'Filters';
  $('#active').hidden = !active.length && !query && category === 'all';
  $('#previous').hidden = !retainedChanges || !$('#active').hidden;
  if (category !== 'all') active.unshift($('#groups [aria-pressed="true"] .metric-name').textContent);
  filtered = filterRows(rows, settings);
  requests = filterRequests(report, settings);
  showRequests(requests, query);
  const onlyRequests = requests.length > 0 && !filtered.length;
  $('.board').classList.toggle('requests-only', onlyRequests);
  $('#dock').hidden = $('.columns').hidden = onlyRequests;
  if (versioned) active.unshift('Exact version');
  $('#conditions').textContent = [`${filtered.length} of ${rows.length}` + (requests.length ? ' install changes' : ''), ...active].join(' · ');
  const restored = state.path && filtered.find(row => (row.after || row.before).path === state.path);
  if (restored) selected = restored;
  else if (query || !filtered.slice(0, pageSize).includes(selected)) selected = filtered[0];
  page = restored ? Math.floor(filtered.indexOf(restored) / pageSize) : 0;
  side = restored && restored[state.side] ? state.side : selected ? initialSide(selected, query, match) : 'after';
  listRows();
  if (restored) $('#list').scrollTop = state.scroll;
  details();
}

function emptyState() {
  const box = el('div', 'empty');
  if (inventory && versioned) {
    const retry = recoverVersion(report.packages, $('#query').value.trim(), $('#match').value);
    if (retry) {
      const title = retry.summary ? 'No exact version match' : 'Filters hide this version';
      const hint = retry.summary ? versionHint(retry.summary, retry.match === 'target')
        : 'The lockfile contains this version. Clear the other filters to see it.';
      const action = el('button', '', retry.summary ? 'Show all copies by name' : 'Show exact matches');
      action.onclick = () => {
        applyView({ query: retry.query, match: retry.match });
        showMatches();
      };
      box.append(symbol('search'), el('h3', '', title), el('p', '', hint), action);
      return box;
    }
  }
  const hasFilters = rows.length > 0 || Boolean(report.requestChanges?.length);
  const incomplete = !inventory && (report.before.unresolved.length || report.after.unresolved.length);
  const title = hasFilters ? 'No matches found' : inventory ? 'No packages found'
    : incomplete ? 'No installation changes detected' : 'No changes detected';
  const hint = hasFilters ? (inventory ? 'Try a shorter name or clear the filters.'
      : 'Compare only shows changes. Look in Explore for unchanged packages.')
    : inventory ? 'This file contains no installed packages to show.'
    : incomplete ? 'Check the unresolved requests above for differences between the files.'
    : 'The installed packages match on all fields Locktrail checks.';
  box.append(symbol(hasFilters ? 'search' : 'layers'), el('h3', '', title), el('p', '', hint));
  const action = el('button', '', hasFilters ? 'Clear filters' : 'Open files');
  action.onclick = () => hasFilters ? clearFilters() : openPicker(report.mode);
  box.append(action);
  if (!inventory && (alternate || currentFile)) {
    const explore = el('button', 'link', 'Search the new lockfile');
    explore.onclick = () => switchMode('explore', { query: $('#query').value, match: $('#match').value });
    box.append(explore);
  }
  return box;
}

function rowElement(row, index) {
  const item = row.after || row.before;
  const button = el('button', 'row');
  button.dataset.index = String(index);
  press(button, row === selected);
  const pkg = el('span', 'pkg');
  const name = el('strong', '', row.name);
  name.title = clean(row.name + ' · ' + item.path);
  pkg.append(name);
  if (row.flags.length || (inventory && item.script)) {
    const flag = el('span', 'flag');
    flag.title = inventory ? 'Install script' : notes(row).join(', ');
    flag.setAttribute('aria-label', flag.title);
    flag.append(symbol('flag'));
    pkg.append(flag);
  }
  const descriptor = [];
  if (row.previousVersion?.after) {
    if ($('#reason').value !== 'previous') descriptor.push('Previous version remains');
  } else if (row.remaining?.count) descriptor.push(row.previousVersion && !row.previousVersion.unknown
    ? 'Different version remains' : 'Still installed');
  descriptor.push(...lockfileLabels(item));
  if (item.versionCount > 1 && inventory && !versioned) descriptor.push(`${item.versionCount} versions`);
  if (item.package !== row.name) descriptor.push('Alias for ' + item.package);
  else if (item.direct) descriptor.push(inventory ? 'Project dependency' : 'Direct');
  else if (item.parents.length) {
    const parent = item.parents[0];
    descriptor.push('Via ' + parent.name + (item.parents.length > 1 ? ` +${item.parents.length - 1}` : ''));
  } else descriptor.push('No parent recorded');
  const sub = el('small', '', descriptor.join(' · '));
  sub.title = sub.textContent;
  const left = el('span', 'name');
  left.append(pkg, sub);
  const version = el('span', 'versions', row.before && row.after ? versions(row) : versionText(item));
  version.title = version.textContent;
  const label = statusLabel(row);
  const kind = inventory ? label.toLowerCase() : row.flags.includes('downgrade') ? 'downgrade' : row.type;
  const icons = { added: 'plus', updated: 'up', removed: 'minus', metadata: 'edit',
    moved: 'move', downgrade: 'up', direct: 'box', indirect: 'route', untraced: 'help' };
  const status = el('span', 'status ' + kind);
  status.append(symbol(icons[kind]), el('span', '', label));
  button.append(left, version, status);
  button.onclick = () => selectRow(row, 'click');
  return button;
}

function listRows() {
  const list = $('#list');
  list.textContent = '';
  const start = page * pageSize;
  filtered.slice(start, start + pageSize).forEach((row, offset) =>
    list.append(rowElement(row, start + offset)));
  if (!filtered.length && !requests.length) list.append(emptyState());
  list.scrollTop = 0;
  const count = filtered.length;
  const range = count > pageSize ? `${start + 1}–${Math.min(count, start + pageSize)} of ` : '';
  const noun = inventory ? 'installation' : 'change';
  $('#count').textContent = requests.length
    ? `${range}${count} install change${count === 1 ? '' : 's'} · ${requests.length} request edit${requests.length === 1 ? '' : 's'}`
    : `${range}${count} ${noun}${count === 1 ? '' : 's'}`;
  $('#pages').hidden = count <= pageSize;
  $('#page').textContent = `${page + 1} / ${Math.ceil(count / pageSize)}`;
  $('#prev').disabled = page === 0;
  $('#next').disabled = start + pageSize >= count;
}

function details() {
  const index = filtered.indexOf(selected);
  const related = inventory && selected?.after.copyCount > 1
    ? rows.filter(r => r.after.package === selected.after.package) : [];
  renderDetail(panel, selected, {
    side, index, count: filtered.length, related,
    exploreCopies: (alternate || currentFile) ? name => {
      if (sheet.open) sheet.close();
      switchMode('explore', { query: name, match: 'target', trace: true });
    } : null,
    changeSide(value) {
      side = value;
      details();
      panel.querySelector('.switch [aria-pressed="true"]').focus({ preventScroll: true });
    },
    move(step) { selectRow(filtered[index + step], 'detail', step); },
    close: mobile.matches ? () => sheet.close() : null,
    select(row) {
      if (!filtered.includes(row)) clearFilters();
      selectRow(row, 'detail');
    },
  });
}

function selectRow(row, source, step = 0) {
  if (!row) return;
  selected = row;
  side = initialSide(row, $('#query').value, $('#match').value);
  const index = filtered.indexOf(row);
  const targetPage = Math.floor(index / pageSize);
  if (targetPage !== page) {
    page = targetPage;
    listRows();
  }
  for (const button of $('#list').children) press(button, Number(button.dataset.index) === index);
  const trigger = $('#list [aria-pressed="true"]');
  if (source === 'keyboard') trigger.focus();
  if (source === 'page') {
    trigger.focus({ preventScroll: true });
    if (mobile.matches) $('#list').scrollIntoView({ block: 'start' });
  }
  if (source === 'detail' && !mobile.matches) {
    const list = $('#list');
    const y = trigger.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (y < 0 || y + trigger.offsetHeight > list.clientHeight) list.scrollTop += y - list.clientHeight / 2;
  }
  details();
  if (mobile.matches && (source === 'click' || source === 'detail')) {
    if (!sheet.open) {
      sheet.append(panel);
      sheet.showModal();
    }
    sheet.scrollTop = 0;
  }
  if (source === 'detail') {
    const control = panel.querySelectorAll('.actions button')[step > 0 ? 1 : 0];
    (control.disabled ? panel.querySelector('.actions button:not(:disabled)') : control)?.focus({ preventScroll: true });
  }
}

sheet.onclose = () => {
  // A single surviving copy can immediately reopen the sheet in Explore.
  if (sheet.open) return;
  $('#dock').append(panel);
  $('#list [aria-pressed="true"]')?.focus({ preventScroll: true });
};
function resize() {
  if (!mobile.matches && sheet.open) sheet.close();
  $('#query').placeholder = mobile.matches ? 'Package or version' : 'Search a package, name@version or path';
  details();
}
mobile.addEventListener('change', resize);

function switchMode(mode, focus) {
  if (mode === report.mode) {
    if (focus) applyView(focus);
    return;
  }
  if (alternate?.mode === mode) {
    rememberView();
    reset(alternate, original, currentFile, report, focus);
  } else {
    openPicker(mode, currentFile, null, focus);
    if (currentFile && mode === 'explore') $('#run').click();
  }
}

for (const mode of ['compare', 'explore']) {
  $('#' + mode).onclick = () => switchMode(mode);
}
for (const example of document.querySelectorAll('#story button[data-mode]')) {
  example.onclick = () => {
    const { mode, query, reason } = example.dataset;
    switchMode(mode, { query, reason, match: query ? 'exact' : '' });
    showMatches();
  };
}

$('#open').onclick = () => openPicker(report.mode);
$('#help').onclick = () => $('#guide').showModal();
$('#try').onclick = () => { $('#guide').close(); openPicker(report.mode); };
function start() {
  views = new WeakMap();
  reset(seed.report, true, null, seed.alternate, seed.focus ? { query: seed.focus, match: 'exact' } : undefined);
}
$('#restore').onclick = start;
for (const btn of document.querySelectorAll('button.close')) btn.onclick = () => btn.closest('dialog').close();
$('#query').oninput = () => filter();
$('#match').onchange = () => filter();
$('#filters').onclick = () => showFilters($('#options').hidden);
$('#previous').onclick = () => {
  applyView({ reason: 'previous' });
  showMatches();
};
for (const key of options) $('#' + key).onchange = () => filter();
$('#clear').onclick = () => { clearFilters(); $('#query').focus(); };
$('#prev').onclick = () => selectRow(filtered[(page - 1) * pageSize], 'page');
$('#next').onclick = () => selectRow(filtered[(page + 1) * pageSize], 'page');

document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  if ($('dialog[open]') && !sheet.open) return;
  if (event.key === '/' && !sheet.open && event.target !== $('#query')) {
    event.preventDefault();
    $('#query').focus();
  }
  if (event.target === $('#query') && event.key === 'Escape') {
    $('#query').value = '';
    filter();
  }
  if (event.target === $('#query') && ['ArrowDown', 'Enter'].includes(event.key)) {
    event.preventDefault();
    selectRow(filtered[0], event.key === 'Enter' ? 'click' : 'keyboard');
  }
  const row = event.target.closest('.row');
  if (row && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    selectRow(filtered[Number(row.dataset.index) + (event.key === 'ArrowDown' ? 1 : -1)], 'keyboard');
  }
});
start();
resize();
