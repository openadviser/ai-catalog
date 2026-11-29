// The audio input rates of schema 1.2.0 (OLP-526), as the update job reads them: the Gemini
// pricing page's one input price stated for every modality becomes the `input_audio` rate, and
// gpt-audio-1.5 is read from its own Markdown model page and the pricing page's grouped audio
// table, with none of the flagship models' tool rates, conditions or long-context rows. The bodies
// are pinned by sha256 (the frozen seed predates them); each case changed by one thing fails closed.

import { readGemini } from "@openadviser/ai-catalog-reader-gemini";
import { modelPageUrl, OPENAI_URLS, readOpenai } from "@openadviser/ai-catalog-reader-openai";
import { eqDecimal, type RateReading, type Reading } from "@openadviser/ai-catalog-readers-kit";
import { describe, expect, it } from "vitest";
import {
  AUDIO_2026_11_29 as A,
  body,
  GEMINI_AUDIO_IDS,
  mutated,
  scopeWithGeminiAudio,
  scopeWithGptAudio,
} from "./testing.ts";

const rates = (rs: Reading[], id: string): RateReading[] =>
  rs.filter((r): r is RateReading => r.kind === "rate" && r.modelId === id);
const notOk = (rs: Reading[], id: string): Reading[] =>
  rs.filter((r) => r.outcome !== "ok" && (r as { modelId?: string }).modelId === id);
const amountOf = (r: RateReading): string =>
  r.fact.disposition === "priced" ? r.fact.amount : r.fact.disposition;

// ---------- Gemini ----------

function gemini(
  mutate?: (t: string) => string,
  scope = scopeWithGeminiAudio(),
): ReturnType<typeof readGemini> {
  const pricing = body(A.geminiPricing);
  return readGemini({ pricing: mutate === undefined ? pricing : mutated(pricing, mutate) }, scope);
}

const STEPS: Record<string, [string, string | undefined, string | undefined][]> = {
  "gemini-3.8-flash": [
    ["0.75", undefined, "2027-01-01T00:00:00Z"],
    ["1.50", "2027-01-01T00:00:00Z", undefined],
  ],
  "gemini-4-carbon": [
    ["2.00", undefined, "2026-12-01T00:00:00Z"],
    ["4.00", "2026-12-01T00:00:00Z", undefined],
  ],
  "gemini-4-argon": [
    ["2.00", undefined, "2026-12-01T00:00:00Z"],
    ["4.00", "2026-12-01T00:00:00Z", undefined],
  ],
  "gemini-4-neon": [["3.00", undefined, undefined]],
  "gemini-4-hydrogen": [["1.50", undefined, undefined]],
};

/** The model's Standard tab "Input price" paid cell, to change it in a mutation. */
function inputCell(text: string, id: string): { start: number; end: number } {
  const section = text.indexOf(`{% id="${id}" %}`);
  const label = text.indexOf("* Input price\n", section);
  const paid = text.indexOf("  * ", text.indexOf("  * ", label + 1) + 1);
  const end = text.indexOf("\n\n  ---", paid);
  return { start: paid + "  * ".length, end };
}

function withInputCell(id: string, cell: string): (t: string) => string {
  return (t) => {
    const { start, end } = inputCell(t, id);
    return t.slice(0, start) + cell + t.slice(end);
  };
}

