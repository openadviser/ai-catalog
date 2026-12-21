import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GENAI_PRICES_URLS } from "@openadviser/ai-catalog-reader-genai-prices";
import type { FetchedPage } from "@openadviser/ai-catalog-readers-kit";
import { expect, it } from "vitest";
import { failureStatus, retryRead } from "./retry.ts";
import { readSource } from "./run.ts";

function page(status: number, headers: [string, string][] = []): FetchedPage {
  const url = GENAI_PRICES_URLS.commits;
  return {
    status,
    finalUrl: url,
    requestedUrl: url,
    retrievedAt: "2026-12-21T00:00:00Z",
    bytes: Buffer.from(JSON.stringify([{ sha: "a".repeat(40) }])),
    hops: [{ status, protocol: "HTTP/1.1", headers }],
  };
}
it("bounds transient retries, respects server delays and redacts unrelated headers", async () => {
  const waits: number[] = [];
  const pause = async (n: number) => {
    waits.push(n);
  };
  let calls = 0;
  expect(
    (
      await retryRead(
        async () => (++calls === 1 ? page(429, [["retry-after", "3"]]) : page(503)),
        pause,
      )
    ).status,
  ).toBe(503);
  expect(waits).toEqual([3000, 2000]);
  const denied = page(403, [
    ["retry-after", "120"],
    ["x-ratelimit-remaining", "0"],
    ["set-cookie", "private"],
  ]);
  expect(await retryRead(async () => denied, pause)).toBe(denied);
  expect(failureStatus(denied)).toBe("status 403, retry-after=120, x-ratelimit-remaining=0");
  expect(waits).toHaveLength(2);
});
it("authenticates only the revision lookup, never the raw files", async () => {
  const calls: string[] = [];
  await readSource("genai-prices", {
    live: true,
    catalog: {},
    evidenceDirs: [],
    storeDir: mkdtempSync(join(tmpdir(), "revision-")),
    env: { GENAI_REVISION_TOKEN: "revision-test" },
    fetch: async (url, opts) => {
      if (opts?.headers?.authorization) calls.push(url);
      return url === GENAI_PRICES_URLS.commits ? page(200) : page(404);
    },
  });
  expect(calls).toEqual([GENAI_PRICES_URLS.commits]);
});
