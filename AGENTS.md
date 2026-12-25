# Working on this repository

[CONTRIBUTING.md](CONTRIBUTING.md) has the setup, the commands and the commit style.

## Before you push

- `npm run verify` is the local gate. Green means it exits 0. It needs Node 26, PHP 8.3 or newer and
  Composer. Without PHP, run `npm run check` and say in the pull request that the rest did not run.
- Have a change to pricing rules, the reconciler, a client or a workflow reviewed before merging. The
  reviewer reads the actual diff, changes nothing, and is independent of the author: another person,
  or a model from another family than the one that wrote it. Report findings left open in the pull
  request.

## Before you merge into `main`

- The checks must have succeeded on the pull request's current head. A skipped, cancelled, queued or
  held (`action_required`) check is not a pass.
- GitHub holds, or never starts, the checks of a pull request the update job opens. For held runs,
  follow step 4 of [Triage and recovery](docs/pricing-operations.md#triage-and-recovery) before you
  approve them, then wait for the result. If none started, close and reopen the pull request.
- `php.yml` runs only when its paths change. Start it by hand for another change that can affect the
  PHP client: `gh workflow run php.yml --ref <branch>`. The branch is looked up in this repository, so
  for a pull request from a fork its author starts it there, with `-R <owner>/<fork>`. Either way the
  run counts only if its head SHA (`gh run view <run-id> --json headSha,conclusion`, with the same
  `-R`) is the pull request's current head.
- Do not merge onto a red `ci.yml` or `php.yml` run on `main`, except to fix it. Do not use `[skip ci]`.

## Release evidence

- **Data** (`data-v*`): `release.yml` checks the restamped tree in its `prepare` job, then publishes
  and loads the published files with both clients. See [versioning](docs/versioning.md).
- **PHP client** (`php-v*`): `php-split.yml` checks the tagged commit on PHP 8.3, 8.4 and 8.5 before it
  uses the deploy key. See [Releasing](clients/php/README.md#releasing).

## Workflows that are the product

`update.yml`, `release.yml`, `freshness.yml` and `php-split.yml` collect, publish and watch prices. Do
not rename, merge or reschedule them, or their jobs and artifacts, as a clean-up:

- `reconcile/src/monitor.ts` finds `update.yml`, its run title, its job results and the
  `catalog-health` artifact by name.
- `update.yml` calls `release.yml` directly, because a merge made with `GITHUB_TOKEN` starts no `push`
  workflow.
- The job boundaries keep npm code away from write tokens. `reconcile/test/units.test.ts` asserts them.
