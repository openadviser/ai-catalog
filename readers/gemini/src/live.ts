// The Live API tables have no tier tabs (except Translate). The cost per
// minute next to an audio token price is an illustration, not a second bill.
import {
  type Anchor,
  type Evidence,
  eqDecimal,
  type FactValue,
  type Location,
  mulDecimal,
  NeedsReview,
  sha256Hex,
} from "@openadviser/ai-catalog-readers-kit";
import type { GTable } from "./gemini.ts";

export const LIVE_MODELS = new Set([
  "gemini-live-1",
  "gemini-live-duplex-1",
  "gemini-4-live",
  "gemini-4-live-translate",
]);

interface LiveRate {
  component: string;
  fact: FactValue;
  location: Location;
}

const normalize = (s: string) => s.trim().replace(/\s+/g, " ");
const searchNote =
  "* A customer-submitted request to Gemini may result in one or more queries to Google Search. You will be charged for each individual search query performed.";
const translateNote =
  "* Billing is based on total input and output audio token consumption, calculated at a rate of 25 tokens per second of audio, equating to an effective price of approximately $0.0368 per minute.";
// Pin the entire billing policy below the Duplex table, including the WebRTC
// minimum, rounding, audio/video exclusivity and standby terms. An edit there
// needs review even when the dollar cells haven't changed.
const DUPLEX_TERMS = "5bd954875f96c4c310a335309576ca36375fc6572a1482915c343d7b09a370f5";

