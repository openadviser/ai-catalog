import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSchemas, ROOT } from "./schemas.ts";
import { textProblem, validateCatalog, validDate, windowInstant } from "./validate-catalog.ts";

const validate = loadSchemas();
const fixture = (name: string): Buffer => readFileSync(join(ROOT, "conformance/fixtures", name));
// biome-ignore lint/suspicious/noExplicitAny: a test edits arbitrary fixture JSON in place.
type Loose = any;
const mutate = (name: string, change: (catalog: Loose) => void): Buffer => {
  const catalog = JSON.parse(fixture(name).toString("utf8"));
  change(catalog);
  return Buffer.from(JSON.stringify(catalog));
};

describe("validateCatalog", () => {
  it("accepts the seed and the valid fixtures", () => {
    expect(
      validateCatalog(readFileSync(join(ROOT, "data/catalog.json")), validate),
    ).toBeUndefined();
    for (const name of ["text.json", "dated.json", "conditional.json", "units.json"]) {
      expect(validateCatalog(fixture(name), validate)).toBeUndefined();
    }
  });

  it("reports the code of the rule a field breaks, not a generic one", () => {
    const bytes = mutate("text.json", (c) => {
      c.providers[0].models[0].offerings[0].rates[0].amount = "1.250000000000001";
    });
    expect(validateCatalog(bytes, validate)?.code).toBe("invalid-amount");
  });

  it("falls back to invalid-structure for an unknown member", () => {
    const bytes = mutate("text.json", (c) => {
      c.providers[0].models[0].colour = "blue";
    });
    expect(validateCatalog(bytes, validate)?.code).toBe("invalid-structure");
  });

  it("rejects bytes that are not UTF-8 JSON", () => {
    expect(validateCatalog(Buffer.from([0xff, 0xfe]), validate)?.code).toBe("invalid-json");
  });

  it("checks the hash before anything else", () => {
    expect(validateCatalog(Buffer.from("{}"), validate, "0".repeat(64))?.code).toBe(
      "hash-mismatch",
    );
  });

  it("rejects effort levels out of ascending order", () => {
    const bytes = mutate("text.json", (c) => {
      c.providers[0].models[1].effort.levels = ["high", "low"];
      c.providers[0].models[1].effort.default = "low";
    });
    expect(validateCatalog(bytes, validate)?.code).toBe("invalid-effort");
  });

  it("tells an invalid list of input modalities from one of another shape (MOD-1, VAL-4)", () => {
    const code = (values: unknown, version = "1.2.0") =>
      validateCatalog(
        mutate("input-modalities.json", (c) => {
          c.schemaVersion = version;
          c.providers[0].models[0].inputModalities.values = values;
        }),
        validate,
      )?.code;
    expect(code(["text", "image"])).toBeUndefined();
    for (const bad of [[], ["audio", "text"], ["text", "text"], ["text", "hologram"], ["TEXT"]]) {
      expect(code(bad), JSON.stringify(bad)).toBe("invalid-input-modalities");
    }
    for (const bad of ["text", null, {}, 5, [5], [null, "text"]]) {
      expect(code(bad), JSON.stringify(bad)).toBe("invalid-structure");
    }
    expect(code(["text"], "1.1.0")).toBe("invalid-structure");
    expect(code(["hologram"], "1.1.0")).toBe("invalid-structure");
    expect(
      validateCatalog(
        mutate("input-modalities.json", (c) => {
          delete c.providers[0].models[0].inputModalities.values;
        }),
        validate,
      )?.code,
    ).toBe("invalid-structure");
  });

  it("tells the rules of audio input apart from a value of another shape (AUD-1, VAL-4, COMP-1)", () => {
    const code = (change: (listener: Loose) => void, version = "1.2.0") =>
      validateCatalog(
        mutate("audio-input.json", (c) => {
          c.schemaVersion = version;
          change(c.providers[0].models[0]);
        }),
        validate,
      )?.code;
    expect(code(() => {})).toBeUndefined();
    for (const bad of ["0", "0.00", "fast", "1e3", "-5", ""]) {
      expect(
        code((m) => {
          m.audioTokensPerSecond.value = bad;
        }),
        bad,
      ).toBe("invalid-audio-input");
    }
    expect(
      code((m) => {
        m.audioTokensPerSecond.value = "12.5";
      }),
    ).toBeUndefined();
    for (const bad of [32, null, ["32"], {}]) {
      expect(
        code((m) => {
          m.audioTokensPerSecond.value = bad;
        }),
        JSON.stringify(bad),
      ).toBe("invalid-structure");
    }
    expect(
      code((m) => {
        m.structuredOutputWithAudio.value = "maybe";
      }),
    ).toBe("invalid-audio-input");
    expect(
      code((m) => {
        m.structuredOutputWithAudio.value = 1;
      }),
    ).toBe("invalid-structure");
    // Each statement, and a priced duration rate, needs audio among the input modalities on its own.
    const textOnly = (add: (m: Loose, from: Loose) => void) =>
      validateCatalog(
        mutate("audio-input.json", (c) => {
          const [, , byMinute, text] = c.providers[0].models;
          add(text, byMinute);
        }),
        validate,
      );
    expect(
      textOnly((m, from) => {
        m.audioTokensPerSecond = {
          value: "unstated",
          provenance: from.structuredOutputWithAudio.provenance,
        };
      })?.message,
    ).toContain('audioTokensPerSecond needs "audio"');
    expect(
      textOnly((m, from) => {
        m.structuredOutputWithAudio = from.structuredOutputWithAudio;
      })?.message,
    ).toContain('structuredOutputWithAudio needs "audio"');
    expect(
      textOnly((m, from) => {
        m.offerings[0].rates.push(
          from.offerings[0].rates.find((r: Loose) => r.component === "input_audio_duration"),
        );
      })?.message,
    ).toContain('a priced input_audio_duration rate needs "audio"');
    // An audio entry that is not priced needs nothing.
    expect(
      textOnly((m, from) => {
        const base = from.offerings[0].rates.find(
          (r: Loose) => r.component === "input_audio_duration",
        );
        m.offerings[0].rates.push({
          component: "input_audio",
          disposition: "unsupported",
          reason: "A charge this version cannot price.",
          provenance: base.provenance,
        });
      }),
    ).toBeUndefined();
    expect(
      code((m) => {
        m.inputModalities.values = ["text"];
        delete m.structuredOutputWithAudio;
      }),
    ).toBe("invalid-audio-input");
    expect(
      code((m) => {
        delete m.audioTokensPerSecond;
      }),
    ).toBe("invalid-audio-input");
    // A document that declares 1.0.x or 1.1.x has neither the members nor the components.
    for (const version of ["1.0.0", "1.1.0"]) {
      expect(
        code((m) => {
          delete m.inputModalities;
          delete m.structuredOutputWithAudio;
          m.offerings[0].rates = m.offerings[0].rates.filter(
            (r: Loose) => r.component !== "input_audio",
          );
        }, version),
        version,
      ).toBe("invalid-structure");
      expect(
        code((m) => {
          delete m.inputModalities;
          delete m.audioTokensPerSecond;
          delete m.structuredOutputWithAudio;
        }, version),
        version,
      ).toBe("unknown-component");
    }
  });

  it("checks the calendar of every instant and date, provenance included", () => {
    const at = (change: (c: Loose) => void) =>
      validateCatalog(mutate("text.json", change), validate);
    expect(
      at((c) => {
        c.providers[0].models[1].effort.provenance.readAt = "2026-02-30T12:00:00Z";
      }),
    ).toMatchObject({
      code: "invalid-instant",
      path: "/providers/0/models/1/effort/provenance/readAt",
    });
    expect(
      at((c) => {
        c.providers[0].models[0].offerings[0].rates[2].provenance.readAt = "2027-02-29T00:00:00Z";
      }),
    ).toMatchObject({ code: "invalid-instant" });
    expect(
      at((c) => {
        c.publishedAt = "2026-04-31T00:00:00Z";
      }),
    ).toMatchObject({ code: "invalid-instant", path: "/publishedAt" });
  });

  it("accepts windows that touch without overlapping", () => {
    const bytes = mutate("dated.json", (c) => {
      c.providers[0].models[0].offerings[0].rates[0].validUntil = "2027-01-01T00:00:00Z";
    });
    expect(validateCatalog(bytes, validate)).toBeUndefined();
  });
});

