// Compare SemVer 2.0 precedence without coercing long numeric identifiers
// to JavaScript numbers. Also accept the conventional leading lowercase v.
function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*))?(?:\+([\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*))?$/.exec(value);
  if (!match) return null;
  const pre = match[4]?.split('.') || [];
  if (pre.some(part => /^0\d+$/.test(part))) return null;
  return { core: match.slice(1, 4), pre, build: match[5] };
}

function compareId(a, b) {
  if (a === b) return 0;
  const left = /^\d+$/.test(a);
  const right = /^\d+$/.test(b);
  if (left !== right) return left ? -1 : 1;
  if (left && a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : 1;
}

function comparePre(a, b) {
  if (!a.length || !b.length) return b.length - a.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const diff = compareId(a[i], b[i]);
    if (diff) return diff;
  }
  return a.length - b.length;
}

export function versionDelta(before, after) {
  if (before === after) return null;
  const a = parseVersion(before);
  const b = parseVersion(after);
  if (!a || !b) return null;
  const levels = ['major', 'minor', 'patch', 'prerelease'];
  const diffs = a.core.map((value, i) => compareId(value, b.core[i]));
  diffs.push(comparePre(a.pre, b.pre));
  const index = diffs.findIndex(d => d !== 0);
  if (index < 0) {
    return { level: a.build === b.build ? 'format' : 'build', direction: 'equal' };
  }
  return { level: levels[index], direction: diffs[index] < 0 ? 'upgrade' : 'downgrade' };
}
