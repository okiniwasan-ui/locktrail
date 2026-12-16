import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compare, explore } from '../src/index.js';
import { html } from '../src/html.js';
import { demo } from '../src/input.js';

// Selected Zod and semver paths in SharedMoney PR 455. Deliberately
// abbreviated so the demo never suggests this is a whole-project audit.
const source = 'https://github.com/vaibhavarora14/sharedmoney-app/pull/455';
const repo = 'https://github.com/okiniwasan-ui/locktrail';
const out = process.argv[2] || 'dist';
mkdirSync(out, { recursive: true });

function expoExample(after) {
  const packages = {
    '': { name: 'Expo example', workspaces: ['mobile', 'web'],
      devDependencies: { 'patch-package': '^8.0.1', sharp: '^0.35.4' } },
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
    'node_modules/@expo/cli': after ? { version: '58.1.19', dependencies: { semver: '^7.7.4' } }
      : { version: '57.0.27', dependencies: { zod: '^3.25.76', semver: '^7.6.0' } },
    'node_modules/@expo/cli/node_modules/semver': { version: after ? '7.8.6' : '7.8.5' },
    'node_modules/patch-package': { version: '8.0.1', dev: true, dependencies: { semver: '^7.5.3' } },
    'node_modules/patch-package/node_modules/semver': { version: '7.8.5', dev: true },
    'node_modules/sharp': { version: '0.35.5', dev: true, dependencies: { semver: '^7.8.5' } },
    'node_modules/sharp/node_modules/semver': { version: '7.8.5', dev: true },
  };
  if (!after) packages['node_modules/@expo/cli/node_modules/zod'] = { version: '3.25.76' };
  return { lockfileVersion: 3, packages };
}

const css = `
.site-link { color: #e5f7e7; font-size: 14px; padding: 8px; text-decoration: none; }
.site-link:hover { text-decoration: underline; }
.footlinks a { color: #19633e; font-weight: 600; text-underline-offset: 3px; }
.footlinks a + a { margin-left: 16px; }
@media (max-width: 900px) { .bar .site-link { display: none; } }`;

function save(file, [before, after], title, description, story) {
  const content = html(compare(before, after), { sample: true, alternate: explore(after) });
  const page = content
    .replace(/<aside id="story"[\s\S]*?<\/aside>/, original => story || original)
    .replace('<!-- Hosted example link -->', '<a class="other" href="./expo.html">Expo example →</a>')
    .replace(/<title>.*?<\/title>/, `<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta name="referrer" content="no-referrer">`)
    .replace('</style>', css + '</style>')
    .replace('<button id="help"', `<a class="site-link" href="${repo}" target="_blank" rel="noopener">GitHub ↗</a><button id="help"`)
    .replace('<footer>', `<footer><span class="footlinks"><a href="${repo}" target="_blank" rel="noopener">GitHub ↗</a>
<a href="${repo}/issues/new" target="_blank" rel="noopener">Give feedback</a></span>`);
  writeFileSync(join(out, file), page);
}

save('index.html', demo(), 'Locktrail · Compare and explore npm lockfiles',
  'Trace npm packages back to the dependencies that need them. Review changes in package-lock.json locally in your browser.');

save('expo.html', [expoExample(false), expoExample(true)], 'Locktrail · Did the Expo upgrade remove Zod?',
  'Trace the Zod copy removed by an Expo upgrade and find the one that stayed.',
  `<aside id="story" hidden data-start="zod" aria-label="Expo example">
    <div class="wrap">
      <p><b>What stayed after the Expo update?</b> Trace Zod or check which copies of semver still use 7.8.5.
        Selected paths from <a href="${source}" target="_blank" rel="noopener">PR #455</a>.</p>
      <div class="examples">
        <button data-mode="compare" data-query="zod">Trace Zod</button>
        <button data-mode="compare" data-query="semver">Check semver</button>
        <a class="other" href="./">Main demo →</a>
      </div>
    </div>
  </aside>`);