describe("gemini: one input price for every modality is the audio input rate", () => {
  const r = gemini();

  it("reads the five groups' input_audio at the input price, window for window", () => {
    for (const id of GEMINI_AUDIO_IDS) {
      const audio = rates(r.readings, id).filter((x) => x.component === "input_audio");
      const input = rates(r.readings, id).filter((x) => x.component === "input");
      expect(
        audio.map((x) => [amountOf(x), x.validFrom, x.validUntil]),
        id,
      ).toEqual(STEPS[id]);
      expect(
        audio.map((x) => [amountOf(x), x.validFrom, x.validUntil]),
        `${id} follows its input rate`,
      ).toEqual(input.map((x) => [amountOf(x), x.validFrom, x.validUntil]));
      for (const a of audio) {
        expect(a.tier).toBe("google-gemini:standard");
        expect(a.condition).toBeUndefined();
        expect(a.provenance.note).toMatch(/one input price/);
        expect(a.provenance.location?.path).toMatch(/Standard tab › Paid Tier › 'Input price'/);
      }
    }
  });

  it("has no missing-component and no finding for the five groups", () => {
    for (const id of GEMINI_AUDIO_IDS) {
      // The Batch, Flex and Priority tabs are tiers the schema does not model: noted, not findings.
      const findings = notOk(r.readings, id).flatMap((x) => x.reasons);
      expect(
        findings.filter((q) => q.code !== "tier-not-in-schema"),
        id,
      ).toEqual([]);
    }
  });

  it("emits input_audio only for a model whose catalog entry tracks it", () => {
    const some = gemini(undefined, scopeWithGeminiAudio(["gemini-4-neon"]));
    const ids = new Set(
      some.readings
        .filter((x): x is RateReading => x.kind === "rate" && x.component === "input_audio")
        .map((x) => x.modelId),
    );
    expect([...ids]).toEqual(["gemini-4-neon"]);
    const none = gemini(undefined, scopeWithGeminiAudio([]));
    expect(rates(none.readings, "gemini-4-neon").some((x) => x.component === "input_audio")).toBe(
      false,
    );
  });

  it("reads separate (text) and (audio) input prices as separate rates", () => {
    const m = gemini(withInputCell("gemini-4-neon", "$3.00 (text)   \n  $6.00 (audio)"));
    const neon = rates(m.readings, "gemini-4-neon").filter((x) => x.outcome === "ok");
    const amount = (c: string) => neon.filter((x) => x.component === c).map(amountOf);
    expect(amount("input")).toEqual(["3.00"]);
    expect(amount("input_audio")).toEqual(["6.00"]);
  });

  it("does not add an audio rate the catalog does not hold: a separate (audio) price is a review", () => {
    const m = gemini(
      withInputCell("gemini-4-neon", "$3.00 (text)   \n  $6.00 (audio)"),
      scopeWithGeminiAudio(["gemini-4-hydrogen"]),
    );
    const neon = rates(m.readings, "gemini-4-neon");
    expect(neon.filter((x) => x.component === "input_audio")).toEqual([]);
    expect(neon.filter((x) => x.component === "input").map(amountOf)).toEqual(["3.00"]);
    expect(
      m.readings.some(
        (x) =>
          x.kind === "observation" &&
          (x as { modelId?: string; component?: string }).modelId === "gemini-4-neon" &&
          (x as { component?: string }).component === "input_audio" &&
          x.reasons.some((q) => /holds no input_audio rate/.test(q.message)),
      ),
    ).toBe(true);
  });

  it("does not take a (text) price as the audio price: audio is then a missing component", () => {
    const m = gemini(withInputCell("gemini-4-neon", "$3.00 (text)"));
    const neon = rates(m.readings, "gemini-4-neon");
    expect(neon.filter((x) => x.component === "input_audio")).toEqual([]);
    expect(
      m.readings.some(
        (x) =>
          x.kind === "observation" &&
          (x as { modelId?: string }).modelId === "gemini-4-neon" &&
          (x as { component?: string }).component === "input_audio" &&
          x.reasons.some((q) => q.code === "missing-component"),
      ),
    ).toBe(true);
  });

  it("refuses a cell that qualifies one price by modality and not the other", () => {
    const m = gemini(withInputCell("gemini-4-neon", "$3.00   \n  $6.00 (audio)"));
    const neon = rates(m.readings, "gemini-4-neon");
    expect(neon.filter((x) => x.component === "input" || x.component === "input_audio")).toEqual(
      [],
    );
    expect(
      notOk(m.readings, "gemini-4-neon").some((x) =>
        x.reasons.some((q) => q.code === "bad-amount"),
      ),
    ).toBe(true);
  });

  it("does not copy a price to audio when the cell prices audio by duration too", () => {
    const m = gemini(withInputCell("gemini-4-neon", "$3.00   \n  $0.02 per 10s audio"));
    const neon = rates(m.readings, "gemini-4-neon");
    expect(neon.filter((x) => x.component === "input_audio" && x.outcome === "ok")).toEqual([]);
    expect(
      notOk(m.readings, "gemini-4-neon").some((x) =>
        x.reasons.some((q) => q.code === "unsupported-unit"),
      ),
    ).toBe(true);
  });

  it("does not copy a price to audio when a link may qualify it", () => {
    const m = gemini(withInputCell("gemini-4-neon", "$3.00 [text only](/docs/pricing)"));
    const neon = rates(m.readings, "gemini-4-neon");
    expect(neon.filter((x) => x.component === "input_audio")).toEqual([]);
    expect(
      m.readings.some(
        (x) =>
          x.kind === "observation" &&
          (x as { component?: string }).component === "input_audio" &&
          x.reasons.some((q) => q.code === "missing-component"),
      ),
    ).toBe(true);
  });

  it("reads no audio rate from an input cell the reader cannot explain", () => {
    const m = gemini((t) => {
      const { start, end } = inputCell(t, "gemini-4-neon");
      return `${t.slice(0, start)}$3.00{% sup %}†{% /sup %}${t.slice(end)}`;
    });
    const neon = rates(m.readings, "gemini-4-neon");
    expect(neon.filter((x) => x.component === "input" || x.component === "input_audio")).toEqual(
      [],
    );
    expect(
      m.readings.some(
        (x) =>
          x.kind === "observation" &&
          (x as { component?: string }).component === "input_audio" &&
          x.reasons.some((q) => q.code === "missing-component"),
      ),
    ).toBe(true);
  });
});

