/**
 * SinwanJS Server — HTML Shell helpers
 *
 * `renderShell` / `streamShell` produce a complete HTML document around a
 * hydratable component render. They auto-inject:
 *
 *   • `<!doctype html>` + `<html>` / `<head>` / `<body>` scaffolding
 *   • A configurable mount container (default `<div id="app">`)
 *   • A `<script type="application/json" data-sinwan-props>` block carrying
 *     the props JSON so the client can call `hydrate()` with the same shape
 *   • The `useFetch` results as `<script id="__SINWAN_DATA__">`, so the
 *     client's `useFetch` does not fetch again
 *   • Optional client `<script>` tags (module by default)
 *   • An inline boot snippet that calls `hydrate()` against the mount
 *     container
 */

import type { SinwanComponent, SinwanNode } from "../types.ts";
import { escapeHtml } from "../common/escaper.ts";
import type { FetchCacheEntry } from "../event/ssr-context.ts";
import { renderServerAttribute } from "./attribute-utils.ts";
import { renderToHydratableString } from "./hydration-markers.ts";
import { renderStream, streamHydratableComponentInto } from "./stream.ts";

export interface ShellScript {
  /** Script source URL. */
  src: string;
  /** Defaults to `true` — emit `type="module"`. */
  module?: boolean;
  /** Defer attribute (ignored when `module` is true). */
  defer?: boolean;
  /** Async attribute. */
  async?: boolean;
  /** crossOrigin attribute. */
  crossOrigin?: "anonymous" | "use-credentials";
  /** Subresource integrity hash. */
  integrity?: string;
  /** Where to place the script — defaults to `"body-end"`. */
  placement?: "head" | "body-end";
}

export interface ShellStylesheet {
  /** Stylesheet href. */
  href: string;
  crossOrigin?: "anonymous" | "use-credentials";
  integrity?: string;
}

export interface ShellOptions<P extends Record<string, unknown> = {}> {
  /** Component to hydrate on the client. */
  component: SinwanComponent<P>;
  /** Props passed to the component on the server (and embedded for client hydration). */
  props?: P;
  /** Document language attribute. Defaults to `"en"`. */
  lang?: string;
  /** Document title (rendered as `<title>`). */
  title?: string;
  /** Additional `<head>` HTML — trusted, inserted verbatim. */
  head?: string;
  /** Stylesheets to add to `<head>`. */
  stylesheets?: ShellStylesheet[];
  /** Charset meta. Defaults to `"utf-8"`. */
  charset?: string;
  /** Viewport meta content. Defaults to `"width=device-width, initial-scale=1"`. Pass `null` to omit. */
  viewport?: string | null;
  /** Container element id. Defaults to `"app"`. */
  containerId?: string;
  /** Container HTML tag. Defaults to `"div"`. */
  containerTag?: string;
  /** Extra attributes on the `<html>` element. */
  htmlAttrs?: Record<string, unknown>;
  /** Extra attributes on the `<body>` element. */
  bodyAttrs?: Record<string, unknown>;
  /** Client script(s) to load. */
  scripts?: (string | ShellScript)[];
  /**
   * Inline boot snippet behaviour:
   *   • `true` (default) — boot from the first module script in `scripts`:
   *     import it and, when it exports both `default` (the component) and
   *     `hydrate`, call `hydrate(component, container, props)`. Nothing is
   *     emitted when `scripts` has no module script.
   *   • `false` — no inline boot snippet emitted.
   *   • `string` — emit the provided JS verbatim (must call `hydrate` itself).
   *   • Object — explicit configuration. `module` is the URL to dynamic-import,
   *     `componentExport` defaults to `"default"`, `hydrateExport` defaults to
   *     `"hydrate"` and is imported from the same module unless `hydrateModule`
   *     is given.
   * A module that calls `hydrate` itself is not hydrated twice: `hydrate`
   * returns the existing app for a container that is already hydrated.
   */
  bootScript?:
    | boolean
    | string
    | {
        module: string;
        componentExport?: string;
        hydrateModule?: string;
        hydrateExport?: string;
      };
  /** When true (default), embed the props JSON for the client. */
  embedProps?: boolean;
  /**
   * When true (default), embed the `useFetch` results as
   * `<script id="__SINWAN_DATA__" type="application/json">{"fetchData":…}</script>`
   * (only when something was fetched), so the client's `useFetch` does not
   * fetch again.
   */
  embedData?: boolean;
  /** Origin for relative `useFetch` URLs on the server (`"http://localhost:3000"`). */
  baseUrl?: string;
  /** Prefix for `useId` values (pass the same to `hydrate`). */
  identifierPrefix?: string;
  /**
   * Receives the `useFetch` results (`"METHOD:url"` → `FetchCacheEntry`) when
   * the render ends, and (`renderShell`) `head`: the head elements the
   * component rendered, written into `<head>`.
   */
  out?: { fetchData?: Record<string, unknown>; head?: string };
  /** Custom JSON serialiser for props. Defaults to `JSON.stringify`. */
  serializeProps?: (props: P) => string;
}

