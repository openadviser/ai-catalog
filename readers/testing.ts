// Test helpers: the saved evidence and the tracked scope every reader test shares.
//
// The fixtures are the real pages C1 saved under `evidence/` — the tests read them in
// place rather than duplicating the bytes. The API fixtures live next to each
// reader's tests as documented example responses; no test ever calls a live API.
//
// The reader tests are pinned to the seed: a page is exactly the body the frozen seed
// catalog (`fixtures/seed-catalog.json`) cites for its URL, found by sha256, and the tracked
// scope is that catalog too. The update job later commits newer pages under `evidence/` and
// changes `data/catalog.json`; a reader's regression tests must not move with them, or the
// update's own check could never pass. Evidence is never deleted (a body no value cites any
// more is listed in `evidence/superseded.json`, and check-data fails if a listed body is
// missing), so the seed's bodies stay whatever the catalog cites later.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Evidence,
  EvidenceStore,
  type TrackedScope,
  trackedScope,
} from "@openadviser/ai-catalog-readers-kit";
import { provenances } from "../scripts/check-data.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const EVIDENCE = join(ROOT, "evidence");
/** `data/catalog.json` as the seed entered it, frozen for the reader tests. */
export const SEED_CATALOG = join(ROOT, "readers", "fixtures", "seed-catalog.json");

/** URL → the sha256 of the body the frozen seed catalog cites for it. */
export function seedCitations(): Map<string, string> {
  const out = new Map<string, string>();
  const cite = (url: string, sha: string) => {
    const seen = out.get(url);
    if (seen !== undefined && seen !== sha)
      throw new Error(`the seed cites two bodies for ${url}: ${seen} and ${sha}`);
    out.set(url, sha);
  };
  for (const { provenance } of provenances(seedCatalog())) {
    cite(provenance.url as string, provenance.evidence as string);
    const inputs =
      (provenance.derivation as { inputs?: { url: string; evidence: string }[] } | undefined)
        ?.inputs ?? [];
    for (const i of inputs) cite(i.url, i.evidence);
  }
  return out;
}

/**
 * The saved evidence under `dir`, where `latest(url)` is the seed's body for the URL: the
 * one the seed catalog cites, by sha256, never merely the earliest or newest retrieval. A
 * URL the seed does not cite must stay absent even after a later release saves it.
 */
export function store(dir: string = EVIDENCE): { latest(url: string): Evidence | undefined } {
  const s = new EvidenceStore(dir);
  const cited = seedCitations();
  return {
    latest(url: string): Evidence | undefined {
      const records = s.recordsFor(url);
      const sha = cited.get(url);
      if (sha === undefined) return undefined;
      const record = records.find((r) => r.sha256 === sha);
      if (record === undefined) return undefined;
      const body = s.body(record.sha256);
      if (body === undefined) return undefined;
      return new Evidence({
        bytes: body.bytes,
        url: record.requestedUrl,
        retrievedAt: record.retrievedAt,
        sha256: record.sha256,
      });
    },
  };
}

/** The seed's saved body for `url` — throws when C1 never fetched it. */
export function page(url: string): Evidence {
  const saved = store().latest(url);
  if (saved === undefined) throw new Error(`no saved evidence for ${url}`);
  return saved;
}

export function seedCatalog(): unknown {
  return JSON.parse(readFileSync(SEED_CATALOG, "utf8")) as unknown;
}

export function scope(provider: string): TrackedScope {
  return trackedScope(seedCatalog(), provider);
}

/**
 * The seed's tracked scope plus the three Lyria models of the 1.1.0 catalog. The frozen seed
 * predates them; the tests that read the Lyria tables track them through this scope instead of
 * moving with `data/catalog.json`.
 */
export function scopeWithLyria(): TrackedScope {
  const catalog = structuredClone(seedCatalog()) as {
    providers: { id: string; models: unknown[] }[];
  };
  const gemini = catalog.providers.find((p) => p.id === "google-gemini");
  if (gemini === undefined) throw new Error("the seed has no google-gemini provider");
  for (const [id, status] of [
    ["lyria-3.5", "available"],
    ["lyria-3-clip-preview", "preview"],
    ["lyria-3-pro-preview", "preview"],
  ] as const) {
    gemini.models.push({
      id,
      status,
      offerings: [{ tier: "google-gemini:standard", rates: [{ component: "generation" }] }],
    });
  }
  return trackedScope(catalog, "google-gemini");
}

/**
 * The Gemini pricing and thinking pages read on 2026-11-22, the first to carry the Gemini 4
 * models. The frozen seed predates them, so the tests that read those sections pin the bodies
 * by sha256 (evidence is never deleted).
 */
export const GEMINI4_PRICING = "40202cdd6fc4eb04984af6ba5426b234540a0b37d819ed0c1d9d34f1d38fd155";
export const GEMINI4_THINKING = "a964d5cf09c78e857929495388c4b425bfe1901f83f415b2c6239fd8130d2588";

