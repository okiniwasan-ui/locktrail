import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function read(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
}

// A tiny, deliberately constrained build for the four local modules. Their
// imports stay on one line and their top-level names must be distinct.
function bundle() {
  const source = ['./graph.js', './diff.js', './format.js', '../web/app.js']
    .map(read)
    .map(code => code.replace(/^import .*?;$/gm, '').replace(/^export /gm, ''))
    .join('\n');
  if (/<\/script/i.test(source)) throw new Error('Unexpected script end tag in viewer source.');
  return `(() => {\n'use strict';\n${source}\n})();`;
}

export function html(report, { sample = false } = {}) {
  const script = bundle();
  const assets = {
    STYLE: read('../web/style.css'),
    CODE: script,
    HASH: createHash('sha256').update(script).digest('base64'),
    // Keep untrusted data inert. In particular, no raw "<" can end this tag.
    DATA: JSON.stringify({ report, sample }).replace(/</g, '\\u003c'),
  };
  return read('../web/template.html').replace(/\{\{(STYLE|CODE|DATA|HASH)\}\}/g, (_, key) => assets[key]);
}
