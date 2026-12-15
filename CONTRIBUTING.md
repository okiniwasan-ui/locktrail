# Contributing to Locktrail

The most useful bug report is a pair of small lockfiles that shows a wrong route. Remove registry credentials, internal hostnames and private package names. You can replace every name with a fictional one as long as the dependency links still match.

## Local checks

Use Node.js 20 or newer and Git. There are no dependencies to install.

```sh
npm test
npm run build
node bin/locktrail.js --demo --format markdown
```

Open `locktrail.html`, search for `image-core` and verify that three rows remain. The `pixel-engine` entry should show two incoming routes. Then compare the bundled files in reverse order and confirm that the same package appears under **Removed**.

## Where to make a change

| Area | Source |
| --- | --- |
| Package resolution and path search | `src/graph.js` |
| Pairing, change detection and policies | `src/diff.js` |
| Terminal and Markdown reports | `src/format.js` |
| Git, files and command-line parsing | `src/input.js`, `bin/locktrail.js` |
| Standalone viewer | `web/`, `src/html.js` |
| GitHub Action | `action.yml`, `scripts/summary.sh` |

Add a failing test before fixing a regression. For example, start with `lock()` in `test/diff.test.js`, add only the parents and target involved, then assert the exact route. Use temporary local repositories for Git tests.

Edit the viewer sources, then run `npm run build` and include the generated `locktrail.html` in your change. The small bundler combines local modules. Keep their imports on one line, avoid top-level name collisions and keep file processing offline.

## Useful first contributions

- A minimal, anonymized fixture from an npm version or workspace layout missing from the tests.
- A keyboard navigation or screen-reader improvement for the viewer.
- A short example of reviewing a real lockfile change, with permission to share the data.

For large format changes, start a discussion in an issue with a tiny input and the desired output. Mention the checks you ran in your pull request.
