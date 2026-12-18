# Contributing to Locktrail

The most useful bug report is a pair of small lockfiles that shows a wrong route. Remove registry credentials, internal hostnames and private package names. You can replace every name with a fictional one as long as the dependency links still match.

## Local checks

Use Node.js 20 or newer and Git. There are no dependencies to install.

```sh
npm test
npm run build
node bin/locktrail.js --demo --format markdown
node bin/locktrail.js --demo --explore --format json
node bin/locktrail.js --demo --why color-math@1.8.0
```

Open `locktrail.html`, search for `image-core` and verify that three rows remain. The `pixel-engine` entry should show two incoming routes. Then compare the bundled files in reverse order and confirm that the same package appears under **Removed**.

Search for `@folio/export@3.4.1` and check that the older route opens. After switching modes and returning, the search and selected row should remain.

Search the comparison for `tiny-router`. Verify that one request changed from `^1.1.0` to `1.1.0`, with zero matching installation changes. Copy Markdown and check that the pin appears without unrelated package rows. Clear the search before continuing.

Switch to **Explore** and select **Multi-version**. Check that you can navigate between both `color-math` versions at a phone width. Save the interactive HTML, open it offline and verify it contains the full inventory. The Markdown export should reflect your active filters.

Build both example pages with `node scripts/build-demo.js dist`. In `dist/expo.html`, select **Check semver**. Verify that 7.8.5 goes from three copies to two. Trace those two copies and confirm that the results show `patch-package` and `sharp`. Return to **Compare** and check that the original row and filter are restored. Also check **Trace Zod**, where the old version disappeared and a different version remains.

## Where to make a change

| Area | Source |
| --- | --- |
| Package resolution and path search | `src/graph.js` |
| Pairing, change detection and policies | `src/diff.js` |
| Version ordering | `src/version.js` |
| Terminal and Markdown reports | `src/format.js` |
| Git, files and command-line parsing | `src/input.js`, `bin/locktrail.js` |
| Package selectors, filters and path explanations | `src/query.js`, `web/view.js` |
| Viewer layout, controls and package details | `web/template.html`, `web/style.css`, `web/app.js`, `web/detail.js` |
| Local files, exports and standalone build | `web/files.js`, `web/dom.js`, `src/html.js` |
| GitHub Action | `action.yml`, `scripts/summary.sh` |

Add a failing test before fixing a regression. For example, start with `lock()` in `test/diff.test.js`, add only the parents and target involved, then assert the exact route. Use temporary local repositories for Git tests.

Edit the viewer sources, then run `npm run build` and include the generated `locktrail.html` in your change. The small bundler combines local modules. Keep their imports on one line, avoid top-level name collisions and keep file processing offline.

## Useful first contributions

- A minimal, anonymized fixture from an npm version or workspace layout missing from the tests.
- A keyboard navigation or screen-reader improvement for the viewer.
- A short example of reviewing a real lockfile change, with permission to share the data.

For large format changes, start a discussion in an issue with a tiny input and the desired output. Mention the checks you ran in your pull request.

## Verify the 0.4.0 candidate

From a clean Git checkout on Linux with Bash, Node.js 20+, npm, tar and sha256sum, run the following commands. Use a fresh output directory each time.

```sh
bash scripts/prepare-candidate.sh
bash dist/locktrail-0.4.0/verify-download.sh
```

The first command exports the committed tree into a temporary directory, checks that both manifests already declare 0.4.0, runs the tests and builds the downloads. A stale lockfile version or standalone viewer stops the build. It leaves the checkout, tags and live demo unchanged. The second checks the extracted files, installs the CLI tarball offline and tests the source and installed CLIs in separate synthetic Git repositories. Run it as `bash verify-download.sh` if you have already unpacked the candidate ZIP.

The candidate workflow repeats the checks on a fresh runner and compares the bundled source with GitHub’s public archive for the exact commit. It runs the Action from that archive in a separate consumer repository. One step deliberately tests a policy rejection. The job requires that rejection and successful control runs. This workflow has read-only repository permissions and cannot publish a release.
