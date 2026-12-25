# Sources

> **Status:** the sources and their traps below were verified on 2026-11-04 by fetching each one. The
> first catalog was entered by hand from these fetches; the bytes are in [`evidence/`](../evidence/).
> Readers for all four providers and both cross-checks are in [`readers/`](../readers/).

## Purpose

To list where each fact comes from, what to cross-check it against, and what makes each source easy to
misread. This is the page to read before you [add a source](adding-a-source.md).

## Rules

- **The source of truth is the provider's own page or API.** A third-party dataset is read as a
  cross-check only, never as the source of truth.
- **Cross-check sources are read, never depended on.** If one disappears, the changes it would have
  confirmed wait for a person.
- A model list never retires a model. See [update policy](update-policy.md).
- **A value the page does not state is not entered.** Where a page states a price as a multiplier of
  another stated price, the catalog enters the product with a `derivation` citing both. Where the scope
  of a statement is ambiguous, the component is `unsupported`, so a call that uses it refuses.

## Verified sources

| What                                                   | Source of truth                                                                                                                                                                                                                  | Cross-check                                            | Form and traps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic prices                                       | `platform.claude.com/docs/en/about-claude/pricing.md`                                                                                                                                                                            | models.dev, genai-prices                               | A Markdown table, one row per model. Footnotes change rates for specific models. The Batch table states input and output only                                                                                                                                                                                                                                                                                                                                                                                                          |
| Anthropic models and effort levels                     | `GET /v1/models` (`capabilities.effort`: `supported` plus per-level flags)                                                                                                                                                       | The pricing page names the models                      | Needs an API key (a free endpoint). `capabilities.effort.xhigh` is a documented field; the reader verifies it per model                                                                                                                                                                                                                                                                                                                                                                                                                |
| OpenAI prices                                          | `developers.openai.com/api/docs/pricing`                                                                                                                                                                                         | models.dev, genai-prices                               | Server-rendered HTML. Each model appears in several tables (Standard, Flex/Batch, Fast, Ultrafast) with different rates, so the reader must name the table                                                                                                                                                                                                                                                                                                                                                                             |
| OpenAI effort levels                                   | `developers.openai.com/api/docs/models/<id>`                                                                                                                                                                                     | None                                                   | A sentence on the model page that lists the values `reasoning.effort` supports. The same page states the long-context surcharge                                                                                                                                                                                                                                                                                                                                                                                                        |
| OpenAI models                                          | `GET /v1/models`                                                                                                                                                                                                                 | The pricing page                                       | Ids only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Gemini prices, with dates                              | `ai.google.dev/gemini-api/docs/pricing.md.txt`                                                                                                                                                                                   | models.dev (no dates), genai-prices                    | Markdown with `{% id="<model-id>" %}` anchors and one `{% tab %}` per tier. Dated rates are prose: a rate "through" one date and another "starting" the next. Lyria has no tabs: a table priced "per song"                                                                                                                                                                                                                                                                                                                             |
| Gemini effort levels                                   | `ai.google.dev/gemini-api/docs/thinking.md.txt`                                                                                                                                                                                  | None                                                   | One table: Model, Default Thinking, Levels Supported                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Input modalities (Anthropic, OpenAI and Gemini models) | The model's own page: Anthropic `platform.claude.com/docs/en/models/<slug>/overview.md` (the id without `claude-`), OpenAI `developers.openai.com/api/docs/models/<id>.md`, Gemini `aistudio.google.com/docs/models/<id>.md.txt` | None                                                   | Entered by hand, not read by the update job. Anthropic: the "Input → output" row of Capabilities. OpenAI: the "Input modalities" line of Model details. Gemini: the "Inputs" line under Supported data types                                                                                                                                                                                                                                                                                                                           |
| Audio input (Gemini and `gpt-audio-1.5`)               | Gemini: the audio guide `aistudio.google.com/docs/audio.md.txt` (tokens per second) and the pricing page. OpenAI: `developers.openai.com/api/docs/models/gpt-audio-1.5.md` and the pricing page                                  | None                                                   | The members are entered by hand; the update job reads the rates. Gemini lists one input price per model and no audio price, so `input_audio` is that price, with a note (the reader yields it only for a model whose catalog entry holds the rate, and only from a cell that names no modality). The guide's "32 tokens per second of audio" names no model. The OpenAI page prices text and audio tokens in two tables and states no tokens per second, so that figure is `unstated`; the pricing page shows "-" for its cached input |
| Gemini models                                          | `GET /v1beta/models` (generativelanguage)                                                                                                                                                                                        | The pricing page                                       | Needs a key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ElevenLabs prices                                      | `elevenlabs.io/pricing/api`                                                                                                                                                                                                      | `GET /v1/models` `model_rates` (a relative multiplier) | Server-rendered HTML with product names ("v4", "v2 Multilingual"), not API ids, so a name-to-id map is kept below. Units differ: per 1K characters, and per minute for music and sound effects                                                                                                                                                                                                                                                                                                                                         |
| ElevenLabs models and lifecycle                        | `elevenlabs.io/docs/overview/models`                                                                                                                                                                                             | `GET /v1/models`                                       | The model id table, and a "Deprecated models" section with removal dates                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

