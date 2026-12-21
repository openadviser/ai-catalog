// Retry only transient reads. Never put response bodies or arbitrary headers
// from failures in public issue text or run summaries.
import { setTimeout as sleep } from "node:timers/promises";
import type { FetchedPage } from "@openadviser/ai-catalog-readers-kit";

function header(page: FetchedPage, name: string): string | undefined {
  const value = page.hops.at(-1)?.headers.find(([key]) => key.toLowerCase() === name)?.[1];
  return value && /^\d{1,12}$/.test(value) ? value : undefined;
}

export function failureStatus(page: FetchedPage): string {
  const info = ["retry-after", "x-ratelimit-remaining", "x-ratelimit-reset"].flatMap((name) => {
    const value = header(page, name);
    return value ? [`${name}=${value}`] : [];
  });
  return [`status ${page.status}`, ...info].join(", ");
}

export async function retryRead(
  get: () => Promise<FetchedPage>,
  pause: (ms: number) => Promise<void> = sleep,
): Promise<FetchedPage> {
  for (let attempt = 0; ; attempt++) {
    let delay = 1000 * 2 ** attempt;
    try {
      const result = await get();
      const retryAfter = header(result, "retry-after");
      if (
        attempt === 2 ||
        !(
          [408, 429, 500, 502, 503, 504].includes(result.status) ||
          (result.status === 403 && retryAfter !== undefined)
        )
      )
        return result;
      if (retryAfter) {
        delay = Math.max(delay, Number(retryAfter) * 1000);
        // Defer a long wait to the next run rather than ignoring Retry-After.
        if (delay > 15000) return result;
      }
    } catch (error) {
      if (
        attempt === 2 ||
        !(
          error instanceof Error &&
          "code" in error &&
          ["fetch-failed", "timeout", "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN"].includes(
            String(error.code),
          )
        )
      )
        throw error;
    }
    await pause(delay);
  }
}
