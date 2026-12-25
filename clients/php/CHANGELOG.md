# Changelog

All notable changes to this package are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-25

### Added

- Read schema 1.3.x and earlier 1.x catalogs. Price separate visual input, cached media,
  five-minute media writes and billable Live session durations. Basis version 1 is unchanged.

### Compatibility

- Upgrade the Composer constraint from `^0.3` to `^0.4` before loading a schema 1.3.x catalog.
  The 0.3.x client rejects it with `unsupported-schema-version`.

## [0.3.0] - 2026-11-29

### Added

- Schema 1.2.0 (basis version 1, unchanged). `Catalog::load` and the loaders accept `schemaVersion` `1.0.x`,
  `1.1.x` and `1.2.x`, and reject everything else with `unsupported-schema-version` (VAL-3).
- The optional model member `inputModalities` (MOD-1): `Catalog::inputModalities($provider, $modelId)` and
  `Model::$inputModalities` return the list of `text`, `image`, `audio`, `video` and `pdf` the model's page
  states, in that order, or `null` when the catalog states none. `null` means not established, never "text
  only". An empty list, or an unknown,
  repeated or misordered string, is `invalid-input-modalities` (`ErrorCode::InvalidInputModalities`).
- A catalog that declares `1.0.x` or `1.1.x` has no `inputModalities`: a model that carries one is
  `invalid-structure`, so such a document means what it meant before.
- The components `input_audio` (audio input tokens, priced apart from `input`) and `input_audio_duration`
  (audio input duration, in a unit of duration) (COMP-1). A catalog that declares `1.0.x` or `1.1.x` does not
  know them: naming one is `unknown-component`.
- The optional model members `audioTokensPerSecond` and `structuredOutputWithAudio` (AUD-1), read by
  `Catalog::audioTokensPerSecond()` and `Catalog::structuredOutputWithAudio()` and by `Model::$audioTokensPerSecond`
  and `Model::$structuredOutputWithAudio`. The first is the tokens one second of audio input counts as, as a
  decimal string, or `"unstated"`; the second is `supported`, `unsupported` or `unstated`. Both are `null`
  when the catalog says nothing. A bad value is `invalid-audio-input` (`ErrorCode::InvalidAudioInput`), and so
  is a member, or a priced `input_audio` or `input_audio_duration` rate, on a model without `audio` among its
  input modalities, or a priced `input_audio` rate on a model without `audioTokensPerSecond`. A `1.0.x` or
  `1.1.x` document that carries either member is `invalid-structure`.
- The conformance runner passes the vectors added for 1.2.0.

### Compatibility

- Data that declares `1.0.x` or `1.1.x` loads and prices exactly as before, and `Model` takes the new
  members as last constructor arguments that default to `null`. Data that declares `1.2.0` is rejected by
  0.2.x (it accepts `1.0.x` and `1.1.x`), and the previous last good copy stays in force there. Upgrade
  the client before adopting a data release that declares `1.2.0`.

## [0.2.0] - 2026-11-05

### Added

- Schema 1.1.0 (basis version 1, unchanged). `Catalog::load` and the loaders accept `schemaVersion` `1.0.x`
  and `1.1.x`, and reject everything else with `unsupported-schema-version` (VAL-3).
- The component `generation` (COMP-1): dimension requests, per call, priced in the unit `request`. A usage
  report may state it, and a catalog may price it. Any other unit is `unit-mismatch` (UNIT-1).
- A catalog that declares `1.0.x` uses the 1.0.0 vocabulary: naming `generation` in one is
  `unknown-component`, so a 1.0.x document means what it meant to a 1.0.0 client.
- The conformance runner passes the vectors added for 1.1.0.

### Compatibility

- Data that declares `1.0.x` loads and prices exactly as before. Data that declares `1.1.0` is rejected by
  0.1.x (it accepts only `1.0.x`), and the previous last good copy stays in force there. Upgrade the
  client before adopting a data release that declares `1.1.0`.

## [0.1.0] - 2026-11-05

### Added

- The framework-neutral core, built from the specification (schema 1.0.0, basis version 1):
  - `Catalog::load`, `loadFile` and `loadUrl` (PSR-18 and PSR-17): the raw-text checks JSON-1 and JSON-2
    before parsing, then structure and semantic validation, failing atomically with the specification's
    codes; `CatalogLoader` keeps the last good copy;
  - `Catalog::loadUrl` refuses `http` and an `https`-to-`http` redirect unless allowed, wraps every
    fetch failure in `SourceException`, and reads the `.sha256` sidecar when no digest is given;
  - `Catalog::price`, `Pricing::priceFromBasis` and `Pricing::convertRate`, in exact arithmetic with
    `brick/math`; the model, alias and effort reads;
  - RFC 8785 canonicalization (`Jcs`) for the basis, and typed exceptions that carry the specification's
    error code and `missing`.
- The second-round rules of the specification:
  - a digest is 64 lowercase hexadecimal characters, and any other spelling is `hash-mismatch` (VAL-2);
    `Catalog::loadWithSidecar` and `CatalogLoader::loadWithSidecar` take the text of `catalog.json.sha256`
    and read the first field of its first line;
  - `-0` is refused, not read as 0, wherever a nonnegative integer is required (JSON-2): `invalid-usage`
    in a usage report, `invalid-per` or `invalid-structure` in a catalog;
  - the conformance runner reads the `sidecar` input of a `load` vector.
- A conformance runner over every vector of `conformance/`, with unit tests for the parts the vectors
  do not pin.
- The release procedure ("Releasing" in the README) and the `php-split.yml` workflow that publishes the
  read-only mirror on `php-v*` tags.

### Dependencies

- Runtime: `brick/math` (exact rationals and big integers); the interfaces `psr/http-client`,
  `psr/http-factory` and `psr/clock`.

[Unreleased]: https://github.com/openadviser/ai-catalog/compare/php-v0.4.0...HEAD
[0.4.0]: https://github.com/openadviser/ai-catalog/compare/php-v0.3.0...php-v0.4.0
[0.3.0]: https://github.com/openadviser/ai-catalog/compare/php-v0.2.0...php-v0.3.0
[0.2.0]: https://github.com/openadviser/ai-catalog/compare/php-v0.1.0...php-v0.2.0
[0.1.0]: https://github.com/openadviser/ai-catalog/releases/tag/php-v0.1.0
