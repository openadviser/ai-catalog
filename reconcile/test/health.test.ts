import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { alertsFor, assess, healthMarkdown } from "../src/health.ts";
import { deliveryFailures, eligibleRuns, type Jobs, watchdogReasons } from "../src/monitor.ts";
import { scenario } from "./helpers.ts";

function jobs(confirmed = false, review = false, dry = false): Jobs {
  const ok = (outputs: Record<string, string> = {}) => ({ result: "success", outputs });
  const skip = { result: "skipped", outputs: {} };
  const writer = (changed: boolean, merged: boolean) =>
    dry
      ? skip
      : ok({
          delivery: changed ? "proposed" : "unchanged",
          merged: String(merged),
          ...(changed ? { pr: "17" } : {}),
        });
  return {
    read: ok({ released: "true", confirmed: String(confirmed) }),
    confirmed: writer(confirmed, confirmed),
    release: confirmed && !dry ? ok() : skip,
    "review-build": ok({ released: "true", changes: String(review) }),
    review: writer(review, false),
    issues: dry ? skip : ok(),
  };
}
describe("the delivery gate", () => {
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])("confirmed %s and review %s", (automatic, manual) => {
    for (const preview of [true, false])
      expect(deliveryFailures(jobs(automatic, manual, preview), preview)).toEqual([]);
  });
  it("refuses the old all-green result with both writers skipped", () => {
    const state = jobs(false, true);
    const failures = deliveryFailures(
      {
        ...state,
        review: { result: "skipped", outputs: {} },
        issues: { result: "skipped", outputs: {} },
      },
      false,
    );
    expect(failures.join(" ")).toMatch(/review.*issues|issues.*review/);
  });
  it("refuses a failed check, missed merge, pending publication, cancellation, lost issue or PR", () => {
    const both = jobs(true, true);
    const fail = (id: string, result: string, outputs: Record<string, string> = {}) =>
      expect(
        deliveryFailures({ ...both, [id]: { result, outputs } }, false).length,
      ).toBeGreaterThan(0);
    fail("review", "success", { delivery: "rejected", pr: "1" });
    fail("review", "success", { delivery: "preserved" });
    fail("confirmed", "success", { delivery: "proposed", pr: "2", merged: "false" });
    fail("review-build", "success", { released: "false" });
    fail("review", "success", { delivery: "proposed" });
    fail("read", "cancelled");
    fail("issues", "failure");
    fail("release", "skipped");
    fail("release", "failure");
  });
});
describe("saving production history", () => {
  it.each(["missing", "different run", "partial", "complete"])(
    "fails delivery and only saves a complete report from this run (%s)",
    (download) => {
      const complete = download === "complete";
      const dir = mkdtempSync(join(tmpdir(), "catalog-delivery-"));
      try {
        const run = join(dir, "run");
        mkdirSync(run);
        if (download !== "missing") {
          const h = {
            schema: 1,
            runUrl: "https://github.com/owner/catalog/actions/runs/7",
            consecutiveDeliveries: 8,
            providers: [],
            crossChecks: [],
            failures: ["Provider unavailable"],
          };
          writeFileSync(join(run, "health.json"), JSON.stringify(h));
          writeFileSync(join(run, "health.md"), "Coverage");
          writeFileSync(join(run, "discovery.json"), "[]");
          if (download !== "partial") writeFileSync(join(run, "discovery.md"), "Discovery");
        }
        const output = join(dir, "output");
        writeFileSync(output, "");
        const result = spawnSync(
          process.execPath,
          [join(import.meta.dirname, "../src/monitor.ts"), "finish"],
          {
            encoding: "utf8",
            env: {
              RUNNER_TEMP: dir,
              GITHUB_REPOSITORY: "owner/catalog",
              GITHUB_RUN_ID: download === "different run" ? "8" : "7",
              GITHUB_OUTPUT: output,
              GITHUB_STEP_SUMMARY: join(dir, "summary.md"),
              OUTCOMES: JSON.stringify(jobs()),
            },
          },
        );
        expect(result.status, result.stderr).toBe(1);
        expect(readFileSync(output, "utf8").trim()).toBe(complete ? "complete=true" : "");
        const report = join(dir, "report");
        if (download === "different run") {
          expect(result.stderr).toContain("Cannot verify the health report");
        } else if (download === "partial") {
          expect(result.stderr).toContain("discovery.md");
        } else {
          expect(readFileSync(join(dir, "summary.md"), "utf8")).toContain(
            complete ? "Provider unavailable" : "No coverage report was delivered.",
          );
          expect(existsSync(report)).toBe(complete);
        }
        if (complete) {
          const saved = JSON.parse(readFileSync(join(report, "health.json"), "utf8"));
          expect(saved.consecutiveDeliveries).toBe(0);
          expect(saved.delivery.failures).toEqual(["Provider unavailable"]);
          expect(readFileSync(join(report, "discovery.md"), "utf8")).toBe("Discovery");
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
describe("price coverage", () => {
  it("tracks verified values, elapsed recovery time, and two consecutive tracker failures independently", async () => {
    const { catalog, plan } = await scenario();
    const h = assess(plan, catalog, "run-1", []);
    expect(h.failures).toEqual([]);
    const a = h.providers.find((p) => p.id === "anthropic");
    expect(a?.verified).toBe(a?.active);
    const down = {
      ...plan,
      observations: plan.observations.filter((o) => !o.key.startsWith("anthropic|")),
      unreadable: [{ source: "genai-prices-revision", provider: "genai-prices", reasons: [] }],
    };
    const first = assess(down, catalog, "run-2", [], h);
    expect(first.failures).toHaveLength(1);
    const offline = first.providers.find((p) => p.id === "anthropic");
    expect(offline?.status).toBe("degraded");
    expect(offline?.prices[0]?.lastVerifiedAt).toBe(a?.prices[0]?.observation?.readAt);
    expect(healthMarkdown(first)).toContain("below 90%");
    expect(
      alertsFor(down, first, []).find((a) => a.marker.includes("coverage:anthropic"))?.action,
    ).toBe("open");
    const second = assess(down, catalog, "run-3", [], first);
    expect(second.failures.join(" ")).toMatch(/genai-prices.*2 consecutive/);
    // The historical seed predates some per-model pages. Price recovery alone
    // must not close an issue while a separate source is still missing.
    expect(
      alertsFor(plan, h, []).find((a) => a.marker.includes("coverage:anthropic"))?.action,
    ).toBe("hold");
    const restored = {
      ...plan,
      now: new Date(Date.parse(plan.now) + 3600000).toISOString(),
      unreadable: plan.unreadable.filter((source) => source.provider !== "anthropic"),
    };
    const recovered = assess(restored, catalog, "run-4", [], second);
    expect(recovered.failures).toEqual([]);
    expect(recovered.providers.find((p) => p.id === "anthropic")?.recoveredAfterHours).toBe(1);
    expect(
      alertsFor(restored, recovered, []).find((a) => a.marker.includes("coverage:anthropic"))
        ?.action,
    ).toBe("close");
  });
  it("does not certify a changed price or turn an upcoming entry into active coverage", async () => {
    const { catalog, plan } = await scenario();
    const h = assess(plan, catalog, "first", []);
    const gemini = h.providers.find((p) => p.id === "google-gemini");
    expect(gemini?.upcoming).toBeGreaterThan(0);
    const changed = assess(
      { ...plan, observations: plan.observations.map((o) => ({ ...o, matches: false })) },
      catalog,
      "second",
      [],
      h,
    );
    expect(changed.providers.every((p) => p.verified === 0)).toBe(true);
    expect(changed.providers.map((p) => p.observed)).toEqual(h.providers.map((p) => p.observed));
    expect(changed.providers[0]?.prices[0]?.lastVerifiedAt).toEqual(
      h.providers[0]?.prices[0]?.lastVerifiedAt,
    );
  });
});
describe("production history and schedule", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const run = {
    id: 1,
    head_branch: "main",
    head_repository: { full_name: "owner/catalog" },
    display_title: "Catalog update",
    created_at: "2026-12-19T00:00:00Z",
    event: "schedule",
    status: "completed",
    conclusion: "success",
    html_url: "https://example.test/1",
  };
  it("does not replace the clock with a preview, fork, branch, in-flight run or other workflow event", () => {
    const ignored = [
      { id: 2 },
      { display_title: "Catalog update (dry run)" },
      { event: "pull_request" },
      { head_branch: "dev" },
      { head_repository: { full_name: "other/catalog" } },
      { head_repository: null },
      { status: "queued" },
    ];
    expect(
      eligibleRuns([run, ...ignored.map((p) => ({ ...run, ...p }))], "owner/catalog", 2),
    ).toEqual([run]);
  });
  it("fails after 36 hours, on disabled updates, or a fresh run without successful delivery", () => {
    expect(watchdogReasons("active", run, true, now)).toEqual([]);
    expect(watchdogReasons("active", run, true, now + 1)).toHaveLength(1);
    expect(watchdogReasons("disabled_inactivity", run, true, now)).toHaveLength(1);
    expect(watchdogReasons("active", undefined, false, now)).toHaveLength(1);
    expect(watchdogReasons("active", run, false, now)).toHaveLength(1);
    expect(watchdogReasons("active", { ...run, conclusion: "cancelled" }, true, now)).toHaveLength(
      1,
    );
  });
});