export function liveRates(
  ev: Evidence,
  id: string,
  table: GTable,
  heading: Anchor,
  before: string,
  after: string,
): LiveRate[] {
  const duplex = id === "gemini-live-duplex-1";
  const translate = id === "gemini-4-live-translate";
  const v1 = id === "gemini-live-1";
  function reject(where: string): never {
    throw new NeedsReview("structure", `${id} has an unrecognized Live ${where}`);
  }
  const header = table.header.map((h) => h.text);
  if (
    table.stray.length ||
    header.length !== 3 ||
    header[0] !== "Feature" ||
    header[1] !== "Free Tier" ||
    header[2] !== (duplex ? "Paid Tier, in USD" : "Paid Tier, per 1M tokens in USD")
  )
    reject("header or table");
  const paidHeader = table.header[2] ?? reject("header");
  if (
    !before.includes(`*[\`${id}\`](/docs/models/${id})*`) ||
    /\$|\b(?:Batch|Priority|Flex|Contributor)\b/.test(before) ||
    (translate ? !/\nStandard\s*$/.test(before) : /\nStandard\s*$/.test(before))
  )
    reject("model or tier");
  const note = normalize(after);
  if (
    duplex
      ? sha256Hex(Buffer.from(note)) !== DUPLEX_TERMS
      : note !== (translate ? translateNote : searchNote)
  )
    reject("billing note");
  const result: LiveRate[] = [];
  let cursor = 0;
  function row(label: string, free = "Free of charge") {
    const cells = table.rows[cursor++];
    const [key, available, paid] = cells ?? [];
    if (cells?.length !== 3 || !key || !paid || key.text !== label || available?.text !== free)
      reject(`row ${label}`);
    return {
      text: normalize(paid.text),
      location: ev.cite(`${heading.excerpt} › Paid Tier › ${label}`, paid.textStart, paid.text, [
        heading,
        { offset: paidHeader.textStart, excerpt: paidHeader.text },
        { offset: key.textStart, excerpt: key.text },
      ]),
    };
  }
  function prices(label: string, pattern: RegExp, components: string[], free?: string) {
    const cell = row(label, free);
    const amounts = pattern.exec(cell.text)?.slice(1);
    if (!amounts || amounts.length !== components.length) reject(`price for ${label}`);
    for (const [i, component] of components.entries()) {
      const amount = amounts[i];
      if (!amount || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(amount) || eqDecimal(amount, "0"))
        reject(`amount for ${component}`);
      const duration = component.startsWith("session_");
      result.push({
        component,
        location: cell.location,
        fact: {
          disposition: "priced",
          unit: duration ? "minute" : "token",
          per: duration ? 1 : 1_000_000,
          amount,
          currency: "USD",
        },
      });
    }
    return amounts;
  }
  if (translate) {
    prices("Input price", /^\$([\d.]+) or \$0\.0053\/min\* \(audio\)$/, ["input_audio"]);
    prices("Output price", /^\$([\d.]+) or \$0\.0315\/min\* \(audio\)$/, ["output_audio"]);
  } else if (duplex) {
    const [audio] = prices("Session time: audio", /^\$([\d.]+) per minute, billed per second\*$/, [
      "session_audio",
    ]);
    const [combined] = prices(
      "Session time: audio + video (1 FPS)",
      /^\$([\d.]+) per minute, billed per second \(\$0\.09 audio \+ \$0\.015 video\)\*$/,
      ["session_audio_video"],
    );
    const [standby] = prices(
      "Session time: standby",
      /^\$([\d.]+) per minute \(see \[Standby billing\]\(\/docs\/models\/gemini-live-duplex-1#standby-billing\)\)$/,
      ["session_standby"],
      "Not available",
    );
    // The breakdown, ten-minute example and standby paragraph independently constrain these prices.
    if (
      !eqDecimal(audio ?? "0", "0.09") ||
      !eqDecimal(combined ?? "0", "0.105") ||
      !eqDecimal(standby ?? "0", "0.02")
    )
      reject("session breakdown");
    prices("Thinking input (text)", /^\$([\d.]+) per 1M tokens$/, ["input"]);
    prices(
      "Thinking output (including thoughts and function calls)",
      /^\$([\d.]+) per 1M tokens$/,
      ["output"],
    );
    prices(
      "Context caching (thinking input)",
      /^\$([\d.]+) per 1M tokens \(implicit caching only, 95% discount\)$/,
      ["input_cached"],
    );
  } else {
    prices(
      "Input price",
      v1
        ? /^\$([\d.]+) \(text\) \$([\d.]+) or \$0\.005\/min \(audio\) \$([\d.]+) or ~\$0\.015\/min \(image\/video at 1 FPS\)$/
        : /^\$([\d.]+) \(text\) \$([\d.]+) or \$0\.005\/min \(audio\) \$([\d.]+) or \$0\.002\/min \(image\/video\)$/,
      ["input", "input_audio", "input_visual"],
    );
    prices(
      "Output price (including thinking tokens)",
      /^\$([\d.]+) \(text\) \$([\d.]+) or \$0\.018\/min \(audio\)$/,
      ["output", "output_audio"],
    );
    if (v1)
      prices(
        "Context caching price",
        /^\$([\d.]+) \(text\) \$([\d.]+) \(audio\) \$([\d.]+) \(image\/video\) Implicit caching only \(95% discount; explicit caching is not supported\)\.$/,
        ["input_cached", "input_audio_cached", "input_visual_cached"],
      );
  }
  for (const { component, fact } of result) {
    if (!component.endsWith("_cached")) continue;
    const base = result.find((r) => r.component === component.slice(0, -7))?.fact;
    if (
      base?.disposition !== "priced" ||
      fact.disposition !== "priced" ||
      !eqDecimal(mulDecimal(base.amount, "0.05"), fact.amount)
    )
      reject("cache discount");
  }
  if (!translate) {
    const search = row(`Grounding with Google Search${duplex ? "" : "*"}`, "Supported");
    if (
      search.text !==
      "5,000 free search requests per month (shared across all Gemini 3 and newer models), then $14 per 1,000 requests (subject to a [daily cap](/docs/pricing#pricing-for-tools) of 1,500 requests per day)."
    )
      reject("search allowance");
    result.push({
      component: "grounding_search",
      location: search.location,
      fact: {
        disposition: "unsupported",
        reason:
          "5,000 free search requests per month shared across Gemini 3 and newer models, then $14 per 1,000 requests, with a daily cap; free allowances are not modelled.",
      },
    });
  }
  if (
    row("Used to improve our products", "[Yes](/docs/terms)").text !== "[No](/docs/terms)" ||
    cursor !== table.rows.length
  )
    reject("table ending");
  return result;
}
