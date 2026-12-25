// Load the exact candidate (or both downloaded assets) with both public clients.
// Probe every schedule, including ended and upcoming windows, with local usage.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  CatalogClient,
  type PriceRequest,
  price,
  priceFromBasis,
} from "../clients/ts/src/index.ts";
import { type Catalog, parseDecimal, type RateEntry } from "../reconcile/src/model.ts";

// UNIT-1 through UNIT-3. Duration usage is always measured in milliseconds.
const factors: Record<string, bigint> = {
  token: 1n,
  character: 1n,
  request: 1n,
  millisecond: 1n,
  second: 1000n,
  minute: 60000n,
  hour: 3600000n,
};

// Both clients could pick the wrong side of a boundary. Derive the expected
// total from the targeted catalog entries, independently of either client.
function checkCharge(
  charges: [RateEntry, number][],
  { exact, estimate, booked, currency }: ReturnType<typeof price>,
  label: string,
) {
  let units = 0n;
  let divisor = 1n;
  for (const [rate, quantity] of charges) {
    assert.equal(rate.currency, currency, label);
    assert.ok(rate.amount && rate.per && rate.unit, label);
    const factor = factors[rate.unit];
    assert.ok(factor, label);
    const { num, scale } = parseDecimal(rate.amount);
    const per = BigInt(rate.per) * factor * 10n ** BigInt(scale);
    units = units * per + BigInt(quantity) * num * divisor;
    divisor *= per;
  }
  const [numerator, denominator = "1"] = exact.split("/");
  assert.ok(numerator);
  assert.equal(BigInt(numerator) * divisor, units * BigInt(denominator), label);
  // All supported currencies have two decimal places. Positive sub-cent
  // estimates may round to zero, but ROUND-3 books at least one minor unit.
  const cents = (200n * units + divisor) / (2n * divisor);
  const decimal = (n: bigint) => `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
  assert.equal(estimate, decimal(cents), label);
  assert.equal(booked, decimal(cents === 0n && units > 0n ? 1n : cents), label);
}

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
let boundaries = 0;
let verified = 0;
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
        // Probe the upper end of a short schedule or the first token of a long one.
        const quantity = counted
          ? (bound?.lte ?? (bound?.gt !== undefined ? bound.gt + 1 : 100000))
          : 1;
        quantities[rate.component] = quantity;
        const charges: [RateEntry, number][] = [[rate, quantity]];
        const label = `${provider.id}/${model.id}/${offering.tier} ${rate.component} × ${quantity} at ${at}`;
        // A long-context output or tool call also needs billable input to
        // cross the threshold. Include that charge before rounding the total.
        if (!counted && bound?.gt !== undefined) {
          const input = inputs[0];
          assert.ok(input, label);
          const tokens = bound.gt + 1;
          const supporting = offering.rates.filter(
            (r) =>
              r.component === input &&
              (!r.validFrom || Date.parse(r.validFrom) <= Date.parse(at)) &&
              (!r.validUntil || Date.parse(at) < Date.parse(r.validUntil)) &&
              tokens > (r.condition?.inputTokens.gt ?? -1) &&
              tokens <= (r.condition?.inputTokens.lte ?? Infinity),
          );
          assert.equal(supporting.length, 1, label);
          const [extra] = supporting;
          assert.ok(extra?.disposition === "priced", label);
          quantities[input] = tokens;
          charges.push([extra, tokens]);
        }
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
          cases.push({ request, error: "unsupported-unit" });
          compound++;
          continue;
        }
        const newlyPriced =
          rate.validFrom &&
          offering.rates.find(
            (old) =>
              old.component === rate.component &&
              old.disposition !== "priced" &&
              old.validUntil === rate.validFrom &&
              isDeepStrictEqual(old.condition, rate.condition),
          );
        if (newlyPriced && rate.validFrom) {
          const prior = { ...request, at: new Date(Date.parse(rate.validFrom) - 1).toISOString() };
          const error =
            newlyPriced.disposition === "inapplicable"
              ? "inapplicable-component-used"
              : "unsupported-component";
          assert.throws(() => price(held, prior), { code: error });
          cases.push({ request: prior, error });
          boundaries++;
        }
        const result = price(held, request);
        checkCharge(charges, result, label);
        verified++;
        const { basis, basisSha256, exact, booked, estimate, currency, schedule } = result;
        const figures = { exact, booked, estimate, currency, schedule };
        assert.deepEqual(priceFromBasis(basis, basisSha256, request.usage), figures);
        cases.push({ request, basisSha256, ...figures });
        if (newlyPriced) {
          console.log(`${label} = ${exact} ${currency} (booked ${booked})`);
        }
      }
    }
  }
}
assert.ok(verified > 0);
execFileSync("php", [join(import.meta.dirname, "check-clients.php"), directory], {
  input: JSON.stringify({ version: held.version, sha256: held.sha256, cases }),
  stdio: ["pipe", "inherit", "inherit"],
});
console.log(
  `TypeScript and PHP verified data-v${held.version} (${held.sha256}). ${verified} matching prices and basis replays with independent charge checks, ${boundaries} prior unpriced windows and ${compound} compound-unit rejections. Both clients kept the last good version on a digest failure.`,
);
