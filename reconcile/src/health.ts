// Per-run coverage. Never write a verification time or discovery into release data.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Candidate, discover } from "./discovery.ts";
import { type Catalog, currentFacts, entryValue, type Item, type Plan } from "./model.ts";
import { findingsWithoutChange } from "./plan.ts";
import { cap, type RenderContext, subjectLine } from "./render.ts";
import { loadRun } from "./run.ts";

const digest = (s: unknown) => createHash("sha256").update(JSON.stringify(s)).digest("hex");
const safe = (s: string) =>
  s
    .replace(/[\r\n\t]+/g, " ")
    .replaceAll("@", "＠")
    .replaceAll("`", "′")
    .replaceAll("<", "‹")
    .replaceAll(">", "›")
    .trim();
type Observation = Plan["observations"][number];
interface Price {
  key: string;
  value: string;
  modelId: string;
  component: string;
  from?: string;
  until?: string;
  upcoming: boolean;
  lastVerifiedAt: string;
  state: "verified" | "changed" | "missing";
  reason?: string;
  observation?: Observation;
}
interface ProviderStatus {
  id: string;
  name: string;
  status: "healthy" | "attention" | "degraded";
  active: number;
  observed: number;
  verified: number;
  eligible: number;
  upcoming: number;
  scheduledObserved: number;
  findings: number;
  discoveries: number;
  prices: Price[];
  incomplete: boolean;
  degradedSince?: string;
  recoveredAfterHours?: number;
}
export interface Health {
  schema: 1;
  runUrl: string;
  asOf: string;
  version: string;
  providers: ProviderStatus[];
  crossChecks: { source: string; outageStreak: number; eligible: number; agree: number }[];
  failures: string[];
  notConfigured: string[];
  candidates: Record<string, string>;
  groups: { confirmed: number; review: number };
  previousRun?: string;
  consecutiveDeliveries: number;
}
export interface Alert {
  marker: string;
  title: string;
  body: string;
  action: "open" | "close" | "hold";
}
const hours = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 360000) / 10;
const separate = (i: Item) => i.official.some((r) => r.kind === "observation" && r.discoveryOnly);
const findings = (plan: Plan, id: string) =>
  findingsWithoutChange(plan).filter((i) => i.subject.provider === id && !separate(i));

export function assess(
  plan: Plan,
  catalog: Catalog,
  runUrl: string,
  candidates: Candidate[],
  previous?: Health,
): Health {
  const observations = new Map(plan.observations.map((o) => [o.key, o]));
  const facts = currentFacts(catalog, plan.now).filter((f) => f.entry.disposition === "priced");
  const failures: string[] = [];
  const providers: ProviderStatus[] = catalog.providers.map(({ id, name }) => {
    const prior = previous?.providers.find((p) => p.id === id);
    const known = new Map(prior?.prices.map((f) => [f.key, f]));
    const unresolved = findings(plan, id);
    const prices: Price[] = facts
      .filter((f) => f.provider === id)
      .map((f) => {
        const obs = observations.get(f.key);
        const value = JSON.stringify(entryValue(f.entry));
        const last = known.get(f.key);
        const verifiedAt = last?.value === value ? last.lastVerifiedAt : f.entry.provenance.readAt;
        const item = unresolved.find((i) => i.id.endsWith(`|${f.key}`));
        const reason =
          item?.reasons.map((r) => r.code).join(", ") || "no comparable official reading";
        return {
          key: f.key,
          value,
          modelId: f.modelId,
          component: f.component,
          ...(f.entry.validFrom ? { from: f.entry.validFrom } : {}),
          ...(f.entry.validUntil ? { until: f.entry.validUntil } : {}),
          upcoming: !!f.entry.validFrom && f.entry.validFrom > plan.now,
          lastVerifiedAt: obs?.matches ? obs.readAt : verifiedAt,
          state: obs?.matches ? "verified" : obs ? "changed" : "missing",
          ...(obs ? { observation: obs } : { reason }),
        };
      });
    const active = prices.filter((f) => !f.upcoming);
    const observed = active.filter((f) => f.observation).length;
    const upcoming = prices.filter((f) => f.upcoming);
    const degraded = active.length > 0 && observed * 10 < active.length * 9;
    const incomplete =
      plan.unreadable.some((u) => u.provider === id) ||
      prices.some((f) => f.state === "missing") ||
      unresolved.some((i) => i.kind === "reader" && !!i.blocks);
    if (degraded)
      failures.push(`${name} observed ${observed}/${active.length} active prices, below 90%.`);
    const discoveries = candidates.filter((c) => c.provider === id).length;
    return {
      id,
      name,
      status: degraded
        ? "degraded"
        : incomplete || unresolved.length || prices.some((f) => f.state === "changed")
          ? "attention"
          : "healthy",
      active: active.length,
      observed,
      verified: active.filter((f) => f.state === "verified").length,
      eligible: active.filter((f) => f.observation?.eligible.length).length,
      upcoming: upcoming.length,
      scheduledObserved: upcoming.filter((f) => f.observation).length,
      findings: unresolved.length,
      discoveries,
      prices,
      incomplete,
      ...(degraded
        ? { degradedSince: prior?.degradedSince ?? plan.now }
        : prior?.degradedSince
          ? { recoveredAfterHours: hours(plan.now, prior.degradedSince) }
          : {}),
    };
  });
  const crossChecks = plan.reports
    .filter((r) => r.role === "cross-check")
    .map((r) => {
      const unavailable = plan.unreadable.some((u) => u.provider === r.source) || !r.sources.length;
      const previousCount =
        previous?.crossChecks.find((c) => c.source === r.source)?.outageStreak ?? 0;
      const outageStreak = unavailable ? previousCount + 1 : 0;
      if (outageStreak >= 2)
        failures.push(`${r.source} unavailable for ${outageStreak} consecutive collections.`);
      const checks = plan.observations.flatMap((o) =>
        o.eligible.filter((c) => c.source === r.source),
      );
      return {
        source: r.source,
        outageStreak,
        eligible: checks.length,
        agree: checks.filter((c) => c.agrees).length,
      };
    });
  return {
    schema: 1,
    consecutiveDeliveries: previous?.consecutiveDeliveries ?? 0,
    runUrl,
    asOf: plan.now,
    version: catalog.version,
    providers,
    crossChecks,
    failures,
    ...(previous ? { previousRun: previous.runUrl } : {}),
    notConfigured: plan.notConfigured.map((n) => n.source),
    candidates: Object.fromEntries(
      candidates.map((c) => [c.key, previous?.candidates[c.key] ?? plan.now]),
    ),
    groups: {
      confirmed: plan.groups.filter((g) => g.partition === "confirmed").length,
      review: plan.groups.filter(
        (g) =>
          g.partition === "review" &&
          g.items.some((id) => plan.items.some((i) => i.id === id && i.op)),
      ).length,
    },
  };
}

