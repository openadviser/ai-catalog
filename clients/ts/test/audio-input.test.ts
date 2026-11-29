// AUD-1: a model that accepts audio may state how its audio is priced and counted. `input_audio` and
// `input_audio_duration` are components, `audioTokensPerSecond` and `structuredOutputWithAudio` are model
// members. All are new in 1.2.0, so a document that declares 1.0.x or 1.1.x has none of them, and absent
// is not `unstated`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AiCatalogError,
  audioTokensPerSecond,
  load,
  models,
  price,
  resolveModel,
  structuredOutputWithAudio,
} from "../src/index.ts";

const fixture = (name: string): string =>
  readFileSync(new URL(`../../../conformance/fixtures/${name}`, import.meta.url), "utf8");
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

interface Rate {
  component: string;
  unit?: string;
  per?: number;
  [key: string]: unknown;
}
interface Model {
  id: string;
  inputModalities?: { values: string[] };
  audioTokensPerSecond?: { value: unknown; provenance?: unknown };
  structuredOutputWithAudio?: { value: unknown; provenance?: unknown };
  offerings: { rates: Rate[] }[];
}
interface Doc {
  schemaVersion: string;
  providers: { models: Model[] }[];
}

const modelOf = (c: Doc, id: string): Model => {
  const model = c.providers[0]?.models.find((m) => m.id === id);
  if (model === undefined) throw new Error(`the fixture has no model ${id}`);
  return model;
};

function document(change: (catalog: Doc) => void): Uint8Array {
  const catalog = JSON.parse(fixture("audio-input.json")) as Doc;
  change(catalog);
  return encode(JSON.stringify(catalog));
}

async function codeOf(bytes: Uint8Array): Promise<string | undefined> {
  try {
    await load(bytes);
    return undefined;
  } catch (error) {
    if (error instanceof AiCatalogError) return error.code;
    throw error;
  }
}

const usage = (quantities: Record<string, number>) => ({
  completeness: "complete" as const,
  quantities,
});
const request = (modelId: string, quantities: Record<string, number>) => ({
  provider: "openai",
  modelId,
  tier: "openai:standard",
  at: "2026-11-29T12:00:00Z",
  settlement: "booked" as const,
  usage: usage(quantities),
});

describe("audio input: reads", () => {
  it("reads the tokens per second and the structured-output statement a model makes", async () => {
    const catalog = await load(encode(fixture("audio-input.json")));
    expect(audioTokensPerSecond(catalog, "openai", "vector-listener")).toBe("32");
    expect(structuredOutputWithAudio(catalog, "openai", "vector-listener")).toBe("unstated");
    expect(audioTokensPerSecond(catalog, "openai", "vector-same-rate")).toBe("unstated");
    expect(structuredOutputWithAudio(catalog, "openai", "vector-same-rate")).toBe("supported");
    expect(structuredOutputWithAudio(catalog, "openai", "vector-by-minute")).toBe("unsupported");
  });

  it("answers null where the catalog says nothing, which is not unstated", async () => {
    const catalog = await load(encode(fixture("audio-input.json")));
    expect(audioTokensPerSecond(catalog, "openai", "vector-by-minute")).toBeNull();
    expect(audioTokensPerSecond(catalog, "openai", "vector-text-only")).toBeNull();
    expect(structuredOutputWithAudio(catalog, "openai", "vector-text-only")).toBeNull();
  });

  it("carries both on the model view", async () => {
    const catalog = await load(encode(fixture("audio-input.json")));
    const listener = resolveModel(catalog, "openai", "vector-listener");
    expect(listener.audioTokensPerSecond).toBe("32");
    expect(listener.structuredOutputWithAudio).toBe("unstated");
    expect(models(catalog, "openai").map((m) => m.audioTokensPerSecond ?? null)).toEqual([
      "32",
      "unstated",
      null,
      null,
    ]);
  });

  it("reads a catalog without the members as null for every model", async () => {
    const catalog = await load(encode(fixture("text.json")));
    for (const model of models(catalog, "anthropic")) {
      expect(model.audioTokensPerSecond).toBeNull();
      expect(model.structuredOutputWithAudio).toBeNull();
    }
  });

  it("canonicalises a stated number", async () => {
    const catalog = await load(
      document((c) => {
        const m = modelOf(c, "vector-listener").audioTokensPerSecond;
        if (m !== undefined) m.value = "12.50";
      }),
    );
    expect(audioTokensPerSecond(catalog, "openai", "vector-listener")).toBe("12.5");
  });
});

