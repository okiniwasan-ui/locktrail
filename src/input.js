import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';

const maxBytes = 32 * 1024 * 1024;

function parse(data, label) {
  const source = data.replace(/^\uFEFF/, '');
  let lock;
  try {
    lock = JSON.parse(source);
  } catch {
    // A JSON parser error may quote sensitive fragments of the input.
    const marker = /^<{7,}(?=[ \t\r\n]|$)/m.exec(source);
    if (marker) {
      let line = 1;
      for (let i = 0; i < marker.index; i++) {
        if (source[i] === '\n' || (source[i] === '\r' && source[i + 1] !== '\n')) line++;
      }
      throw new Error(`${label} is not valid JSON. Check for a merge conflict at line ${line}.`);
    }
    throw new Error(`${label} is not valid JSON. Check that the file is complete.`);
  }
  // Give input-specific guidance while we still know which snapshot this is.
  if (lock?.lockfileVersion === 1) {
    throw new Error(`${label} uses npm lockfile v1. Locktrail requires v2 or v3.`);
  }
  if (lock?.lockfileVersion === undefined) {
    throw new Error(`${label} has no lockfile version. Expected an npm lockfile such as package-lock.json beside package.json.`);
  }
  if (![2, 3].includes(lock.lockfileVersion)) {
    throw new Error(`${label} has an unsupported lockfile version. Choose an npm v2 or v3 lockfile.`);
  }
  if (!lock.packages?.['']) {
    throw new Error(`${label} is missing the root project. Choose package-lock.json beside package.json, outside node_modules.`);
  }
  return lock;
}

export function readLock(path, label) {
  const info = statSync(path, { throwIfNoEntry: false });
  if (!info) {
    throw new Error(`${label} not found: ${path}. Check the path or try locktrail --demo for an example.`);
  }
  if (info.isDirectory()) {
    throw new Error(`${label} is a directory. Include the filename, for example ./package-lock.json.`);
  }
  if (!info.isFile() || info.size > maxBytes) {
    throw new Error(`${label} must be a regular file up to 32 MiB.`);
  }
  return parse(readFileSync(path, 'utf8'), label);
}

// Only explicit local inputs can consume stdin. Git snapshots and bundled
// examples always use their own sources, even when a pipe is connected.
export async function readInput(path, label) {
  if (path !== '-') return readLock(path, label);
  const source = label + ' from standard input';
  if (process.stdin.isTTY) throw new Error('Pipe one npm lockfile into standard input or supply its filename.');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > maxBytes) throw new Error(`${source} exceeds the 32 MiB limit.`);
    chunks.push(chunk);
  }
  if (!size) throw new Error(`${source} is empty. Check the command that produced the lockfile.`);
  return parse(Buffer.concat(chunks, size).toString('utf8'), source);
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

function committedLock(ref, file, base) {
  const label = base ? 'Base' : 'Target';
  const option = base ? '--base' : '--at';
  const first = base && ref === 'HEAD' ? ` Before the first commit, ${base.inventory}` : '';
  // Git can succeed while warning that it chose between a branch and a
  // tag. Keep diagnostics local and use a stable locale for this check.
  const result = spawnSync('git', ['-c', 'core.warnAmbiguousRefs=true', 'rev-parse',
    '--verify', '--end-of-options', ref + '^{commit}'], {
    encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', LANGUAGE: 'C' },
  });
  if (/^warning: refname .* is ambiguous\./m.test(result.stderr)) {
    throw new Error(`${option} revision is ambiguous. Use refs/heads/NAME for a branch, refs/tags/NAME for a tag or a full commit SHA.`);
  }
  if (result.error || result.status !== 0) {
    throw new Error(`Cannot resolve the ${label.toLowerCase()} commit. Fetch it first or use ${option} REF.` + first);
  }
  const sha = result.stdout.trim();
  let data;
  try {
    data = git(['cat-file', 'blob', sha + ':' + file],
      `Cannot read ${file} at the ${label.toLowerCase()} commit. Check the path and the 32 MiB limit.`);
  } catch (error) {
    // Only a successful, empty tree lookup proves absence. Keep unreadable
    // blobs and invalid file types distinct even when additions are allowed.
    if (!base || git(['--literal-pathspecs', 'ls-tree', '--full-tree', '-z', sha, '--', file],
      'Cannot check the lockfile path at the base commit.')) throw error;
    if (base.allowMissingBase) return undefined;
    const hint = base.basePath !== undefined ? 'Check the old path supplied to --base-path.'
      : 'If the file moved, use --base-path with its old path.' +
        (base.remaining ? '' : ' If it is new, use --allow-missing-base to count every installation as added.');
    throw new Error(`${file} is absent from the base commit. ${hint} To inspect just the target, ${base.inventory}`);
  }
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

export function fromGit(ref, path, { staged, at, explore, basePath, allowMissingBase, remaining } = {}) {
  // Strip Git's line ending without trimming spaces from the directory name.
  const root = git(['rev-parse', '--show-toplevel'],
    'This mode requires a Git repository. For one file use locktrail --explore FILE. ' +
    'To compare files use locktrail BEFORE.json AFTER.json. Try locktrail --demo for an example.').replace(/\r?\n$/, '');
  const file = gitPath(root, path, 'lockfile');
  const oldFile = basePath === undefined ? file : gitPath(root, basePath, 'file for --base-path');
  const target = staged ? stagedLock(file)
    : at !== undefined ? committedLock(at, file)
    : workingLock(root, path);
  if (explore) return [target];
  const source = staged ? ' --staged' : at !== undefined ? ' --at REF' : '';
  const inventory = `use locktrail --explore${source} with the same target path.`;
  return [committedLock(ref, oldFile, { basePath, allowMissingBase, remaining, inventory }), target];
}

export function demo() {
  return ['before', 'after'].map(name =>
    readLock(new URL(`../examples/${name}.json`, import.meta.url), name));
}
