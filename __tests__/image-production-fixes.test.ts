/**
 * `<Img>` fixes found while writing the agent docs (2.6.1), on the
 * production code path (no `__DEV__`). Server renders run without a DOM,
 * client cases in happy-dom. (The compiler side, runtime `<Img>` on any
 * host, is tested in sinwan-compiler.)
 *
 *   1. Numbers in a `style` object get `px` unless unitless.
 *   2. The blur goes when the image has loaded (also before hydration), and comes back for a new `src`.
 *   3. `priority` writes a preload link in the server HTML (in <head> with renderShell).
 *   5. No empty `style=""` on an image without style.
 */

import { beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { Img } from "../src/image/img.ts";
import { getImageProps, resetImageConfig } from "../src/image/props.ts";
import type { ImageAsset } from "../src/image/types.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { renderToString } from "../src/server/renderer.ts";
import { renderShell } from "../src/server/shell.ts";

const DOM_GLOBALS = ["window", "document", "Element", "HTMLElement", "Node", "Text", "Comment", "DocumentFragment"];

function serverSide(): void {
  for (const key of DOM_GLOBALS) Reflect.deleteProperty(globalThis, key);
}

function clientSide(): HTMLElement {
  const window = new Window({ url: "http://localhost" });
  Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    Text: window.Text,
    Comment: window.Comment,
    DocumentFragment: window.DocumentFragment,
  });
  return document.body.appendChild(document.createElement("div"));
}

const hero: ImageAsset = {
  src: "/hero-800.webp",
  srcSet: "/hero-800.webp 1x, /hero-1600.webp 2x",
  width: 800,
  height: 400,
  fit: "cover",
  format: "webp",
  placeholder: "data:image/png;base64,AAAA",
};

beforeEach(() => {
  Reflect.deleteProperty(globalThis, "__DEV__");
  resetImageConfig();
});

describe("1. style numbers", () => {
  it("get px unless unitless", () => {
    const { style } = getImageProps({ src: "/a.jpg", alt: "", width: 10, style: { borderRadius: 8, opacity: 0.5, "--tilt": 2 } });
    expect(style).toBe("border-radius:8px;opacity:0.5;--tilt:2");
  });
});

describe("2. the blur", () => {
  it("goes when the image loaded before hydration", async () => {
    const App = cc(() => jsx("main", { children: jsx(Img, { src: hero, alt: "Shop" }) }));
    serverSide();
    const html = await renderToHydratableString(App);
    const container = clientSide();
    container.innerHTML = html;
    const img = container.querySelector("img")!;
    // The browser finished loading it before the client bundle ran.
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });
    expect(img.style.backgroundImage).toContain("data:image/png");
    const app = hydrate(App, container);
    await nextTick();
    expect(img.style.backgroundImage).toBe("");
    app.unmount();
  });

  it("comes back for a new src until that one loads; the user's ref still runs", async () => {
    const container = clientSide();
    const src = signal<ImageAsset>(hero);
    const refs: string[] = [];
    mount(
      cc(() => jsx(Img, { src: () => src.value, alt: "", ref: (el: Element | null) => refs.push(el ? "img" : "null") })),
      container,
    );
    const img = container.querySelector("img")!;
    img.dispatchEvent(new window.Event("load"));
    await nextTick();
    expect(img.style.backgroundImage).toBe("");
    src.value = { ...hero, src: "/other-800.webp", srcSet: "/other-800.webp 1x" };
    await nextTick();
    expect(img.style.backgroundImage).toContain("data:image/png");
    img.dispatchEvent(new window.Event("load"));
    await nextTick();
    expect(img.style.backgroundImage).toBe("");
    expect(refs).toEqual(["img"]);

    const objectRef: { current: Element | null } = { current: null };
    mount(cc(() => jsx(Img, { src: hero, alt: "", ref: objectRef })), clientSide());
    expect(objectRef.current?.localName).toBe("img");
  });
});

describe("3. priority preload in server HTML", () => {
  const App = cc(() => jsx("main", { children: jsx(Img, { src: hero, alt: "Shop", priority: true }) }));

  it("renderToString writes it before the image; renderShell in <head>", async () => {
    serverSide();
    expect(await renderToString(jsx(App, {}))).toBe(
      '<main><link rel="preload" as="image" href="/hero-800.webp" imagesrcset="/hero-800.webp 1x, /hero-1600.webp 2x" fetchpriority="high">' +
        '<img loading="eager" decoding="async" fetchpriority="high" srcset="/hero-800.webp 1x, /hero-1600.webp 2x" src="/hero-800.webp" alt="Shop" width="800" height="400" style="object-fit:cover;background-image:url(&quot;data:image/png;base64,AAAA&quot;);background-size:cover;background-position:center;background-repeat:no-repeat"></main>',
    );
    const shell = await renderShell({ component: App, bootScript: false });
    expect(shell.split("</head>")[0]).toContain('rel="preload" as="image" href="/hero-800.webp"');
    expect(shell.split("<body")[1]).not.toContain("rel=\"preload\"");
  });

  it("hydration adopts the head copy (no second link); mount puts it in <head> and removes it on unmount", async () => {
    serverSide();
    const out: { head?: string } = {};
    const body = await renderToHydratableString(App, {}, { hoistHead: true, out });
    const container = clientSide();
    document.head.innerHTML = out.head!;
    container.innerHTML = body;
    const link = document.head.querySelector('link[rel="preload"]');
    const app = hydrate(App, container);
    expect(document.querySelectorAll('link[rel="preload"]').length).toBe(1);
    expect(document.head.querySelector('link[rel="preload"]')).toBe(link);
    app.unmount();

    const fresh = clientSide();
    const mounted = mount(App, fresh);
    expect(document.head.querySelector('link[rel="preload"]')?.getAttribute("href")).toBe("/hero-800.webp");
    expect(fresh.querySelector("link")).toBeNull();
    mounted.unmount();
    expect(document.head.querySelector('link[rel="preload"]')).toBeNull();
  });
});

describe("5. no empty style attribute", () => {
  it("an image without style has no style attribute", () => {
    const container = clientSide();
    mount(cc(() => jsx(Img, { src: "/a.svg", alt: "", unoptimized: true })), container);
    expect(container.querySelector("img")!.hasAttribute("style")).toBe(false);
  });
});
