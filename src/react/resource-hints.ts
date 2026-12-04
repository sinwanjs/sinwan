/**
 * React-compatible resource-hint APIs — `[CLIENT]` and `[SERVER]`.
 *
 *   preconnect, prefetchDNS, preload, preloadModule, preinit, preinitModule
 *
 * Each call adds one `<link>` (or `<script>`) to the document's `<head>`;
 * an identical call is ignored.
 *
 * - In the browser: the tag is appended to `document.head`, unless the
 *   server already wrote the same tag there (marked `data-sinwan-hint`).
 * - On the server, during a render that collects head elements
 *   (`renderShell`, or `hoistHead` with `out.head`): the tag is written into
 *   the `<head>`, before the other head elements. Elsewhere on the server
 *   (no such render), the call does nothing.
 *
 * @example
 * ```ts
 * import { preload, preconnect } from "sinwan/react";
 *
 * preconnect("https://cdn.example.com");
 * preload("/fonts/inter.woff2", { as: "font", crossOrigin: "anonymous" });
 * ```
 */

import { isServer } from "./_internal/is-server.ts";
import { escapeHtml } from "../common/escaper.ts";
import { getSSRContext } from "../event/ssr-context.ts";

const seen = new Set<string>();

/** Attributes in order; `undefined` is left out, `true` is an empty value. */
type HintAttributes = ReadonlyArray<readonly [string, string | true | undefined]>;

/** Marks the hints the server wrote, so the browser does not add them again. */
const SERVER_HINT_ATTR = "data-sinwan-hint";

function hintHtml(tag: "link" | "script", attrs: HintAttributes): string {
  let html = `<${tag}`;
  for (const [name, value] of attrs) {
    if (value === undefined) continue;
    html += value === true ? ` ${name}=""` : ` ${name}="${escapeHtml(value)}"`;
  }
  html += ` ${SERVER_HINT_ATTR}=""`;
  return tag === "script" ? `${html}></script>` : `${html}>`;
}

/** Whether the server already wrote this exact tag into `document.head`. */
function writtenByServer(tag: "link" | "script", attrs: HintAttributes): boolean {
  for (const element of document.head.querySelectorAll(`${tag}[${SERVER_HINT_ATTR}]`)) {
    const same = attrs.every(([name, value]) => {
      const expected = value === undefined ? null : value === true ? "" : value;
      return element.getAttribute(name) === expected;
    });
    if (same) return true;
  }
  return false;
}

/** Add the tag once per `key`: into the server render's head, or `document.head`. */
function addHint(key: string, tag: "link" | "script", attrs: HintAttributes): void {
  if (isServer()) {
    const hints = getSSRContext()?.hints;
    if (hints && !hints.has(key)) hints.set(key, hintHtml(tag, attrs));
    return;
  }
  if (seen.has(key)) return;
  seen.add(key);
  if (writtenByServer(tag, attrs)) return;
  const element = document.createElement(tag);
  for (const [name, value] of attrs) {
    if (value === undefined) continue;
    const text = value === true ? "" : value;
    element.setAttribute(name, text);
    // Also through the properties: browsers hide `nonce` from attributes,
    // and some DOMs do not reflect these attributes to properties.
    if (name === "nonce") element.nonce = text;
    else if (name === "integrity") element.integrity = text;
  }
  document.head.appendChild(element);
}

function appendLink(
  rel: string,
  href: string,
  attrs: Record<string, string | undefined>,
): void {
  const key = rel + "|" + href + "|" + JSON.stringify(attrs);
  addHint(key, "link", [["rel", rel], ["href", href], ...Object.entries(attrs)]);
}

/**
 * Hints the browser to open an early connection to the given origin.
 * Appends a `<link rel="preconnect">` tag to `document.head`.
 *
 * @param href — URL of the origin to preconnect to.
 * @param options — `crossOrigin` for CORS requests.
 */
export function preconnect(
  href: string,
  options?: { crossOrigin?: string },
): void {
  appendLink("preconnect", href, { crossorigin: options?.crossOrigin });
}

/**
 * Hints the browser to perform an early DNS lookup for the given origin.
 * Appends a `<link rel="dns-prefetch">` tag to `document.head`.
 *
 * @param href — URL whose DNS should be resolved early.
 */
export function prefetchDNS(href: string): void {
  appendLink("dns-prefetch", href, {});
}

/**
 * Options for `preload` — mirrors React's `PreloadOptions`.
 */