Model-list endpoints are free. The update job's API keys live in repository secrets, each optional per
provider — a missing key makes that list `not-configured` for the run — and no paid call is ever made.

## December 21, 2026 checks

The [December replay](../readers/december.test.ts) tests the November catalog against saved
public responses from December 15, 17, 20 and 21. Check the original pages again before accepting
a new amount. The notices below explain the reader rules and remain subject to change.

- [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing.md) expresses
  cache writes as a range. A range must agree with the documented multipliers and the base price.
  A changed multiplier or a missing qualification needs review.
- [OpenAI pricing](https://developers.openai.com/api/docs/pricing) places short and long inputs
  in separate contexts. Read only the explicit values for the same model, tier and context.
  The [Markdown version](https://developers.openai.com/api/docs/pricing.md) includes ten explicit
  Standard cells for each tracked flagship model, including rows hidden in the HTML. It confirms
  the short-input 12-hour rates for `gpt-6-astra` and `gpt-6.1-sol`. Use it to fill missing cache
  writes only when the tier, 272,000-token boundary, units and every overlapping price agree.
  Both representations are one official source. Estimated audio costs cannot replace a token charge.
- On 2026-12-22 the [Anthropic pricing table](https://platform.claude.com/docs/en/about-claude/pricing.md)
  lists Opus and Sonnet 5.6 alongside 5.5 in the 0.05× footnote. Check the per-model rows
  against that list and cite the footnote with the base input, stacking rule and Batch discount.
- [Gemini deprecations](https://ai.google.dev/gemini-api/docs/deprecations.md.txt) and the
  [model list](https://ai.google.dev/gemini-api/docs/models.md.txt) document the December 15
  route from Argon to Carbon for existing projects. The route can corroborate an unchanged
  price only. Availability, lifecycle and changed terms need review. The global
  [pricing notice](https://ai.google.dev/gemini-api/docs/pricing.md.txt) for January 12, 2027
  introduces cache-write billing. The December 22 review keeps Argon's price history and
  marks it deprecated. Google qualifies the listed shutdown dates as the earliest possible dates,
  so the route date does not establish an endpoint retirement date. The current thinking table has
  no Argon row, so its former effort options are no longer advertised.
- The [Gemini 4 list](https://aistudio.google.com/docs/models#all-gemini-4-models) includes
  Helium, Live 1 and Live Duplex 1. Where the pricing table gives a 95% read discount,
  the [cache-write rule](https://aistudio.google.com/docs/caching#gemini-4-caching-pricing-changes)
  gives a separate five-minute write rate of 1.25 times each base price. The model pages for
  [Gemini 4 Live](https://aistudio.google.com/docs/models/gemini-4-live) and
  [Live Translate](https://aistudio.google.com/docs/models/gemini-4-live-translate) exclude
  caching. Never apply the multiplier to session time or to output.
- The [Live thinking guide](https://aistudio.google.com/docs/live-api/thinking) documents
  the minimal default on Live 1 and Gemini 4 Live. Duplex defaults to medium and rejects
  minimal. These options appear separately from the general Gemini thinking table.
- The [Duplex billing rules](https://aistudio.google.com/docs/pricing#duplex-billing) use
  disjoint billable seconds plus thinking tokens. The reader checks the breakdown and
  pins the whitespace-normalized billing notes following the table. Review any change
  to the minimum, standby or rounding terms before accepting a new note digest.
  The other Live tables give token prices alongside illustrative minute costs. Use
  only the token prices and the [usage mapping](specification.md#google-gemini-google-gemini).
- [ElevenLabs API pricing](https://elevenlabs.io/pricing/api) includes products outside the
  tracked offerings. Report separately identified products for discovery and retain the blocking
  checks on unrecognized or ambiguous identities.

The [discovery reader](../readers/discovery.ts) records additional public listings, deprecations
and change logs. The [candidate report](../reconcile/src/discovery.ts) deduplicates model IDs,
checks source bytes, and includes relevant dated change log entries from the last 45 days.
The tracker names beside a candidate help investigation and cannot authorize publication.

## Found while fetching (2026-11-04)

### Anthropic

- The models overview `about-claude/models/overview.md` answers with a 307 to `/docs/en/models/overview.md`.
  Model pages are at `/docs/en/models/<model>/overview.md`. Claude Sonnet 5's page states its id, its
  default effort (`high`) and its status ("Active (legacy)").
- The effort page states which models support `xhigh` and `max`, and each current model's default.
- Footnote 3 of the pricing table says Claude Sonnet 5's introductory $2/$10 is now the standard price,
  and the scheduled increase to $3/$15 on 2026-09-01 "will not occur". So there is no dated step.
- The Batch table states input and output only. The cache prices in Batch come from the page's statement
  that the caching multipliers "stack with … the Batch API discount", and are entered as derivations.
- Web search is $10 per 1,000 searches, with no Batch price stated. Code execution has 1,550 free hours
  per organization per month, so it is `unsupported`.
- US-only inference (`inference_geo: "us"`) costs 1.1x, and fast mode is a separate price. Neither is
  part of the `anthropic:standard` tier.
- **The page of 2026-11-23.** Footnote 1 names Claude Fable 5.2, Claude Mythos 5.2, Claude Fable 5.1 and
  Claude Mythos 5.1 (0.025x cache hits); footnote 2 names Opus 5.5 and Sonnet 5.5 (0.05x). The reader
  accepts the earlier and the current wording of footnote 1, matched whole. The multiplier cell may read
  "0.1x base input price on most models"; the "What a cache hit costs depends on the model" table that
  follows must then state exactly the multipliers the footnotes state, and "All other models" 0.1x, or the
  whole table is `needs-review`. The web search sentence reads "On the Claude API, web search costs
  **$10 USD per 1,000 searches**" (the old wording is still accepted). The model list is the table
  under "Compare models" (earlier "Latest models"), and the legacy models are the links of "All models".
  The effort page names the default as "The API default is `high`".
- Claude Haiku 5.5 states two schedules by whole-request input: at most 100,000 tokens and more than
  100,000 tokens. Each is a priced offering condition (inputs: input, cached input and both cache writes).
  A sentence about data residency under long context is not modelled.

### OpenAI

- The tier tables are Standard, Flex/Batch (one table, labelled "Batch"), Fast and Ultrafast. "Priority
  processing was renamed Fast mode on July 30, 2026." There is no `openai:priority`.
- Each tier is a tab pane inside one `astro-island`. The real row data is serialized in the pane's
  `props` JSON (`rows`, and `alternateRows` for the Batch pane's Flex variant); the SSR `<table>` renders
  only the first four rows, so the reader parses the serialized rows and checks them against the SSR
  cells it can see. Only `openai:standard` is a schema tier — the Batch, Fast and Ultrafast panes are
  read and flagged `needs-review`, never silently ignored.
- The Standard table has five price columns: Input, Output, Cached input, 30m write and 12h write. Cache
  writes are billed separately.
- The 12-hour cache write is priced where the pricing table or the model page states it. For a row the
  table renders, the 12h cell is the price. For a later row, whose serialized props hold no 12-hour
  column, the price is the one in the model page's short-context Standard sentence ("… and $2.50 for
  12-hour retention, before long-context adjustments", or "A 12-hour cache write costs $N per million
  tokens for short-context requests at Standard pricing"), cited there; a sentence that disagrees with the
  table is `needs-review`. With neither, it is `unsupported`, as it is for `gpt-6-luna` and `gpt-6-sol`,
  whose pages state none. Cache writes above 272,000 input tokens stay `unsupported`.
- A segmented control in the flagship section toggles between "Short: ≤272K input tokens" and
  "Long: >272K input tokens". The reader takes the context boundary from those labels — a changed
  boundary is `needs-review`.
- The pricing table does not show the long-context price of the flagship models. The model page says
  "API prompts with more than 272K input tokens are priced at 2x input and cache rates and 1.5x output
  for the full request".
  - The catalog enters 2x input, 2x cached input and 1.5x output as derivations.
  - It marks the two cache-write rates above 272K `unsupported`, because whether "cache rates" covers
    them is not stated.
  - It reads "272K" as 272,000.
- Each model page carries a Pricing block: summary cards (Input, Cached input, Cache writes, Output)
  that must agree with the Standard table, and prose notes that state the cache multipliers, the
  long-context surcharge and the speed-tier multipliers. A card or note that contradicts the table is
  `needs-review`; a note the reader does not understand is `needs-review`.
- Tools are a separate table with a rowSpan group column: web search $10 per 1K calls, file search tool
  calls $2.50 per 1K calls, containers per 20-minute session by memory size, and file search storage
  per GB-day with 1 GB free. A row the reader cannot map to a tracked component is `needs-review`.
- "Regional processing (data residency) endpoints are charged a 10% uplift". This is not modelled.
- The model pages state the effort levels in a `reasoning.effort` sentence. `gpt-6-astra` states no
  default. `gpt-6.1-terra` and `gpt-6-luna` also support `none`.
- `GET /v1/models` lists ids only; absence from the list never retires a model.
- **The pages of 2026-11-23.**
  - The Flagship Standard table prices seven API models: `gpt-6.2-astra`, `gpt-6.2-sol`, `gpt-6-astra`,
    `gpt-6.1-sol`, `gpt-6.1-terra`, `gpt-6-luna` and `gpt-6-sol`. The catalog carries all seven. The
    specialized models (law, cyber, rosalind) are priced in their own section and are not carried. An id
    only in the Codex model list is not an API model.
  - The page has a Flex pane (Standard, Batch, Flex, Fast, Ultrafast). Its footnotes say Flex remains
    available on the listed models while the beta winds down and that it will not be added to new
    models; the reader accepts exactly those clauses. Flex is not a schema tier. The section has a
    second footnote after its last pane (the 30% and 40% discounts for eligible background requests,
    the regional and FedRAMP uplifts, the Fast rename and the GPT-5.6 Sol promotion): the reader
    enumerates every footnote of the section and accepts each clause only in its exact known wording,
    so a changed or added clause anywhere in them is an `unknown-footnote` finding.
  - The `gpt-6.2-*` model pages word the long-context note as "For requests with more than 272K input
    tokens, input and cache rates double and output costs 1.5 times the short-context rate for the full
    request." They state their 12-hour cache write price, which the reader checks against the table
    (12 hours must be 2x the 30-minute write), and tier multipliers ("Batch costs 50% of Standard
    rates", "Fast mode costs twice the Standard rate", "Ultrafast costs 3 times ... (Pacific time)"),
    which the reader only records as stated: it does not compare them with the Batch, Fast or Ultrafast
    panes, and none of them feeds a Standard rate. They
    state no `reasoning.effort` sentence, so the catalog holds no effort for them; a model with no
    catalog effort tolerates a page without one, and a model that has one does not.
  - Model pages list their ids under "Snapshots" or "Model IDs". A row marked deprecated on a tracked
    model is for a person.
  - The Tools table names the first row "Web search (incl. images)" and splits the preview rows by
    "(reasoning models)" and "(other models)", which are not tracked; the price text sits in a `<small>`
    ("1 GB free"). Web search, file search, containers and file search storage are read as before.

### Google Gemini

- The `.md.txt` URLs answer with a 301 to `aistudio.google.com/docs/<page>.md.txt`, then a 301 to
  `aistudio.google.com/docs/<page>.md`. The evidence records every hop.
- **Dates state no zone.** The page's only zone is "midnight Pacific Time", for rate-limit resets, which
  is not a statement about prices. Under the UTC rule (rule TIME-5 of the
  [specification](specification.md)), the 2027 step is at 2027-01-01T00:00:00Z. **This is the
  conservative reading:** if Google meant Pacific time, the higher price applies 8 hours early, never
  late.
- Gemini 3.8 Flash publishes one input price for every modality, and "Output price (including thinking
  tokens)". Context caching has a per-token price and a storage price per million tokens per hour
  (`cache_storage`, a compound unit).
- Grounding with Google Search and with Google Maps include 5,000 free requests a month, so they are
  `unsupported`.
- The TTS models now have Batch and Flex tabs, which the catalog does not yet carry.
- **Lyria is priced per song, not per token** (read 2026-11-05). Two sections have no tabs and a table
  headed **Paid Tier, per request in USD**:
  - `## Lyria 3.5`, whose id line is `lyria-3.5`: "Lyria 3.5 (Full Song)", $0.08 per song;
  - `## Lyria 3`, whose id line names two models, `lyria-3-clip-preview` and `lyria-3-pro-preview`, "a
    family of legacy music generation models": "Lyria 3 Clip Preview (30s)", $0.04 per song, and "Lyria 3
    Pro Preview (Full Song)", $0.08 per song.

  The free tier is "Not available" for all three.
  - **Component.** A song is one `generation` at `request`, per 1 (schema 1.1.0). A model id is bound to
    its row only when the row's name slugs to the id; a row that names no id of its section is
    `needs-review`, never guessed onto one.
  - **Lifecycle.** The schema has no "legacy" status. The models page lists `lyria-3.5` as "Stable" and the
    two Lyria 3 models as "Preview"; the deprecations page lists all three with "No shutdown date
    announced" and recommends `lyria-3.5` as the replacement of `lyria-3-pro-preview`. So `lyria-3.5` is
    `available`, the two Lyria 3 models are `preview` (the reader's rule: "Preview" in the row's name), and
    none has a `retiresOn`. A retirement needs a deprecation notice with a date (update policy).
  - **Failed requests.** The page does not say whether a failed or blocked request is billed. The
    specification's `generation` counts successful songs only (Section 15).
- **Gemini 4** (read 2026-11-22). The Standard tabs follow the 3.8 Flash form, with three differences:
  - The Context caching cell ends with "Implicit caching only (explicit caching is not supported).", so
    the page states no cache storage price and the catalog holds no `cache_storage` for these models. In
    that form the reader takes one exact shape: plain prices, with their date windows, and only
    whitespace around them. Any other text in the cell (a qualification, a link, a storage price) makes
    the whole cell `needs-review`.
  - The Grounding with Google Search row carries a footnote marker, and its definition follows the
    table. The reader takes a footnote's definition only at the start of a line, never a marker inside a
    cell. The marker on the Search row must resolve to exactly one definition with its glyph in the
    tab: the complete Search definition (whitespace aside) with nothing but whitespace after it, up to
    the next definition or the tab's close; anything else, or a second definition, is
    `unknown-footnote`. Some pages put the definitions after the tab's close; that is read the same.
    Other footnotes are matched as before.
  - Carbon and Argon state two windows per component, "through November 30, 2026" and "starting
    December 1, 2026". Hydrogen alone has a free tier, which is not modelled.
- `cloud.google.com/model-garden/pricing` prices **Vertex AI**. This catalog describes the Gemini Developer
  API (`generativelanguage.googleapis.com`), which is priced on `ai.google.dev`. The Vertex page is not a
  source for these models.

### ElevenLabs

- Every plan column of the per-plan table gives the same API rate, from "Free / Pay as you go" to
  "Business". The plans differ only in what they include, which is not modelled. Hence the one tier,
  `elevenlabs:pay-as-you-go`.
- The price sits on a product card ("v4", "$0.08", "Price per 1K characters") and is restated in the
  per-plan table under the matching section; the card value must equal every plan column or the rate is
  `needs-review`. Products priced on the page but absent from the name map below are flagged, never
  silently dropped or guessed onto a model id.
- "Music and Sound Effects are billed per generation", at a per-minute price. The page does not state the
  metering granularity.
- The models page lists `music_v1` as deprecated, "removed on January 31, 2027", and
  `eleven_text_to_sound_v2` as deprecated, "removed on March 1, 2027". Their successors are `music_v2` or
  `music_v2_5`, and `eleven_text_to_sound_v3`. A tracked deprecated model whose removal notice
  disappears, or a second sentence that contradicts the notice's date, is `needs-review`.
- `GET /v1/models` answers with a bare JSON array of model records, each with `model_id` and
  `model_rates` cost multipliers. The multipliers are recorded for the reconciler's cross-check — a
  multiplier is never a price. A record without a `model_id` is `needs-review`.

### ElevenLabs product names

The pricing page names products. This map ties each name the catalog uses to the API model id on the
models page.

| Pricing page product | Model id                  | Unit on the page        | How mapped                    |
| -------------------- | ------------------------- | ----------------------- | ----------------------------- |
| v4 (Text to Speech)  | `eleven_v4`               | Price per 1K characters | Product name                  |
| v3 (Text to Speech)  | `eleven_v3`               | Price per 1K characters | Product name                  |
| v2 Multilingual      | `eleven_multilingual_v2`  | Price per 1K characters | Product name                  |
| Music                | `music_v1`                | Price per minute        | Product name                  |
| Music                | `music_v2_5`              | Price per minute        | Owner attribution, 2026-11-05 |
| Music                | `music_v2`                | Price per minute        | Owner attribution, 2026-11-05 |
| Sound Effects        | `eleven_text_to_sound_v2` | Price per minute        | Product name                  |
| Sound Effects        | `eleven_text_to_sound_v3` | Price per minute        | Owner attribution, 2026-11-05 |

"Music" and "Sound Effects" are products, each with several model ids. The page gives one price per
product, which the catalog applies to the model id it lists — and, for the three rows marked "Owner
attribution", to the successor models the owner priced at it.

### Owner attributions (2026-11-05)

The pricing page prices products and names no model id, so no page states a rate for the three
successors. The owner decided on 2026-11-05 (decision "A") that each product's rate applies to them:
`music_v2_5` and `music_v2` at the Music card's rate, `eleven_text_to_sound_v3` at the Sound Effects
card's. The catalog records exactly that — an **owner attribution**: the owner's word that the
product's rate is the model's rate, dated and listed in the reader's `OWNER_ATTRIBUTIONS`, and read
fresh from the card on every run. It is not a rate the page states for the model, and the provenance
note says so.

- Adding an entry is an owner decision, never something the reader infers: a "replacement model
  suggestion" is a migration suggestion, not a price.
- It falls back to review — `needs-review`, no rate — whenever what it rides on stops holding: the
  model is no longer a current model of the models page in the same reading (absent or listed as
  deprecated), or the pricing page stops being model-agnostic for the card (a model id in the card's
  own text or its plan-table rows, a second price on the card, or a sibling card or plan-table
  section that distinguishes a model of the product, like a "Music v2.5" beside "Music").
- A changed card price reaches the attributed models the same way it reaches the mapped one: nothing
  is frozen, and a plan table that contradicts the card taints both.
- A successor with no attribution keeps the candidate behaviour: for a successor the models page
  names a replacement, the reader shows the product's rate as a `needs-review` **candidate** with the
  reason `unstated-rate`, naming the replacement cell it saw. It never becomes a catalog entry by
  itself.
- `GET /v1/models` was not read for this (it needs a key, and no key is used here). Its records state
  `model_rates` multipliers, never a price or a product. If a record ever lists a model under a
  product, that is evidence for the map.

## Cross-checks

Two third-party trackers are read as cross-checks. They are never a source of a value. They count only
as the [update policy](update-policy.md#cross-checks) says: same tier, condition and window, revised
after the catalog's observation, and deduplicated by lineage.

| Tracker      | What is read                                                                                                                                                                   | Lineage (declared upstreams)                                                    | Revision of an entry                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| models.dev   | `https://models.dev/api.json`                                                                                                                                                  | `models.dev`                                                                    | The model's `last_updated`, as 00:00 UTC of that date           |
| genai-prices | The newest commit of `prices/new_data/v2/data.json` (GitHub's commits API), then that file and `prices/providers/<provider>.yml` at that commit, so the bytes are one snapshot | `genai-prices`, `models.dev`, `litellm`, `helicone`, `llm-prices`, `openrouter` | The model's `prices_checked` in the provider file, as 00:00 UTC |

- **Lineage.** genai-prices took its initial data from, and still pulls price updates from, other
  trackers. Its README credits Helicone, OpenRouter, LiteLLM and llm-prices, and the owner adds
  models.dev. It therefore shares models.dev's upstream, and the two count as **one** independent
  cross-check.
- **genai-prices v1 is frozen.** `prices/data.json` no longer receives price updates (its README), so it
  is not read.
- **Exact ids only.** A model is matched on its exact id, never through a tracker's prefix `match` rules.
  A rule such as `starts_with: claude-fable-5` would reach `claude-fable-5-1`.
- **ElevenLabs has no third-party cross-check.** models.dev lists no ElevenLabs model, and genai-prices
  lists only the Realtime models. `GET /v1/models` `model_rates` is the provider's own, so it shares the
  source of truth's lineage. It is recorded, and a multiplier other than 1 on a tracked model is
  `needs-review`, but it never confirms a price. ElevenLabs changes are always `single-source`.

### How the trackers' fields map

| Tracker field                                                  | Component                          | Notes                                                                                                                                                                                                           |
| -------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| models.dev `cost.input`; genai-prices `input_mtok`             | `input`                            | USD per million tokens. Unmapped when a modality-specific input price differs                                                                                                                                   |
| models.dev `cost.output`; genai-prices `output_mtok`           | `output`                           | Unmapped when models.dev states a separate `reasoning` price, or an output modality differs                                                                                                                     |
| models.dev `cost.cache_read`; genai-prices `cache_read_mtok`   | `input_cached`                     |                                                                                                                                                                                                                 |
| genai-prices `cache_write_5m_mtok`, `cache_write_1h_mtok`      | `cache_write_5m`, `cache_write_1h` |                                                                                                                                                                                                                 |
| models.dev `cost.cache_write`; genai-prices `cache_write_mtok` | `cache_write_5m`                   | Anthropic only (its default cache lifetime is five minutes; genai-prices prices a 5-minute write at the generic key when no 5-minute key exists). Unmapped for every other provider, where it names no lifetime |
| genai-prices `output_audio_mtok`                               | `output_audio`                     |                                                                                                                                                                                                                 |
| genai-prices `web_searches_kcount`                             | `web_search`                       | Per 1000 requests                                                                                                                                                                                               |

- **Tiers.** A tracker's base prices are the provider's standard tier. A genai-prices
  `price_variants` entry with `when: {processing: "batch"}` is `anthropic:batch`. Every other variant is
  a tier the schema does not model.
- **Windows.**
  - models.dev states no dates, so its readings are undated.
  - A genai-prices `start_date` D is 00:00 UTC, which is how genai-prices applies it. Dated entries
    chain into `[∅, D₁)`, `[D₁, D₂)`, … .
  - A Batch variant's `start_date` is genai-prices' verification date ("earlier batch history is not
    modelled"). So it covers only `[D, …)` and never confirms an undated Batch fact.
- **Conditions.** genai-prices tiers `{base, tiers: [{start, price}]}` are whole-request cliffs:
  genai-prices applies a tier to every token once the total input exceeds `start`. They map to
  `{inputTokens: {lte: start}}` and `{inputTokens: {gt: start}}`, and a flat key of the same entry covers
  every schedule. A models.dev entry with `tiers` covers nothing, because its boundary semantics are not
  stated.
  - **Conditional prices are not confirmed by either tracker.** A schedule is defined by its bound and
    by which tokens the bound counts (the condition inputs, COND-2). A conditional cross-check counts
    only when it states the same condition inputs as the official reading. genai-prices does not
    state which tokens its "total input" sums, so its conditional readings are shown and never
    counted. Long-context prices therefore always wait for a person.
- **Amounts** are read from the JSON literal, never through a binary float.

## Decided in later slices

The exact tables, headers and footnotes each reader asserts were decided in C2 (Anthropic, Gemini) and
C3 (OpenAI, ElevenLabs); see the reader sources under [`readers/`](../readers/). How long daily reads keep
their evidence is in [trust and provenance](trust-and-provenance.md#evidence-retention).
