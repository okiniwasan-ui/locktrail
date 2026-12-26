#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { compare, explore, fails, markdown, text } from '../src/index.js';
import { clean, diagnostics } from '../src/format.js';
import { demo, fromGit, readInput } from '../src/input.js';
import { packageQuery } from '../src/query.js';
import { remainingReport } from '../src/remaining.js';

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const help = `Locktrail ${version} — explain npm lockfile changes

Quick start
  locktrail --demo --why color-math@1.8.0     Trace the older copy in the example
  locktrail --explore                         Read package-lock.json without Git

Usage
  locktrail [--base REF] [package-lock.json]  Compare a Git commit with the working file
  locktrail --staged [package-lock.json]      Review exactly what is staged against HEAD
  locktrail --base REF --at REF [FILE]        Compare two commits without checking them out
  locktrail BEFORE.json AFTER.json            Compare two local files
  locktrail --remaining BEFORE.json AFTER.json
                                             Trace copies of updated or removed versions that remain
  locktrail --explore [package-lock.json]     Trace every installed copy in one file
  locktrail --why NAME [package-lock.json]    Show what brings in NAME or NAME@VERSION
  locktrail --demo                            Use the included example

Use - for one lockfile from standard input with --why, --explore or a two-file comparison.
  git show HEAD:package-lock.json | locktrail --remaining - package-lock.json

Options
  -b, --base REF        Base commit or branch (default HEAD)
      --base-path FILE  Old lockfile path for a Git comparison after a move
      --allow-missing-base
                        Treat a new lockfile as all additions if absent at the base commit
      --staged          Read the Git index in place of the working file
      --at REF          Read a Git revision in place of the working file
  -f, --format FORMAT   text (default), markdown, json or html
      --limit N         Cap displayed text or Markdown rows
      --remaining       List matching paths in the newer lockfile (text or markdown, no policies)
      --package NAME    Focus --remaining on one actual package or NAME@VERSION.
                        Count previous versions, including unchanged ones and those now at zero.
      --fail-on RULES   Repeat or separate with commas. Any matching rule fails the review.
                        Rules: any, added, script, source, alias, major, downgrade
      --only-failures   Show only --fail-on matches before applying --limit (text or markdown)
      --explore         Inspect one snapshot from disk, --staged or --at REF
      --why NAME        Find one exact name or alias per run. HTML opens the full file filtered.
  -v, --version         Show the installed version
  -h, --help            Show this help

Exit status  0 success, 1 policy matched, 2 input or usage error
`;

// A request without an installation has neither a confirmed version nor
// an alias target. Match only the declared name, even for exact lookups.
function unresolvedLookup(report, limit) {
  const { name } = packageQuery(report.why);
  const examples = [];
  let count = 0;
  for (const request of report.project.unresolved) {
    if (request.name.toLowerCase() !== name) continue;
    count++;
    if (examples.length < Math.min(limit, 5)) {
      const parent = request.parent || 'Project';
      // Indent as code in Markdown, including when a path contains markup.
      examples.push('    ' + clean(`${parent} [${request.kind}] → ${request.name}`));
    }
  }
  if (!count) return '';
  const lines = [`Unresolved requests for this name · ${count}`,
    'These requests have no matching installation in the lockfile and cannot confirm a version.',
    '', ...examples];
  if (count > examples.length) {
    lines.push('', `+${count - examples.length} more. See project.unresolved in --format json for all unresolved requests.`);
  }
  return '\n' + lines.join('\n') + '\n';
}

