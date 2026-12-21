// Exercise a real checked Git handoff, squash, atomic tag, download, resume
// and historical replay without writing synthetic prices to GitHub.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load, price } from "../../clients/ts/src/index.ts";
import { checkData } from "../../scripts/check-data.ts";
import { loadSchemas } from "../../scripts/schemas.ts";
import { ROOT } from "../src/run.ts";
import { consistentSonnetInputChange, NOW, scenario, seedRoot } from "./helpers.ts";

const box = mkdtempSync(join(tmpdir(), "catalog-rehearsal-"));
const root = seedRoot();
const { run, catalog } = await scenario(consistentSonnetInputChange());
try {
  const bin = join(box, "bin");
  mkdirSync(bin);
  copyFileSync(join(import.meta.dirname, "fixtures", "gh.mjs"), join(bin, "gh"));
  chmodSync(join(bin, "gh"), 0o755);
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: box,
    TMPDIR: box,
    REHEARSAL: box,
    GH_TOKEN: "offline",
    GITHUB_REPOSITORY: "fixture/catalog",
    GITHUB_RUN_ID: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.test",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.test",
  };
  const exec = (cmd: string, ...args: string[]) =>
    execFileSync(cmd, args, {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
  const git = (...args: string[]) => exec("git", ...args);
  const cli = (...args: string[]) =>
    exec(process.execPath, join(ROOT, "reconcile/src/cli.ts"), ...args, "--root", root);
  const github = (...args: string[]) =>
    exec(process.execPath, join(ROOT, "reconcile/src/github.ts"), ...args);
  const smoke = (dir: string, version: string) =>
    console.log(exec(process.execPath, join(ROOT, "scripts/check-clients.ts"), dir, version));
  const remote = join(box, "origin.git");
  git("init", "-q", "--bare", "--initial-branch=main", remote);
  git("init", "-q", "--initial-branch=main");
  git("remote", "add", "origin", remote);
  git("add", ".");
  git("commit", "-qm", "Seed the catalog");
  const tag = `data-v${catalog.version}`;
  git("tag", tag);
  git("push", "-q", "--tags", "origin", "main");
  mkdirSync(join(box, tag));
  for (const name of ["catalog.json", "catalog.json.sha256"])
    copyFileSync(join(root, "data", name), join(box, tag, name));
  writeFileSync(join(box, tag, "public"), "previous");
  assert.match(cli("baseline"), /released=true/);
  const part = ["--run", run.runDir, "--partition", "confirmed"];
  cli("plan", "--run", run.runDir, "--now", NOW);
  git("checkout", "-q", "--detach", "origin/main");
  assert.match(cli("build", ...part, "--now", NOW, "--commit"), /changes=true/);
  assert.deepEqual(checkData(root, loadSchemas(root)), []);
  smoke(join(root, "data"), "2026.11.05.1");
  writeFileSync(join(run.runDir, "confirmed", "check.exit"), "0\n");
  assert.match(cli("seal", ...part), /passed=true/);
  git("checkout", "-q", "--detach", "origin/main");
  assert.match(github("propose", ...part), /merged=true/);
  assert.match(cli("baseline"), /released=false/);
  const dir = join(box, "release");
  const stamp = "2026-11-05T10:01:00Z";
  assert.match(cli("release-prepare", "--dir", dir, "--now", stamp), /action=publish/);
  assert.deepEqual(checkData(root, loadSchemas(root)), []);
  cli("release-seal", "--dir", dir);
  git("checkout", "-q", "--detach", "origin/main");
  github("release", "--dir", dir);
  git("fetch", "-q", "--tags", "origin");
  git("checkout", "-q", "--detach", "origin/main");
  assert.match(cli("baseline"), /released=true/);
  const version = "2026.11.05.1";
  const assets = join(box, `data-v${version}`);
  assert.ok(existsSync(join(assets, "public")));
  assert.equal(git("rev-parse", "origin/main"), git("rev-parse", `data-v${version}`));
  smoke(assets, version);
  // Reconcile the original collection against the newly published main,
  // exactly as the review job does. The original proposal still counts.
  cli("plan", "--run", run.runDir, "--now", NOW);
  cli("issues", "--run", run.runDir);
  const health = JSON.parse(readFileSync(join(run.runDir, "health.json"), "utf8"));
  assert.equal(health.version, version);
  assert.equal(health.groups.confirmed, 1);
  const published = await load(readFileSync(join(assets, "catalog.json")));
  const request = (at: string) =>
    price(published, {
      at,
      provider: "anthropic",
      modelId: "claude-sonnet-5",
      tier: "anthropic:standard",
      settlement: "booked",
      usage: {
        completeness: "complete",
        quantities: {
          input: 1000000,
          input_cached: 0,
          cache_write_5m: 0,
          cache_write_1h: 0,
          output: 0,
          web_search: 0,
          code_execution: 0,
        },
      },
    });
  assert.equal(request("2026-11-05T10:00:59.999Z").exact, "2/1");
  assert.equal(request(stamp).exact, "12/5");
  assert.match(cli("release-prepare", "--dir", dir, "--now", stamp), /action=resume/);
  cli("release-seal", "--dir", dir);
  github("release", "--dir", dir);
  assert.equal(git("tag", "--list", "data-v*").split("\n").length, 2);
  console.log(
    "Local confirmed update passed. Both clients agreed, the price changed at publication and the retry reused the tag.",
  );
} finally {
  for (const dir of [run.runDir, root, box]) rmSync(dir, { recursive: true, force: true });
}
