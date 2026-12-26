# Locktrail

**[Try Locktrail in your browser](https://locktrail.dexa-8215.chatgpt.site/) · [Explore a real update](https://locktrail.dexa-8215.chatgpt.site/expo) · [Download the offline viewer](https://github.com/okiniwasan-ui/locktrail/releases/download/v0.4.0/locktrail.html)**

**Did your update replace every copy of the old version?** Open a `package-lock.json` in Locktrail to see which dependencies still bring in an older version. Compare two lockfiles to see how many copies disappeared and spot downgrades or new install scripts. The browser viewer processes files on your device, with no account or installation required.

[What’s new in 0.4.0](https://github.com/okiniwasan-ui/locktrail/releases/tag/v0.4.0) · [Try the CLI](#try-the-cli) · [Use in a pull request](#github-actions) · [Give feedback](https://github.com/okiniwasan-ui/locktrail/issues/new?template=viewer-feedback.md) · [Contribute](CONTRIBUTING.md)

## What changed in a Zod update?

A [Dependabot PR](https://github.com/vaibhavarora14/sharedmoney-app/pull/455) proposed bumping Zod from 3.25.76 to 4.6.7. The top-level copy was already at 4.6.7. Expo went from 57 to 58, and its CLI dropped a nested copy of Zod.

In the [interactive example](https://locktrail.dexa-8215.chatgpt.site/expo), select the removed `zod` row to trace its old path. Choose **Trace remaining copy** to see how the web workspace still uses 4.6.7 through `eslint-plugin-react-hooks`. The demo includes only the relevant paths from that PR.

The same PR updated five copies of `semver` from 7.8.5 to 7.8.6. Eight copies of 7.8.5 were still present in the full proposed lockfile. Choose **Check semver** in the example to walk through three of those paths. The Expo CLI copy changed, while `patch-package` and `sharp` kept 7.8.5. Choose **Trace 2 copies of 7.8.5** to see both.

## Why is this package here?

You updated an exporter and a previewer. The lockfile now includes `pixel-engine`, a package with an install hook. Which update brought it in?

![Two dependency routes from @folio/export 4.0.0 and @folio/preview 2.9.0 through image-core 3.1.0 to pixel-engine 1.0.2](docs/routes.svg)

Both updates depend on `image-core`. Reverting either one alone would still leave a route to `pixel-engine`. This example uses the synthetic [before](examples/before.json) and [after](examples/after.json) lockfiles included here.

## Review in a browser

Download [locktrail.html](https://github.com/okiniwasan-ui/locktrail/releases/download/v0.4.0/locktrail.html) and open it in a current browser. The demo works offline. Select **Find a downgrade** to check the `test-pilot` rollback. Choose **Trace two versions** to see both copies of `color-math` and the different paths that brought them in.

To review your own project, find `package-lock.json` beside `package.json`. Choose **Open files** or drop files onto the page. One file opens the explorer. Two open a comparison.

For uncommitted changes, save the last committed lockfile from the repository root. Use a new filename so you don’t overwrite an existing file.

```sh
git show HEAD:package-lock.json > before.json
```

Choose `before.json` under **Before** and your working `package-lock.json` under **After**. If the update is already committed, use `HEAD^` in place of `HEAD` to read the previous revision.

| What you want to know | Where to look |
| --- | --- |
| Why is a package here? | **Explore one file** and select a package. The diagram starts with a direct dependency or workspace. |
| Do we use more than one version? | **Multi-version** shows all installations of packages with at least two distinct known versions. Expand the version list to jump between copies. |
| What did this update change? | **Compare two files** with the older file under **Before**. Use the swap button to reverse them. |
| Did someone pin a dependency without changing the installed copy? | Search for `tiny-router` in the demo. The project switched from `^1.1.0` to exactly `1.1.0`. The locked version stayed at 1.1.0. |
| Did the update replace every copy of the old version? | In **Compare**, choose **Filters → Review → Previous version remains**. Select a change to check the count across the whole lockfile. Trace that version to see which packages still use it. |
| Is a removed package really gone? | Open its row to check how many copies remain in the newer lockfile. **Filters → Review → Removed but still installed** shows only partial removals. |
| Did the package stay at the same version but change who uses it? | Under **Filters**, set **Review** to **Changed usage**. Check the before and after requesters. |
| What should I double-check? | **Flagged** shows major changes, downgrades, new install scripts, changed alias targets and same-version source changes. |

Press `/` to search by package, version, installation path or ancestor. Exact package names appear first. Use **Exact name** to exclude path matches, or **Actual package** to find the underlying package across aliases. Type `@folio/export@3.4.1` to open the old version in the sample. The arrow keys move through the list.

**Try a version that disappeared.** In the [main demo](https://locktrail.dexa-8215.chatgpt.site/), choose **Explore** and search for `color-math@2.0.0`. The example lockfile records 2.3.1 and 1.8.0. Choose **Show all copies by name** and select 1.8.0 to see why `test-pilot` still uses it. If a filter hides the exact version, **Show exact matches** clears the other filters and keeps your version. These shortcuts are in the live demo and the viewer on `main`.

When comparing local files, **Explore** opens the newer file. **Compare** returns to your selection, search and filters. A saved standalone comparison contains only the changes. Open the newer lockfile to explore its complete inventory.

**Changed requests** appear above the installation list. Locktrail compares the effective request in the root project or a linked workspace when the dependency type, package, install path and known version stay the same. It compares the request text after trimming surrounding whitespace. Two different expressions can allow the same versions. Changes in third-party packages’ own ranges are outside this check.

Search by package, workspace path or displayed range. Installation filters such as **Flagged** hide request edits. Filtered Markdown includes only matching results. To protect private sources, Locktrail displays short numeric version expressions and hides other values, including URLs, file references and tags.

The previous-version filter counts **changes**, so one version can appear on several rows. For example, if five copies changed and eight stayed, each of those five rows shows the same lockfile-wide count of 13 → 8. The count uses the actual package behind an alias and matches the exact version string. Copies without a recorded version are listed separately. This check does not add a review flag or change CI exit codes.

### Can a development dependency ship to users?

Yes. **Dev in lockfile** means npm set `dev: true` for that copy. A build can still include its code in a bundled app or VS Code extension. The absence of the flag also tells you nothing conclusive about the final bundle.

For example, a linter and a VS Code language client can each depend on a different copy of the same package. Both copies may have the dev flag even if only the language client’s copy ships. Select a copy, expand **How to check this copy**, then **Copy install path**. Match files from that folder against the release build’s bundle report. For a VS Code extension, verify the output included in the `.vsix`.

**Filters → Lockfile flags** uses the selected package’s npm metadata. **Dev flag** matches `dev: true`. **Optional** also includes `devOptional`, which npm uses for a package on both a development path and an optional path from a non-dev dependency. In a comparison, filters use the newer entry or the older one for removals.

### Export a report

**Export** copies or saves Markdown for all filtered results across pages. Interactive HTML and JSON include the full report. If clipboard access is unavailable, Locktrail offers the data as a file instead. All processing stays on your device. Reports include package names, paths and versions. Check them before sharing details of a private project. Raw `resolved` and `integrity` values are excluded.

## Try the CLI

![Locktrail demo output showing a shared dependency with a new install script, a major upgrade and a downgrade](docs/cli.png)

**Which dependency still uses the older copy of `color-math`?** With Node.js 20 or newer and npm, try this in an empty folder. It downloads the CLI from the v0.4.0 GitHub release into npm’s cache and runs the built-in example without a global install.

```sh
npx --yes --ignore-scripts https://github.com/okiniwasan-ui/locktrail/releases/download/v0.4.0/locktrail-0.4.0.tgz --demo --why color-math@1.8.0
```

Look for `test-pilot [dev] → color-math`. In this sample, the top-level copy moved to 2.3.1 while the copy under `test-pilot` stayed at 1.8.0. The dev label describes the lockfile. Check your build output to see what ships.

**Try your project.** From the folder containing your npm lockfile, run the same command with `--why` and a package name in place of `--demo --why color-math@1.8.0`. For example, use `--why zod` to list every matching copy or `--why zod@3.25.76` to check that exact version. Use `--explore` to list everything. These lookups read your local file without Git or an installed dependency tree.

**If the file won't open**, choose the project's `package-lock.json` beside `package.json`. The manifest lists what you requested. The lockfile records the resolved copies. Locktrail needs npm lockfile v2 or v3 with a root project. Skip the hidden `node_modules/.package-lock.json`, which can lack that root.

On [main](https://github.com/okiniwasan-ui/locktrail/tree/main), the CLI identifies the input when a file has the wrong format. If it reports a merge conflict, check the indicated line in that snapshot. For a staged file, inspect `git diff --cached -- package-lock.json` from the project folder. Editing the working file leaves the staged copy unchanged until you stage it again.

**Branch and tag with the same name?** If both are called `review`, use `--base refs/heads/review` for the branch or `--base refs/tags/review` for the tag. The same applies to `--at`. On main, Locktrail stops with exit code 2 when Git warns that the name is ambiguous. With v0.4.0, use the full ref or commit SHA up front to avoid comparing the wrong snapshots.

**Install for offline use.** Download [locktrail-0.4.0.tgz](https://github.com/okiniwasan-ui/locktrail/releases/download/v0.4.0/locktrail-0.4.0.tgz) and run `npm install --offline --ignore-scripts --global ./locktrail-0.4.0.tgz` from the download folder. Then run `locktrail --demo`.

To run from source without installing, clone the release with Git. Git is also needed for reading repository snapshots.

```sh
git clone --branch v0.4.0 https://github.com/okiniwasan-ui/locktrail.git
cd locktrail
node bin/locktrail.js --demo
node bin/locktrail.js --demo --why color-math@1.8.0
node bin/locktrail.js --explore examples/after.json
node bin/locktrail.js examples/before.json examples/after.json -f html > review.html
```

For a global `locktrail` command, run `npm link` from this checkout. Then switch to the project you want to review.

```sh
# Explore the current package-lock.json without Git
locktrail --explore

# Trace all installed copies of zod, then one specific version
locktrail --why zod
locktrail --why zod@4.6.7

# Compare the working package-lock.json with the last commit
locktrail

# Review exactly what git add captured, ignoring later edits
locktrail --staged --fail-on script,downgrade

# Review the last commit, even with local changes
locktrail --base HEAD^ --at HEAD

# Trace a package on a different branch without switching branches
locktrail --why zod --at origin/main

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
| `--why NAME [FILE]` | Trace an exact package name or alias, optionally with `@version`. Defaults to `package-lock.json`. HTML opens the full inventory with the search applied. |
| `-b, --base REF` | Use a locally available Git commit or branch. Default is `HEAD`. |
| `--base-path FILE` | Read the old lockfile from this path at the base commit. Defaults to the target path. |
| `--allow-missing-base` | Review a newly added lockfile when its path is absent at the base commit. Git comparisons only. |
| `--staged` | Use the copy in the Git index. Works with comparisons, `--explore` and `--why`. |
| `--at REF` | Use the copy at a local Git revision. Works with comparisons, `--explore` and `--why`. |
| `-f, --format` | Choose `text`, `markdown`, `json` or `html`. Default is `text`. |
| `--limit N` | Limit text or Markdown rows. Installation changes take priority, then request edits fill the remaining space. |
| `--fail-on RULES` | Repeat the option or separate rules with commas. Any match returns exit code 1. No rules by default. |
| [`--remaining`](#which-dependency-still-brings-in-the-old-version) (main only) | Trace copies of previous versions in the newer lockfile. Use with text or Markdown comparisons and optional `--limit`. |
| `--package NAME` (main only) | Focus `--remaining` on an actual package name or exact `name@version`. Includes versions present in both files, even when their paths never changed. |
| `--only-failures` (main only) | Show only installation changes matching `--fail-on` in text or Markdown. Apply `--limit` after filtering. |
| `--demo` | Review the included example without a Git checkout. |

The exit code is **0** for success, **1** for a matching policy or **2** for an input or usage error. A search without matches returns 0 and an empty result. A policy match still produces the report. The `--base` and `--fail-on` options only apply to comparisons.

For example, `--fail-on downgrade --fail-on source` checks both rules, just like `--fail-on downgrade,source`. Each rule is checked against the full comparison. Repeated names count once and an unknown name is an error even if another rule matches.

```sh
locktrail --demo --limit 1 --fail-on downgrade --fail-on source
```

The first row shows a new install script. The command still exits with 1 because a later row contains a downgrade. Text and Markdown reports name the rules that failed and identify any whose matches are all outside the row limit. Remove `--limit` to see the affected packages, or increase `limit` in the GitHub Action. JSON and HTML keep their normal format.

**Unexpectedly empty review?** Check whether a script already supplies `--base` (or `-b`), `--at` or `--base-path`. In v0.4.0, `--base HEAD^ -b HEAD --at HEAD` compares HEAD with itself. Use `--base HEAD^ --at HEAD` to review the last commit. On main, conflicting values for any of these options or `--why` stop the review with exit code 2. Run separate lookups for different packages.

### How many copies use each version?

From a checkout of [main](https://github.com/okiniwasan-ui/locktrail/tree/main), try these two searches with Node.js 20 or newer. The version counts are new since [v0.4.0](https://github.com/okiniwasan-ui/locktrail/releases/tag/v0.4.0).

```sh
node bin/locktrail.js --demo --why color-math --limit 1
node bin/locktrail.js --demo --why color-math@1.8.0
```

The first search shows one installation in detail, but counts both copies in the sample lockfile. One uses 2.3.1 and one uses 1.8.0. The second search traces the older copy to `test-pilot`.

For your own project, replace `--demo` with the path to your `package-lock.json` and substitute a package name. When multiple installations match, text and Markdown reports count them by actual package name and exact version before applying `--limit`. Each installation counts once even if several paths lead to it. The summary shows up to eight groups and labels missing versions as unknown.

**Why does a package have zero matches when another package still asks for it?** On main, `--why parser@1.0.0` also checks unresolved requests named `parser`. If you see `node_modules/editor [runtime] → parser`, the lockfile records the request but lacks a copy that Locktrail can trace from that location. The version is unconfirmed. A nested copy elsewhere can still match. Text and Markdown show up to five requesters (fewer with `--limit`). Use `--format json` and check `project.unresolved` for the full list across all names.

**Why are there more requesters than routes?** An app might use a server directly and also use an adapter that requires the same server as a peer. The shortest route is `app → server`. On main, `--why` and the viewer’s Markdown export also show `Requested by adapter [peer], app [runtime]` so you can check both dependencies before upgrading. They share one copy. The labels describe dependency declarations, not what ships in a build.

### Which dependency still brings in the old version?

Try this small example from a checkout of [Locktrail’s main branch](https://github.com/okiniwasan-ui/locktrail/tree/main) with Node.js 20 or newer. The [v0.4.0 download](https://github.com/okiniwasan-ui/locktrail/releases/tag/v0.4.0) predates `--remaining`.

```sh
node bin/locktrail.js --remaining examples/partial/before.json examples/partial/after.json
```

The project upgraded its own copy of `color-math` and removed the nested copy under `exporter`. The report shows which of the three original copies is still there.

```text
color-math@1.8.0 · 3 → 1 copy
  node_modules/preview/node_modules/color-math
  preview → color-math
```

Routes show one shortest path per direct dependency. If that hides an immediate requester, **Requested by** lists up to 12 immediate requesters and counts any others. For example, an editor and its plugin can both request the same parser even when the shortest route shows only `editor → parser`. Both requests point to one installed copy.

For your own staged update, run `node /path/to/locktrail/bin/locktrail.js --remaining --staged` from the directory containing your lockfile. Replace the path with your checkout location. Omit `--staged` to compare the working file with `HEAD`.

### How do I focus a large update on one package?

From a checkout of [main](https://github.com/okiniwasan-ui/locktrail/tree/main), add `--package` to the previous example. The filter uses the actual package name, so it finds copies installed under other aliases too.

```sh
node bin/locktrail.js --remaining --package color-math@1.8.0 --limit 1 examples/partial/before.json examples/partial/after.json
```

Look for `3 → 1 copy` under `preview`. Omit `@1.8.0` to check every known version of `color-math` from the older file. Warnings about unresolved requests cover both full lockfiles.

For example, in [Uptimeify’s update](https://github.com/Uptimeify/uptimeify-n8n/pull/13), the full report has 52 matching installations. Save the [base lockfile](https://raw.githubusercontent.com/Uptimeify/uptimeify-n8n/9a9a3a8bf7363e906715e921a5d4908f46b6a8e2/package-lock.json) as `before.json` and the [proposed lockfile](https://raw.githubusercontent.com/Uptimeify/uptimeify-n8n/e7b8a3dd6f412736d49e92bf8a179c292a2c7552/package-lock.json) as `after.json`. Run `node bin/locktrail.js --remaining --package minimatch --limit 1 before.json after.json`. The lockfile count for `minimatch@3.1.5` rose from four to five. The first path goes through ESLint and `@eslint/config-array`.

**Which versions went away and which stayed?** From the same checkout of main, try this without downloading any lockfiles.

```sh
node bin/locktrail.js --demo --remaining --package color-math
```

Look for `2.0.0 · 1 → 0 copies` and `1.8.0 · 1 → 1 copy`. The update replaced 2.0.0. The path through `test-pilot` explains why 1.8.0 stayed. To see newly added versions too, run `node bin/locktrail.js --demo --why color-math`.

With the Uptimeify files above, try `node bin/locktrail.js --remaining --package semver --limit 1 before.json after.json`. Version 7.8.5 went from one copy to zero. Version 7.7.3 went from two to one, with a path through `release-it`. The report lists up to eight versions with zero confirmed copies separately, so they don’t use up the path limit. If a copy lacks version metadata, zero means the lockfile cannot confirm a match.

### Can I check a lockfile without saving another copy?

On [main](https://github.com/okiniwasan-ui/locktrail/tree/main), use `-` for one input from a pipe or file redirection. From the Locktrail checkout, try the same upgrade with the older lockfile on standard input (Bash or similar shells).

```sh
node bin/locktrail.js --remaining - examples/partial/after.json < examples/partial/before.json
```

You should see one copy under `preview`. In your own project, for example, inspect a compressed lockfile from a previous build with `gzip -dc package-lock.json.gz | node /path/to/locktrail/bin/locktrail.js --why zod -`. Replace the CLI path and package name as needed.

Use `-` once with `--why`, `--explore` or either side of a two-file comparison. Supply one UTF-8 npm lockfile up to 32 MiB. Use `./-` for a literal filename of `-`. The [v0.4.0 CLI](https://github.com/okiniwasan-ui/locktrail/releases/tag/v0.4.0) lacks both standard input and `--remaining`. Use a checkout of main for these examples.

### How does the remaining-copy check work?

For each updated or removed installation with a known version, Locktrail looks for that exact package and version anywhere in the newer lockfile, including aliases and new paths. Each matching path appears once. Counts cover the whole lockfile even with `--limit`. Missing version data can leave matches unconfirmed. This checks lockfile metadata only. Run policy checks separately.

**Which other packages did the path limit hide?** When `--remaining --limit 1` cuts off paths and several package versions match, **Matching copies** lists up to eight package and version pairs with their totals and counts any extra groups. For example, the [full proposed Expo lockfile](https://github.com/vaibhavarora14/sharedmoney-app/blob/8aa0b724e6622c891a7354c2e07f1b9c030262a6/package-lock.json) compared with [its base](https://github.com/vaibhavarora14/sharedmoney-app/blob/e2c64e51a0c6ba7b5fd6fd139637a075630176be/package-lock.json) has eight matches for `semver@7.8.5` and one for `react-refresh@0.14.2`. The first path only shows semver. Run `node bin/locktrail.js --why react-refresh@0.14.2 after.json` with the full proposed file saved as `after.json` to trace the React Refresh copy. The browser example contains selected paths only.

**What if a copy has no version?** On main, `--remaining` lists up to eight affected packages separately, with a count and one path per package. An alias can have a different folder name. If the report names `core`, run `node bin/locktrail.js --why core after.json` on the same newer file to see all its paths. An exact version search skips unknown copies, so zero confirmed matches alone cannot prove the old version is gone.

**Why can the report be empty when an older copy is still present?** Try `node bin/locktrail.js --demo --remaining`. The sample changed `color-math@2.0.0` to `2.3.1`, and no copy of `2.0.0` remains. The separate `1.8.0` copy never changed. Run `node bin/locktrail.js --demo --why color-math` to see both current versions. For your project, omit `--demo` and substitute the package name.

If no installations were updated or removed, check the comparison inputs. For a committed update, try `--base HEAD^ --at HEAD`. If Locktrail says it skipped installations with missing versions, the lockfiles alone cannot settle those matches.

**Did this update introduce a gap in the dependency paths?** On [main](https://github.com/okiniwasan-ui/locktrail/tree/main) and in the [viewer](https://locktrail.dexa-8215.chatgpt.site/), open **Show unresolved requests** in a comparison or read the CLI warning. Start with **Only after**. Even if both files have the same count, different requests may be unresolved. Locktrail matches the requesting path, dependency name and type. A moved parent can therefore appear on both sides separately. **Only before** can mean the request was dropped. The lockfile alone cannot confirm what was installed on disk. Export JSON for the full lists in `before.unresolved` and `after.unresolved`.

### Which package caused the check to fail?

From a checkout of **Locktrail’s main branch**, run this example with Node.js 20 or newer. The v0.4.0 download predates `--only-failures`.

```sh
node bin/locktrail.js --demo --limit 1 --fail-on downgrade --only-failures
```

The single row now shows `test-pilot` dropping from 4.6.2 to 4.6.1. Exit code 1 is expected. To check your own update, replace `--demo` with the paths to your before and after lockfiles. Omit `--limit 1` to see every match. The totals still cover the full comparison. Edits to dependency requests that keep the same locked version are excluded from this view.

### Which copy am I reviewing?

By default, `locktrail` compares `HEAD` with the file on disk. If you run `git add package-lock.json` and then edit the file again, a normal commit takes the staged copy. Run `locktrail --staged` to review that exact snapshot. Use `locktrail --staged --why zod` to trace a dependency in it, even before the first commit.

For two commits, `--base` selects the older side and `--at` selects the newer side. Omitting `--base` uses `HEAD`. Fetch any missing commits first. A single-file lookup only needs the selected snapshot.

Choose either `--staged` or `--at REF` with one repository path. Both read directly from Git and leave your files, branch and staging area untouched. Missing or conflicted entries return exit code 2.

### Review a moved or renamed lockfile

If the app moved from the repository root to `apps/web`, use `--base-path` for the old name and put the new name last. Run these examples from the repository root.

```sh
# Compare HEAD with the staged move
locktrail --staged --base-path package-lock.json apps/web/package-lock.json

# Review the move after committing it
locktrail --base HEAD^ --at HEAD --base-path package-lock.json apps/web/package-lock.json
```

Omit `--staged` in the first command to check the file on disk. Both paths are relative to your current directory and must stay inside the repository. Only the base commit needs to contain the old file. Locktrail never guesses a rename. By default, a missing baseline stops the review.

### Review a newly added lockfile

When a pull request adds a new app, check its first lockfile for install scripts.

```sh
locktrail --base origin/main --allow-missing-base --fail-on script apps/shop/package-lock.json
```

If the path is missing from the base commit, every installation counts as added. The report labels the empty starting point **No base lockfile**. You can also use `--staged` or `--at REF`. Once the base contains the file, the same command compares it normally.

The base commit must exist. Missing targets, invalid lockfiles and unreadable Git objects still fail. For a rename, use `--base-path` instead. The two flags cannot be combined.

**No first commit yet?** From the folder containing your lockfile, trace a package directly. Replace `zod` with a dependency from your project. The second command reads the copy saved by `git add`, even if you have edited the file since.

```sh
locktrail --why zod
locktrail --why zod --staged
```

Use `--explore` in place of `--why zod` for the full inventory. These commands inspect one snapshot. To check for changes or enforce comparison rules, you need a baseline.

### Rules

| Rule | Matches |
| --- | --- |
| `script` | An added package has `hasInstallScript: true`, or an existing installation gained that flag. |
| `source` | The same package at the same version changed its `resolved` or `integrity` field, including an added or missing field. |
| `alias` | The same installation now points at a different package, even if the version number stayed the same. |
| `major` | The major version of the same package changed in either direction. |
| `downgrade` | The same package moved to a lower version, including a switch from a stable release to a prerelease of that version. |
| `added` | A new installation was added after matching moves. |
| `any` | Any installation change, including metadata and moves. A request edit alone leaves all CI policies unchanged. |

Version ordering follows [Semantic Versioning](https://semver.org/) and accepts a leading lowercase `v`. For example, `1.0.0-beta.10` comes after `1.0.0-beta.2`. Formatting and build metadata changes do not affect ordering. Locktrail leaves the direction unspecified for an unknown version or a different alias target. A major downgrade matches two rules and counts as one flagged change.

A flag is a reason to review a change. For example, switching registries can change a URL without changing the package contents. Locktrail reads metadata only. It cannot tell you what an install script does.

## GitHub Actions

Save this example under `.github/workflows/review-lock.yml` in a project with a committed npm lockfile. It compares the pull request's merged working tree against the base SHA and writes Markdown to the job summary. For a reproducible workflow, pin Locktrail to the [reviewed commit](https://github.com/okiniwasan-ui/locktrail/commit/5f6e02c72a8d058bff532da03df81d2b952b7d70) using its full SHA.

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
      - uses: okiniwasan-ui/locktrail@v0.4.0
        with:
          path: package-lock.json
          limit: 50
          # Optional. Ignore edits made by earlier steps and read the checked-out commit.
          # at: HEAD
          # Optional after reviewing the first few reports
          # fail-on: script,source,downgrade
```

The action uses Bash, Git and Node.js from the runner. The optional `at` input accepts a locally available target revision, just like the CLI’s `--at` flag. Outside a pull request, supply `base` explicitly.

For a workflow that also covers the first lockfile at a new path, opt in with the following inputs. The default for `allow-missing-base` is `false`.

```yaml
with:
  path: apps/shop/package-lock.json
  allow-missing-base: 'true'
  fail-on: script
```

For a move into `apps/web`, include both files in the workflow's `paths` filter and set the action inputs below. After merging the move, remove `base-path` so future reviews use the new path on both sides.

```yaml
with:
  base-path: package-lock.json
  path: apps/web/package-lock.json
```

## How it works

- Locktrail reads the `packages` map of [npm lockfiles](https://docs.npmjs.com/cli/configuring-npm/package-lock-json/) v2 and v3, including the root entry. The CLI and viewer accept files up to 32 MiB each.
- It resolves declared dependency names from each package folder up through ancestor `node_modules` directories. Local links point to their real folder inside the lockfile. Root and workspace development dependencies, optional dependencies and installed peers participate. Installed packages look for peer providers beside themselves or higher in the tree.
- A dependency declared in both `dependencies` and `devDependencies` at the root or in a workspace gets a development edge, matching npm's resolver. The installation's `dev` flag is read independently. An explicitly requested workspace keeps its workspace label.
- It compares installed locations, so two nested copies can have separate changes. Unmatched copies with the same install name, target and known version are paired as a move only if the match is unique on both sides.
- For each reported installation, a reverse breadth-first search returns one shortest route per direct dependency or workspace. Text and Markdown show the current routes for added and updated packages and the previous routes for removals. HTML and JSON include both sides when available.
- Each side shows up to 12 routes of up to 64 steps, with omissions counted. Changes in immediate requesters are checked across all edges, including ones beyond those limits.
- Direct installations appear in the root project's declarations. Indirect installations have a path from a direct dependency or workspace. **Untraced** means neither was found. Missing runtime and development requests produce warnings. Missing optional and peer requests are skipped.

### Scope and limits

Only non-link installations inside `node_modules` count as changes. The root and linked folders act as entry points. Workspace matching handles literal paths, one `*` per segment, `**` and leading `!` exclusions. Advanced glob syntax, Yarn, pnpm and npm lockfile v1 are outside this release.

Locktrail compares versions, alias targets, install paths, install-hook flags, development and optional status, immediate requesters, dependency types and same-version source metadata. It does not report every manifest range edit, ancestor-only route change or license change. Paths describe the installed graph recorded by npm. They do not prove which command caused a change or which optional packages run on a given platform.

## Use from JavaScript

```js
import { compare, explore, fails, markdown } from './src/index.js';

const inventory = explore(afterObject, { why: 'zod' });
console.log(inventory.totals);
const report = compare(beforeObject, afterObject);
console.log(markdown(report, 25));
if (fails(report, ['script', 'source'])) process.exitCode = 1;
```

Both JSON formats include `schemaVersion`, `mode` and `totals`. A [comparison](test/precision.test.js) adds `before`, `after` and `changes`. An [inventory](test/explorer.test.js) adds `project` and `packages`. The `multiple` count measures installations, so one package installed at two different versions contributes two.

Each installation has a `copyCount` across all versions of the underlying package. For removed rows, `remaining` includes the total copy count, distinct version count, up to four version strings and the number with unknown versions. The display limit keeps repeated summaries small. With `--why`, `packages` and `totals` cover matching copies, while `project.count` and diagnostics cover the whole file. Name matching ignores case and version matching is literal.

On `main`, try `node bin/locktrail.js --demo --why color-math@2.0.0` from the repository root. When an exact version has no matches but the name or alias exists, `otherVersions` summarizes those copies separately, with up to four distinct package and version pairs. Omit the version to trace them. A copy without a recorded version cannot confirm whether the requested version is gone.

When present, [`requestChanges`](test/requests.test.js) lists edits separately from `changes` and `totals`. Each item records the requesting folder (`parent`, empty for the root), dependency name, kind, installation path, locked version and the `before` and `after` requests. A hidden request is `null`. An alias also includes the actual `package` name.

For updates and removals with a known old version, [`previousVersion`](test/previous.test.js) contains `before` and `after` counts of that exact package and version. Its `unknown` field counts copies of the old package with an unspecified version in the newer file. Unchanged installations contribute to these counts. Moves and metadata changes omit this field.

## Development

Run `npm test` for the offline test suite and `npm run build` to regenerate the standalone viewer. Run `node scripts/build-demo.js` for the two hosted examples in `dist/`. See [CONTRIBUTING.md](CONTRIBUTING.md) for a walkthrough.

[MIT license](LICENSE)
