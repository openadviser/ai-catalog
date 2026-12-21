// Supplement the pricing readers with public model listings and vendor notices.
// These pages create review leads only. No credential or discovery result is
// passed to a rate reader, and no link in the documents is followed.
import { fetchPage, type ReadReport, storeEvidence } from "@openadviser/ai-catalog-readers-kit";
import { failureStatus, retryRead } from "./retry.ts";
import type { Fetcher } from "./run.ts";

const documents: Record<string, [string, string, RegExp][]> = {
  openai: [
    [
      "openai-listing",
      "https://developers.openai.com/api/docs/models/all.md",
      /\/api\/docs\/models\/[\w.-]+\.md\)/,
    ],
    [
      "openai-deprecations",
      "https://developers.openai.com/api/docs/deprecations.md",
      /^# Deprecations/m,
    ],
    [
      "openai-changelog",
      "https://developers.openai.com/api/docs/changelog.md",
      /^### [A-Z][a-z]+ \d+/m,
    ],
  ],
  "google-gemini": [
    ["gemini-listing", "https://ai.google.dev/gemini-api/docs/models.md.txt", /\*Model code\* /],
    [
      "gemini-changelog",
      "https://ai.google.dev/gemini-api/docs/changelog.md.txt",
      /^## [A-Z][a-z]+ \d+, \d{4}/m,
    ],
  ],
  anthropic: [
    [
      "anthropic-deprecations",
      "https://platform.claude.com/docs/en/about-claude/model-deprecations.md",
      /^\| claude-/m,
    ],
    [
      "anthropic-changelog",
      "https://platform.claude.com/docs/en/release-notes/overview.md",
      /^### [A-Z][a-z]+ \d+, \d{4}/m,
    ],
  ],
  elevenlabs: [
    [
      "elevenlabs-changelog",
      "https://elevenlabs.io/docs/changelog.md",
      /^## [A-Z][a-z]+ \d+, \d{4}/m,
    ],
  ],
};

export async function collectDiscovery(
  report: ReadReport,
  storeDir: string,
  fetch: Fetcher = fetchPage,
) {
  for (const [source, url, expected] of documents[report.provider] ?? []) {
    try {
      const response = await retryRead(() => fetch(url));
      if (response.status !== 200) throw new Error(failureStatus(response));
      const ev = storeEvidence(storeDir, response, "ai-catalog discovery");
      report.sources.push({ source, url, evidence: ev.sha256, retrievedAt: ev.retrievedAt });
      if (!expected.test(ev.text)) throw new Error("unrecognized document");
    } catch (error) {
      const reason =
        error instanceof Error && /^(status \d{3}|unrecognized document)/.test(error.message)
          ? error.message
          : "request failed";
      report.readings.push({
        kind: "observation",
        provider: report.provider,
        source,
        outcome: "unreadable",
        reasons: [{ code: "discovery-unavailable", message: `${url} — ${reason}` }],
      });
    }
  }
}
