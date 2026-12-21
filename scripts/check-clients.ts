// Load the exact candidate (or both downloaded assets) with both public clients.
// Probe every schedule, including ended and upcoming windows, with local usage.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  CatalogClient,
  type PriceRequest,
  price,
  priceFromBasis,
} from "../clients/ts/src/index.ts";
import type { Catalog } from "../reconcile/src/model.ts";

const directory = resolve(process.argv[2] ?? "data");
const bytes = readFileSync(join(directory, "catalog.json"));
const expectedSidecar = readFileSync(join(directory, "catalog.json.sha256"), "utf8");
const client = new CatalogClient();
const held = await client.load(bytes, { expectedSidecar });
if (process.argv[3]) assert.equal(held.version, process.argv[3]);
await assert.rejects(client.load(Buffer.concat([bytes, Buffer.from("\n")]), { expectedSidecar }), {
  code: "hash-mismatch",
});
assert.equal(client.require(), held);

const catalog = JSON.parse(bytes.toString()) as Catalog;
const cases = [];
let compound = 0;
for (const provider of catalog.providers) {
  for (const model of provider.models) {
    for (const offering of model.offerings) {
      for (const rate of offering.rates) {
        if (rate.disposition !== "priced") continue;
        // The last millisecond before an end and the exact start exercise both
        // sides of a half-open date boundary without consulting today's clock.
        const at =
          rate.validFrom ??
          (rate.validUntil
            ? new Date(Date.parse(rate.validUntil) - 1).toISOString()
            : catalog.publishedAt);
        const quantities: Record<string, number> = Object.fromEntries(
          offering.rates.map((r) => [r.component, 0]),
        );
        const inputs = offering.conditionInputs?.inputTokens ?? [];
        const bound = rate.condition?.inputTokens;
        const counted = inputs.includes(rate.component);
        quantities[rate.component] = counted
          ? Math.max((bound?.gt ?? 0) + 1, Math.min(100000, bound?.lte ?? 100000))
          : 1;
        if (!counted && bound?.gt !== undefined && inputs[0]) quantities[inputs[0]] = bound.gt + 1;
        const request: PriceRequest = {
          provider: provider.id,
          modelId: model.id,
          tier: offering.tier,
          at,
          usage: { completeness: "complete", quantities },
          settlement: "booked",
        };
        if (rate.component === "cache_storage" || rate.component === "file_search_storage") {
          assert.throws(() => price(held, request), { code: "unsupported-unit" });
          cases.push({ request, unsupported: true });
          compound++;
          continue;
        }
        const { basis, basisSha256, exact, booked, estimate, currency, schedule } = price(
          held,
          request,
        );
        const figures = { exact, booked, estimate, currency, schedule };
        assert.deepEqual(priceFromBasis(basis, basisSha256, request.usage), figures);
        cases.push({ request, basisSha256, ...figures });
        if (
          rate.component.startsWith("cache_write_") &&
          model.id.startsWith("gpt-6") &&
          rate.validFrom
        ) {
          console.log(
            `${at} ${model.id} ${rate.component} × ${quantities[rate.component]} = ${exact} ${currency} (booked ${booked})`,
          );
        }
      }
    }
  }
}
assert.ok(cases.length > compound);
execFileSync("php", [join(import.meta.dirname, "check-clients.php"), directory], {
  input: JSON.stringify({ version: held.version, sha256: held.sha256, cases }),
  stdio: ["pipe", "inherit", "inherit"],
});
console.log(
  `TypeScript and PHP verified data-v${held.version} (${held.sha256}). ${cases.length - compound} matching prices and basis replays, ${compound} compound-unit rejections. Both clients kept the last good version on a digest failure.`,
);