// ---------- OpenAI gpt-audio-1.5 ----------

function openai(opts: {
  page?: (t: string) => string;
  pricing?: (t: string) => string;
  withoutPricing?: boolean;
  withoutPage?: boolean;
}): ReturnType<typeof readOpenai> {
  const page = body(A.gptAudioPage);
  const pricing = body(A.openaiPricing);
  return readOpenai(
    {
      ...(opts.withoutPricing === true
        ? {}
        : { pricing: opts.pricing === undefined ? pricing : mutated(pricing, opts.pricing) }),
      modelPage: (id) =>
        id !== "gpt-audio-1.5" || opts.withoutPage === true
          ? undefined
          : opts.page === undefined
            ? page
            : mutated(page, opts.page),
    },
    scopeWithGptAudio(),
  );
}

const AUDIO = "gpt-audio-1.5";
const STANDARD_COMPONENTS = ["input", "input_audio", "input_cached", "output", "output_audio"];
const forAudio = (rs: Reading[]): Reading[] =>
  rs.filter((r) => (r as { modelId?: string }).modelId === AUDIO);

describe("openai: gpt-audio-1.5 from its model page and the grouped audio table", () => {
  const r = openai({});

  it("asks for the Markdown model page", () => {
    expect(modelPageUrl(AUDIO)).toBe(
      "https://developers.openai.com/api/docs/models/gpt-audio-1.5.md",
    );
    expect(modelPageUrl("gpt-6-astra")).toBe(
      "https://developers.openai.com/api/docs/models/gpt-6-astra",
    );
  });

  it("reads text and audio input and output, and no cached rate", () => {
    const got = rates(r.readings, AUDIO).map((x) => [x.component, x.outcome, amountOf(x)]);
    const byComponent = new Map(got.map((g) => [g[0], g]));
    expect(got).toHaveLength(5);
    for (const [c, amount] of [
      ["input", "2.5"],
      ["output", "10"],
      ["input_audio", "32"],
      ["output_audio", "64"],
    ] as const) {
      const g = byComponent.get(c);
      expect(g?.[1], c).toBe("ok");
      expect(eqDecimal(g?.[2] ?? "", amount), c).toBe(true);
    }
    const cached = rates(r.readings, AUDIO).find((x) => x.component === "input_cached");
    expect(cached?.outcome).toBe("ok");
    expect(cached?.fact).toEqual({
      disposition: "inapplicable",
      reason:
        'The pricing page lists no cached-input price for gpt-audio-1.5: the cached-input field of its text row is "-".',
    });
  });

  it("states every rate unconditionally, per 1M tokens, in the Standard tier", () => {
    for (const x of rates(r.readings, AUDIO)) {
      expect(x.tier).toBe("openai:standard");
      expect(x.condition).toBeUndefined();
      expect(x.conditionInputs).toBeUndefined();
      if (x.fact.disposition === "priced") {
        expect([x.fact.unit, x.fact.per, x.fact.currency]).toEqual(["token", 1_000_000, "USD"]);
      }
    }
  });

  it("reads the model as available, named from its page", () => {
    const model = forAudio(r.readings).find((x) => x.kind === "model");
    expect(model).toMatchObject({ status: "available", name: "GPT-Audio-1.5", outcome: "ok" });
  });

  it("keeps the flagship tool rates and conditions off it, and leaves no missing-model", () => {
    const components = new Set(rates(r.readings, AUDIO).map((x) => x.component));
    expect([...components].sort()).toEqual(
      ["input", "input_audio", "input_cached", "output", "output_audio"].sort(),
    );
    expect(forAudio(r.readings).filter((x) => x.outcome !== "ok")).toEqual([]);
    expect(
      r.readings.some((x) =>
        x.reasons.some((q) => q.code === "missing-model" && q.message.includes(AUDIO)),
      ),
    ).toBe(false);
  });

  it("does not change what is read for the flagship models: their tool rates keep both bounds", () => {
    const TOOLS = ["web_search", "file_search", "file_search_storage", "containers"];
    const bound = (x: RateReading) => JSON.stringify(x.condition);
    for (const id of ["gpt-6-astra", "gpt-6.1-terra", "gpt-6-luna", "gpt-6.1-sol"]) {
      const tools = rates(r.readings, id).filter((x) => TOOLS.includes(x.component));
      expect(tools, id).toHaveLength(TOOLS.length * 2);
      expect([...new Set(tools.map(bound))].sort(), id).toEqual([
        '{"inputTokens":{"gt":272000}}',
        '{"inputTokens":{"lte":272000}}',
      ]);
    }
    expect(rates(r.readings, AUDIO).filter((x) => TOOLS.includes(x.component))).toEqual([]);
    // The same read without gpt-audio-1.5's page differs only in gpt-audio-1.5's own readings.
    const without = readOpenai(
      { pricing: body(A.openaiPricing), modelPage: () => undefined },
      scopeWithGptAudio(),
    );
    const others = (rs: Reading[]) =>
      JSON.stringify(rs.filter((x) => (x as { modelId?: string }).modelId !== AUDIO));
    expect(others(r.readings)).toBe(others(without.readings));
  });

  it("does not take the model page's prices as ok when the pricing page is not read", () => {
    const alone = openai({ withoutPricing: true });
    const got = rates(alone.readings, AUDIO);
    expect(got.map((x) => x.component).sort()).toEqual(
      ["input", "input_audio", "output", "output_audio"].sort(),
    );
    for (const x of got) {
      expect(x.outcome, x.component).toBe("needs-review");
      expect(x.reasons.some((q) => /pricing page was not read/.test(q.message))).toBe(true);
    }
  });

  it("reports an unread model page as unreadable, with no rate from the pricing page alone", () => {
    const m = openai({ withoutPage: true });
    expect(rates(m.readings, AUDIO)).toEqual([]);
    expect(
      m.readings.some(
        (x) =>
          x.kind === "observation" &&
          x.outcome === "unreadable" &&
          x.reasons.some((q) => q.code === "fetch-failed"),
      ),
    ).toBe(true);
  });
});

