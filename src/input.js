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
  const info = statSync(path);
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

export function fromGit(ref, path) {
  const root = git(['rev-parse', '--show-toplevel'], 'Run inside a Git repository or supply two files.').trimEnd();
  const file = relative(root, path).split(sep).join('/');
  if (!file || file === '..' || file.startsWith('../') || isAbsolute(file)) {
    throw new Error('Choose a lockfile inside the Git repository.');
  }
  const actual = relative(realpathSync(root), realpathSync(path));
  if (actual === '..' || actual.startsWith('..' + sep) || isAbsolute(actual)) {
    throw new Error('The lockfile resolves outside the Git repository.');
  }
  const sha = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'],
    'Cannot resolve the base commit. Fetch it first or use --base REF.').trim();
  const data = git(['cat-file', 'blob', sha + ':' + file],
    `Cannot read ${file} at the base commit. Check the path and the 32 MiB limit.`);
  return [parse(data, 'Base lockfile'), readLock(path, 'Current lockfile')];
}

export function demo() {
  return ['before', 'after'].map(name =>
    readLock(new URL(`../examples/${name}.json`, import.meta.url), name));
}
