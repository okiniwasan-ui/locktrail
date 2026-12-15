import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compare, explore } from '../src/index.js';
import { html } from '../src/html.js';
import { demo } from '../src/input.js';

// The two paths relevant to Zod in SharedMoney PR 455. Deliberately
// abbreviated so the demo never suggests this is a whole-project audit.
const source = 'https://github.com/vaibhavarora14/sharedmoney-app/pull/455';
const repo = 'https://github.com/okiniwasan-ui/locktrail';
const out = process.argv[2] || 'dist';
mkdirSync(out, { recursive: true });

function expoExample(after) {
  const packages = {
    '': { name: 'Expo example', workspaces: ['mobile', 'web'] },
    'node_modules/mobile': { link: true, resolved: 'mobile' },
    'node_modules/web': { link: true, resolved: 'web' },
    mobile: { version: '2.31.5', dependencies: { expo: after ? '^58.0.23' : '~57.0.26' } },
    web: { version: '0.0.0', devDependencies: { 'eslint-plugin-react-hooks': '^7.0.1' } },
    'node_modules/eslint-plugin-react-hooks': {
      version: '7.1.1', dev: true, dependencies: { zod: '^3.25.0 || ^4.0.0' },
    },
    'node_modules/zod': { version: '4.6.7', dev: true },
    'node_modules/expo': {
      version: after ? '58.0.23' : '57.0.26', dependencies: { '@expo/cli': after ? '^58.1.19' : '^57.0.27' },
    },
    'node_modules/@expo/cli': after ? { version: '58.1.19' }
      : { version: '57.0.27', dependencies: { zod: '^3.25.76' } },
  };
  if (!after) packages['node_modules/@expo/cli/node_modules/zod'] = { version: '3.25.76' };
  return { lockfileVersion: 3, packages };
}

const css = `
.site-link { color: #e5f7e7; font-size: 14px; padding: 8px; text-decoration: none; }
.site-link:hover { text-decoration: underline; }
.story { background: #e9f4e7; border-bottom: 1px solid #d5e5d1; }
.story .wrap { display: flex; align-items: center; justify-content: space-between; padding-block: 13px; }
.story p { font-size: 14px; color: #294835; }
.story a, .footlinks a { color: #19633e; font-weight: 600; text-underline-offset: 3px; }
.story .other { flex-shrink: 0; margin-left: 20px; font-size: 14px; }
.footlinks a + a { margin-left: 16px; }
body:has(#sample[hidden]) .story { display: none; }
@media (max-width: 900px) {
  .bar .site-link { display: none; }
  .story .wrap { display: block; padding-block: 10px; }
  .story .other { margin: 5px 0 0; display: inline-block; font-size: 13px; }
  .story p { font-size: 13px; }
}`;

function save(file, [before, after], title, description, story, link) {
  const content = html(compare(before, after), { sample: true, alternate: explore(after) });
  const page = content
    .replace(/<title>.*?<\/title>/, `<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta name="referrer" content="no-referrer">`)
    .replace('</style>', css + '</style>')
    .replace('<button id="help"', `<a class="site-link" href="${repo}" target="_blank" rel="noopener">GitHub ↗</a><button id="help"`)
    .replace('</header>', `</header>
<aside class="story"><div class="wrap"><p>${story}</p>${link}</div></aside>`)
    .replace('<footer>', `<footer><span class="footlinks"><a href="${repo}" target="_blank" rel="noopener">GitHub ↗</a>
<a href="${repo}/issues/new" target="_blank" rel="noopener">Give feedback</a></span>`);
  writeFileSync(join(out, file), page);
}

save('index.html', demo(), 'Locktrail · Compare and explore npm lockfiles',
  'Find out why an npm package is installed. Trace dependency paths and review changes in package-lock.json locally in your browser.',
  '<b>Why is this package installed?</b> Select a sample row or open your own npm lockfiles. Files stay in your browser.',
  '<a class="other" href="./expo.html">Try the Expo example →</a>');

save('expo.html', [expoExample(false), expoExample(true)], 'Locktrail · What changed in a Zod update?',
  'Explore an abbreviated example of an Expo upgrade that removed a nested copy of Zod.',
  `<b>A Zod update?</b> Expo moved from 57 to 58. Select the removed Zod copy, then Explore to find the one that stayed. <a href="${source}" target="_blank" rel="noopener">Adapted from PR #455</a> · Selected paths only.`,
  '<a class="other" href="./">Back to main demo →</a>');
