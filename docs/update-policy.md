# Update policy

> **Status: decided.** The workflow is [`update.yml`](../.github/workflows/update.yml), the reconciler
> is [`reconcile/`](../reconcile/), and the numbers are in
> [`reconcile/policy.json`](../reconcile/policy.json).

## Purpose

To say how a change reaches the catalog, and which changes need a person. Nothing reaches a release
unless two independent sources confirmed it within the factor, or a person approved it.

## The update job

A GitHub Action runs daily and on demand (`workflow_dispatch`, with an optional `dry_run`). It is
scheduled for 06:17 UTC, and GitHub often starts it hours later.
Each run:

1. **Reads every source live.** The four providers' pages and APIs are the sources of truth;
   models.dev and genai-prices are the cross-checks. The bytes go to the run's own directory, never
   straight into [`evidence/`](../evidence/). See [trust and provenance](trust-and-provenance.md).
   The model-list API keys are optional, per provider: not every provider is used, so a missing key
   is normal. It makes that API source `not-configured` — the read is skipped, silent apart from one
   line in the run summary. Adding the secret later enables that list.
2. **Keeps the evidence.** Every body, retrieval record and reading is uploaded as the run's workflow
   artifact, kept 90 days.
3. **Reconciles** the readings with the catalog on `main`. It proposes only when `main`'s catalog is
   released, so the baseline is always the latest released catalog. "Released" means two things:
   - the tag `data-v<version>` holds `main`'s exact bytes;
   - that version is **published**: a GitHub release that is not a draft, whose `catalog.json` and
     `catalog.json.sha256` are those bytes.

   A tag whose release is missing or still a draft is a release pending. While a release is
   pending, the run reports and files issues but proposes nothing.
4. **Checks each changed tree** with `npm run check`, PHP's Composer checks and both clients against
   the proposed bytes.
5. **Opens or refreshes the two pull requests** (see below), and merges the confirmed one when its
   check passed.
6. **Checks delivery** against the observed changes and the actual job outcomes. The run fails on
   incomplete publication, rejected checks, missing expected work or a coverage failure. The
   [operations guide](pricing-operations.md) describes the thresholds and response.