describe("openai: gpt-audio-1.5 fails closed", () => {
  /** Every rate of the model is needs-review, and the page's finding is named. */
  function refused(m: ReturnType<typeof readOpenai>, code: string, pattern: RegExp): void {
    const rs = rates(m.readings, AUDIO);
    expect(rs.length).toBeGreaterThan(0);
    for (const x of rs) {
      expect(x.outcome, x.component).toBe("needs-review");
      expect(
        x.reasons.some((q) => q.code === code && pattern.test(q.message)),
        x.component,
      ).toBe(true);
    }
  }

  it("a changed audio input price on the model page", () => {
    refused(
      openai({
        page: (t) => t.replace("| Input | $32 | 1M tokens |", "| Input | $40 | 1M tokens |"),
      }),
      "structure",
      /prices input_audio at 40 but the pricing page's Audio row shows 32/,
    );
  });

  it("a changed text output price on the pricing page", () => {
    refused(
      openai({
        pricing: (t) =>
          t.replace(
            "[0,&quot;Text&quot;],[0,2.5],[0,10],[0,&quot;-&quot;]",
            "[0,&quot;Text&quot;],[0,2.5],[0,12],[0,&quot;-&quot;]",
          ),
      }),
      "structure",
      /prices output at 10 but the pricing page's Text row shows 12/,
    );
  });

  it("a unit that is not 1M tokens", () => {
    refused(
      openai({
        page: (t) => t.replace("| Output | $64 | 1M tokens |", "| Output | $64 | 1K tokens |"),
      }),
      "structure",
      /expected "1M tokens"/,
    );
  });

  it("a price table that gains a cached row", () => {
    refused(
      openai({
        page: (t) =>
          t.replace(
            "| Output | $10 | 1M tokens |",
            "| Output | $10 | 1M tokens |\n| Cached input | $1 | 1M tokens |",
          ),
      }),
      "structure",
      /Cached input/,
    );
  });

  it("a price group the reader does not cover", () => {
    refused(
      openai({
        page: (t) =>
          t.replace(
            "### Audio tokens",
            "### Image tokens\n\n| Metric | Price | Unit |\n| --- | ---: | --- |\n| Input | $5 | 1M tokens |\n\n### Audio tokens",
          ),
      }),
      "structure",
      /"Image tokens"/,
    );
  });

  it("a price table whose columns changed", () => {
    refused(
      openai({
        page: (t) =>
          t.replace(
            "| Metric | Price | Unit |\n| --- | ---: | --- |\n| Input | $32",
            "| Metric | Cost | Unit |\n| --- | ---: | --- |\n| Input | $32",
          ),
      }),
      "structure",
      /table columns/,
    );
  });

  it("a section the reader does not know", () => {
    refused(
      openai({
        page: (t) => t.replace("## Endpoints", "## Batch pricing\n\nHalf price.\n\n## Endpoints"),
      }),
      "structure",
      /"Batch pricing"/,
    );
  });

  it("input modalities without audio", () => {
    refused(
      openai({
        page: (t) => t.replace("- Input modalities: text, audio", "- Input modalities: text"),
      }),
      "structure",
      /input modalities/,
    );
  });

  it("a snapshots list that does not name the model", () => {
    const m = openai({
      page: (t) => t.replace("- `gpt-audio-1.5`\n\n## Rate", "- `gpt-audio-2`\n\n## Rate"),
    });
    const model = forAudio(m.readings).find((x) => x.kind === "model");
    expect(model?.outcome).toBe("needs-review");
    expect(model).not.toHaveProperty("status");
  });

  it("a page that does not state the model id is unreadable", () => {
    const m = openai({
      page: (t) => t.replace("Model ID: `gpt-audio-1.5`", "Model ID: `gpt-audio-2`"),
    });
    expect(rates(m.readings, AUDIO).every((x) => x.outcome === "needs-review")).toBe(true);
    expect(
      m.readings.some(
        (x) =>
          x.kind === "observation" &&
          x.outcome === "unreadable" &&
          x.reasons.some((q) => q.code === "wrong-document"),
      ),
    ).toBe(true);
  });

  it("a pricing page without the model's group", () => {
    refused(
      openai({
        pricing: (t) =>
          t.replace(
            "&quot;model&quot;:[0,&quot;gpt-audio-1.5&quot;]",
            "&quot;model&quot;:[0,&quot;gpt-audio-2&quot;]",
          ),
      }),
      "missing-model",
      /grouped audio table/,
    );
  });

  it("a deprecated group", () => {
    refused(
      openai({
        pricing: (t) =>
          t.replace(
            "[0,&quot;Text&quot;],[0,2.5],[0,10],[0,&quot;-&quot;]]]]]}]",
            "[0,&quot;Text&quot;],[0,2.5],[0,10],[0,&quot;-&quot;]]]]],&quot;deprecated&quot;:[0,true]}]",
          ),
      }),
      "structure",
      /deprecated/,
    );
  });

  it("a cached price on the pricing page is not a cached-input 'inapplicable'", () => {
    const m = openai({
      pricing: (t) =>
        t.replace(
          "[0,&quot;Text&quot;],[0,2.5],[0,10],[0,&quot;-&quot;]",
          "[0,&quot;Text&quot;],[0,2.5],[0,10],[0,0.25]",
        ),
    });
    const cached = rates(m.readings, AUDIO).find((x) => x.component === "input_cached");
    expect(cached?.outcome).toBe("needs-review");
    expect(cached?.reasons.some((q) => /states a cached-input price/.test(q.message))).toBe(true);
  });

  it("a pricing table whose headings changed", () => {
    refused(
      openai({
        pricing: (t) =>
          t.replace(
            "[0,&quot;Output&quot;],[0,&quot;Cached input&quot;]]],&quot;hiddenModels",
            "[0,&quot;Output&quot;],[0,&quot;Cached&quot;]]],&quot;hiddenModels",
          ),
      }),
      "structure",
      /headings/,
    );
  });
});

