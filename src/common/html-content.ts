/**
 * Props that set an element's content as HTML: `innerHTML` (a string) and
 * `dangerouslySetInnerHTML` (`{ __html }`). Both replace the element's
 * children and insert the HTML without escaping: only pass trusted HTML.
 * Shared by the client renderer, the hydration walker and the server
 * renderers so every path treats them the same.
 */

import { resolve } from "../reactivity/normalization.ts";

/** Prop names whose value is the element's HTML content. */
export const HTML_CONTENT_PROPS: ReadonlySet<string> = new Set([
  "innerHTML",
  "dangerouslySetInnerHTML",
]);

/** The HTML a content prop sets, or `null` when `key` is not a content prop. */
export function htmlContentOf(key: string, value: unknown): string | null {
  if (key === "innerHTML") {
    return value == null || value === false ? "" : String(value);
  }
  if (key === "dangerouslySetInnerHTML") {
    const html =
      value !== null && typeof value === "object"
        ? (value as { __html?: unknown }).__html
        : undefined;
    return typeof html === "string" ? html : "";
  }
  return null;
}

/** The HTML content set by `props` (resolved), or `null` when it has no content prop. */
export function propsHtmlContent(props: Record<string, unknown>): string | null {
  for (const key of HTML_CONTENT_PROPS) {
    const value = props[key];
    if (value != null) return htmlContentOf(key, resolve(value));
  }
  return null;
}