/** A saved body by its sha256, whatever the seed cites for its URL. */
export function body(sha256: string): Evidence {
  const saved = new EvidenceStore(EVIDENCE).body(sha256);
  if (saved === undefined) throw new Error(`no saved body ${sha256}`);
  return saved;
}

export const GEMINI4_IDS = [
  "gemini-4-carbon",
  "gemini-4-argon",
  "gemini-4-neon",
  "gemini-4-hydrogen",
] as const;

/**
 * The seed's tracked scope plus the four Gemini 4 models of the catalog: each a priced model
 * with effort levels and the Standard components their tab states (no cache storage: the page
 * says explicit caching is not supported).
 */
export function scopeWithGemini4(): TrackedScope {
  const catalog = structuredClone(seedCatalog()) as {
    providers: { id: string; models: unknown[] }[];
  };
  const gemini = catalog.providers.find((p) => p.id === "google-gemini");
  if (gemini === undefined) throw new Error("the seed has no google-gemini provider");
  const components = ["input", "output", "input_cached", "grounding_search", "grounding_maps"];
  for (const id of GEMINI4_IDS) {
    gemini.models.push({
      id,
      status: "available",
      effort: { levels: [], default: null },
      offerings: [
        { tier: "google-gemini:standard", rates: components.map((component) => ({ component })) },
      ],
    });
  }
  return trackedScope(catalog, "google-gemini");
}

/**
 * The seed's tracked scope plus the three ElevenLabs successors of the 1.1.0 catalog, each
 * with a pay-as-you-go minute rate — the offering the owner's 2026-11-05 attribution of the
 * product cards' rates gives them.
 */
export function scopeWithElevenlabsSuccessors(): TrackedScope {
  const catalog = structuredClone(seedCatalog()) as {
    providers: { id: string; models: unknown[] }[];
  };
  const eleven = catalog.providers.find((p) => p.id === "elevenlabs");
  if (eleven === undefined) throw new Error("the seed has no elevenlabs provider");
  const priced = [
    { tier: "elevenlabs:pay-as-you-go", rates: [{ component: "output_audio_duration" }] },
  ];
  eleven.models.push(
    { id: "music_v2_5", status: "available", offerings: priced },
    { id: "music_v2", status: "available", offerings: priced },
    { id: "eleven_text_to_sound_v3", status: "available", offerings: priced },
  );
  return trackedScope(catalog, "elevenlabs");
}

/** `evidence` rebuilt around mutated bytes — the same URL and retrieval time. */
export function mutated(ev: Evidence, mutate: (text: string) => string): Evidence {
  const text = ev.bytes.toString("utf8");
  const out = mutate(text);
  if (out === text) {
    throw new Error(
      `the mutation did not change the evidence at ${ev.url} — the test is not testing anything`,
    );
  }
  return new Evidence({
    bytes: Buffer.from(out, "utf8"),
    url: ev.url,
    retrievedAt: ev.retrievedAt,
  });
}

/**
 * The Claude and OpenAI pages read on 2026-11-23, the pages that price the current Claude and
 * GPT API models (OLP-528). The frozen seed predates them, so the tests that read them pin the
 * bodies by sha256.
 */
export const PRICING_2026_11_23 = {
  anthropicPricing: "488e03e9cc17c794593348133aa9869d650964d599af58604a9838a0ae47e816",
  anthropicModels: "41f5ac40ac7890dc6983142312f31f0719430c3c242fc93a3fc5bc63e3816641",
  anthropicEffort: "4872b07f34ce1dfd6c966a747e300522e0cde076f256070b066968f24b3f41d8",
  openaiPricing: "154ec24ab36740d2081c41a74e3dc392800df77c138bd4c6e80a3989346d0bdb",
  openaiModelPages: {
    "gpt-6-astra": "1c863a98e63101be028d572039b5b95ed5ba102f799eb63aaf77865532b1404b",
    "gpt-6.1-terra": "53bffbcbb4c77e5b4512606692f2fe745fb19128c785dcba6f625f619cc30215",
    "gpt-6-luna": "c91b290a625032429e118b978f1d929eda8dbbf0157e19447cd2427f122f8158",
    "gpt-6.2-astra": "9f2514d9f660bdaa3f646844e5a77a04b4519f7d548584104d5c50a8e77ec70e",
    "gpt-6.2-sol": "fdb87bee20bf87fd2d493e21f765701fe5b749a61a4eff34a7bc5a4821bbb31d",
    "gpt-6-sol": "f28ea89c3002e09e4ceae2ce8c650108860054285147934976a0527e756b2f03",
  },
} as const;