describe("audio input: pricing", () => {
  it("prices audio tokens at their own rate, apart from the text tokens", async () => {
    const catalog = await load(encode(fixture("audio-input.json")));
    const result = price(
      catalog,
      request("vector-listener", { input: 1000, input_audio: 2000, output: 500 }),
    );
    expect(result.exact).toBe("143/2000");
    expect(result.booked).toBe("0.07");
  });

  it("refuses a complete report that leaves out input_audio, and never reads it as zero", async () => {
    const catalog = await load(encode(fixture("audio-input.json")));
    try {
      price(catalog, request("vector-listener", { input: 1000, output: 500 }));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AiCatalogError);
      expect((error as AiCatalogError).code).toBe("usage-incomplete");
      expect((error as AiCatalogError).missing).toEqual(["input_audio"]);
    }
  });

  it("prices audio by duration in milliseconds", async () => {
    const catalog = await load(encode(fixture("audio-input.json")));
    const result = price(
      catalog,
      request("vector-by-minute", { input: 10000, input_audio_duration: 90000, output: 1000 }),
    );
    expect(result.exact).toBe("103/10000");
  });

  it("prices a rate equal to the text rate the same for audio and for text", async () => {
    const catalog = await load(encode(fixture("audio-input.json")));
    const asAudio = price(
      catalog,
      request("vector-same-rate", { input: 0, input_audio: 4000, output: 0 }),
    );
    const asText = price(
      catalog,
      request("vector-same-rate", { input: 4000, input_audio: 0, output: 0 }),
    );
    expect(asAudio.exact).toBe(asText.exact);
  });
});

describe("audio input: load-time rules", () => {
  it("refuses a value outside the vocabulary, with AUD-1's code", async () => {
    expect(
      await codeOf(
        document((c) => {
          const m = modelOf(c, "vector-listener").structuredOutputWithAudio;
          if (m !== undefined) m.value = "maybe";
        }),
      ),
    ).toBe("invalid-audio-input");
    for (const value of ["0", "0.00", "fast", "1e3", "-5", "32 ", ""]) {
      expect(
        await codeOf(
          document((c) => {
            const m = modelOf(c, "vector-listener").audioTokensPerSecond;
            if (m !== undefined) m.value = value;
          }),
        ),
      ).toBe("invalid-audio-input");
    }
  });

  it("calls a value that is not a string, or a member of another shape, a structure error", async () => {
    for (const value of [32, null, true, ["32"]]) {
      expect(
        await codeOf(
          document((c) => {
            const m = modelOf(c, "vector-listener").audioTokensPerSecond;
            if (m !== undefined) m.value = value;
          }),
        ),
      ).toBe("invalid-structure");
    }
    expect(
      await codeOf(
        document((c) => {
          const m = modelOf(c, "vector-listener").structuredOutputWithAudio;
          if (m !== undefined) delete m.provenance;
        }),
      ),
    ).toBe("invalid-structure");
  });

  it("needs audio among the input modalities for the members and for a priced audio rate", async () => {
    const textOnly = (c: Doc, id: string): void => {
      const m = modelOf(c, id).inputModalities;
      if (m !== undefined) m.values = ["text"];
    };
    expect(await codeOf(document((c) => textOnly(c, "vector-listener")))).toBe(
      "invalid-audio-input",
    );
    // A model that states no modalities at all is not established as hearing audio either.
    expect(
      await codeOf(
        document((c) => {
          delete modelOf(c, "vector-by-minute").inputModalities;
        }),
      ),
    ).toBe("invalid-audio-input");
  });

  it("needs the tokens per second, or unstated, for a priced input_audio rate", async () => {
    expect(
      await codeOf(
        document((c) => {
          delete modelOf(c, "vector-listener").audioTokensPerSecond;
        }),
      ),
    ).toBe("invalid-audio-input");
    // `unstated` satisfies it.
    expect(
      await codeOf(
        document((c) => {
          const m = modelOf(c, "vector-listener").audioTokensPerSecond;
          if (m !== undefined) m.value = "unstated";
        }),
      ),
    ).toBeUndefined();
  });

  it("does not need the tokens per second for a rate priced by duration", async () => {
    expect(await codeOf(encode(fixture("audio-input.json")))).toBeUndefined();
  });

  it("refuses an input_audio rate in minutes, which is outside the tokens dimension", async () => {
    expect(
      await codeOf(
        document((c) => {
          const rate = modelOf(c, "vector-listener").offerings[0]?.rates.find(
            (r) => r.component === "input_audio",
          );
          if (rate !== undefined) {
            rate.unit = "minute";
            rate.per = 1;
          }
        }),
      ),
    ).toBe("unit-mismatch");
  });

  it("refuses an input_audio_duration rate in tokens", async () => {
    expect(
      await codeOf(
        document((c) => {
          const rate = modelOf(c, "vector-by-minute").offerings[0]?.rates.find(
            (r) => r.component === "input_audio_duration",
          );
          if (rate !== undefined) {
            rate.unit = "token";
            rate.per = 1000000;
          }
        }),
      ),
    ).toBe("unit-mismatch");
  });
});