const PROPS_ATTR = "data-sinwan-props";
const ROOT_ATTR = "data-sinwan-root";

// ─── Public API ────────────────────────────────────────────

/**
 * Render a complete HTML document with hydration markers, the props and
 * `useFetch` data for the client, and the client boot script. Returns the
 * full HTML string ready to send.
 */
export async function renderShell<P extends Record<string, unknown> = {}>(
  options: ShellOptions<P>,
): Promise<string> {
  const cfg = normaliseOptions(options);
  const out: { fetchData?: Record<string, FetchCacheEntry>; head?: string } = {};
  // The component's <title>, <meta>, stylesheets… go into <head>.
  const body = await renderToHydratableString(cfg.component, cfg.props, {
    baseUrl: cfg.baseUrl,
    identifierPrefix: cfg.identifierPrefix,
    out,
    hoistHead: true,
  });
  if (options.out) {
    options.out.fetchData = out.fetchData;
    options.out.head = out.head;
  }
  const { head, openBody } = renderShellChrome(cfg, out.head ?? "");
  return `<!doctype html>${head}${openBody}${body}${renderShellTail(cfg, out.fetchData)}`;
}

/**
 * Stream a complete HTML document with hydration markers. Emits the document
 * head immediately, streams the hydratable component body, then closes the
 * shell with the data, props and boot scripts.
 */
export function streamShell<P extends Record<string, unknown> = {}>(
  options: ShellOptions<P>,
): ReadableStream<Uint8Array> {
  const cfg = normaliseOptions(options);
  const out: { fetchData?: Record<string, FetchCacheEntry> } = {};
  return renderStream(
    { baseUrl: cfg.baseUrl, identifierPrefix: cfg.identifierPrefix, out },
    async (render, write) => {
      const { head, openBody } = renderShellChrome(cfg);
      write(`<!doctype html>${head}${openBody}`);
      await streamHydratableComponentInto(
        cfg.component as SinwanComponent<any>,
        cfg.props as Record<string, unknown>,
        render,
        write,
      );
      // The fetch cache is complete once the body is written.
      const fetchData = render.ssr.fetchCache.size
        ? Object.fromEntries(render.ssr.fetchCache)
        : undefined;
      if (options.out) options.out.fetchData = fetchData;
      write(renderShellTail(cfg, fetchData));
    },
  );
}

// ─── Internal helpers ──────────────────────────────────────

interface NormalisedShellOptions<P extends Record<string, unknown>> {
  component: SinwanComponent<P>;
  props: P;
  lang: string;
  title: string | undefined;
  head: string;
  stylesheets: ShellStylesheet[];
  charset: string;
  viewport: string | null;
  containerId: string;
  containerTag: string;
  htmlAttrs: Record<string, unknown>;
  bodyAttrs: Record<string, unknown>;
  scripts: ShellScript[];
  bootScript: ShellOptions<P>["bootScript"];
  embedProps: boolean;
  embedData: boolean;
  baseUrl: string | undefined;
  identifierPrefix: string | undefined;
  serializeProps: (props: P) => string;
}

