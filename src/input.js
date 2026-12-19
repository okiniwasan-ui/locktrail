import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';

const maxBytes = 32 * 1024 * 1024;

function parse(data, label) {
  try {
    return JSON.parse(data.replace(/^\uFEFF/, ''));
  } catch {
    // A JSON parser error may quote sensitive fragments of the input.
    throw new Error(`${label} is not valid JSON.`);
  }
}

export function readLock(path, label) {
  const info = statSync(path, { throwIfNoEntry: false });
  if (!info) {
    throw new Error(`${label} not found: ${path}. Check the path or try locktrail --demo for an example.`);
  }
  if (!info.isFile() || info.size > maxBytes) {
    throw new Error(`${label} must be a regular file up to 32 MiB.`);
  }
  return parse(readFileSync(path, 'utf8'), label);
}

function git(args, error) {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: maxBytes,
    });
  } catch {
    throw new Error(error);
  }
}

function outside(path) {
  return path === '..' || path.startsWith('..' + sep) || isAbsolute(path);
}

function workingLock(root, path) {
  let actual;
  try {
    actual = relative(realpathSync(root), realpathSync(path));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(`Cannot find ${path} in the working tree. Check the path or use --staged to review the Git index.`);
  }
  if (outside(actual)) {
    throw new Error('The lockfile resolves outside the Git repository.');
  }
  return readLock(path, 'Current lockfile');
}

function committedLock(ref, file, label, allowMissing = false) {
  const option = label === 'Base' ? '--base' : '--at';
  const sha = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'],
    `Cannot resolve the ${label.toLowerCase()} commit. Fetch it first or use ${option} REF.`).trim();
  // Only a successful, empty tree lookup proves absence. A blob read can
  // also fail for oversized files, missing objects or an invalid file type.
  if (allowMissing && !git(['--literal-pathspecs', 'ls-tree', '--full-tree', '-z', sha, '--', file],
    'Cannot check the lockfile path at the base commit.')) return undefined;
  const hint = label === 'Base' ? ' If the file moved, use --base-path with its old path.' : '';
  const data = git(['cat-file', 'blob', sha + ':' + file],
    `Cannot read ${file} at the ${label.toLowerCase()} commit. Check the path and the 32 MiB limit.` + hint);
  return parse(data, label + ' lockfile');
}

function stagedLock(file) {
  // Only stage zero represents the resolved index entry. Never choose a
  // conflict side or fall back to a potentially different working file.
  const data = git(['cat-file', 'blob', ':0:' + file],
    `Cannot read ${file} from the Git index. Check for conflicts, a missing entry or a file over 32 MiB.`);
  return parse(data, 'Staged lockfile');
}

// A historical path need not exist on disk. Resolve both names from the
// caller's directory, then pass Git a path relative to the repository root.
function gitPath(root, path, label) {
  const rel = relative(root, path);
  if (!rel || outside(rel)) throw new Error(`Choose a ${label} inside the Git repository.`);
  return rel.split(sep).join('/');
}

export function fromGit(ref, path, { staged, at, explore, basePath, allowMissingBase } = {}) {
  // Strip Git's line ending without trimming spaces from the directory name.
  const root = git(['rev-parse', '--show-toplevel'],
    'This mode requires a Git repository. For one file use locktrail --explore FILE. ' +
    'To compare files use locktrail BEFORE.json AFTER.json. Try locktrail --demo for an example.').replace(/\r?\n$/, '');
  const file = gitPath(root, path, 'lockfile');
  const oldFile = basePath === undefined ? file : gitPath(root, basePath, 'file for --base-path');
  const target = staged ? stagedLock(file)
    : at !== undefined ? committedLock(at, file, 'Target')
    : workingLock(root, path);
  return explore ? [target] : [committedLock(ref, oldFile, 'Base', allowMissingBase), target];
}

export function demo() {
  return ['before', 'after'].map(name =>
    readLock(new URL(`../examples/${name}.json`, import.meta.url), name));
}
