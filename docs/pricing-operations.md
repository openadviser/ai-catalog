# Operating the daily pricing checks

Catalog maintainers own the [review queue](https://github.com/openadviser/ai-catalog/issues?q=is%3Aissue%20is%3Aopen)
and [proposals](https://github.com/openadviser/ai-catalog/pulls). Check the latest production
[Catalog update](https://github.com/openadviser/ai-catalog/actions/workflows/update.yml) on `main`.
A healthy no-change day needs no release. Check price coverage separately from the age of a tag.

## What to read

The **Check pricing coverage and delivery** summary shows the collection time, version and job
outcomes. Download the `catalog-health` artifact for the per-rate detail. GitHub retains the run
artifacts for 90 days. The next production run reads the latest available report from this workflow
on `main`. Preview reports have a different name and never advance the production counters.
A failed delivery with a complete report preserves the coverage data and resets the streak.
A missing or partial download fails the job and leaves the last usable report in place.
The next successful run starts a new streak.

| Signal                  | Meaning and response                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Active observed         | In-force priced entries with an official amount, matching dimensions and verified evidence. Each condition and date window counts separately. Below 90% fails delivery, including zero coverage. Inspect every missing rate even above this threshold. |
| Equal to catalog        | The observed price agrees with the published amount. `health.json` records each key, last verification and reason for a gap. On first collection the prior date comes from the entry's provenance. Keep the last known price on missing evidence.      |
| Upcoming                | Comparable future entries and their start dates. Check the original notice and look for the transition into active coverage on the effective date.                                                                                                     |
| Independent checks      | Fresh comparisons with compatible identities, units, conditions and independent lineage. A usable tracker may cover zero rates. Two consecutive unavailable collections fail delivery. Review disagreements even if other checks agree.                |
| Findings and candidates | The provider issues link to source evidence. Review missing evidence, unsupported billing changes and upcoming notices first. `discovery.json` contains source URLs, excerpts, byte offsets and hashes.                                                |
| Delivery                | The required jobs, checked changes, PR state and publication must agree. A held branch, rejected check, missing report or pending publication needs attention. Dry runs skip repository writes.                                                        |

`health.json` tracks when each current candidate was first seen, provider recovery time after
degradation, consecutive successful deliveries, and proposal counts. Each build contributes its
actionable groups, including any that could not be applied. Confirmed groups still count after a
successful release removes them from the review comparison. Compare first sight with the
review decision and compare confirmed groups with all proposed groups before changing the policy.
A successful dispatch counts as a delivery. It does not show that the daily schedule ran.

## Triage and recovery

1. Download `review-<run-id>`. Inspect `findings.md`, `discovery.md`, `plan.json`, `reports/` and the
   original bytes under `evidence/`. The `confirmed/` and `review/` directories contain the check
   logs when a tree was checked, the summary and the unabridged `full.md`. On an early failure,
   inspect the read job and `run-<run-id>` first.
2. For a failed read, compare the response status and saved page with the last successful run.
   The collector retries transient failures up to twice. Fix changed layouts using a pinned public
   capture and a mutation that must refuse the proposed update. An absent optional model API key
   skips that source. A configured source that fails raises an issue. The public listing and change
   log checks run without provider keys.
3. For a new model, verify its exact identifier, scope, lifecycle, effort levels, tiers, units and
   effective dates. Add reader tests and pricing vectors for accepted changes. A tracker hint alone
   cannot add a model. Paid additions and changes to billing rules require a human decision.
4. For a held PR, compare the original approved work, current evidence and the exact head's
   `catalog-update/check` status. A person can finish the original work or close a superseded PR.
   GitHub can hold duplicate pull-request workflows from the Actions bot for approval. Before
   approving those runs, verify the bot, base, current head, changed files and the successful
   `catalog-update/check` on the same head. Review the refreshed proposal again if it moves.
   Never merge an older approval after the proposed amounts, scope or terms changed.
5. For a failed release, inspect the tag and assets. Resume the
   [Release workflow](https://github.com/openadviser/ai-catalog/actions/workflows/release.yml)
   on `main` as described in [versioning](versioning.md#releasing). Preserve published bytes.
   Investigate a checksum mismatch before proceeding. Re-run the update after publication.

Use these commands in the repository to preview a correction and then deliver it. Check the preview
summary before running the production command.

```sh
gh workflow run update.yml --ref main -f dry_run=true
gh workflow run update.yml --ref main -f dry_run=false
```

The [freshness workflow](../.github/workflows/freshness.yml) runs every six hours at minute 41 UTC.
It opens one issue for a disabled update, an unsuccessful or missing report, or a gap over 36 hours
since the last completed production run started. It closes the issue on recovery. Dispatch it after
a repair with `gh workflow run freshness.yml --ref main`. A GitHub-wide outage or disabled Actions
can silence both schedules. Use an outside monitor if the application requires independent uptime
assurance.

## Verify the published version

The release job downloads both public assets, compares them with the tag, verifies the digest and
loads that exact version in TypeScript and PHP. To repeat the client checks, set `VERSION` to the
version in the release and run the following from the repository root with Node 26 and PHP 8.4.

```sh
npm ci
composer --working-dir=clients/php install
directory=$(mktemp -d)
gh release download "data-v$VERSION" --pattern 'catalog.json*' --dir "$directory"
(cd "$directory" && shasum -a 256 -c catalog.json.sha256)
node scripts/check-clients.ts "$directory" "$VERSION"
```

The checks cover historical, current and announced rates. An independent calculation uses
the catalog's units and context thresholds to verify the exact total and both rounded amounts.
Both clients must reproduce the charge from its saved basis. A previously unsupported rate must
still reject usage one millisecond before its start. The checks also verify that a bad checksum
leaves the last good catalog available.

Application owners control adoption. Fetch in the background, validate the digest and schema,
compare the reported version, then switch the active copy atomically. Retain the last good copy
on any failure and record the adopted version for billing replay. See [clients](clients.md).