function normaliseOptions<P extends Record<string, unknown>>(
  options: ShellOptions<P>,
): NormalisedShellOptions<P> {
  if (!options || typeof options.component !== "function") {
    throw new TypeError(
      "renderShell/streamShell: `component` must be a function component",
    );
  }

  const rawScripts = options.scripts ?? [];
  const len = rawScripts.length;
  const scripts = new Array(len);
  for (let i = 0; i < len; i++) {
    scripts[i] = normaliseScript(rawScripts[i]);
  }

  return {
    component: options.component,
    props: (options.props ?? ({} as P)) as P,
    lang: options.lang ?? "en",
    title: options.title,
    head: options.head ?? "",
    stylesheets: options.stylesheets ?? [],
    charset: options.charset ?? "utf-8",
    viewport:
      options.viewport === null
        ? null
        : (options.viewport ?? "width=device-width, initial-scale=1"),
    containerId: options.containerId ?? "app",
    containerTag: options.containerTag ?? "div",
    htmlAttrs: options.htmlAttrs ?? {},
    bodyAttrs: options.bodyAttrs ?? {},
    scripts,
    bootScript: options.bootScript ?? true,
    embedProps: options.embedProps !== false,
    embedData: options.embedData !== false,
    baseUrl: options.baseUrl,
    identifierPrefix: options.identifierPrefix,
    serializeProps: options.serializeProps ?? defaultSerializeProps,
  };
}

function normaliseScript(entry: string | ShellScript): ShellScript {
  return typeof entry === "string" ? { src: entry } : entry;
}

function defaultSerializeProps<P>(props: P): string {
  return JSON.stringify(props ?? {});
}

function renderShellChrome<P extends Record<string, unknown>>(
  cfg: NormalisedShellOptions<P>,
  componentHead = "",
): { head: string; openBody: string } {
  const htmlAttrs = serialiseAttrs({ lang: cfg.lang, ...cfg.htmlAttrs });
  const bodyAttrs = serialiseAttrs(cfg.bodyAttrs);

  const headParts: string[] = [];
  if (cfg.charset) {
    headParts.push(`<meta charset="${escapeHtml(cfg.charset)}">`);
  }
  if (cfg.viewport) {
    headParts.push(
      `<meta name="viewport" content="${escapeHtml(cfg.viewport)}">`,
    );
  }
  if (cfg.title) {
    headParts.push(`<title>${escapeHtml(cfg.title)}</title>`);
  }
  for (const sheet of cfg.stylesheets) {
    headParts.push(renderStylesheet(sheet));
  }
  // Head elements the component rendered (renderShell only).
  if (componentHead) headParts.push(componentHead);
  if (cfg.head) {
    headParts.push(cfg.head);
  }
  for (const script of cfg.scripts.filter((s) => s.placement === "head")) {
    headParts.push(renderScript(script));
  }

  const containerOpen = `<${cfg.containerTag} id="${escapeHtml(
    cfg.containerId,
  )}" ${ROOT_ATTR}="">`;

  return {
    head: `<html${htmlAttrs}><head>${headParts.join("")}</head>`,
    openBody: `<body${bodyAttrs}>${containerOpen}`,
  };
}

/** Everything after the component: container close, data, props, scripts, boot. */
function renderShellTail<P extends Record<string, unknown>>(
  cfg: NormalisedShellOptions<P>,
  fetchData: Record<string, FetchCacheEntry> | undefined,
): string {
  const tailParts: string[] = [`</${cfg.containerTag}>`];

  if (cfg.embedData && fetchData) {
    tailParts.push(
      `<script id="__SINWAN_DATA__" type="application/json">${escapeJsonForScript(
        JSON.stringify({ fetchData }),
      )}</script>`,
    );
  }

  if (cfg.embedProps) {
    let json: string;
    try {
      json = cfg.serializeProps(cfg.props);
    } catch (err) {
      throw new Error(
        "renderShell: failed to serialise props — provide `serializeProps` or omit non-JSON values: " +
          (err as Error).message,
      );
    }
    tailParts.push(
      `<script type="application/json" ${PROPS_ATTR}>${escapeJsonForScript(
        json,
      )}</script>`,
    );
  }

  for (const script of cfg.scripts.filter((s) => s.placement !== "head")) {
    tailParts.push(renderScript(script));
  }

  const boot = renderBootScript(cfg);
  if (boot) tailParts.push(boot);

  return `${tailParts.join("")}</body></html>`;
}