function priceLine(f: Price): string {
  return `- \`${f.key}\` — ${f.reason ?? f.state}. Last verified ${f.lastVerifiedAt}.`;
}
export function healthMarkdown(h: Health): string {
  const lines = [
    `## Pricing checks for ${h.version}`,
    "",
    `Collected ${h.asOf}. [Run and evidence](${h.runUrl}).`,
    "",
    "| Provider | Active observed | Equal to catalog | Fresh independent checks | Upcoming observed | Findings | Candidates | Status |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const p of h.providers)
    lines.push(
      `| ${p.name} | ${p.observed}/${p.active} | ${p.verified} | ${p.eligible} | ${p.scheduledObserved}/${p.upcoming} | ${p.findings} | ${p.discoveries} | ${p.status} |`,
    );
  lines.push(
    "",
    `Actionable groups — ${h.groups.confirmed} confirmed, ${h.groups.review} for review.`,
    "",
    "An observed price has comparable units, conditions and evidence. A changed price still needs reconciliation. Eligible checks may disagree. See `health.json` for each rate and `discovery.md` for the candidate list.",
    "",
  );
  for (const c of h.crossChecks)
    lines.push(
      `- ${c.source} has ${c.eligible} eligible checks including upcoming rates, ${c.agree} in agreement. Outage streak ${c.outageStreak}.`,
    );
  if (h.notConfigured.length)
    lines.push(`- Optional sources without a key include ${h.notConfigured.join(", ")}.`);
  for (const p of h.providers) {
    if (p.recoveredAfterHours !== undefined)
      lines.push(`- ${p.name} recovered after ${p.recoveredAfterHours} hours.`);
    for (const f of p.prices.filter((f) => f.state !== "verified")) lines.push(priceLine(f));
    const dates = [...new Set(p.prices.flatMap((f) => (f.upcoming && f.from ? [f.from] : [])))];
    for (const date of dates)
      lines.push(
        `- ${p.name} has ${p.prices.filter((f) => f.from === date).length} prices starting ${date}.`,
      );
  }
  if (h.failures.length)
    lines.push("", "### Action needed", "", ...h.failures.map((m) => `- ${safe(m)}`));
  return `${lines.join("\n")}\n`;
}

function candidateLine(c: Candidate, health: Health): string {
  const links = c.evidence.map((e) => `[${e.source}](${e.url})`).join(", ");
  const hint = c.trackerHints.length ? ` · tracker hints from ${c.trackerHints.join(", ")}` : "";
  return `- **${c.kind}** \`${safe(c.name).slice(0, 320)}\` · ${links}${hint} · seen since ${health.candidates[c.key]?.slice(0, 10)}`;
}
function priority(c: Candidate): number {
  if (
    c.kind === "lifecycle" ||
    (c.evidence.some((e) => e.source === "gemini-pricing") && c.kind === "notice")
  )
    return 0;
  if (c.evidence.some((e) => e.source.endsWith("-changelog")) && c.kind === "notice") return 2;
  return c.evidence.length > 1 ? 1 : 3;
}
function issue(
  h: Health,
  p: ProviderStatus,
  category: string,
  title: string,
  details: string[],
  fingerprint: unknown,
  hold: boolean,
): Alert {
  const marker = `<!-- ai-catalog:${category}:${p.id} -->`;
  const body = [
    marker,
    `<!-- fingerprint:${digest(fingerprint)} -->`,
    "",
    ...details,
    "",
    `[Latest collection and evidence](${h.runUrl}) · ${h.asOf} · data-v${h.version}`,
  ].join("\n");
  return {
    marker,
    title: `${p.name} · ${title}`,
    body: cap(body, h.runUrl, category === "discovery" ? "discovery.md" : "findings.md"),
    action: details.length ? "open" : hold ? "hold" : "close",
  };
}

export function alertsFor(plan: Plan, h: Health, candidates: Candidate[]): Alert[] {
  return h.providers.flatMap((p) => {
    const gaps = p.prices.filter((f) => f.state === "missing");
    const unresolved = findings(plan, p.id);
    const coverage =
      gaps.length || unresolved.length
        ? [
            `**${p.observed}/${p.active} active rates observed** · ${p.scheduledObserved}/${p.upcoming} upcoming. Catalog maintainers should check the evidence before changing any missing price, model or billing rule.`,
            "",
            ...gaps.map(priceLine),
            "",
            ...unresolved.map(
              (i) =>
                `- \`${safe(subjectLine(i.subject))}\` — ${safe(i.reasons.map((r) => r.message).join(" ")).slice(0, 400)}`,
            ),
            "",
            "The review artifact contains the complete `findings.md` report, source responses and rate history in `health.json`.",
          ]
        : [];
    const leads = candidates
      .filter((c) => c.provider === p.id)
      .sort((a, b) => priority(a) - priority(b) || b.name.localeCompare(a.name));
    const discovery = leads.length
      ? [
          `**${leads.length} candidates** from official sources. Check scope, model identifiers, units, effective dates, supported tiers and both clients. Paid additions and changes to billing require an owner decision. Tracker matches are leads only.`,
          "",
          ...leads.slice(0, 10).map((c) => candidateLine(c, h)),
          "",
          "See `discovery.md` and `discovery.json` in the run artifact for all candidates, source excerpts, hashes and byte offsets. Add a reader regression and a pricing vector for each accepted change.",
        ]
      : [];
    return [
      issue(
        h,
        p,
        "coverage",
        "prices and provider findings",
        coverage,
        [gaps.map((f) => f.key), unresolved.map((i) => [i.id, i.reasons])],
        p.incomplete,
      ),
      issue(
        h,
        p,
        "discovery",
        "model and billing changes to review",
        discovery,
        leads.map((c) => c.key).sort(),
        p.incomplete,
      ),
    ];
  });
}

export function reportHealth(runDir: string, plan: Plan, ctx: RenderContext, previous?: Health) {
  const catalog = JSON.parse(readFileSync(join(runDir, "baseline.json"), "utf8")) as Catalog;
  const run = loadRun(runDir);
  const candidates = discover(run, catalog, plan);
  const h = assess(plan, catalog, ctx.runUrl, candidates, previous);
  for (const partition of ["confirmed", "review"] as const) {
    const file = join(runDir, partition, "summary.json");
    if (!existsSync(file)) continue;
    const s = JSON.parse(readFileSync(file, "utf8"));
    // After publication the review job reconciles against the new main.
    // Count actionable groups from each original build, including rejected ones.
    h.groups[partition] = s.applied.length + s.skipped.length;
    if (s.hasChanges && !s.check?.passed)
      h.failures.push(`The ${partition} tree did not pass its checks.`);
    if (s.skipped.length)
      h.failures.push(`${s.skipped.length} ${partition} groups could not be applied.`);
  }
  const md = healthMarkdown(h);
  const digest = h.providers.flatMap((p) => [
    `## ${p.name}`,
    "",
    ...candidates.filter((c) => c.provider === p.id).map((c) => candidateLine(c, h)),
    "",
  ]);
  writeFileSync(join(runDir, "discovery.md"), ["# Discovery", "", ...digest].join("\n"));
  writeFileSync(join(runDir, "discovery.json"), `${JSON.stringify(candidates, null, 2)}\n`);
  writeFileSync(join(runDir, "health.md"), md);
  writeFileSync(join(runDir, "health.json"), `${JSON.stringify(h, null, 2)}\n`);
  return { health: h, alerts: alertsFor(plan, h, candidates) };
}
