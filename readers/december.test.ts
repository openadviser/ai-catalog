// Replays the public provider pages, with no network or optional credentials.
// No expectation follows the mutable data/catalog.json.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { buildPartition } from "../reconcile/src/apply.ts";
import { discover } from "../reconcile/src/discovery.ts";
import { type Catalog, currentFacts } from "../reconcile/src/model.ts";
import { loadRun, planRun, readAll, sha256 } from "../reconcile/src/run.ts";
import { collectDiscovery } from "./discovery.ts";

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
const pricingMarkdown = brotliDecompressSync(
  readFileSync(new URL("./fixtures/openai-pricing-2026-12-21.md.br", import.meta.url)),
).toString();
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function replay(
  day: string,
  mutations: Record<string, (s: string) => string> = {},
  standard?: string,
) {
  const runDir = mkdtempSync(join(tmpdir(), "catalog-december-"));
  dirs.push(runDir);
  const capture = runs[`2026-12-${day}`];
  if (!capture) throw new Error(day);
  const { time, pages } = capture;
  const fetched = new Set<string>();
  await readAll({
    runDir,
    live: true,
    discovery: false,
    catalog,
    env: {},
    now: () => new Date(time),
    fetch: async (url) => {
      const page = pages.find((p) => p.url === url);
      const body = page
        ? bodies[page.evidence]
        : url === "https://developers.openai.com/api/docs/pricing.md"
          ? standard
          : undefined;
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
  it("fills only explicit gaps from the official Standard Markdown table", async () => {
    expect(sha256(Buffer.from(pricingMarkdown))).toBe(
      "989a130e835d578177551c3cad14b97d1294fa60763c2d98fb02d67d06ddac86",
    );
    const { plan, matched, time, active } = await replay("21", {}, pricingMarkdown);
    expect(active.every((f) => matched.has(f.key))).toBe(true);
    expect(plan.items.filter((i) => i.kind === "excerpt")).toEqual([]);
    expect(buildPartition(catalog, plan, "confirmed", time).applied).toEqual([]);
    expect(buildPartition(catalog, plan, "review", time).skipped).toEqual([]);
    const extra = plan.items.flatMap((i) =>
      i.op?.type === "rate-split" &&
      i.op.reading.provenance.source === "openai-pricing-markdown" &&
      i.op.reading.fact.disposition === "priced"
        ? [
            [
              i.subject.modelId,
              i.subject.condition?.inputTokens.gt ? "Long" : "Short",
              i.subject.component,
              i.op.reading.fact.amount,
            ].join(" "),
          ]
        : [],
    );
    expect(extra.sort()).toEqual(
      [
        "gpt-6-astra Long cache_write_12h 50.00",
        "gpt-6-astra Long cache_write_30m 25.00",
        "gpt-6-sol Long cache_write_12h 10.00",
        "gpt-6-sol Long cache_write_30m 5.00",
        "gpt-6-sol Short cache_write_12h 5.00",
        "gpt-6.1-sol Long cache_write_12h 10.00",
        "gpt-6.1-sol Long cache_write_30m 5.00",
        "gpt-6.2-astra Long cache_write_12h 40.00",
        "gpt-6.2-astra Long cache_write_30m 20.00",
      ].sort(),
    );
    expect(plan.items.filter((i) => i.op)).toHaveLength(16);
  });
  it.each([
    ["tier", "### Standard pricing data", "### Business pricing data"],
    ["unit", "Prices per 1M tokens.", "Prices per token."],
    ["threshold", "272,000", "200,000"],
    ["column", "Long context 30m write", "Long context write"],
    ["overlap", "| gpt-6-astra | $10.00", "| gpt-6-astra | $11.00"],
    ["duplicate", "| gpt-6-sol |", "| gpt-6-astra |"],
    ["malformed amount", "| gpt-6-astra | $10.00", "| gpt-6-astra | $10-12"],
  ])("holds the affected model on a Markdown %s change", async (_case, before, after) => {
    const { plan, time } = await replay("21", {}, pricingMarkdown.replace(before, after));
    expect(plan.items.some((i) => i.reasons.some((r) => r.code === "structure"))).toBe(true);
    expect(plan.items.some((i) => i.subject.modelId === "gpt-6-astra" && i.op)).toBe(false);
    expect(buildPartition(catalog, plan, "confirmed", time).applied).toEqual([]);
  });
  it("extracts cited model, routing and billing leads without adding prices", async () => {
    const { run, plan } = await replay("21");
    const candidates = discover(run, catalog, plan);
    const astra = candidates.filter((c) => c.name === "gpt-6.3-astra");
    expect(astra).toHaveLength(1);
    expect(astra[0]?.kind).toBe("model");
    expect(candidates.some((c) => c.kind === "lifecycle" && c.name.includes("Argon"))).toBe(true);
    expect(
      candidates.some(
        (c) => c.kind === "notice" && /^Starting January 12, 2027.*1\.25x/.test(c.name),
      ),
    ).toBe(true);
    expect(candidates.some((c) => c.kind === "product" && c.provider === "elevenlabs")).toBe(true);
    for (const candidate of candidates) {
      expect(candidate.evidence.length).toBeGreaterThan(0);
      for (const e of candidate.evidence) {
        expect(
          run
            .lookup(e.evidence)
            ?.subarray(e.offset, e.offset + Buffer.byteLength(e.excerpt))
            .toString(),
        ).toBe(e.excerpt);
      }
    }
    expect(discover({ ...run, lookup: () => Buffer.from("changed") }, catalog, plan)).toEqual([]);
  });
  it("deduplicates official listings, filters outdated changes and flags unreadable notices", async () => {
    const { run, plan, time } = await replay("21");
    const report = run.reports.find((r) => r.provider === "openai");
    if (!report) throw new Error("Missing OpenAI report");
    const count = report.readings.length;
    const added = [
      "## Current models",
      "- [Astra](/api/docs/models/gpt-6.3-astra.md)",
      "- [Luna](/api/docs/models/gpt-6-luna.md)",
      "## Deprecated models",
      "- [Old](/api/docs/models/gpt-old.md)",
    ].join("\n");
    const changes = [
      "## December, 2026",
      "### December 20",
      "Pricing for model gpt-6.3-astra is $2 per million tokens.",
      "## August, 2026",
      "### August 1",
      "Old pricing for model gpt-old is $5 per million tokens.",
    ].join("\n");
    await collectDiscovery(report, join(run.runDir, "evidence"), async (url) => ({
      requestedUrl: url,
      finalUrl: url,
      retrievedAt: time,
      status: 200,
      hops: [],
      bytes: Buffer.from(
        url.endsWith("all.md") ? added : url.endsWith("changelog.md") ? changes : "Unknown layout",
      ),
    }));
    expect(report.readings.slice(count)).toMatchObject([
      {
        outcome: "unreadable",
        source: "openai-deprecations",
        reasons: [{ code: "discovery-unavailable" }],
      },
    ]);
    const leads = discover(run, catalog, plan).filter((c) => c.provider === "openai");
    const astra = leads.filter((c) => c.name === "gpt-6.3-astra");
    expect(astra).toHaveLength(1);
    expect(astra[0]?.evidence.map((e) => e.source).sort()).toEqual([
      "openai-listing",
      "openai-pricing",
    ]);
    expect(leads.some((c) => c.name === "gpt-6-luna" || c.name.includes("gpt-old"))).toBe(false);
    expect(leads.some((c) => c.name.startsWith("2026-12-20 · Pricing for"))).toBe(true);
  });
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
