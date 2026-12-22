# Data format

> **Status: schema 1.3.0.** This page describes the shape of `catalog.json` for people. The definition
> is the JSON Schema in [`schema/`](../schema/), and the rules no schema can express are in the
> [specification](specification.md). Where this page and those differ, they win.

## Purpose

To say what `catalog.json` contains, so that a reader of this repository can understand a model entry
without opening the schema.

## The objects

A catalog is published as `catalog.json` plus `catalog.json.sha256`, under a git tag and a release.

| Object              | Contents                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **catalog**         | `schemaVersion` (`1.0.0`, `1.1.0`, `1.2.0` or `1.3.0`), `version` (`YYYY.MM.DD.N`), `publishedAt`, `providers[]`                                                                                                                                                                                                                         |
| **provider**        | `id` (`anthropic`, `openai`, `google-gemini`, `elevenlabs`), `name`, `pricingUrls[]`, `models[]`                                                                                                                                                                                                                                         |
| **model**           | `id` (the provider's API model id), `name`, `aliases[]`, `status`, optional `retiresOn`, `capabilities[]`, optional `effort`, optional `inputModalities`, optional `audioTokensPerSecond`, optional `structuredOutputWithAudio`, `offerings[]`, `provenance`, and `statusProvenance` when the status is not `available` or a date is set |
| **alias**           | `{ id, status }`, where `status` is `active` or `retired`                                                                                                                                                                                                                                                                                |
| **effort**          | `levels[]` in ascending order from `none` to `max`, `default` (or `null` when the source states none), `provenance`                                                                                                                                                                                                                      |
| **inputModalities** | `values[]` (from `text`, `image`, `audio`, `video`, `pdf`, in that order), `provenance`. New in 1.2.0                                                                                                                                                                                                                                    |
| **offering**        | `tier` (such as `openai:standard`), optional `conditionInputs`, `rates[]`                                                                                                                                                                                                                                                                |
| **rate**            | `component`, `disposition`, then either `unit`, `per`, `amount`, `currency` (priced) or `reason` (otherwise), optional `condition`, `validFrom`, `validUntil`, and `provenance`                                                                                                                                                          |

A model with `offerings: []` is listed for its identity, effort levels and input modalities only. Pricing it refuses.

## Input modalities

`inputModalities` says what kinds of content a model accepts as input, as the model's own page states it:

```json
"inputModalities": {
  "values": ["text", "image", "audio", "video", "pdf"],
  "provenance": { "...": "the model page, the date read, the cited bytes" }
}
```

- **Absent means not established.** A model with no `inputModalities` says nothing about its input. It is
  never "text only".
- **Present means the page lists these.** A value that is not in `values` is one the page does not list for
  the model, so a client may read it as "not accepted". A value is never added because a sibling model
  accepts it.
- **Closed set, fixed order.** `text`, `image`, `audio`, `video` and `pdf`, each at most once, in that order.
  A new value is a minor version.
- **Entered by hand.** No reader reads the input modalities, and the update job does not track the member: a
  change on a provider's page does not open a pull request. A person re-reads the page, and the member's
  `provenance` records the page and the day it was read.
- **Nothing is priced from it.** No pricing arithmetic depends on it, though loading checks the audio
  rules of the next section against it. A model that bills audio input says so with the components of
  that section.

## Live usage

Schema 1.3.0 adds separate visual input, audio and visual cache reads and writes, and three
session durations. Each token or billable second goes in a single component. Report tokens
as counts and billable durations as milliseconds. The [Gemini mapping](specification.md#google-gemini-google-gemini)
explains the split, including the minimum on an empty WebRTC session.

## Audio input

A model that lists `audio` among its input modalities may say how its audio is priced and counted. All of
this is new in 1.2.0:

```json
"audioTokensPerSecond": { "value": "32", "provenance": { "...": "the page, the date read, the cited bytes" } },
"structuredOutputWithAudio": { "value": "unstated", "provenance": { "...": "..." } }
```

and, in the offering's rates, `input_audio` (tokens) next to `input`:

```json
{ "component": "input", "unit": "token", "per": 1000000, "amount": "2.50", "...": "..." },
{ "component": "input_audio", "unit": "token", "per": 1000000, "amount": "32.00", "...": "..." }
```

- **`input_audio`** is the audio input tokens of an offering that prices them apart from `input`. Both
  hold the uncached tokens only: a usage report puts the uncached audio tokens in `input_audio`, the
  other uncached input tokens in `input`, and cached tokens in `input_cached`. A source that prices audio
  by the minute is stated with **`input_audio_duration`**, with a duration unit; an offering whose source
  prices both meters lists both.
- **A rate equal to the text rate is stated, not left out.** Where a page lists one input price and no
  audio price, the catalog lists `input_audio` at the `input` amount, in the same windows, and the
  rate's `provenance.note` says that the page lists no separate audio price.
- **`audioTokensPerSecond`** is the figure a source states for how many tokens a second of audio counts
  as, or `"unstated"` when it states none. A priced `input_audio` rate needs it. It is not part of
  pricing: a consumer that must estimate a recording's tokens before a call reads it, and refuses to
  estimate when it is `"unstated"`.
- **`structuredOutputWithAudio`** is `supported`, `unsupported` or `unstated`. No provider states it for
  audio input explicitly, so the catalog holds `unstated` and cites the page's feature list, which is
  silent on the combination. A call is what would settle it, and no catalog value comes from one.
- **Absent is not `unstated`.** A model with neither member says nothing about them, and a consumer must
  not read "unstated" into it.
- **Who reads what.** The update job reads the `input_audio` rates (see
  [update policy](update-policy.md#whole-facts)). The members and `inputModalities` are entered by
  hand and no reader tracks them: a model's own page is their source, and the shared audio guide is the
  source of Gemini's tokens per second.

## Rates

```json
{
  "component": "input",
  "disposition": "priced",
  "unit": "token",
  "per": 1000000,
  "amount": "0.75",
  "currency": "USD",
  "validUntil": "2027-01-01T00:00:00Z",
  "provenance": { "...": "see below" }
}
```

- **Amounts** are decimal strings, never JSON numbers: `^(0|[1-9][0-9]*)(\.[0-9]{1,12})?$`.
- **`per`** is a power of ten from 1 to 10^9. A rate costs `amount` for every `per` units.
- **Units** are `token`, `character`, `request`, `millisecond`, `second`, `minute`, `hour`, and the
  compound `token-hour`. A per-minute price is stored as the source states it,
  `{ "unit": "minute", "per": 1, "amount": "0.15" }`. Usage is metered in milliseconds and priced
  exactly. Compound units are never priced in 1.1.0.
- **Components** come from a closed vocabulary: `input`, `input_audio`, `input_cached`, `cache_write_5m`,
  `cache_write_1h`, `cache_write_30m`, `cache_write_12h`, `output`, `output_audio`, `characters`,
  `input_audio_duration`, `output_audio_duration`, `web_search`, `file_search`, `grounding_search`, `grounding_maps`, `generation`,
  `code_execution`, `containers`, `cache_storage` and `file_search_storage`. Their meanings, and which
  are per call, are in Section 6 of the specification.
- **Dispositions:** each offering lists every billable component its source publishes, as one of:
  - `priced`;
  - `inapplicable`, with a `reason`: the source says it does not apply;
  - `unsupported`, with a `reason`: a charge this version cannot price, such as one with a monthly free
    allowance.

  Using an `unsupported` or `inapplicable` component makes pricing refuse.
- **Currencies:** `USD`, `EUR` or `GBP`. One offering has one currency.

## Dated rates

A rate entry is in force in the half-open window `[validFrom, validUntil)`, in RFC 3339 UTC, whole
seconds. An absent bound is open. For each schedule and component, windows never overlap. A step on a
known date is two entries:

```json
[
  { "component": "input", "amount": "0.75", "validUntil": "2027-01-01T00:00:00Z", "...": "..." },
  { "component": "input", "amount": "1.50", "validFrom": "2027-01-01T00:00:00Z", "...": "..." }
]
```

A date without a time means 00:00 UTC unless the source states a zone for it, and each entry's
`provenance.dateRule` records the reading (`undated`, `date-only-utc`, `date-only-zoned` or
`stated-instant`).

## Conditions

An offering whose price depends on the size of the request declares the input and gives every rate a
condition:

```json
{
  "tier": "openai:standard",
  "conditionInputs": {
    "inputTokens": ["input", "input_cached", "cache_write_30m", "cache_write_12h"]
  },
  "rates": [
    {
      "component": "input",
      "condition": { "inputTokens": { "lte": 272000 } },
      "amount": "2.00",
      "...": "..."
    },
    {
      "component": "input",
      "condition": { "inputTokens": { "gt": 272000 } },
      "amount": "4.00",
      "...": "..."
    }
  ]
}
```

The conditions of one offering partition every possible input, every schedule lists the same components,
and the whole call is priced at the one schedule that holds.

## Provenance

Every rate, model identity, status, effort list, list of input modalities and audio input statement carries `provenance`:

```json
{
  "source": "gemini-pricing",
  "url": "https://ai.google.dev/gemini-api/docs/pricing.md.txt",
  "readAt": "2026-11-04T16:49:21Z",
  "reader": "manual",
  "evidence": "2ec77fa3d4b0fc3437d83edcc3e8c9abbe3beb8b1457c494435e840936c9b44e",
  "location": {
    "path": "## Gemini 3.8 Flash › Standard tab › Paid Tier › 'Input price'",
    "offset": 12345,
    "excerpt": "$0.75 through December 31, 2026.",
    "anchors": [
      { "offset": 10000, "excerpt": "## Gemini 3.8 Flash  {% id=\"gemini-3.8-flash\" %}" }
    ]
  },
  "dateRule": "date-only-utc"
}
```

- **`reader`:** `manual` for a value entered by hand, otherwise `<reader>@<version>`.
- **`evidence`:** the sha256 of the page's bytes, stored under [`evidence/`](../evidence/).
- **`location`:** the cited bytes. `excerpt` is exactly the bytes at `offset` in the evidence, and
  `anchors` are further cited bytes in the same page, such as the row label and the column header.
  `npm run check` verifies every one.
- **`derivation`:** replaces `location` for a value the page states as a rule over other stated values,
  for example "Batch and prompt caching multipliers stack". It has `formula` and at least two cited
  `inputs`, each with its own evidence, URL, path, offset and excerpt.
- **`note`:** a reading the location alone does not show.

## Not modelled

Plan-based discounts, credits, free tiers and allowances, and regional prices. Applications express those
as their own overrides. See [trust and provenance](trust-and-provenance.md).
