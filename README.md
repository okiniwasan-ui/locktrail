# Locktrail

**Which dependency pulled this package into my pull request?**

Locktrail compares two npm lockfiles and traces each changed installation back to the direct dependencies or workspaces that use it. Run it in your browser, terminal or GitHub Actions. It has no runtime dependencies and never installs the packages it reviews.

**[Download the offline viewer](https://github.com/okiniwasan-ui/locktrail/raw/refs/heads/main/locktrail.html)** · [Try the CLI](#try-the-cli) · [Use in a pull request](#github-actions) · [Contribute](CONTRIBUTING.md)

## An example

You updated an exporter and a previewer. The lockfile now includes `pixel-engine`, a package with an install hook. Which update brought it in?

![Two dependency routes from @folio/export 4.0.0 and @folio/preview 2.9.0 through image-core 3.1.0 to pixel-engine 1.0.2](docs/routes.svg)

Both updates depend on `image-core`. Reverting either one alone would still leave a route to `pixel-engine`. This example uses the synthetic [before](examples/before.json) and [after](examples/after.json) lockfiles included here.

## Review in a browser

1. Save [locktrail.html](locktrail.html) and open the downloaded file in a current browser. The example is already loaded.
2. Choose **Compare files**. Drop the old and new versions of `package-lock.json` into their respective boxes.
3. Select **flagged** to see changes worth a closer look. Click a package to follow its paths. Press `/` to search for a package or an ancestor.
4. Copy the complete Markdown review or download JSON. If the browser denies clipboard access, the Markdown downloads as a file.

All comparisons run on your device. Reports include package names, paths and versions. Review them before sharing details of a private project. Raw `resolved` and `integrity` values are excluded.

## Try the CLI

You need Node.js 20 or newer. Git is only needed for Git comparisons and cloning. No install step is required after cloning.

```sh
git clone https://github.com/okiniwasan-ui/locktrail.git
cd locktrail
node bin/locktrail.js --demo
node bin/locktrail.js examples/before.json examples/after.json -f html > review.html
```

For a global `locktrail` command, run `npm link` from this checkout. Then switch to the project you want to review.

```sh
# Compare the working package-lock.json with the last commit
locktrail

# Review changes since a branch point, including local edits
locktrail --base "$(git merge-base origin/main HEAD)" packages/app/package-lock.json

# Compare two files and write an offline report
locktrail before.json after.json --format html > report.html

# Keep a PR summary short, but check every change
locktrail --base origin/main -f markdown --limit 30 --fail-on script,source
```

| Option | Behavior |
| --- | --- |
| `-b, --base REF` | Use a locally available Git commit or branch. Default is `HEAD`. |
| `-f, --format` | Choose `text`, `markdown`, `json` or `html`. Default is `text`. |
| `--limit N` | Limit text or Markdown rows. Totals and policies consider every change. |
| `--fail-on RULES` | Return exit code 1 if any comma-separated rule matches. No rules by default. |
| `--demo` | Review the included example without a Git checkout. |

The exit code is **0** for success, **1** for a matching policy or **2** for an input or usage error. A policy match still produces the report.

### Rules

| Rule | Matches |
| --- | --- |
| `script` | An added package has `hasInstallScript: true`, or an existing installation gained that flag. |
| `source` | The same package at the same version changed its `resolved` or `integrity` field, including an added or missing field. |
| `major` | The leading number changed between two three-part versions, including downgrades. |
| `added` | A new installation was added after matching moves. |
| `any` | Any change Locktrail reports, including metadata and moves. |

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
          # fail-on: script,source
```

The action uses Bash, Git and Node.js from the runner. Outside a pull request, supply `base` explicitly. Both revisions must contain the same lockfile path in Git mode. For a new or renamed file, use two-file mode with the appropriate baseline.

## How it works

- Locktrail reads the `packages` map of [npm lockfiles](https://docs.npmjs.com/cli/configuring-npm/package-lock-json/) v2 and v3, including the root entry. The CLI and viewer accept files up to 32 MiB each.
- It resolves declared dependency names from each package folder up through ancestor `node_modules` directories. Local links point to their real folder inside the lockfile. Root and workspace development dependencies, optional dependencies and installed peers participate.
- It compares installed locations, so two nested copies can have separate changes. Unmatched copies with the same install name, target and version are paired as a move only if the match is unique on both sides.
- For each change, a reverse breadth-first search returns one shortest route per direct dependency or workspace. Text and Markdown show the current routes for added and updated packages and the previous routes for removals. HTML and JSON include both sides when available.
- Each side shows up to 12 routes of up to 64 steps, with omissions counted. An unreachable installation stays visible with a missing-route message.

### Scope and limits

Only non-link installations inside `node_modules` count as changes. The root and linked folders act as entry points. Workspace matching handles literal paths, one `*` per segment, `**` and leading `!` exclusions. Advanced glob syntax, Yarn, pnpm and npm lockfile v1 are outside this release.

Locktrail compares versions, alias targets, install paths, install-hook flags, dev-only and direct status, and same-version source metadata. It does not report every manifest range edit, ancestor-only route change or license change. Paths describe the installed graph recorded by npm. They do not prove which command caused a change or which optional packages run on a given platform.

## Use from JavaScript

```js
import { compare, fails, markdown } from './src/index.js';

const report = compare(beforeObject, afterObject);
console.log(markdown(report, 25));
if (fails(report, ['script', 'source'])) process.exitCode = 1;
```

The JSON report includes `schemaVersion`, `before`, `after`, `totals` and `changes`. See [the tests](test/diff.test.js) for examples.

## Development

Run `npm test` for the offline test suite and `npm run build` to regenerate the standalone viewer. See [CONTRIBUTING.md](CONTRIBUTING.md) for a walkthrough.

[MIT license](LICENSE)
