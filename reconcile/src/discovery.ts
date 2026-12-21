// Only first-party evidence can create a candidate. Tracker IDs are annotations.
// Candidate text is never interpreted as an instruction or used by the reconciler.
import { createHash } from "node:crypto";
import type { ReadReport } from "@openadviser/ai-catalog-readers-kit";
import type { Catalog, Plan } from "./model.ts";
import type { LoadedRun } from "./run.ts";

type Source = ReadReport["sources"][number];
interface Citation extends Source {
  offset: number;
  excerpt: string;
}
export interface Candidate {
  key: string;
  provider: string;
  kind: "model" | "notice" | "tier" | "product" | "lifecycle";
  name: string;
  evidence: Citation[];
  trackerHints: string[];
}
const validId = /^[a-z0-9][a-z0-9._-]{1,100}$/i;
const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 20);
function trackerIds(run: LoadedRun): Map<string, string[]> {
  const hints = new Map<string, string[]>();
  for (const r of run.reports.filter((r) => r.role === "cross-check")) {
    const doc = r.sources.find((s) => s.source === r.provider);
    const bytes = doc && run.lookup(doc.evidence);
    if (!bytes) continue;
    try {
      const data = JSON.parse(bytes.toString("utf8"));
      for (const id of ["openai", "anthropic", "google"]) {
        const ids: string[] =
          r.provider === "models-dev"
            ? Object.keys(data[id]?.models ?? {})
            : (data.find((p: { id: string }) => p.id === id)?.models ?? []).map(
                (m: { id: string }) => m.id,
              );
        for (const model of new Set(ids)) {
          const key = `${id === "google" ? "google-gemini" : id}|${model}`;
          hints.set(key, [...(hints.get(key) ?? []), r.provider]);
        }
      }
    } catch {
      /* The tracker reader reports unusable input independently. */
    }
  }
  return hints;
}

