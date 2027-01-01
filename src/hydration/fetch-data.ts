/// <reference lib="dom" />

/**
 * SinwanJS Hydration — the answers of `useFetch` the server sent.
 *
 * Those of the page stand in its data script, under `fetchData`. A late part
 * brings its own: under `lateData` in the same script when it was ready in
 * time, else in the store of `late.ts`. Each answer is used once, so a later
 * request goes to the network.
 */

import type { FetchCacheEntry } from "../event/ssr-context.ts";
import { lateStore } from "./late.ts";

type Answers = Record<string, FetchCacheEntry>;

/**
 * Read SSR data serialized in the `<script id="__SINWAN_DATA__" type="application/json">` tag.
 * Returns an empty object if the tag is missing or invalid.
 */
export function getSinwanData(): any {
  if (typeof document === "undefined") return {};
  const script = document.getElementById("__SINWAN_DATA__");
  if (!script) return {};
  try {
    return JSON.parse(script.textContent || "{}");
  } catch {
    return {};
  }
}

/** Take the answer for `key` that was sent for the late part `part` (`""`: the page), if there is one. */
export function takeServerAnswer(key: string, part: string): FetchCacheEntry | undefined {
  if (typeof window === "undefined") return undefined;
  const arrived = part ? take(lateStore()?.data[part], key) : undefined;
  if (arrived) return arrived;
  const sent: { fetchData?: Answers; lateData?: Record<string, Answers> } = getSinwanData() ?? {};
  const answer = (part ? take(sent.lateData?.[part], key) : undefined) ?? take(sent.fetchData, key);
  if (answer) {
    const script = document.getElementById("__SINWAN_DATA__");
    if (script) script.textContent = JSON.stringify(sent);
  }
  return answer;
}

function take(answers: Answers | undefined, key: string): FetchCacheEntry | undefined {
  if (!answers || !Object.hasOwn(answers, key)) return undefined;
  const answer = answers[key];
  delete answers[key];
  return answer;
}