describe("openai: gpt-audio-1.5 fails closed on what qualifies a price", () => {
  function refused(m: ReturnType<typeof readOpenai>, pattern: RegExp): void {
    const rs = rates(m.readings, AUDIO).filter(
      (x) => x.tier === "openai:standard" && STANDARD_COMPONENTS.includes(x.component),
    );
    expect(rs.length).toBeGreaterThan(0);
    for (const x of rs) {
      expect(x.outcome, x.component).toBe("needs-review");
      expect(
        x.reasons.some((q) => pattern.test(q.message)),
        x.component,
      ).toBe(true);
    }
  }

  it("an effective date written above the tables", () => {
    refused(
      openai({
        page: (t) =>
          t.replace(
            "## Pricing\n\n",
            "## Pricing\n\nEffective December 1, 2026 the prices below double.\n\n",
          ),
      }),
      /Pricing section holds text this reader does not understand/,
    );
  });

  it("a second table under a price group", () => {
    refused(
      openai({
        page: (t) =>
          t.replace(
            "| Output | $10 | 1M tokens |",
            "| Output | $10 | 1M tokens |\n\n| Metric | Price | Unit |\n| --- | ---: | --- |\n| Input | $5 | 1M tokens |",
          ),
      }),
      /more than one price table/,
    );
  });

  it("a date or lifecycle word anywhere on the page", () => {
    refused(
      openai({
        page: (t) => t.replace("## Rate limits", "This model is deprecated.\n\n## Rate limits"),
      }),
      /date or lifecycle notice/,
    );
  });

  it("output modalities without audio", () => {
    refused(
      openai({
        page: (t) => t.replace("- Output modalities: text, audio", "- Output modalities: text"),
      }),
      /output modalities/,
    );
  });

  it("a Flagship table row for the model", () => {
    const m = openai({ pricing: (t) => t.replace(/gpt-6-luna/g, AUDIO) });
    refused(m, /appears in the Flagship models Standard table/);
    expect(
      m.readings.some((x) => x.kind === "model" && (x as { modelId?: string }).modelId === AUDIO),
    ).toBe(true);
    // No flagship row, condition or tool rate is read for it.
    expect(rates(m.readings, AUDIO).some((x) => x.condition !== undefined)).toBe(false);
  });

  it("another pricing context for the model outside the grouped audio table", () => {
    const m = openai({
      pricing: (t) => {
        const at = t.indexOf("</h2>", t.indexOf('id="specialized-models"')) + "</h2>".length;
        return `${t.slice(0, at)}<table><tr><td>${AUDIO}</td><td>$5</td></tr></table>${t.slice(at)}`;
      },
    });
    expect(
      m.readings.some(
        (x) =>
          x.kind === "observation" &&
          (x as { modelId?: string }).modelId === AUDIO &&
          x.reasons.some((q) => /pricing context outside the Flagship section/.test(q.message)),
      ),
    ).toBe(true);
  });

  it("a grouped table that is not in the audio-tokens section", () => {
    refused(
      openai({
        pricing: (t) => t.replace(/id="audio-tokens"/g, 'id="audio-tokenz"'),
      }),
      /audio-tokens/,
    );
  });

  it("a deprecated group: the lifecycle is not read as available", () => {
    const m = openai({
      pricing: (t) =>
        t.replace(
          "[0,&quot;Text&quot;],[0,2.5],[0,10],[0,&quot;-&quot;]]]]]}]",
          "[0,&quot;Text&quot;],[0,2.5],[0,10],[0,&quot;-&quot;]]]]],&quot;deprecated&quot;:[0,true]}]",
        ),
    });
    const model = forAudio(m.readings).find((x) => x.kind === "model");
    expect(model?.outcome).toBe("needs-review");
    expect(model).not.toHaveProperty("status");
  });

  it("the cached-input fact cites the Audio row too, and names the hidden list only when it is there", () => {
    const cached = rates(openai({}).readings, AUDIO).find((x) => x.component === "input_cached");
    const cited = [
      cached?.provenance.location?.excerpt,
      ...(cached?.provenance.location?.anchors ?? []).map((a) => a.excerpt),
    ].join("\n");
    expect(cited).toContain("[0,&quot;Text&quot;],[0,2.5],[0,10],[0,&quot;-&quot;]");
    expect(cited).toContain("[0,&quot;Audio&quot;],[0,32],[0,64],[0,&quot;-&quot;]");
    expect(cached?.provenance.note).toMatch(/hidden models/);
  });
});

describe("openai: the pricing page's own URL is unchanged", () => {
  it("still reads the pricing page at its URL", () => {
    expect(OPENAI_URLS.pricing).toBe("https://developers.openai.com/api/docs/pricing");
  });
});