describe("audio input: earlier schema versions", () => {
  const asVersion = (version: string, change: (c: Doc) => void): Uint8Array =>
    document((c) => {
      c.schemaVersion = version;
      change(c);
    });
  /** A 1.0 or 1.1 document has no `inputModalities`, so the fixture is reduced to one text model. */
  const reduced = (c: Doc, keep: (m: Model) => void): void => {
    const listener = modelOf(c, "vector-listener");
    delete listener.inputModalities;
    delete listener.audioTokensPerSecond;
    delete listener.structuredOutputWithAudio;
    for (const o of listener.offerings) {
      o.rates = o.rates.filter((r) => r.component !== "input_audio");
    }
    keep(listener);
    for (const p of c.providers) p.models = p.models.filter((m) => m.id === "vector-listener");
  };

  for (const version of ["1.0.0", "1.1.0"]) {
    it(`reads ${version} as before, without the members and the components`, async () => {
      expect(await codeOf(asVersion(version, (c) => reduced(c, () => {})))).toBeUndefined();
    });

    it(`refuses audioTokensPerSecond in a ${version} document as a structure error`, async () => {
      expect(
        await codeOf(
          asVersion(version, (c) =>
            reduced(c, (m) => {
              m.audioTokensPerSecond = { value: "32", provenance: {} };
            }),
          ),
        ),
      ).toBe("invalid-structure");
    });

    it(`refuses structuredOutputWithAudio in a ${version} document as a structure error`, async () => {
      expect(
        await codeOf(
          asVersion(version, (c) =>
            reduced(c, (m) => {
              m.structuredOutputWithAudio = { value: "unstated", provenance: {} };
            }),
          ),
        ),
      ).toBe("invalid-structure");
    });

    it(`does not know input_audio or input_audio_duration in a ${version} document`, async () => {
      for (const component of ["input_audio", "input_audio_duration"]) {
        expect(
          await codeOf(
            asVersion(version, (c) =>
              reduced(c, (m) => {
                m.offerings[0]?.rates.push({
                  component,
                  disposition: "priced",
                  unit: component === "input_audio" ? "token" : "minute",
                  per: component === "input_audio" ? 1000000 : 1,
                  amount: "1.00",
                  currency: "USD",
                  provenance: modelOf(c, "vector-listener").offerings[0]?.rates[0]?.provenance,
                });
              }),
            ),
          ),
        ).toBe("unknown-component");
      }
    });
  }
});

