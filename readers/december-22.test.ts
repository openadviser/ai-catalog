// Fixed provider bodies and a minimal tracked scope. Future releases can move
// data/catalog.json without changing these examples or requiring live access.
import { readAnthropic } from "@openadviser/ai-catalog-reader-anthropic";
import { readGemini } from "@openadviser/ai-catalog-reader-gemini";
import {
  Evidence,
  EvidenceStore,
  type RateReading,
  type Reading,
  trackedScope,
} from "@openadviser/ai-catalog-readers-kit";
import { describe, expect, it } from "vitest";
import { excerptReasons } from "../reconcile/src/excerpt.ts";
import { EVIDENCE } from "./testing.ts";

const store = new EvidenceStore(EVIDENCE);
function snapshot(hash: string) {
  const page = store.body(hash);
  if (!page) throw new Error(hash);
  return page;
}
const claude = snapshot("04f664dbf11c8bcafb8317f951666f3b4d736c542b754cb82b47c92933d7d5c2");
const gemini = snapshot("7891643b0be922474a262954e1d09eea1a5877abe03d2c0a234c77f482255de3");
const deprecations = snapshot("0732d1dec76fa5ab8d81f130d71249c8fe61ac6932c09becc1700a19944f1d17");
function change(page: Evidence, old: string, replacement: string) {
  const text = page.text.replace(old, () => replacement);
  expect(text).not.toBe(page.text);
  return new Evidence({ bytes: Buffer.from(text), url: page.url, retrievedAt: page.retrievedAt });
}
const opus = "claude-opus-5-6";
const sonnet = "claude-sonnet-5-6";
const anthropicScope = trackedScope(
  { providers: [{ id: "anthropic", models: [{ id: opus }, { id: sonnet }] }] },
  "anthropic",
);
function tracked(id: string, ...components: string[]) {
  return {
    id,
    status: id === "gemini-4-argon" ? "deprecated" : "available",
    offerings: [
      { tier: "google-gemini:standard", rates: components.map((component) => ({ component })) },
    ],
  };
}
const googleScope = trackedScope(
  {
    providers: [
      {
        id: "google-gemini",
        models: [
          ...[
            "gemini-4-carbon",
            "gemini-4-neon",
            "gemini-4-hydrogen",
            "gemini-4-argon",
            "gemini-helium",
          ].map((id) => tracked(id, "input_audio", "cache_write_5m")),
          tracked(
            "gemini-live-1",
            "input_audio",
            "cache_write_5m",
            "cache_write_5m_audio",
            "cache_write_5m_visual",
          ),
          tracked("gemini-live-duplex-1", "cache_write_5m"),
          tracked("gemini-4-live", "input_audio"),
          tracked("gemini-4-live-translate", "input_audio"),
        ],
      },
    ],
  },
  "google-gemini",
);
function google(pricing = gemini, notice = deprecations) {
  return readGemini({ pricing, deprecations: notice }, googleScope).readings;
}
function prices(rows: Reading[], model: string, tier = "google-gemini:standard") {
  const paid = rows.filter(
    (r): r is RateReading =>
      r.kind === "rate" &&
      r.outcome === "ok" &&
      r.modelId === model &&
      r.tier === tier &&
      r.fact.disposition === "priced",
  );
  return Object.fromEntries(
    paid.map((r) => [r.component, r.fact.disposition === "priced" ? r.fact.amount : undefined]),
  );
}
describe("Claude 5.6", () => {
  it("checks Standard and Batch amounts and the actual operands behind derived prices", () => {
    const { readings } = readAnthropic({ pricing: claude }, anthropicScope);
    for (const [model, standard, batch] of [
      [opus, ["4", "20", "5", "8", "0.20"], ["2", "10", "2.5", "4", "0.1"]],
      [sonnet, ["2", "10", "2.50", "4", "0.10"], ["1", "5", "1.25", "2", "0.05"]],
    ] as const) {
      for (const [tier, expected] of [
        ["anthropic:standard", standard],
        ["anthropic:batch", batch],
      ] as const) {
        const rates = prices(readings, model, tier);
        expect([
          rates.input,
          rates.output,
          rates.cache_write_5m,
          rates.cache_write_1h,
          rates.input_cached,
        ]).toEqual(expected);
      }
      for (const r of readings.filter((r) => r.modelId === model && r.kind === "rate"))
        expect(excerptReasons(r, (hash) => store.body(hash)?.bytes)).toEqual([]);
    }
  });
  it.each([
    ["and Claude Sonnet 5.5 are priced at 0.05x", "and Claude Sonnet 5.5 are priced at 0.04x"],
    ["Claude Opus 5.6 and Claude Opus 5.5 | 0.05x", "Claude Opus 5.6 and Claude Opus 5.5 | 0.10x"],
    [
      "Claude Sonnet 5.6 and Claude Sonnet 5.5 | 0.05x | $0.10",
      "Claude Sonnet 5.6 and Claude Sonnet 5.5 | 0.05x | $0.20",
    ],
  ])("refuses a conflicting cache rule at %s", (from, to) => {
    const { readings } = readAnthropic({ pricing: change(claude, from, to) }, anthropicScope);
    expect(readings.some((r) => r.outcome === "needs-review")).toBe(true);
    expect(readings.filter((r) => r.kind === "rate" && r.outcome === "ok")).toEqual([]);
  });
});
describe("Gemini 4", () => {
  it("checks the distinct Live and Duplex defaults against the Live guide", () => {
    const liveThinking = snapshot(
      "8a79575da534f02c9399f2209a65253607977e2cac33cbb7d464b2a2dc20cf36",
    );
    const rows = readGemini({ liveThinking }, googleScope).readings;
    expect(
      rows.filter((r) => r.kind === "effort").map((r) => [r.modelId, r.default, r.levels]),
    ).toEqual([
      ["gemini-live-1", "minimal", ["minimal", "low", "medium", "high"]],
      ["gemini-4-live", "minimal", ["minimal", "low", "medium", "high"]],
      ["gemini-live-duplex-1", "medium", ["low", "medium", "high"]],
    ]);
    const changed = change(liveThinking, '"medium"` (default)', '"medium"` (optional)');
    expect(readGemini({ liveThinking: changed }, googleScope).readings).toContainEqual(
      expect.objectContaining({ modelId: "gemini-live-duplex-1", outcome: "needs-review" }),
    );
  });
  it("separates Live token modalities from session durations and minute estimates", () => {
    const rows = google();
    expect(prices(rows, "gemini-4-live")).toEqual({
      input: "0.75",
      input_visual: "1.00",
      input_audio: "3.00",
      output: "4.50",
      output_audio: "12.00",
    });
    expect(prices(rows, "gemini-4-live-translate")).toEqual({
      input_audio: "3.50",
      output_audio: "21.00",
    });
    expect(prices(rows, "gemini-live-1")).toEqual({
      ...prices(rows, "gemini-4-live"),
      input_cached: "0.0375",
      input_audio_cached: "0.15",
      input_visual_cached: "0.05",
      cache_write_5m: "0.9375",
      cache_write_5m_audio: "3.75",
      cache_write_5m_visual: "1.25",
    });
    expect(prices(rows, "gemini-live-duplex-1")).toEqual({
      session_audio: "0.09",
      session_audio_video: "0.105",
      session_standby: "0.02",
      input: "1.50",
      output: "7.50",
      input_cached: "0.075",
      cache_write_5m: "1.875",
    });
    expect(
      rows
        .filter((r) => r.kind === "rate" && r.component.startsWith("session_"))
        .map((r) => r.kind === "rate" && r.fact),
    ).toMatchObject(Array(3).fill({ unit: "minute", per: 1 }));
  });
  it("keeps the previous usage shape until midnight and cites each write derivation", () => {
    const rows = google();
    const writes = rows.filter(
      (r): r is RateReading =>
        r.kind === "rate" && r.component.startsWith("cache_write_") && r.outcome === "ok",
    );
    expect(writes).toHaveLength(18);
    for (const r of writes) {
      expect(r.fact.disposition === "priced" ? r.validFrom : r.validUntil).toBe(
        "2027-01-12T00:00:00Z",
      );
      expect(r.provenance.dateRule).toBe("date-only-utc");
      expect(excerptReasons(r, (hash) => store.body(hash)?.bytes)).toEqual([]);
    }
    expect(prices(rows, "gemini-4-argon")).toEqual(prices(rows, "gemini-4-carbon"));
    expect(
      rows.some(
        (r) => r.kind === "model" && r.modelId === "gemini-4-argon" && r.status === "deprecated",
      ),
    ).toBe(true);
    expect(prices(rows, "gemini-helium").cache_write_5m).toBe("1.875");
  });
  it.each([
    ["gemini-live-1", "$0.15 (audio)", "$0.25 (audio)"],
    ["gemini-live-duplex-1", "15-second minimum", "30-second minimum"],
    ["gemini-live-duplex-1", "$0.105 per minute", "$0.095 per minute"],
    ["gemini-4-live", "$0.002/min (image/video)", "$0.002/min (video)"],
    ["gemini-4-live-translate", "25 tokens per second of audio", "50 tokens per second of audio"],
  ])("rejects a changed %s billing term at %s", (id, from, to) => {
    const rows = google(change(gemini, from, to));
    expect(rows.some((r) => r.modelId === id && r.outcome === "needs-review")).toBe(true);
    expect(prices(rows, id)).toEqual({});
  });
  it.each([
    ["January 12, 2027", "January 15, 2027"],
    ["cost 1.25x", "cost 1.5x"],
  ])("requires the announced cache terms at %s", (from, to) => {
    const rows = google(change(gemini, from, to));
    expect(
      rows.some(
        (r) =>
          r.outcome === "needs-review" &&
          r.reasons.some((reason) => reason.code === "cache-pricing"),
      ),
    ).toBe(true);
    expect(rows.filter((r) => r.kind === "rate" && r.component.startsWith("cache_write_"))).toEqual(
      [],
    );
  });
  it("withdraws routed rates if the Carbon route changes", () => {
    const rows = google(
      gemini,
      change(deprecations, "at\n> [Gemini Carbon rates]", "at\n> [other rates]"),
    );
    expect(rows.some((r) => r.modelId === "gemini-4-argon" && r.outcome === "needs-review")).toBe(
      true,
    );
    expect(prices(rows, "gemini-4-argon")).toEqual({});
  });
});
