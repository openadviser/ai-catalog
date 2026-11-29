// Section 12, "Other reads": a provider's models, a model's aliases, effort levels and input modalities. They carry no
// money. Each model is resolved by ID-1, ID-2 and ID-4.

import { type Catalog, dataOf } from "./catalog.ts";
import { fail } from "./errors.ts";
import type { Model, Provider } from "./model.ts";
import type { AudioStructuredOutput, EffortLevel, InputModality } from "./vocab.ts";

export interface ModelAlias {
  readonly id: string;
  readonly status: "active" | "retired";
}

export interface ModelEffort {
  /** Ascending, from `none` to `max` (EFF-1). */
  readonly levels: readonly EffortLevel[];
  readonly default: EffortLevel | null;
}

export interface ModelInfo {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly aliases: readonly ModelAlias[];
  readonly status: "preview" | "available" | "deprecated" | "retired";
  /** `YYYY-MM-DD`, or `null`. */
  readonly retiresOn: string | null;
  readonly capabilities: readonly string[];
  /** The tiers the model has an offering for. */
  readonly tiers: readonly string[];
  /** `null` when the catalog states no effort levels for the model. */
  readonly effort: ModelEffort | null;
  /**
   * What the model accepts as input, in the order text, image, audio, video, pdf (MOD-1). `null` when the
   * catalog states none: not established, which is not "text only". Optional in the type so that a
   * `ModelInfo` built before 1.2.0 stays assignable; every read of this client sets it.
   */
  readonly inputModalities?: readonly InputModality[] | null;
  /**
   * The tokens one second of audio input counts as, as a decimal string, or `"unstated"` when the model's
   * source states none (AUD-1). `null` when the catalog says nothing. Optional in the type for the same
   * reason as `inputModalities`.
   */
  readonly audioTokensPerSecond?: string | null;
  /**
   * Whether the model's source states that structured output works together with audio input (AUD-1).
   * `null` when the catalog says nothing. Optional in the type for the same reason as `inputModalities`.
   */
  readonly structuredOutputWithAudio?: AudioStructuredOutput | null;
}

function providerOf(catalog: Catalog, id: string): Provider {
  const provider = dataOf(catalog).providers.get(id);
  if (provider === undefined) return fail("unknown-provider", `no provider "${id}"`);
  return provider;
}

function view(provider: Provider, model: Model): ModelInfo {
  return Object.freeze({
    provider: provider.id,
    id: model.id,
    name: model.name,
    aliases: Object.freeze(model.aliases.map((a) => Object.freeze({ id: a.id, status: a.status }))),
    status: model.status,
    retiresOn: model.retiresOn,
    capabilities: Object.freeze([...model.capabilities]),
    tiers: Object.freeze([...model.offerings.keys()]),
    effort:
      model.effort === null
        ? null
        : Object.freeze({
            levels: Object.freeze([...model.effort.levels]),
            default: model.effort.default,
          }),
    inputModalities:
      model.inputModalities === null ? null : Object.freeze([...model.inputModalities]),
    audioTokensPerSecond: model.audioTokensPerSecond,
    structuredOutputWithAudio: model.structuredOutputWithAudio,
  });
}

/** The ids of the providers in the catalog. */
export function providers(catalog: Catalog): string[] {
  return [...dataOf(catalog).providers.keys()];
}

/** A provider's models, in the catalog's order. Refuses an unknown provider (`unknown-provider`). */
export function models(catalog: Catalog, provider: string): readonly ModelInfo[] {
  const p = providerOf(catalog, provider);
  return Object.freeze(p.models.map((m) => view(p, m)));
}

/**
 * Resolves a model by id or alias (ID-1, ID-2, ID-4). A retired alias still resolves. Refuses with
 * `unknown-provider` or `unknown-model`.
 */
export function resolveModel(catalog: Catalog, provider: string, modelId: string): ModelInfo {
  const p = providerOf(catalog, provider);
  const model = p.modelsById.get(modelId) ?? p.modelsByAlias.get(modelId);
  if (model === undefined) return fail("unknown-model", `no model or alias "${modelId}"`);
  return view(p, model);
}

/** A model's input modalities, or `null` when the catalog states none (MOD-1). */
export function inputModalities(
  catalog: Catalog,
  provider: string,
  modelId: string,
): readonly InputModality[] | null {
  return resolveModel(catalog, provider, modelId).inputModalities ?? null;
}

/**
 * The tokens one second of audio input counts as: a decimal string, `"unstated"` when the model's source
 * states none, or `null` when the catalog says nothing (AUD-1).
 */
export function audioTokensPerSecond(
  catalog: Catalog,
  provider: string,
  modelId: string,
): string | null {
  return resolveModel(catalog, provider, modelId).audioTokensPerSecond ?? null;
}

/**
 * Whether the model's source states that structured output works together with audio input: `supported`,
 * `unsupported` or `unstated`, or `null` when the catalog says nothing (AUD-1).
 */
export function structuredOutputWithAudio(
  catalog: Catalog,
  provider: string,
  modelId: string,
): AudioStructuredOutput | null {
  return resolveModel(catalog, provider, modelId).structuredOutputWithAudio ?? null;
}

/** A model's effort levels, or `null` when the catalog states none. */
export function effort(catalog: Catalog, provider: string, modelId: string): ModelEffort | null {
  return resolveModel(catalog, provider, modelId).effort;
}