describe("instants", () => {
  it("validates calendars, leap years included", () => {
    expect(validDate(2028, 2, 29)).toBe(true);
    expect(validDate(2027, 2, 29)).toBe(false);
    expect(validDate(2100, 2, 29)).toBe(false);
    expect(validDate(1969, 12, 31)).toBe(false);
  });

  it("refuses leap seconds, offsets and fractions in window bounds", () => {
    expect(windowInstant("2026-12-31T23:59:60Z")).toBeUndefined();
    expect(windowInstant("2026-12-31T23:59:59+00:00")).toBeUndefined();
    expect(windowInstant("2026-12-31T23:59:59.000Z")).toBeUndefined();
    expect(windowInstant("2027-01-01T00:00:00Z")).toBe(Date.UTC(2027, 0, 1));
  });
});

describe("textProblem", () => {
  it("finds a repeated name in any object, after unescaping", () => {
    expect(textProblem('{"a":1,"b":{"c":1,"c":2}}')).toEqual({ kind: "duplicate", path: "/b/c" });
    expect(textProblem('{"a":[{"x":1},{"x":1,"\\u0078":2}]}')).toEqual({
      kind: "duplicate",
      path: "/a/1/x",
    });
  });

  it("ignores names that repeat across objects, and strings that are values", () => {
    expect(textProblem('{"a":{"x":1},"b":{"x":"a"},"c":["a","a"]}')).toBeUndefined();
    expect(textProblem('{"a":"x\\"y 1.5e3","b":-12}')).toBeUndefined();
  });

  it("refuses a number with a fraction or an exponent, even one a float reads as an integer", () => {
    expect(textProblem('{"per":1000000.00000000001}')).toEqual({ kind: "number", path: "/per" });
    expect(textProblem('{"a":[1,1e6]}')).toEqual({ kind: "number", path: "/a/1" });
    expect(textProblem('{"a":true,"b":false,"c":null}')).toBeUndefined();
  });
});