Releases are made by the [release workflow](versioning.md#releasing), never by hand.

## Whole facts

The reconciler compares **whole price facts**, never field by field. A fact is
`(provider, model, tier, component, condition, window) → value`, where the value is:

- the disposition;
- when priced, the unit, `per`, currency and amount;
- otherwise, the reason.

- **Window.** A window is identified by the bounds the source states. A `validFrom` that TIME-6 gave
  an undated change was never stated, so it is not part of the identity.
- **History.** An entry whose window has ended is history. It is never reconciled, and never counted
  as "tracked, not read": a source naturally stops stating a past window.
- **Tracked scope.**
  - Rate facts: the models the catalog lists, and the tiers it holds an offering for on each.
  - Model, effort and lifecycle facts: the listed models.
  - Input modalities, tokens per second of audio and structured output with audio are not tracked: no
    value of them is compared, so a change on a model page opens nothing. The one exception is
    `gpt-audio-1.5`, whose rates the reader refuses (a review) when its page stops listing audio as an
    input or output, or says anything about dates or lifecycle.
  - The `input_audio` rates (Gemini) and the `gpt-audio-1.5` rates are tracked and read.
    - Gemini: where a model's Standard tab states one input price and no price per modality, and the
      catalog holds an `input_audio` rate for the model, the reader yields that price for `input_audio`,
      window for window. A tab that prices text and audio apart yields each. A tab that qualifies one price
      by modality and not the other, or only text, yields no audio rate and a `missing-component` review.
      The reader adds no `input_audio` rate by itself: that is a person's change, with the audio
      statements the schema requires beside it.
    - OpenAI: `gpt-audio-1.5` is read from its Markdown model page (text and audio tokens, input and
      output) and checked against the pricing page's grouped audio table, whose cached-input cell ("-")
      is the `inapplicable` `input_cached`. The flagship models' tool rates, conditions and long-context
      rows are not read for it.
  - Readings outside that scope are listed as "read, not tracked" and never open a pull request.
    That includes untracked models, and the tiers of a model listed only for its effort levels.
  - Adding a model or an offering is a person's pull request. A paid model needs the owner's word.

## How a change is classed

| Class           | Meaning                                                                                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confirmed`     | The source of truth changed, every eligible cross-check agrees, at least `minIndependent` (1) independent cross-checks agree, and the change is within the factor |
| `single-source` | A comparable change that no eligible independent cross-check confirms                                                                                             |
| `conflict`      | An eligible cross-check disagrees. This outranks every other class                                                                                                |
| `needs-review`  | Anything a person must look at. The cases are listed below                                                                                                        |
| `unreadable`    | A source could not be read. The reason is recorded, never a zero or a guess                                                                                       |

`needs-review` covers:

- **Reader findings:** a reading that is not `ok` in tracked scope, or a provider-level observation not
  in [`reconcile/acknowledged.json`](../reconcile/acknowledged.json).
- **Tracked, not read:** every current fact, model, effort list, retirement date or non-available
  status the catalog holds that no official reading yields any more. It never becomes a removal. It is
  never silently kept as confirmed either: it blocks its group and is listed until someone acts. A fact
  recorded from a `not-configured` source is excepted: the source's absence proves nothing.
  - An offering's condition inputs count too. They say which tokens select a schedule. When no
    official reading states them, every window of the offering waits.
- **A change of condition inputs** is listed and never applied. The inputs are one definition for the
  whole offering, with no validity window (COND-2). Replacing them would reprice every past call,
  including calls already published under the old definition. The release refuses such a change too.
  Recording one needs a time-bounded definition, which schema 1.1.0 does not have.
- **Structural changes:**
  - a change to or from zero;
  - a new fact in a tracked offering;
  - a change of unit, `per`, currency or disposition;
  - a window or condition change, which shows as a new fact beside one tracked, not read;
  - two official readings of one fact that disagree.
- **A change beyond the factor.**
- **A failed excerpt check:** the cited bytes do not contain the value they support
  ([trust and provenance](trust-and-provenance.md#the-excerpt-check)).
- **A change inside a dated window already in force.** The schema cannot record an undated change
  there, so a person decides.

Effort-level and lifecycle changes have no independent cross-check, so they are `single-source` at
best. So are ElevenLabs prices, which no tracker covers.

## Cross-checks

A cross-check confirms a fact only if it states the **same** tier, condition and window. Partial coverage
counts as single-source. models.dev states no dates, so it never confirms a dated window. A conditional
cross-check must also state the same condition inputs, so that its bound counts the same tokens; one that
states none is not counted.

- **Lineage.** Each source declares its upstreams. Sources that share one count as one: genai-prices
  took its initial data from models.dev, LiteLLM, Helicone and llm-prices, so it and models.dev are one
  independent cross-check.
- **Eligibility.** A cross-check counts only when its own revision of the entry is later than the
  catalog's recorded observation of the value it would confirm (the old value's `provenance.readAt`).
  A tracker revised before then cannot have seen the change.
  - The revision is models.dev's `last_updated`, or genai-prices' `prices_checked`.
  - A cross-check with no revision date, or whose excerpt check fails, is shown and never counted.
- **Conflict.** Any eligible disagreement is a conflict.

The mapping of each tracker's fields is in [sources](sources.md#cross-checks).

## The change factor

The ratio is `max(new/old, old/new)` on two positive prices of the same unit, `per` and currency,
compared exactly with the factor. Equal to the factor counts as within. The factor is **×1.5**
(`factor` in [`reconcile/policy.json`](../reconcile/policy.json)).

A change to or from zero, a new fact, and a change of unit, `per`, condition or window always go to a
person. The baseline is the latest released catalog.

## Two pull requests

Dependent facts stay together. A **group** is either:

- every component and condition schedule of one offering in one window; or
- one model's effort list, or its lifecycle.

A group is confirmed only when every change in it is `confirmed` and nothing blocks it. A finding blocks:

- the whole provider, when it is provider-level;
- every group of the model, when it is model-level;
- the offering's groups, when it is offering-level.

**`catalog/confirmed`** carries the confirmed groups.

- The workflow builds it as one commit and runs `npm ci && npm run check` on that exact tree.
- It records the result in the body and as the commit status `catalog-update/check`.
- It merges through the API, only when the check passed (`--match-head-commit`). The free plan has no
  auto-merge.
- CI cannot be relied on for pull requests opened with `GITHUB_TOKEN`, which is why the workflow checks
  its own tree.
- The merge starts no `push` workflow either, so the update workflow calls the release workflow itself.

**`catalog/review`** carries every other group with a change that can be applied.

- It opens as a draft on `main`, after any confirmed merge and release. It gets the same checks
  even on a day with only review changes.
- The workflow never merges it.
- If a person has pushed to the branch, the workflow leaves it alone.

Applied changes come first. The run artifact includes each partition's `full.md` before GitHub's
body limit and a separate `findings.md`. Each change includes the following details.

- its class and reason;
- the catalog's value and the official reading, each with its evidence link;
- every cross-check, with its revision and eligibility;
- the ratio against the factor.

The workflow closes a bot-owned proposal only when its work has been resolved. It preserves the
branch when evidence is incomplete or a replacement omits unresolved work. A held proposal needs
a maintainer to compare it with the latest readings before merging or closing it.

## Issues

- **One issue per unreadable source** (label `source-unreadable`), opened or updated on every run even
  when the source produced no change, and closed when it reads again or is no longer configured. An API
  source whose key is missing is `not-configured`: no issue, no finding, and a stale unreadable issue
  whose only reason was the missing key is closed with a one-line comment. A configured key that fails
  is still unreadable, never a failed run.
- **Provider issues** (label `catalog-review`) separate unresolved prices and billing rules from
  model and product discovery. They include the evidence and keep one queue per provider and cause.
  Recovery closes the matching bot issue. Incomplete evidence alone cannot close a queue.
- **Findings without a change** also records groups the builder could not apply. An unsuccessful
  build or delivery is visible in the run conclusion even when no PR could be created.

## Acknowledged observations

A reader reports some provider-level observations on every run, for things the catalog does not track:

- ElevenLabs products and price rows outside tracked offerings. Distinct products with their own
  identities are discovery leads. An ambiguous mapping still blocks the affected scope.
- the thinking defaults of untracked Gemini models.

Unacknowledged, each would block its whole provider every day.
[`reconcile/acknowledged.json`](../reconcile/acknowledged.json) lists the ones a person accepted. Each
entry holds:

- its **observation key**: the sha256 of the observation's whole content, its source, its excerpt and
  its message;
- a reason, and the date it was acknowledged.

If anything in the observation changes, its key changes and it is raised again. Only provider-level
observations can be acknowledged. A finding about a tracked fact cannot.

## Models and lifecycle

- New models enter by a person's pull request, with the `status` the source shows.
- Absence from a model list never retires a model. A retirement needs a provider deprecation notice,
  stored as [evidence](../evidence/).
- A change read with no stated effective date becomes effective at the release's `publishedAt`, never
  earlier (TIME-6). It is flagged as undated.
- The catalog keeps its last version when a page cannot be read.
