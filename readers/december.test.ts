// Replays the public provider pages, with no network or optional credentials.
// No expectation follows the mutable data/catalog.json.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { buildPartition } from "../reconcile/src/apply.ts";
import { type Catalog, currentFacts } from "../reconcile/src/model.ts";
import { loadRun, planRun, readAll, sha256 } from "../reconcile/src/run.ts";

const bytes = readFileSync(new URL("./fixtures/december-2026.json.br", import.meta.url));
const { catalog, runs, bodies } = JSON.parse(brotliDecompressSync(bytes).toString()) as {
  catalog: Catalog;
  runs: Record<
    string,
    {
      time: string;
      pages: { source: string; url: string; retrievedAt: string; evidence: string }[];
    }
  >;
  bodies: Record<string, string>;
};
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function replay(day: string, mutations: Record<string, (s: string) => string> = {}) {
  const runDir = mkdtempSync(join(tmpdir(), "catalog-december-"));
  dirs.push(runDir);
  const capture = runs[`2026-12-${day}`];
  if (!capture) throw new Error(day);
  const { time, pages } = capture;
  const fetched = new Set<string>();
  await readAll({
    runDir,
    live: true,
    catalog,
    env: {},
    now: () => new Date(time),
    fetch: async (url) => {
      const page = pages.find((p) => p.url === url);
      const body = page ? bodies[page.evidence] : undefined;
      if (page && body) fetched.add(url);
      const mutate = page ? mutations[page.source] : undefined;
      return {
        requestedUrl: url,
        finalUrl: url,
        retrievedAt: page?.retrievedAt ?? time,
        hops: [],
        status: body ? 200 : 404,
        bytes: Buffer.from(body && mutate ? mutate(body) : (body ?? "")),
      };
    },
  });
  expect(fetched.size).toBe(pages.length);
  const file = join(runDir, "baseline.json");
  writeFileSync(file, JSON.stringify(catalog));
  const run = loadRun(runDir);
  const plan = planRun(run, file, time);
  const active = currentFacts(catalog, time).filter(
    (f) => f.entry.disposition === "priced" && (!f.entry.validFrom || f.entry.validFrom <= time),
  );
  const matched = new Set(plan.observations.filter((o) => o.matches).map((o) => o.key));
  return { plan, run, time, active, matched };
}

describe("December provider reports", () => {
  it("pins the baseline and each anonymous source body", () => {
    expect(sha256(bytes)).toBe("4c87e04755d0e80b1dc05e602713284c9a86b7e51322b496deb75696cfaebad0");
    for (const [hash, text] of Object.entries(bodies)) expect(sha256(Buffer.from(text))).toBe(hash);
  });
  it.each([
    ["15", 30, 1],
    ["17", 26, 1],
    ["20", 26, 7],
    ["21", 30, 7],
  ] as const)(
    "reconciles December %s, preserving dates and every paid rate",
    async (day, gemini, additions) => {
      const { plan, run, time, active, matched } = await replay(day);
      const counts = Object.fromEntries(
        catalog.providers.map((p) => [
          p.id,
          active.filter((f) => f.provider === p.id && matched.has(f.key)).length,
        ]),
      );
      expect(counts).toEqual({ anthropic: 41, openai: 84, "google-gemini": gemini, elevenlabs: 8 });
      expect(matched.size).toBe(41 + 84 + gemini + 8 + 9);
      expect(plan.items.filter((i) => i.kind === "excerpt")).toEqual([]);
      expect(plan.items.filter((i) => i.op)).toHaveLength(additions);
      expect(buildPartition(catalog, plan, "confirmed", time).applied).toEqual([]);
      const review = buildPartition(catalog, plan, "review", time);
      expect(review.skipped).toEqual([]);
      const paid = (c: Catalog) =>
        currentFacts(c, time)
          .filter((f) => f.entry.disposition === "priced")
          .map((f) => f.entry);
      expect(paid(review.catalog)).toEqual(expect.arrayContaining(paid(catalog)));
      expect(paid(review.catalog)).toHaveLength(paid(catalog).length + additions);
      if (day !== "21") return;
      const rates = plan.items.flatMap((i) =>
        i.op?.type === "rate-split" && i.op.reading.fact.disposition === "priced"
          ? [
              [
                i.subject.modelId,
                i.subject.condition?.inputTokens.gt ? "Long" : "Short",
                i.subject.component,
                i.op.reading.fact.amount,
              ],
            ]
          : [],
      );
      expect(rates).toEqual([
        ["gpt-6-luna", "Short", "cache_write_12h", "0.25"],
        ["gpt-6-luna", "Long", "cache_write_12h", "0.50"],
        ["gpt-6-luna", "Long", "cache_write_30m", "0.25"],
        ["gpt-6.1-terra", "Long", "cache_write_12h", "5.00"],
        ["gpt-6.1-terra", "Long", "cache_write_30m", "2.50"],
        ["gpt-6.2-sol", "Long", "cache_write_12h", "10.00"],
        ["gpt-6.2-sol", "Long", "cache_write_30m", "5.00"],
      ]);
      expect(
        run.reports
          .flatMap((r) => r.readings)
          .some((r) => r.kind === "model" && r.modelId === "gpt-6.3-astra"),
      ).toBe(true);
      expect(plan.items.some((i) => i.subject.provider === "elevenlabs" && i.blocks)).toBe(false);
    },
  );
  it("refuses a partial Short/Long table, a changed cache range and an unverified route", async () => {
    const { plan, matched } = await replay("21", {
      "openai-pricing": (s) => s.replace('data-rate-context="long"', 'data-rate-context="other"'),
      "anthropic-pricing": (s) =>
        s.replace("0.025x to 0.1x base input price", "0.025x to 0.2x base input price"),
      "gemini-deprecations": (s) =>
        s.replaceAll("at\n> [Gemini Carbon rates]", "at double\n> [Gemini Carbon rates]"),
    });
    expect(plan.items.filter((i) => i.op)).toEqual([]);
    for (const prefix of ["google-gemini|gemini-4-argon|", "openai|gpt-6-luna|", "anthropic|"])
      expect([...matched].some((k) => k.startsWith(prefix))).toBe(false);
  });
  it("refuses a changed unit, unconsumed price text and a changed routed price", async () => {
    const { plan, matched } = await replay("21", {
      "gemini-pricing": (s) =>
        s
          .replace("$4.00", "$4.50")
          .replace(
            /(## Gemini Neon [\s\S]*?)Paid Tier, per 1M tokens in USD/,
            "$1Paid Tier, per 1K tokens in USD",
          )
          .replace(/(## Gemini Hydrogen [\s\S]*?)<tbody>/, "$1<tbody>Additional charge $12"),
    });
    expect(plan.items.some((i) => i.reasons.some((r) => r.code === "model-routing"))).toBe(true);
    expect(plan.items.filter((i) => i.op && i.subject.provider === "google-gemini")).toEqual([]);
    expect(
      [...matched].filter((k) => k.includes("gemini-4-neon") || k.includes("gemini-4-hydrogen")),
    ).toEqual([]);
  });
});
