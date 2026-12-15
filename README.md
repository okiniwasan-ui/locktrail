# Locktrail

**[Try Locktrail in your browser](https://locktrail.dexa-8215.chatgpt.site/) · [Explore a real update](https://locktrail.dexa-8215.chatgpt.site/expo) · [Download the offline viewer](https://github.com/okiniwasan-ui/locktrail/raw/refs/heads/main/locktrail.html)**

Locktrail shows **why an npm package is installed** and **what changed in a large lockfile diff**. Open one `package-lock.json` to trace a package back to its parents. Compare two to spot changes such as downgrades or new install scripts. The browser viewer processes files on your device, with no account or installation required.

[Try the CLI](#try-the-cli) · [Use in a pull request](#github-actions) · [Give feedback](https://github.com/okiniwasan-ui/locktrail/issues/new?template=viewer-feedback.md) · [Contribute](CONTRIBUTING.md)

## What changed in a Zod update?

A [Dependabot PR](https://github.com/vaibhavarora14/sharedmoney-app/pull/455) proposed bumping Zod from 3.25.76 to 4.6.7. The top-level copy was already at 4.6.7. Expo went from 57 to 58, and its CLI dropped a nested copy of Zod.

In the [interactive example](https://locktrail.dexa-8215.chatgpt.site/expo), select the removed `zod` row to trace its old path. Then select **Explore** to see the copy that stayed. The demo includes only the relevant paths from that PR.

## Why is this package here?

You updated an exporter and a previewer. The lockfile now includes `pixel-engine`, a package with an install hook. Which update brought it in?

![Two dependency routes from @folio/export 4.0.0 and @folio/preview 2.9.0 through image-core 3.1.0 to pixel-engine 1.0.2](docs/routes.svg)

Both updates depend on `image-core`. Reverting either one alone would still leave a route to `pixel-engine`. This example uses the synthetic [before](examples/before.json) and [after](examples/after.json) lockfiles included here.

## Review in a browser

Download [locktrail.html](https://github.com/okiniwasan-ui/locktrail/raw/refs/heads/main/locktrail.html) and open it in a current browser. The demo works offline. Select **Flagged** and choose `test-pilot` to see a downgrade. Then switch to **Explore → Multi-version** to see why the demo project has two versions of `color-math`.

To review your own project, find `package-lock.json` beside `package.json`. Choose **Open files** or drop files onto the page.

| What you want to know | Where to look |
| --- | --- |
| Why is a package here? | **Explore one file** and select a package. The diagram starts with a direct dependency or workspace. |
| Do we use more than one version? | **Multi-version** shows all installations of packages with at least two distinct known versions. Expand the version list to jump between copies. |
| What did this update change? | **Compare two files** with the older file under **Before**. Use the swap button to reverse them. |
| Did the package stay at the same version but change who uses it? | Under **Filters**, set **Review** to **Changed usage**. Check the before and after requesters. |
| What should I double-check? | **Flagged** shows major changes, downgrades, new install scripts and same-version source changes. |

Press `/` to search for a package, version, installation path or ancestor. Use the arrow keys in the list and select a row to inspect its paths. When comparing local files, **Explore** opens the newer file and **Compare** returns to the comparison.

**Export** copies or saves Markdown for all filtered results across pages. Interactive HTML and JSON include the full report. If clipboard access is unavailable, Locktrail offers the data as a file instead. All processing stays on your device. Reports include package names, paths and versions. Check them before sharing details of a private project. Raw `resolved` and `integrity` values are excluded.

## Try the CLI

![Locktrail demo output showing a shared dependency with a new install script, a major upgrade and a downgrade](docs/cli.png)

You need Node.js 20 or newer. Git is only needed for Git comparisons and cloning. No install step is required after cloning.

```sh
git clone https://github.com/okiniwasan-ui/locktrail.git
cd locktrail
node bin/locktrail.js --demo
node bin/locktrail.js --explore examples/after.json
node bin/locktrail.js examples/before.json examples/after.json -f html > review.html
```

For a global `locktrail` command, run `npm link` from this checkout. Then switch to the project you want to review.

```sh
# Explore the current package-lock.json without Git
locktrail --explore

# Compare the working package-lock.json with the last commit
locktrail

# Review changes since a branch point, including local edits
locktrail --base "$(git merge-base origin/main HEAD)" packages/app/package-lock.json

# Compare two files and write an offline report
locktrail before.json after.json --format html > report.html

# Keep a PR summary short, but check every change
locktrail --base origin/main -f markdown --limit 30 --fail-on script,source,downgrade
```

| Option | Behavior |
| --- | --- |
| `--explore [FILE]` | List installed packages and paths in a single file. Defaults to `package-lock.json`. Works with `--demo`. |
| `-b, --base REF` | Use a locally available Git commit or branch. Default is `HEAD`. |
| `-f, --format` | Choose `text`, `markdown`, `json` or `html`. Default is `text`. |
| `--limit N` | Limit text or Markdown rows. Totals and policies consider every change. |
| `--fail-on RULES` | Return exit code 1 if any comma-separated rule matches. No rules by default. |
| `--demo` | Review the included example without a Git checkout. |

The exit code is **0** for success, **1** for a matching policy or **2** for an input or usage error. A policy match still produces the report. The `--base` and `--fail-on` options only apply to comparisons.

### Rules

| Rule | Matches |
| --- | --- |
| `script` | An added package has `hasInstallScript: true`, or an existing installation gained that flag. |
| `source` | The same package at the same version changed its `resolved` or `integrity` field, including an added or missing field. |
| `major` | The major version of the same package changed in either direction. |
| `downgrade` | The same package moved to a lower version, including a switch from a stable release to a prerelease of that version. |
| `added` | A new installation was added after matching moves. |
| `any` | Any change Locktrail reports, including metadata and moves. |

Version ordering follows [Semantic Versioning](https://semver.org/) and accepts a leading lowercase `v`. For example, `1.0.0-beta.10` comes after `1.0.0-beta.2`. Formatting and build metadata changes do not affect ordering. Locktrail leaves the direction unspecified for an unknown version or a different alias target. A major downgrade matches two rules and counts as one flagged change.

A flag is a reason to review a change. For example, switching registries can change a URL without changing the package contents. Locktrail reads metadata only. It cannot tell you what an install script does.

## GitHub Actions

Save this example under `.github/workflows/review-lock.yml` in a project with a committed npm lockfile. It compares the pull request's merged working tree against the base SHA and writes Markdown to the job summary. For a reproducible workflow, replace `@main` with a reviewed full commit SHA.

```yaml
name: Review dependencies
on:
  pull_request:
    paths: ['package-lock.json']
permissions:
  contents: read
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          package-manager-cache: false
      - uses: okiniwasan-ui/locktrail@main
        with:
          path: package-lock.json
          limit: 50
          # Optional after reviewing the first few reports
          # fail-on: script,source,downgrade
```

The action uses Bash, Git and Node.js from the runner. Outside a pull request, supply `base` explicitly. Both revisions must contain the same lockfile path in Git mode. For a new or renamed file, use two-file mode with the appropriate baseline.

## How it works

- Locktrail reads the `packages` map of [npm lockfiles](https://docs.npmjs.com/cli/configuring-npm/package-lock-json/) v2 and v3, including the root entry. The CLI and viewer accept files up to 32 MiB each.
- It resolves declared dependency names from each package folder up through ancestor `node_modules` directories. Local links point to their real folder inside the lockfile. Root and workspace development dependencies, optional dependencies and installed peers participate.
- It compares installed locations, so two nested copies can have separate changes. Unmatched copies with the same install name, target and version are paired as a move only if the match is unique on both sides.
- For each reported installation, a reverse breadth-first search returns one shortest route per direct dependency or workspace. Text and Markdown show the current routes for added and updated packages and the previous routes for removals. HTML and JSON include both sides when available.
- Each side shows up to 12 routes of up to 64 steps, with omissions counted. Changes in immediate requesters are checked across all edges, including ones beyond those limits.
- Direct installations appear in the root project's declarations. Indirect installations have a path from a direct dependency or workspace. **Untraced** means neither was found. Missing runtime and development requests produce warnings. Missing optional and peer requests are skipped.

### Scope and limits

Only non-link installations inside `node_modules` count as changes. The root and linked folders act as entry points. Workspace matching handles literal paths, one `*` per segment, `**` and leading `!` exclusions. Advanced glob syntax, Yarn, pnpm and npm lockfile v1 are outside this release.

Locktrail compares versions, alias targets, install paths, install-hook flags, development and optional status, immediate requesters, dependency types and same-version source metadata. It does not report every manifest range edit, ancestor-only route change or license change. Paths describe the installed graph recorded by npm. They do not prove which command caused a change or which optional packages run on a given platform.

## Use from JavaScript

```js
import { compare, explore, fails, markdown } from './src/index.js';

const inventory = explore(afterObject);
console.log(inventory.totals);
const report = compare(beforeObject, afterObject);
console.log(markdown(report, 25));
if (fails(report, ['script', 'source'])) process.exitCode = 1;
```

Both JSON formats include `schemaVersion`, `mode` and `totals`. A [comparison](test/precision.test.js) adds `before`, `after` and `changes`. An [inventory](test/explorer.test.js) adds `project` and `packages`. The `multiple` count measures installations, so one package installed at two different versions contributes two.

## Development

Run `npm test` for the offline test suite and `npm run build` to regenerate the standalone viewer. Run `node scripts/build-demo.js` for the two hosted examples in `dist/`. See [CONTRIBUTING.md](CONTRIBUTING.md) for a walkthrough.

[MIT license](LICENSE)