function renderStylesheet(sheet: ShellStylesheet): string {
  let attrs = ` rel="stylesheet" href="${escapeHtml(sheet.href)}"`;
  if (sheet.crossOrigin) {
    attrs += ` crossorigin="${escapeHtml(sheet.crossOrigin)}"`;
  }
  if (sheet.integrity) {
    attrs += ` integrity="${escapeHtml(sheet.integrity)}"`;
  }
  return `<link${attrs}>`;
}

function renderScript(script: ShellScript): string {
  const isModule = script.module !== false;
  let attrs = ` src="${escapeHtml(script.src)}"`;
  if (isModule) {
    attrs += ` type="module"`;
  } else if (script.defer) {
    attrs += ` defer`;
  }
  if (script.async) attrs += ` async`;
  if (script.crossOrigin) {
    attrs += ` crossorigin="${escapeHtml(script.crossOrigin)}"`;
  }
  if (script.integrity) {
    attrs += ` integrity="${escapeHtml(script.integrity)}"`;
  }
  return `<script${attrs}></script>`;
}

function renderBootScript<P extends Record<string, unknown>>(
  cfg: NormalisedShellOptions<P>,
): string {
  const boot = cfg.bootScript;
  if (boot === false || boot == null) return "";

  if (typeof boot === "string") {
    return `<script type="module">${boot}</script>`;
  }

  // `true`: boot from the first module script, if any.
  const config = boot === true ? firstModuleScript(cfg.scripts) : boot;
  if (!config) return "";

  const componentExport = config.componentExport ?? "default";
  const hydrateExport = config.hydrateExport ?? "hydrate";
  const hydrateModule = config.hydrateModule ?? config.module;

  const containerSel = `#${cssEscape(cfg.containerId)}`;
  const sameModule = hydrateModule === config.module;

  const importLine = sameModule
    ? `const m=await import(${jsString(config.module)});` +
      `const C=m[${jsString(componentExport)}];` +
      `const H=m[${jsString(hydrateExport)}];`
    : `const [m,h]=await Promise.all([` +
      `import(${jsString(config.module)}),` +
      `import(${jsString(hydrateModule)})]);` +
      `const C=m[${jsString(componentExport)}];` +
      `const H=h[${jsString(hydrateExport)}];`;

  const propsRead = cfg.embedProps
    ? `const p=JSON.parse(document.querySelector(${jsString(
        `script[${PROPS_ATTR}]`,
      )}).textContent||"{}");`
    : `const p={};`;

  return (
    `<script type="module">` +
    `(async()=>{` +
    importLine +
    propsRead +
    `const el=document.querySelector(${jsString(containerSel)});` +
    `if(el&&C&&typeof H==="function")H(C,el,p);` +
    `})();` +
    `</script>`
  );
}

/** The boot configuration for `bootScript: true`: the first module script. */
function firstModuleScript(scripts: ShellScript[]): { module: string; componentExport?: string; hydrateModule?: string; hydrateExport?: string } | null {
  const script = scripts.find((entry) => entry.module !== false);
  return script ? { module: script.src } : null;
}

function serialiseAttrs(attrs: Record<string, unknown>): string {
  let out = "";
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null) continue;
    out += renderServerAttribute(key, value);
  }
  return out;
}

/**
 * Escape `</script` and `<!--` sequences inside JSON to keep it safe inside
 * `<script type="application/json">`.
 */
function escapeJsonForScript(json: string): string {
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function jsString(value: string): string {
  return JSON.stringify(value);
}

function cssEscape(id: string): string {
  // CSS.escape is not available everywhere; do the minimal subset we need
  // for an id that came from the developer (assume valid identifier-ish).
  return id.replace(/([^a-zA-Z0-9_-])/g, "\\$1");
}

export type { SinwanNode };