/** Dated change log entries in the last 45 days, including OpenAI's split month/year headings. */
function recent(text: string, now: string): { date: string; offset: number; body: string }[] {
  const entries: { date: string; offset: number; body: string }[] = [];
  const headings = [
    ...text.matchAll(/^#{2,3} ([A-Z][a-z]+)(?: (\d{1,2}))?(?:, (\d{4}))?(?: \{#[^}]+\})?\r?$/gm),
  ];
  let year = "";
  for (const [i, m] of headings.entries()) {
    year = m[3] ?? year;
    if (!year || !m[2]) continue;
    const at = Date.parse(`${m[1]} ${m[2]}, ${year} 00:00:00 UTC`);
    const age = Date.parse(now) - at;
    if (!Number.isFinite(at) || age < 0 || age > 45 * 86400000) continue;
    entries.push({
      date: new Date(at).toISOString().slice(0, 10),
      offset: m.index,
      body: text.slice(m.index, headings[i + 1]?.index ?? text.length),
    });
  }
  return entries;
}

export function discover(run: LoadedRun, catalog: Catalog, plan: Plan): Candidate[] {
  const byKey = new Map<string, Candidate>();
  const hints = trackerIds(run);
  const cache = new Map<string, Buffer>();
  const bytes = (s: Source) => {
    if (!cache.has(s.evidence)) {
      const b = run.lookup(s.evidence);
      if (!b || createHash("sha256").update(b).digest("hex") !== s.evidence) return;
      cache.set(s.evidence, b);
    }
    return cache.get(s.evidence);
  };
  for (const { id: provider, models } of catalog.providers) {
    const report = run.reports.find((r) => r.provider === provider && r.role !== "cross-check");
    if (!report) continue;
    const tracked = new Set(models.map((m) => m.id));
    const add = (
      kind: Candidate["kind"],
      value: string,
      source: Source,
      offset: number,
      excerpt: string,
    ) => {
      const name = value.replace(/\s+/g, " ").trim();
      if (!name || !excerpt || offset < 0) return;
      if (kind === "model" && (!validId.test(name) || tracked.has(name))) return;
      const raw = bytes(source);
      if (!raw?.subarray(offset, offset + Buffer.byteLength(excerpt)).equals(Buffer.from(excerpt)))
        return;
      const key = `${provider}|${kind}|${kind === "model" ? name : digest(name)}`;
      const c: Candidate = byKey.get(key) ?? {
        key,
        provider,
        kind,
        name,
        evidence: [],
        trackerHints: kind === "model" ? (hints.get(`${provider}|${name}`) ?? []) : [],
      };
      if (!c.evidence.some((e) => e.source === source.source))
        c.evidence.push({ ...source, offset, excerpt });
      byKey.set(key, c);
    };
    for (const r of report.readings) {
      const loc = r.provenance?.location;
      const source = report.sources.find((s) => s.evidence === r.provenance?.evidence);
      if (!loc || !source) continue;
      if (
        r.kind === "model" &&
        r.outcome === "ok" &&
        r.status !== "deprecated" &&
        r.status !== "retired"
      )
        add("model", r.modelId, source, loc.offset, loc.excerpt);
      if (
        r.kind === "observation" &&
        r.reasons.some((x) => x.code === "model-routing") &&
        r.modelId
      )
        add(
          "lifecycle",
          r.reasons.map((x) => x.message).join(" "),
          source,
          loc.offset,
          loc.excerpt,
        );
      if (
        (r.kind === "rate" || r.kind === "observation") &&
        r.modelId &&
        tracked.has(r.modelId) &&
        r.tier &&
        !models.find((m) => m.id === r.modelId)?.offerings.some((o) => o.tier === r.tier) &&
        (r.reasons.some((x) => x.code === "tier-not-in-schema") ||
          (r.kind === "rate" && r.component.startsWith("tier not in schema ")))
      )
        add("tier", r.tier, source, loc.offset, loc.excerpt);
      if (r.kind === "observation" && r.discoveryOnly && r.component)
        add("product", r.component, source, loc.offset, loc.excerpt);
    }
    for (const source of report.sources) {
      if (!/(?:-listing|-deprecations|-changelog|-pricing)$/.test(source.source)) continue;
      const text = bytes(source)?.toString();
      if (!text) continue;
      const at = (kind: Candidate["kind"], name: string, index: number, excerpt: string) =>
        add(kind, name, source, Buffer.byteLength(text.slice(0, index)), excerpt);
      if (source.source === "openai-listing" || source.source === "gemini-listing") {
        const active =
          text.split(/^## (?:ChatGPT models|Deprecated models|Model deprecations)/m)[0] ?? "";
        const pattern =
          source.source === "openai-listing"
            ? /^- \[[^\]]+\]\(\/api\/docs\/models\/([\w.-]+)\.md\)/gm
            : /\*Model code\* `([\w.-]+)`/g;
        for (const m of active.matchAll(pattern)) at("model", m[1] ?? "", m.index, m[0]);
      }
      if (source.source === "gemini-pricing") {
        // Global notes precede the per-model sections and can change billing for every tier.
        const preamble = text.split(/^## /m)[0] ?? "";
        for (const m of preamble.matchAll(
          /^> (?:Starting|Effective|Beginning|From) [^\n]+(?:\n> [^\n]+)*/gm,
        )) {
          if (/price|rate|cost|charg|bill|cach/i.test(m[0]))
            at("notice", m[0].replace(/^> /gm, ""), m.index, m[0]);
        }
      }
      if (source.source === "anthropic-deprecations" || source.source === "openai-deprecations") {
        for (const m of text.matchAll(
          /^\|[^\n]*\b(?:deprecated|retired|shutdown|legacy)\b[^\n]*/gim,
        )) {
          // A replacement in the final column is not itself being deprecated.
          const cell = m[0].split("|")[provider === "anthropic" ? 1 : 2] ?? "";
          for (const id of cell.match(/(?:claude|gpt|o[134])-[\w.-]+/g) ?? []) {
            if (tracked.has(id)) at("lifecycle", m[0], m.index, m[0]);
          }
        }
      }
      if (!source.source.endsWith("-changelog")) continue;
      for (const entry of recent(text, plan.now)) {
        for (const m of entry.body.matchAll(/(?:^|\n)(?:[-*]\s+)?([^\n]+(?:\n[ \t]+[^\n]+)*)/g)) {
          const line = m[1] ?? "";
          if (
            !/\b(?:pric(?:e|es|ing)|retir(?:e|ed|ement)|deprecat\w+|cache writes?|billing|surcharge|charged|shutdown|per million)\b/i.test(
              line,
            )
          )
            continue;
          if (
            !/model|\$|token|tts|speech|audio|cach|generat|inference|gemini-|claude-|gpt-/i.test(
              line,
            )
          )
            continue;
          if (
            !/\$\d|per (?:million|1,?000)|cache writes?|pric(?:e|es|ing) (?:changes?|updates?|for)|(?:model|gemini-|claude-|gpt-)[^\n]{0,130}(?:deprecat|retir|shutdown)|(?:deprecat|retir|shutdown)[^\n]{0,130}(?:model|gemini-|claude-|gpt-)/i.test(
              line,
            )
          )
            continue;
          const snippet = line.slice(0, 480);
          at(
            "notice",
            `${entry.date} · ${snippet}`,
            entry.offset + m.index + m[0].indexOf(line),
            snippet,
          );
        }
      }
    }
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}
