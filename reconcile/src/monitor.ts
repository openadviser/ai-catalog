// Standalone, Node built-ins only. History is accepted from completed main
// collections of this workflow. Dry runs never replace the production clock.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

interface Run {
  id: number;
  event: string;
  head_branch: string;
  head_repository: { full_name: string } | null;
  display_title: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  html_url: string;
}
interface Artifact {
  expired: boolean;
  workflow_run?: { id: number };
}
interface Job {
  result: string;
  outputs: Record<string, string>;
}
export type Jobs = Record<string, Job>;
const repo = process.env.GITHUB_REPOSITORY ?? "";
const path = `repos/${repo}/actions`;
const gh = (...args: string[]) =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).trim();
const api = (endpoint: string) => JSON.parse(gh("api", endpoint));
const title = "Catalog update (dry run)";
const marker = "<!-- ai-catalog:freshness -->";

export function eligibleRuns(runs: Run[], repository: string, except?: number): Run[] {
  return runs
    .filter(
      (r) =>
        r.id !== except &&
        r.status === "completed" &&
        r.head_branch === "main" &&
        r.head_repository?.full_name === repository &&
        ["schedule", "workflow_dispatch"].includes(r.event) &&
        r.display_title !== title,
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}
function recent() {
  const runs = api(
    `${path}/workflows/update.yml/runs?branch=main&status=completed&per_page=100`,
  ).workflow_runs;
  return eligibleRuns(runs, repo, Number(process.env.GITHUB_RUN_ID));
}
function available() {
  const list: Artifact[] = api(`${path}/artifacts?name=catalog-health&per_page=100`).artifacts;
  return new Set(list.filter((a) => !a.expired).map((a) => a.workflow_run?.id));
}
function checkedReport(file: string, runUrl: string) {
  const h = JSON.parse(readFileSync(file, "utf8"));
  if (
    h.schema !== 1 ||
    h.runUrl !== runUrl ||
    !Array.isArray(h.providers) ||
    !Array.isArray(h.crossChecks) ||
    !Array.isArray(h.failures)
  )
    throw new Error(`Cannot verify the health report for ${runUrl}`);
  return h;
}
function history(dir: string) {
  const ids = available();
  const runs = recent();
  const prior = runs.find((r) => ids.has(r.id));
  mkdirSync(dir, { recursive: true });
  if (!prior) {
    console.log("No earlier production health report. Starting with published observations.");
    return;
  }
  gh("run", "download", String(prior.id), "--repo", repo, "--name", "catalog-health", "--dir", dir);
  const file = join(dir, "health.json");
  const h = checkedReport(file, prior.html_url);
  if (runs[0]?.id !== prior.id || prior.conclusion !== "success") {
    h.consecutiveDeliveries = 0;
    writeFileSync(file, JSON.stringify(h));
  }
  console.log(`Using the collection from ${prior.html_url}`);
}

export function deliveryFailures(jobs: Jobs, dry: boolean): string[] {
  const failures: string[] = [];
  const requireJob = (id: string, expect: string) => {
    const actual = jobs[id]?.result ?? "absent";
    if (actual !== expect) failures.push(`Expected ${id} to report ${expect}, got ${actual}.`);
  };
  requireJob("read", "success");
  requireJob("review-build", "success");
  const read = jobs.read?.outputs;
  const review = jobs["review-build"]?.outputs;
  const confirmed = jobs.confirmed?.outputs;
  const released = read?.released === "true" && review?.released === "true";
  if (!released)
    failures.push("Publication pending or unverified. Resume the release and rerun the update.");
  const merged = confirmed?.merged === "true";
  requireJob("confirmed", dry || read?.released !== "true" ? "skipped" : "success");
  requireJob("release", merged ? "success" : "skipped");
  for (const id of ["review", "issues"]) requireJob(id, dry ? "skipped" : "success");
  if (!dry && released) {
    for (const [id, changed] of [
      ["confirmed", read?.confirmed],
      ["review", review?.changes],
    ] as const) {
      const result = jobs[id]?.outputs;
      if (!["true", "false"].includes(changed ?? ""))
        failures.push(`Missing ${id} proposal result.`);
      const expected = changed === "true" ? "proposed" : "unchanged";
      if (result?.delivery !== expected)
        failures.push(`${id} delivery is ${result?.delivery ?? "missing"}. Expected ${expected}.`);
      if (expected === "proposed" && !/^\d+$/.test(result?.pr ?? ""))
        failures.push(`Missing ${id} PR.`);
    }
    if ((read?.confirmed === "true") !== merged)
      failures.push("A confirmed change and its merge must be delivered together.");
  }
  if (dry && merged) failures.push("A dry run cannot merge a change.");
  return failures;
}

function finish(dir: string) {
  const jobs: Jobs = JSON.parse(process.env.OUTCOMES ?? "{}");
  const dry = process.env.DRY_RUN === "true";
  const issues = deliveryFailures(jobs, dry);
  const source = join(dir, "run");
  const out = join(dir, "report");
  const file = join(source, "health.json");
  const server = process.env.GITHUB_SERVER_URL ?? "https://github.com";
  const runUrl = `${server}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const h = existsSync(file) ? checkedReport(file, runUrl) : undefined;
  if (!h) issues.push("No coverage report was delivered.");
  else issues.push(...h.failures);
  const results = Object.entries(jobs).map(([id, j]) => {
    const pr = j.outputs?.pr;
    return `- **${id}** · ${j.result}${j.outputs?.delivery ? ` · ${j.outputs.delivery}` : ""}${pr ? ` · [#${pr}](https://github.com/${repo}/pull/${pr})` : ""}`;
  });
  if (h) {
    mkdirSync(out, { recursive: true });
    h.delivery = { dryRun: dry, jobs, failures: issues };
    h.consecutiveDeliveries = dry
      ? h.consecutiveDeliveries
      : issues.length
        ? 0
        : (h.consecutiveDeliveries ?? 0) + 1;
    writeFileSync(join(out, "health.json"), JSON.stringify(h, null, 2));
    for (const file of ["discovery.json", "discovery.md"])
      copyFileSync(join(source, file), join(out, file));
  }
  const summary = [
    h ? readFileSync(join(source, "health.md"), "utf8") : "",
    "## Delivery",
    "",
    ...results,
    "",
    dry
      ? "Dry run. No repository writes."
      : `Consecutive successful deliveries — ${h?.consecutiveDeliveries ?? 0}`,
    ...issues.map((s) => `- **Failed** · ${s}`),
    "",
  ].join("\n");
  // A failed delivery with real coverage must reset the streak. A failed
  // download must never replace the last usable report with just Markdown.
  if (h) {
    writeFileSync(join(out, "health.md"), summary);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "complete=true\n");
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(summary);
  if (issues.length) process.exitCode = 1;
}

export function watchdogReasons(
  state: string,
  last: Run | undefined,
  hasReport: boolean,
  now: number,
): string[] {
  const reasons: string[] = [];
  if (state !== "active") reasons.push(`The update workflow is ${state}.`);
  if (!last) return [...reasons, "No completed production update was found on main."];
  if (now - Date.parse(last.created_at) > 36 * 3600000)
    reasons.push("The latest production update started more than 36 hours ago.");
  if (last.conclusion !== "success")
    reasons.push(`The latest production update ended with ${last.conclusion}.`);
  if (!hasReport) reasons.push("No production health report was uploaded for that update.");
  return reasons;
}
function watch() {
  const last = recent()[0];
  const workflow = api(`${path}/workflows/update.yml`);
  const reasons = watchdogReasons(
    workflow.state,
    last,
    !!last && available().has(last.id),
    Date.now(),
  );
  const pages = JSON.parse(
    gh(
      "api",
      "--paginate",
      "--slurp",
      `repos/${repo}/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100`,
    ),
  );
  const issue = pages
    .flat()
    .find(
      (i: { pull_request?: unknown; user?: { login: string }; body?: string }) =>
        !i.pull_request && i.user?.login === "github-actions[bot]" && i.body?.startsWith(marker),
    );
  if (!reasons.length) {
    if (issue)
      gh(
        "issue",
        "close",
        String(issue.number),
        "--repo",
        repo,
        "--comment",
        `Pricing checks and the delivery report recovered in ${last?.html_url}.`,
      );
    console.log(`Fresh production report in ${last?.html_url}.`);
    return;
  }
  const body = [
    marker,
    "",
    ...reasons.map((r) => `- ${r}`),
    "",
    last?.html_url ?? workflow.html_url,
    "Inspect the update and release jobs. Resume any pending publication, then run Catalog update on main with dry run disabled.",
  ].join("\n");
  if (issue) {
    if (issue.body !== body)
      gh("issue", "edit", String(issue.number), "--repo", repo, "--body", body);
  } else
    gh(
      "issue",
      "create",
      "--repo",
      repo,
      "--title",
      "Catalog update needs attention",
      "--body",
      body,
    );
  console.error(body);
  process.exitCode = 1;
}

if (import.meta.main) {
  const dir = process.env.RUNNER_TEMP;
  if (!dir || !repo) throw new Error("Requires an Actions runner and repository");
  switch (process.argv[2]) {
    case "history":
      history(join(dir, "previous"));
      break;
    case "finish":
      finish(dir);
      break;
    case "watch":
      watch();
      break;
    default:
      throw new Error("Expected history, finish or watch");
  }
}
