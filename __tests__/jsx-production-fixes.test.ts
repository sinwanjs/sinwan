/**
 * JSX / enhanced-element fixes found while writing the agent docs (2.6.1),
 * on the production code path (no `__DEV__`). Server renders run without a
 * DOM, client cases in happy-dom; type fixes are checked by `tsc`
 * (`bun run typecheck` covers this file).
 *
 *   1. Stylesheets, async scripts and `style precedence` render on every server request.
 *   2. The content an enhancer gives is kept (`<textarea value/defaultValue>` on the server).
 *   3. `<select value>` marks its option `selected`, `<progress value>` keeps its value, on the server.
 *   4. Head elements move to `<head>` with `hoistHead` / `renderShell`, and hydrate there.
 *   5. `<title>{a} · {b}</title>` is joined into one reactive text.
 *   6. A function `formAction` (and the other enhanced tags) keep the element's own ref.
 *   7. `null` / `false` between text children do not break hydration.
 *   8. The JSX types accept what the runtime supports.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { DEFAULT_HYDRATION_ADAPTER } from "../src/hydration/markers.ts";
import { _resetLinkRegistry, _resetScriptRegistry, _resetStyleRegistry } from "../src/jsx/enhanced-elements.ts";
import { jsx, normalizeChildren, type JSX } from "../src/jsx/jsx-runtime.ts";
import type { SinwanIntrinsicElements } from "../src/jsx/jsx-types.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { SINWAN_SERVER_TEMPLATE } from "../src/renderer/template-identity.ts";
import { markSelectedOptions } from "../src/server/attribute-utils.ts";
import { renderNodeToHydratableString, renderToHydratableString } from "../src/server/hydration-markers.ts";
import { renderToString } from "../src/server/renderer.ts";
import { renderShell } from "../src/server/shell.ts";
import { streamHydratablePage } from "../src/server/stream.ts";
import type { SinwanNode } from "../src/types.ts";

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
  const container = document.createElement("div");
  document.body.appendChild(container);
  return container;
}

beforeEach(() => {
  Reflect.deleteProperty(globalThis, "__DEV__");
  _resetLinkRegistry();
  _resetScriptRegistry();
  _resetStyleRegistry();
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "__DEV__");
});

const Head = cc(() =>
  jsx("main", {
    children: [
      jsx("link", { rel: "stylesheet", href: "/app.css", precedence: "default" }),
      jsx("link", { rel: "stylesheet", href: "/app.css", precedence: "default" }),
      jsx("script", { async: true, src: "/a.js" }),
      jsx("style", { href: "s1", precedence: "default", children: "p{}" }),
      jsx("title", { children: "Shop" }),
      jsx("meta", { name: "description", content: "desc" }),
      jsx("p", { children: "body" }),
    ],
  }),
);

describe("1. head stylesheets and scripts on every server request", () => {
  beforeEach(serverSide);

  it("each request renders them, once per href", async () => {
    const first = await renderToString(jsx(Head, {}));
    const second = await renderToString(jsx(Head, {}));
    expect(second).toBe(first);
    expect(first.match(/<link /g)?.length).toBe(1);
    expect(first).toContain('<script src="/a.js" async></script>');
    expect(first).toContain('<style data-sinwan-href="s1">p{}</style>');
  });

  it("outside a render (elements built before it) nothing is skipped", async () => {
    const link = () => jsx("link", { rel: "stylesheet", href: "/x.css", precedence: "p" });
    const html = await renderToString(jsx("div", { children: [link(), link()] }));
    expect(html.match(/<link /g)?.length).toBe(2);
  });
});

describe("2 and 3. form fields in the server HTML", () => {
  beforeEach(serverSide);

  it("textarea value / defaultValue, select value, progress value", async () => {
    const value = signal("b");
    const Form = cc(() =>
      jsx("form", {
        children: [
          jsx("textarea", { value: () => value.value }),
          jsx("textarea", { defaultValue: () => `draft ${value.value}` }),
          jsx("select", {
            value: () => value.value,
            children: [jsx("option", { value: "a", children: "A" }), jsx("option", { value: "b", children: "B" })],
          }),
          jsx("select", {
            multiple: true,
            defaultValue: ["x", "Zed"],
            children: [jsx("option", { value: "x", children: "X" }), jsx("option", { children: "Zed" }), jsx("option", { value: "y", children: "Y" })],
          }),
          jsx("progress", { value: () => 0.5, max: 1 }),
          jsx("progress", { value: null }),
        ],
      }),
    );
    const html = await renderToHydratableString(Form);
    expect(html).toContain("<textarea>b</textarea><textarea>draft b</textarea>");
    expect(html).toContain('<option value="b" selected>B</option>');
    expect(html).not.toContain('<option value="a" selected>');
    expect(html).toContain('<option value="x" selected>X</option><option selected>Zed</option><option value="y">Y</option>');
    expect(html).toContain('<progress max="1" value="0.5"></progress><progress></progress>');
    expect(await renderToString(jsx(Form, {}))).toContain('<option value="b" selected>B</option>');
    expect(await new Response(streamHydratablePage(Form)).text()).toBe(html);
  });

  it("markSelectedOptions leaves options already selected and empty values alone", () => {
    expect(markSelectedOptions('<option value="a" selected>A</option>', ["a"])).toBe('<option value="a" selected>A</option>');
    expect(markSelectedOptions("<option>A</option>", [])).toBe("<option>A</option>");
    expect(markSelectedOptions("<option>A</option>", undefined)).toBe("<option>A</option>");
  });
});

describe("4. head elements in <head>", () => {
  it("hoistHead moves them to out.head, marked; renderShell writes them in <head>", async () => {
    serverSide();
    const out: { head?: string } = {};
    const body = await renderToHydratableString(Head, {}, { hoistHead: true, out });
    expect(body).toBe('<main data-sinwan-id="c0"><p>body</p></main>');
    expect(out.head).toContain('<title data-sinwan-head="">Shop</title>');
    expect(out.head).toContain('<meta name="description" content="desc" data-sinwan-head="">');
    expect(DEFAULT_HYDRATION_ADAPTER.stripMarkers(out.head!)).not.toContain("data-sinwan-head");
    const shell = await renderShell({ component: Head, bootScript: false });
    expect(shell.split("</head>")[0]).toContain('<title data-sinwan-head="">Shop</title>');
    expect(shell.split("<body")[1]).not.toContain("<title");
    // Streams keep them in place.
    expect(await new Response(streamHydratablePage(Head)).text()).toContain("<title>Shop</title>");
  });

  it("hydration adopts the head copies, and renders a head element the server did not send", async () => {
    const page = signal("Home");
    const App = cc(() =>
      jsx("main", {
        children: [
          jsx("title", { children: [() => page.value, " · Shop"] }),
          jsx("meta", { name: "description", content: "desc" }),
          jsx("h1", { children: () => page.value }),
        ],
      }),
    );
    serverSide();
    const out: { head?: string } = {};
    const body = await renderToHydratableString(App, {}, { hoistHead: true, out });
    const inPlace = await renderToHydratableString(App);

    // Without hoistHead the title is in the body: hydrated where it is (its ref moves it).
    const plain = clientSide();
    plain.innerHTML = inPlace;
    const bodyTitle = plain.querySelector("title");
    const plainApp = hydrate(App, plain);
    expect(document.head.querySelector("title")).toBe(bodyTitle);
    plainApp.unmount();

    clientSide();
    document.head.innerHTML = out.head!;
    const container = document.body.appendChild(document.createElement("div"));
    container.innerHTML = body;
    const title = document.head.querySelector("title");
    const app = hydrate(App, container);
    expect(document.querySelectorAll("title").length).toBe(1);
    expect(document.head.querySelector("title")).toBe(title);
    page.value = "Cart";
    await nextTick();
    expect(document.title).toBe("Cart · Shop");
    app.unmount();

    // No server copy: rendered by the client (and moved to the head by its ref).
    document.head.innerHTML = "";
    container.innerHTML = body;
    const again = hydrate(App, container);
    expect(document.head.querySelector("title")?.textContent).toBe("Cart · Shop");
    expect(document.head.querySelector('meta[name="description"]')).not.toBeNull();
    again.unmount();
  });
});

describe("5. <title> with several parts", () => {
  it("is one text on the server, reactive in the browser; elements throw", async () => {
    const page = signal("Home");
    const Titled = cc(() => jsx("title", { children: [() => page.value, " · ", 2, false] }));
    serverSide();
    expect(await renderToHydratableString(Titled)).toBe('<title data-sinwan-id="c0">Home · 2</title>');
    clientSide();
    const container = document.body.appendChild(document.createElement("div"));
    mount(Titled, container);
    expect(document.title).toBe("Home · 2");
    page.value = "Cart";
    await nextTick();
    expect(document.title).toBe("Cart · 2");
    expect(() => jsx("title", { children: [jsx("b", { children: "x" })] })).toThrow("must only contain text");
  });
});

describe("6. the element's own ref is kept", () => {
  it("formAction buttons and inputs; ref objects on enhanced tags", () => {
    const container = clientSide();
    const calls: string[] = [];
    const selectRef: { current: Element | null } = { current: null };
    const textareaRef: { current: Element | null } = { current: null };
    mount(
      cc(() =>
        jsx("form", {
          action: () => {},
          children: [
            jsx("button", { formAction: () => {}, ref: (el: Element | null) => calls.push(el ? "button" : "button null") }),
            jsx("input", { formAction: () => {}, ref: (el: Element | null) => calls.push(el ? "input" : "input null") }),
            jsx("select", { value: "a", ref: selectRef, children: jsx("option", { value: "a", children: "A" }) }),
            jsx("textarea", { value: "t", ref: textareaRef }),
          ],
        }),
      ),
      container,
    );
    expect(calls).toEqual(["button", "input"]);
    expect(selectRef.current?.localName).toBe("select");
    expect(textareaRef.current?.localName).toBe("textarea");
  });
});

describe("7. null / false between text children", () => {
  it("normalizeChildren drops them, so the text merges", () => {
    expect(normalizeChildren(["Hello ", false, "world", null, undefined, true, 1])).toEqual(["Hello world1"]);
  });

  it("hydration keeps the following nodes (runtime children and template slot arrays)", async () => {
    const n = signal(1);
    const App = cc(() => jsx("p", { children: ["Hello ", false, "world ", () => n.value, jsx("b", { children: "!" })] }));
    const slot: unknown = {
      [SINWAN_SERVER_TEMPLATE]: true,
      def: { html: "<p><!--s:0--><i>x</i></p>", slots: [{ path: [0], type: "child" }] },
      dynamics: [["a ", null, "b"]],
    };
    const InSlot = cc(() => slot as SinwanNode);
    serverSide();
    const html = await renderToHydratableString(App);
    const slotHtml = await renderNodeToHydratableString(jsx(InSlot, {}));
    const container = clientSide();
    container.innerHTML = html;
    const b = container.querySelector("b");
    const app = hydrate(App, container);
    n.value = 2;
    await nextTick();
    expect(container.querySelector("b")).toBe(b);
    expect(container.textContent).toBe("Hello world 2!");
    app.unmount();
    container.innerHTML = slotHtml;
    const i = container.querySelector("i");
    const slotApp = hydrate(cc(() => jsx(InSlot, {})), container);
    expect(container.querySelector("i")).toBe(i);
    expect(container.textContent).toBe("a bx");
    slotApp.unmount();
  });
});

describe("8. the JSX types accept what the runtime supports", () => {
  it("camelCase handlers, class values, for, style numbers, dangerouslySetInnerHTML, custom elements, title parts", () => {
    const onClick: SinwanIntrinsicElements["button"]["onClick"] = (event) => {
      const disabled: boolean = event.currentTarget.disabled;
      const x: number = event.clientX;
      void disabled;
      void x;
    };
    const onInput: SinwanIntrinsicElements["input"]["onInput"] = (event) => event.currentTarget.value.length;
    const classes: SinwanIntrinsicElements["div"]["class"] = ["a", { b: true }, null, ["c"]];
    const className: SinwanIntrinsicElements["div"]["className"] = { active: true };
    const htmlFor: SinwanIntrinsicElements["label"]["for"] = "q";
    const style: SinwanIntrinsicElements["div"]["style"] = { fontSize: 12, "--gap": 4 };
    const html: SinwanIntrinsicElements["div"]["dangerouslySetInnerHTML"] = { __html: "<b>x</b>" };
    const custom: JSX.IntrinsicElements["my-widget"] = { foo: "1", class: "x" };
    const title: SinwanIntrinsicElements["title"]["children"] = [() => "Home", " · ", 2];
    // @ts-expect-error `doubleclick` is not a DOM event (the DOM name is `dblclick`)
    const doubleClick: SinwanIntrinsicElements["div"]["onDoubleClick"] = undefined;
    for (const value of [onClick, onInput, classes, className, htmlFor, style, html, custom, title, doubleClick]) {
      expect(value === null).toBe(false);
    }
  });
});