const ANTHROPIC_STANDARD = [
  "input",
  "cache_write_5m",
  "cache_write_1h",
  "input_cached",
  "output",
  "web_search",
  "code_execution",
];
const OPENAI_STANDARD = [
  "input",
  "output",
  "input_cached",
  "cache_write_30m",
  "cache_write_12h",
  "web_search",
  "file_search",
  "containers",
  "file_search_storage",
];

/**
 * The seed's tracked scope for `anthropic` or `openai` plus the models of the 2026-11-23 catalog
 * that the frozen seed lacks or holds with no offering: each carries its Standard components, and
 * the ids in `withoutEffort` carry no effort (their pages state none).
 */
export function scopeWithPricedModels(
  provider: "anthropic" | "openai",
  ids: readonly string[],
  withoutEffort: readonly string[] = [],
): TrackedScope {
  const catalog = structuredClone(seedCatalog()) as {
    providers: { id: string; models: { id: string; [k: string]: unknown }[] }[];
  };
  const p = catalog.providers.find((x) => x.id === provider);
  if (p === undefined) throw new Error(`the seed has no ${provider} provider`);
  const tier = `${provider}:standard`;
  const components = provider === "anthropic" ? ANTHROPIC_STANDARD : OPENAI_STANDARD;
  for (const id of ids) {
    let m = p.models.find((x) => x.id === id);
    if (m === undefined) {
      m = { id, status: "available" };
      p.models.push(m);
    }
    if (!withoutEffort.includes(id)) m.effort = m.effort ?? { levels: [], default: null };
    m.offerings = [{ tier, rates: components.map((component) => ({ component })) }];
  }
  return trackedScope(catalog, provider);
}

/**
 * The pages of 2026-11-29 that carry the audio input rates (schema 1.2.0): the Gemini pricing
 * page, the OpenAI pricing page with its grouped audio table, and the Markdown model page of
 * gpt-audio-1.5. The frozen seed predates them, so the tests that read them pin the bodies by sha256.
 */
export const AUDIO_2026_11_29 = {
  geminiPricing: "25c38f04bee177640f35fa4dc8b88bdd5c140574bd500fd91110d18b476160db",
  openaiPricing: "5f81fbb96f3f2cddde509ea1da6ddeac3937ba8726ca6d58f5a01149ebb7b5b7",
  gptAudioPage: "24c0509644b80f180eb1d4b55f9d27b698dc990cc916dc7629d8d2a0e47297ac",
} as const;

/** The Gemini models whose Standard offering carries an `input_audio` rate in the 1.2.0 catalog. */
export const GEMINI_AUDIO_IDS = [
  "gemini-3.8-flash",
  "gemini-4-carbon",
  "gemini-4-argon",
  "gemini-4-neon",
  "gemini-4-hydrogen",
] as const;

/**
 * The seed's Gemini scope plus the four Gemini 4 models, with an `input_audio` component on the
 * Standard offering of each model in `audioIds` (gemini-3.8-flash is the seed's own).
 */
export function scopeWithGeminiAudio(audioIds: readonly string[] = GEMINI_AUDIO_IDS): TrackedScope {
  const catalog = structuredClone(seedCatalog()) as {
    providers: {
      id: string;
      models: { id: string; offerings?: { tier: string; rates: { component: string }[] }[] }[];
    }[];
  };
  const gemini = catalog.providers.find((p) => p.id === "google-gemini");
  if (gemini === undefined) throw new Error("the seed has no google-gemini provider");
  const components = ["input", "output", "input_cached", "grounding_search", "grounding_maps"];
  for (const id of GEMINI4_IDS) {
    gemini.models.push({
      id,
      status: "available",
      effort: { levels: [], default: null },
      offerings: [
        { tier: "google-gemini:standard", rates: components.map((component) => ({ component })) },
      ],
    } as (typeof gemini.models)[number]);
  }
  for (const id of audioIds) {
    const standard = gemini.models
      .find((m) => m.id === id)
      ?.offerings?.find((o) => o.tier === "google-gemini:standard");
    if (standard === undefined) throw new Error(`${id} has no Standard offering to add audio to`);
    standard.rates.push({ component: "input_audio" });
  }
  return trackedScope(catalog, "google-gemini");
}

/** The seed's OpenAI scope plus `gpt-audio-1.5` with the five components its pages price. */
export function scopeWithGptAudio(): TrackedScope {
  const catalog = structuredClone(seedCatalog()) as {
    providers: { id: string; models: unknown[] }[];
  };
  const openai = catalog.providers.find((p) => p.id === "openai");
  if (openai === undefined) throw new Error("the seed has no openai provider");
  openai.models.push({
    id: "gpt-audio-1.5",
    status: "available",
    offerings: [
      {
        tier: "openai:standard",
        rates: ["input", "input_cached", "output", "input_audio", "output_audio"].map(
          (component) => ({ component }),
        ),
      },
    ],
  });
  return trackedScope(catalog, "openai");
}