describe("the published catalog's audio input", () => {
  const raw = (): { providers: { id: string; models: Model[] }[] } =>
    JSON.parse(readFileSync(new URL("../../../data/catalog.json", import.meta.url), "utf8"));
  const published = async () =>
    load(readFileSync(new URL("../../../data/catalog.json", import.meta.url)));

  const GEMINI = [
    "gemini-4-carbon",
    "gemini-4-argon",
    "gemini-4-neon",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
  ];

  it("states 32 tokens per second, and no structured-output statement, for the Gemini models that listen", async () => {
    const catalog = await published();
    for (const id of GEMINI) {
      expect(audioTokensPerSecond(catalog, "google-gemini", id), id).toBe("32");
      expect(structuredOutputWithAudio(catalog, "google-gemini", id), id).toBe("unstated");
    }
  });

  it("states what gpt-audio-1.5 does not say as unstated, and nothing for the models that cannot listen", async () => {
    const catalog = await published();
    expect(audioTokensPerSecond(catalog, "openai", "gpt-audio-1.5")).toBe("unstated");
    expect(structuredOutputWithAudio(catalog, "openai", "gpt-audio-1.5")).toBe("unstated");
    for (const model of models(catalog, "anthropic")) {
      expect(model.audioTokensPerSecond ?? null).toBeNull();
    }
    expect(audioTokensPerSecond(catalog, "openai", "gpt-6.2-astra")).toBeNull();
    expect(structuredOutputWithAudio(catalog, "google-gemini", "gemini-3.8-flash-tts")).toBeNull();
  });

  it("lists input_audio at the input rate, window for window, for every Gemini model that listens", () => {
    const gemini = raw().providers.find((p) => p.id === "google-gemini");
    for (const id of GEMINI) {
      const rates = gemini?.models.find((m) => m.id === id)?.offerings[0]?.rates ?? [];
      const windowOf = (r: Rate) => [r.validFrom ?? null, r.validUntil ?? null];
      const input = rates.filter((r) => r.component === "input");
      const audio = rates.filter((r) => r.component === "input_audio");
      expect(audio.length, id).toBe(input.length);
      expect(audio.length, id).toBeGreaterThan(0);
      for (const [i, a] of audio.entries()) {
        expect(a.amount, id).toBe(input[i]?.amount);
        expect(windowOf(a), id).toEqual(input[i] ? windowOf(input[i]) : null);
        expect(a.unit).toBe("token");
        expect(a.per).toBe(1000000);
      }
    }
  });

  it("prices gpt-audio-1.5 audio at $32 per million and text at $2.50, as its page states", async () => {
    const catalog = await published();
    const call = (q: Record<string, number>) =>
      price(catalog, {
        provider: "openai",
        modelId: "gpt-audio-1.5",
        tier: "openai:standard",
        at: "2026-11-29T12:00:00Z",
        settlement: "booked",
        usage: { completeness: "complete", quantities: q },
      });
    expect(call({ input: 1_000_000, input_audio: 0, output: 0, output_audio: 0 }).exact).toBe(
      "5/2",
    );
    expect(call({ input: 0, input_audio: 1_000_000, output: 0, output_audio: 0 }).exact).toBe(
      "32/1",
    );
    expect(call({ input: 0, input_audio: 0, output: 1_000_000, output_audio: 0 }).exact).toBe(
      "10/1",
    );
    expect(call({ input: 0, input_audio: 0, output: 0, output_audio: 1_000_000 }).exact).toBe(
      "64/1",
    );
  });

  it("steps carbon and argon on 2026-12-01 for audio as for text", async () => {
    const catalog = await published();
    const at = (instant: string, modelId: string, audio: number) =>
      price(catalog, {
        provider: "google-gemini",
        modelId,
        tier: "google-gemini:standard",
        at: instant,
        settlement: "booked",
        usage: {
          completeness: "complete",
          quantities: {
            input: 0,
            input_audio: audio,
            input_cached: 0,
            output: 0,
            grounding_search: 0,
            grounding_maps: 0,
          },
        },
      }).exact;
    for (const id of ["gemini-4-carbon", "gemini-4-argon"]) {
      expect(at("2026-11-30T23:59:59Z", id, 1_000_000), id).toBe("2/1");
      expect(at("2026-12-01T00:00:00Z", id, 1_000_000), id).toBe("4/1");
    }
  });
});
