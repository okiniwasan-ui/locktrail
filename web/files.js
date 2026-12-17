import { $, press, download, copyOrSave } from './dom.js';
import { clean } from '../src/format.js';
import { compare, explore } from '../src/diff.js';
import { viewMarkdown } from './view.js';

async function loadFile(file, label) {
  if (file.size > 32 * 1024 * 1024) throw new Error(label + ' file exceeds 32 MiB.');
  let data;
  try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
  catch { throw new Error(label + ' file could not be read as JSON. Check that the download completed.'); }
  if (!data?.lockfileVersion) {
    throw new Error(label + ' file is missing a lockfile version. Choose package-lock.json instead of package.json.');
  }
  if (![2, 3].includes(data.lockfileVersion) || !data.packages?.['']) {
    throw new Error(label + ' file must be a version 2 or 3 npm lockfile with a root project.');
  }
  return data;
}

export function setupPicker(onReady) {
  const picker = $('#picker');
  const files = { old: null, new: null };
  let single;
  let focus;
  let serial = 0;

  function updateSlots() {
    serial++;
    focus = undefined;
    press($('#one'), single);
    press($('#pair'), !single);
    $('#prompt').textContent = single
      ? 'Choose package-lock.json from the folder that contains package.json. Select any package to trace its path.'
      : 'Choose two copies of package-lock.json from the same project. Put the older one first.';
    $('#baseline').hidden = single;
    $('#old').parentNode.hidden = $('#swap').hidden = single;
    $('#slots').classList.toggle('single', single);
    $('#new-label').textContent = single ? 'Your lockfile' : 'After';
    for (const id of ['old', 'new']) {
      const file = files[id];
      $('#' + id + '-name').textContent = clean(file?.name || 'Choose or drop a file');
      $('#' + id + '-meta').textContent = file
        ? `${(file.size / 1024).toFixed(1)} KB · ${new Date(file.lastModified).toLocaleDateString()}` : 'package-lock.json';
      $('#' + id).parentNode.classList.toggle('filled', Boolean(file));
    }
    $('#error').textContent = '';
    $('#run').textContent = single ? 'Explore packages' : 'Compare files';
    $('#run').disabled = !files.new || (!single && !files.old);
  }

  function open(mode, current = null, old = null, initialView) {
    single = mode === 'explore';
    files.old = old;
    files.new = current;
    $('#baseline').open = false;
    updateSlots();
    focus = initialView;
    picker.showModal();
  }

  picker.onclose = () => {
    if (picker.open) return;
    serial++;
    files.old = files.new = null;
  };

  $('#one').onclick = () => {
    if (files.old && !files.new) { files.new = files.old; files.old = null; }
    single = true;
    updateSlots();
  };
  $('#pair').onclick = () => { single = false; updateSlots(); };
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
      event.stopPropagation();
      slot.classList.remove('hover');
      const dropped = event.dataTransfer.files;
      if (dropped.length !== 1) {
        $('#error').textContent = 'Drop one file in each box.';
        return;
      }
      files[id] = dropped[0];
      updateSlots();
    };
  }
  document.addEventListener('dragover', event => event.preventDefault());
  document.addEventListener('drop', event => {
    event.preventDefault();
    const dropped = event.dataTransfer.files;
    if (!dropped.length || $('dialog[open]')) return;
    if (dropped.length > 2) {
      open('compare');
      $('#error').textContent = 'Choose up to two files at a time.';
    } else if (dropped.length === 2) open('compare', dropped[1], dropped[0]);
    else open('explore', dropped[0]);
  });

  $('#run').onclick = async () => {
    const token = ++serial;
    $('#run').disabled = true;
    $('#run').textContent = 'Reading files…';
    try {
      const [before, after] = await Promise.all([
        single ? null : loadFile(files.old, 'Before'),
        loadFile(files.new, single ? 'Selected' : 'After'),
      ]);
      if (!picker.open || token !== serial) return;
      const report = single ? explore(after) : compare(before, after);
      onReady(report, files.new, focus);
      picker.close();
    } catch (error) {
      if (token !== serial) return;
      updateSlots();
      $('#error').textContent = clean(error.message);
    }
  };
  return open;
}

export function setupExports(current) {
  // Save only the original, unpopulated UI shell. Exports insert the computed
  // report, never File objects, raw lockfiles or the previous user's data.
  const shell = document.documentElement.cloneNode(true);
  // Relative links between hosted examples would break in a downloaded file.
  shell.querySelector('#story .other')?.remove();
  const data = shell.querySelector('#seed');
  data.textContent = '';
  const dialog = $('#exports');
  $('#export').onclick = () => {
    const { visible, report, requests } = current();
    const total = (report.packages || report.changes).length;
    const edits = report.requestChanges?.length;
    const extra = edits ? ` · ${requests.length} of ${edits} request edit${edits === 1 ? '' : 's'}` : '';
    $('#export-scope').textContent = `Markdown · ${visible.length} of ${total} ${edits ? 'installation rows' : 'rows in the current view'}` + extra;
    $('#copy').disabled = $('#md').disabled = !visible.length && !requests.length && Boolean(total || edits);
    dialog.showModal();
  };
  for (const action of ['copy', 'md', 'json', 'offline']) {
    $('#' + action).onclick = () => {
      const { visible, report, requests, sample, alternate } = current();
      dialog.close();
      if (action === 'offline') {
        const story = shell.querySelector('#story');
        if (story) story.hidden = !sample;
        data.textContent = JSON.stringify({ report, sample, alternate: sample ? alternate : null }).replace(/</g, '\\u003c');
        download('<!doctype html>\n' + shell.outerHTML, 'locktrail-report.html', 'text/html');
        data.textContent = '';
      } else if (action === 'json') {
        download(JSON.stringify(report, null, 2) + '\n', 'locktrail.json', 'application/json');
      } else {
        const save = action === 'copy' ? copyOrSave : download;
        save(viewMarkdown(report, visible, requests), 'locktrail.md', 'text/markdown');
      }
    };
  }
}