async function run() {
  const { values, positionals: paths, tokens } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      demo: { type: 'boolean' },
      explore: { type: 'boolean' },
      why: { type: 'string' },
      base: { type: 'string', short: 'b' },
      'base-path': { type: 'string' },
      'allow-missing-base': { type: 'boolean' },
      staged: { type: 'boolean' },
      at: { type: 'string' },
      format: { type: 'string', short: 'f', default: 'text' },
      limit: { type: 'string' },
      'only-failures': { type: 'boolean' },
      remaining: { type: 'boolean' },
      package: { type: 'string', multiple: true },
      'fail-on': { type: 'string', multiple: true },
    },
    allowPositionals: true,
    tokens: true,
  });
  if (values.help) return process.stdout.write(help);
  if (values.version) return console.log(version);
  // parseArgs keeps the last value. A wrapper and a caller can otherwise
  // select different snapshots and silently compare a commit to itself.
  for (const token of tokens) {
    if (token.kind !== 'option' || !['base', 'base-path', 'at', 'why'].includes(token.name)) continue;
    if (token.value !== values[token.name]) {
      const hint = token.name === 'why' ? 'Run separate commands for different packages or versions.'
        : 'Check for an extra option in your script or CI command.';
      throw new Error(`Conflicting values for --${token.name}. ${hint}`);
    }
  }
  if (values.why !== undefined) {
    values.why = values.why.trim();
    if (!values.why) throw new Error('--why needs a package name or name@version.');
    values.explore = true;
  }
  const basePath = values['base-path'];
  const allowMissingBase = values['allow-missing-base'];
  if (values.package) {
    const spec = values.package[0].trim();
    if (!values.remaining || values.package.length !== 1 ||
        !/^(?:@[\w.-]+\/)?[\w.-]+(?:@[\w.+-]+)?$/.test(spec)) {
      throw new Error('Use --package once with --remaining and an actual package name or name@version.');
    }
    values.package = spec;
  }
  if (values.remaining && (values.explore || allowMissingBase || values['fail-on'] || values['only-failures'] ||
      !['text', 'markdown'].includes(values.format))) {
    throw new Error('--remaining requires a text or markdown comparison without --fail-on, --only-failures or --allow-missing-base.');
  }
  if (allowMissingBase && (basePath !== undefined || values.demo || values.explore || paths.length > 1)) {
    throw new Error('--allow-missing-base requires a Git comparison without --base-path.');
  }
  if (basePath !== undefined && (!basePath || values.demo || values.explore || paths.length > 1)) {
    throw new Error('--base-path needs an old file path and a Git comparison with at most one target file.');
  }
  if (values.explore && (paths.length > 1 || values.base !== undefined || values['fail-on'] !== undefined)) {
    throw new Error('--explore and --why take one file or --demo. --base and --fail-on require a comparison.');
  }
  if (values.staged && values.at !== undefined) {
    throw new Error('Choose either --staged or --at REF.');
  }
  const gitSource = values.staged || values.at !== undefined;
  const gitOptions = gitSource || values.base !== undefined;
  if (paths.length > 2 || (paths.length === 2 && gitOptions) ||
      (values.demo && (paths.length || gitOptions))) {
    throw new Error('Choose Git mode, two files, or --demo. See --help.');
  }
  const format = values.format;
  if (!['text', 'markdown', 'json', 'html'].includes(format)) {
    throw new Error('Expected --format text, markdown, json or html.');
  }
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  if (values.limit !== undefined && (!['text', 'markdown'].includes(format) ||
      !Number.isSafeInteger(limit) || limit < 1)) {
    throw new Error('--limit requires a positive integer and text or markdown output.');
  }
  const rules = new Set((values['fail-on'] ?? []).flatMap(list => list.split(',').map(s => s.trim())));
  const onlyFailures = values['only-failures'];
  if (onlyFailures && (!rules.size || !['text', 'markdown'].includes(format))) {
    throw new Error('--only-failures requires --fail-on and text or markdown output.');
  }
  if (paths.includes('-')) {
    if (paths[0] === '-' && paths[1] === '-') throw new Error('Use standard input only once. Supply the other filename.');
    if (gitOptions || (!values.explore && paths.length === 1)) {
      throw new Error('Use standard input with --explore, --why or two local inputs. For a file named -, use ./-.');
    }
  }
  const locks = values.demo ? demo()
    : values.explore && !gitSource ? [await readInput(paths[0] ?? 'package-lock.json', 'Lockfile')]
    : paths.length === 2 ? [await readInput(paths[0], 'Before file'), await readInput(paths[1], 'After file')]
    : fromGit(values.base ?? 'HEAD', paths[0] ?? 'package-lock.json', { ...values, basePath, allowMissingBase });
  const missingBase = allowMissingBase && locks[0] === undefined;
  if (missingBase) {
    locks[0] = { lockfileVersion: 3, packages: { '': { name: 'No base lockfile' } } };
  }
  if (values.remaining) {
    return process.stdout.write(remainingReport(locks[0], locks[1], limit, format === 'markdown', values));
  }
  const report = values.explore
    ? explore(locks.at(-1), { why: format === 'html' ? undefined : values.why })
    : compare(...locks);
  // Check every rule, even after a hit, so a later typo is still an error.
  const matched = [...rules].filter(rule => fails(report, [rule]));
  let output;
  if (format === 'json') output = JSON.stringify(report, null, 2) + '\n';
  else if (format === 'html') {
    const { html } = await import('../src/html.js');
    output = html(report, {
      sample: Boolean(values.demo),
      focus: values.why,
      alternate: values.demo ? (values.explore ? compare(...locks) : explore(locks[1])) : null,
    });
  } else {
    const render = format === 'markdown' ? markdown : text;
    // Each installation appears once even if it matches several rules.
    const display = onlyFailures ? {
      ...report,
      changes: matched.length ? report.changes.filter(change =>
        fails({ mode: 'compare', changes: [change] }, matched)) : [],
      requestChanges: undefined,
    } : report;
    if (onlyFailures) {
      const count = report.changes.length;
      const total = count + ' installation change' + (count === 1 ? '' : 's');
      output = matched.length
        ? `Policy matches · ${display.changes.length} of ${total}. Totals cover the full comparison.\n\n` + render(display, limit)
        : ['Locktrail · No policy matches · ' + [...rules].join(', '),
          `Checked ${total}.`, ...diagnostics(report)].join('\n') + '\n';
    } else {
      output = render(report, limit);
    }
    if (report.why) output += unresolvedLookup(report, limit);
    if (missingBase) {
      output += '\nNo lockfile at this path in the base commit. All installations count as additions. If the file moved, use --base-path instead.\n';
    }
    if (matched.length) {
      output += '\nPolicy failed · ' + matched.join(', ') + '\n';
      if (limit < display.changes.length) {
        const visible = { ...display, changes: display.changes.slice(0, limit) };
        const hidden = matched.filter(rule => !fails(visible, [rule]));
        if (hidden.length) {
          output += '\nMatches only beyond the row limit · ' + hidden.join(', ') + '\n';
          if (!onlyFailures) output += 'In the CLI, add --only-failures to filter before the row limit.\n';
        }
      }
    }
  }
  process.stdout.write(output);
  if (matched.length) process.exitCode = 1;
}

process.stdout.on('error', error => {
  if (error.code !== 'EPIPE') throw error;
});
run().catch(error => {
  console.error('locktrail: ' + clean(error.message));
  process.exitCode = 2;
});