export interface PreloadOptions {
  as:
    | "audio"
    | "document"
    | "embed"
    | "fetch"
    | "font"
    | "image"
    | "object"
    | "script"
    | "style"
    | "track"
    | "video"
    | "worker";
  crossOrigin?: string;
  referrerPolicy?: string;
  integrity?: string;
  type?: string;
  nonce?: string;
  fetchPriority?: "high" | "low" | "auto";
  imageSrcSet?: string;
  imageSizes?: string;
}

/**
 * Hints the browser to preload a resource (font, image, script, etc.).
 * Appends a `<link rel="preload">` tag to `document.head`.
 * Image preloads include `imageSrcSet` and `imageSizes` in dedup logic.
 *
 * @param href — URL of the resource to preload.
 * @param options — `as` type and optional attributes (`crossOrigin`, `integrity`, etc.).
 */
export function preload(href: string, options: PreloadOptions): void {
  const attrs = {
    as: options.as,
    crossorigin: options.crossOrigin,
    referrerpolicy: options.referrerPolicy,
    integrity: options.integrity,
    type: options.type,
    nonce: options.nonce,
    fetchpriority: options.fetchPriority,
    imagesrcset: options.imageSrcSet,
    imagesizes: options.imageSizes,
  };
  // React: for images, dedup considers href + imageSrcSet + imageSizes
  const key =
    options.as === "image"
      ? "preload|" +
        href +
        "|" +
        options.imageSrcSet +
        "|" +
        options.imageSizes +
        "|" +
        JSON.stringify(attrs)
      : "preload|" + href + "|" + JSON.stringify(attrs);
  addHint(key, "link", [["rel", "preload"], ["href", href], ...Object.entries(attrs)]);
}

/**
 * Options for `preloadModule`.
 */
export interface PreloadModuleOptions {
  as?: "script";
  crossOrigin?: string;
  integrity?: string;
  nonce?: string;
}

/**
 * Hints the browser to preload an ES module.
 * Appends a `<link rel="modulepreload">` tag to `document.head`.
 *
 * @param href — URL of the module to preload.
 * @param options — Optional `crossOrigin`, `integrity`, and `nonce`.
 */
export function preloadModule(
  href: string,
  options?: PreloadModuleOptions,
): void {
  appendLink("modulepreload", href, {
    crossorigin: options?.crossOrigin,
    integrity: options?.integrity,
    nonce: options?.nonce,
  });
}

/**
 * Options for `preinit` — mirrors React's `PreinitOptions`.
 */
export interface PreinitOptions {
  as: "style" | "script";
  precedence?: string;
  crossOrigin?: string;
  integrity?: string;
  nonce?: string;
  fetchPriority?: "high" | "low" | "auto";
}

/**
 * Eagerly fetches and executes a stylesheet or script.
 * Styles append a `<link rel="stylesheet">`; scripts append an async `<script>`.
 *
 * @param href — URL of the resource.
 * @param options — `as: "style" | "script"` plus optional attributes.
 */
export function preinit(href: string, options: PreinitOptions): void {
  const key = "preinit|" + href + "|" + JSON.stringify(options);
  if (options.as === "style") {
    addHint(key, "link", [
      ["rel", "stylesheet"],
      ["href", href],
      ["crossorigin", options.crossOrigin],
      ["integrity", options.integrity],
      ["data-precedence", options.precedence],
    ]);
  } else {
    addHint(key, "script", [
      ["src", href],
      ["async", true],
      ["crossorigin", options.crossOrigin],
      ["integrity", options.integrity],
      ["nonce", options.nonce],
      ["fetchpriority", options.fetchPriority],
    ]);
  }
}

/**
 * Options for `preinitModule`.
 */
export interface PreinitModuleOptions {
  crossOrigin?: string;
  integrity?: string;
  nonce?: string;
}

/**
 * Eagerly fetches and executes an ES module.
 * Appends a `<script type="module">` tag to `document.head`.
 *
 * @param href — URL of the module to execute.
 * @param options — Optional `crossOrigin`, `integrity`, and `nonce`.
 */
export function preinitModule(
  href: string,
  options?: PreinitModuleOptions,
): void {
  const key = "preinitModule|" + href + "|" + JSON.stringify(options ?? {});
  addHint(key, "script", [
    ["type", "module"],
    ["src", href],
    ["crossorigin", options?.crossOrigin],
    ["integrity", options?.integrity],
    ["nonce", options?.nonce],
  ]);
}

/** Internal — clears the dedup cache (test-only). */
export function _resetResourceHints(): void {
  seen.clear();
}
