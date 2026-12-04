/**
 * Renderer fixes found while writing the agent docs (2.6.1). They run
 * without `__DEV__` (the production code path), on the runtime path
 * (`jsx()` elements), the template path (hand-written `TemplateDef`s, as
 * the compiler emits them) and the server renderers.
 *
 *   1. `dangerouslySetInnerHTML` / `innerHTML` in templates: content, not an attribute.
 *   2. `safeHtml()` / `raw()` render as HTML on the client, with hydration markers.
 *   3. `render()` fires `onMounted` / `onUnmounted` for its components.
 *   4. `className` is an alias of `class`.
 *   5. `innerHTML` sets the content (runtime, template, server).
 *   6. Numbers in `style` objects get `px` unless unitless.
 *   8. No console output for `dangerouslySetInnerHTML`.
 *   (7, handlers chosen by a condition, is a compiler fix: sinwan-compiler tests.)
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { onMounted, onUnmounted } from "../src/component/lifecycle.ts";
import { getCurrentInstance, type ComponentInstance } from "../src/component/instance.ts";
import { safeHtml } from "../src/common/escaper.ts";
import { isUnitlessStyleProperty, styleValueToString } from "../src/common/style-value.ts";
import { htmlContentOf, propsHtmlContent } from "../src/common/html-content.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { DEFAULT_HYDRATION_ADAPTER } from "../src/hydration/markers.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { mount, render } from "../src/renderer/mount.ts";
import { renderNodeToDOM } from "../src/renderer/render-children.ts";
import { _$createTemplate } from "../src/renderer/template.ts";
import type { TemplateDef } from "../src/renderer/template-protocol.ts";
import { SINWAN_SERVER_TEMPLATE } from "../src/renderer/template-identity.ts";
import { renderServerAttribute } from "../src/server/attribute-utils.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { renderToString } from "../src/server/renderer.ts";
import { streamPage } from "../src/server/stream.ts";
import type { SinwanNode } from "../src/types.ts";

let container: HTMLElement;
let warn: ReturnType<typeof spyOn<Console, "warn">>;

beforeEach(() => {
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
  Reflect.deleteProperty(globalThis, "__DEV__");
  container = document.createElement("div");
  document.body.appendChild(container);
  warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  container.remove();
});

/** `_$createTemplate` as a renderable node. */
function template(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = _$createTemplate(def, dynamics);
  return result as SinwanNode;
}

function serverTemplate(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = { [SINWAN_SERVER_TEMPLATE]: true, def, dynamics };
  return result as SinwanNode;
}

describe("1, 5 and 8: content props", () => {
  const html = signal("<em>one</em>");
  // What sinwan-compiler 1.5.1 emits: content props are slots, not attributes.
  const def: TemplateDef = {
    html: "<section><div></div><p></p></section>",
    slots: [
      { path: [0], type: "attr", name: "dangerouslySetInnerHTML" },
      { path: [1], type: "attr", name: "innerHTML" },
    ],
  };

  it("templates set the content, reactively, without a console warning", async () => {
    html.value = "<em>one</em>";
    renderNodeToDOM(
      template(def, [{ __html: "<u>trusted</u>" }, () => html.value]),
      container,
    );
    expect(container.querySelector("div")!.innerHTML).toBe("<u>trusted</u>");
    expect(container.querySelector("p")!.innerHTML).toBe("<em>one</em>");
    html.value = "<em>two</em>";
    await nextTick();
    expect(container.querySelector("p")!.innerHTML).toBe("<em>two</em>");
    expect(warn).not.toHaveBeenCalled();
  });

  it("removes the placeholder attribute older compilers emitted", () => {
    const old: TemplateDef = {
      html: '<div dangerouslySetInnerHTML=""></div>',
      slots: [{ path: [], type: "attr", name: "dangerouslySetInnerHTML" }],
    };
    renderNodeToDOM(template(old, [{ __html: "<b>x</b>" }]), container);
    const div = container.querySelector("div")!;
    expect(div.innerHTML).toBe("<b>x</b>");
    expect(div.hasAttribute("dangerouslysetinnerhtml")).toBe(false);
  });

  it("the runtime path sets the content and renders no children", () => {
    render(
      jsx("div", { innerHTML: "<b>raw</b>", children: "ignored" }) as SinwanNode,
      container,
    );
    expect(container.querySelector("div")!.innerHTML).toBe("<b>raw</b>");
    expect(warn).not.toHaveBeenCalled();
  });

  it("the server writes the content inside the element, in templates and jsx()", async () => {
    const node = serverTemplate(def, [{ __html: "<u>trusted</u>" }, () => "<em>one</em>"]);
    expect(await renderToString(node)).toBe("<section><div><u>trusted</u></div><p><em>one</em></p></section>");
    const legacy = serverTemplate(
      { html: '<i dangerouslySetInnerHTML=""></i>', slots: [{ path: [], type: "attr", name: "dangerouslySetInnerHTML" }] },
      [{ __html: "<b>b</b>" }],
    );
    expect(await renderToString(legacy)).toBe("<i><b>b</b></i>");
    expect(await renderToString(jsx("div", { innerHTML: "<b>r</b>" }))).toBe("<div><b>r</b></div>");
    const App = () => jsx("div", { innerHTML: "<b>r</b>" });
    expect(await renderToHydratableString(App)).toContain("<b>r</b></div>");
    expect(await new Response(streamPage(App, {})).text()).toBe("<div><b>r</b></div>");
    expect(renderServerAttribute("innerHTML", "<b>x</b>")).toBe("");
  });

  it("helpers: htmlContentOf and propsHtmlContent", () => {
    expect(htmlContentOf("innerHTML", null)).toBe("");
    expect(htmlContentOf("innerHTML", 3)).toBe("3");
    expect(htmlContentOf("dangerouslySetInnerHTML", { __html: 1 })).toBe("");
    expect(htmlContentOf("dangerouslySetInnerHTML", null)).toBe("");
    expect(htmlContentOf("title", "x")).toBeNull();
    expect(propsHtmlContent({ title: "x" })).toBeNull();
    expect(propsHtmlContent({ innerHTML: () => "<i>g</i>" })).toBe("<i>g</i>");
  });
});

describe("2: trusted HTML", () => {
  it("renders as HTML on the client, inside SVG too", () => {
    render(jsx("p", { children: [safeHtml("<b>bold</b> and <i>it</i>"), jsx("span", { children: "after" })] }) as SinwanNode, container);
    expect(container.querySelector("p")!.innerHTML.replace(/<!--[^>]*-->/g, "")).toBe("<b>bold</b> and <i>it</i><span>after</span>");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    container.appendChild(svg);
    renderNodeToDOM(safeHtml('<circle r="1"></circle>') as unknown as SinwanNode, svg, null, "http://www.w3.org/2000/svg");
    expect(svg.querySelector("circle")!.namespaceURI).toBe("http://www.w3.org/2000/svg");
  });

  it("hydrates the server nodes between the markers, and falls back without markers", async () => {
    const App = () =>
      jsx("p", { children: [safeHtml("<b>bold</b> and <i>it</i>"), jsx("span", { children: "after" })] });
    const html = await renderToHydratableString(App);
    expect(html).toContain("<!--sinwan-h--><b>bold</b> and <i>it</i><!--/sinwan-h-->");
    container.innerHTML = html;
    const bold = container.querySelector("b");
    const app = hydrate(App, container);
    expect(container.querySelector("b")).toBe(bold);
    expect(container.textContent).toBe("bold and itafter");
    app.unmount();

    // Static output (renderToStaticMarkup) strips the markers again.
    expect(DEFAULT_HYDRATION_ADAPTER.stripMarkers(html)).toBe("<p><b>bold</b> and <i>it</i><span>after</span></p>");

    // Output from an older server (no markers): one node, as before.
    const Single = () => jsx("p", { children: safeHtml("plain") });
    container.innerHTML = "<p>plain</p>";
    const single = hydrate(Single, container);
    expect(container.textContent).toBe("plain");
    single.unmount();
  });
});

describe("3: render() lifecycle", () => {
  it("fires onMounted and onUnmounted, also for components inside a template built outside any component", () => {
    const log: string[] = [];
    let child: ComponentInstance | null = null;
    const Child = cc(() => {
      child = getCurrentInstance();
      onMounted(() => log.push("mounted"));
      onUnmounted(() => log.push("unmounted"));
      return jsx("b", { children: "c" });
    });
    // Compiled JSX passed to render(): the template is built before render() runs.
    const def: TemplateDef = { html: "<section></section>", slots: [{ path: [], type: "child" }] };
    const app = render(template(def, [jsx(Child, {})]), container);
    expect(log).toEqual(["mounted"]);
    expect(container.textContent).toBe("c");
    // The component's parent is render()'s root instance, which renders nothing.
    const root = child!.parent!;
    expect(root.parent).toBeNull();
    expect(root.component({})).toBeNull();
    app.unmount();
    expect(log).toEqual(["mounted", "unmounted"]);
  });

  it("builds a deferred template once even when read twice", () => {
    const def: TemplateDef = { html: "<hr>", slots: [] };
    const result = _$createTemplate(def, []);
    expect("fragment" in result && result.fragment).toBe("fragment" in result && result.fragment);
    expect("disposers" in result && result.disposers).toEqual([]);
  });

  it("mount() templates are still built in setup", () => {
    const App = cc(() => _$createTemplate({ html: "<p>x</p>", slots: [] }, []));
    mount(App, container);
    expect(container.textContent).toBe("x");
  });
});

describe("4 and 6: className and style numbers", () => {
  it("className is class on every path", async () => {
    const on = signal(true);
    const def: TemplateDef = { html: "<p></p>", slots: [{ path: [], type: "attr", name: "className" }] };
    renderNodeToDOM(template(def, [() => (on.value ? "a" : "b")]), container);
    render(jsx("i", { className: "runtime" }) as SinwanNode, document.body.appendChild(document.createElement("div")));
    expect(container.querySelector("p")!.getAttribute("class")).toBe("a");
    on.value = false;
    await nextTick();
    expect(container.querySelector("p")!.getAttribute("class")).toBe("b");
    expect(document.querySelector("i")!.getAttribute("class")).toBe("runtime");
    expect(document.querySelector("[classname]")).toBeNull();
    expect(renderServerAttribute("className", "s")).toBe(' class="s"');
  });

  it("numbers get px except unitless properties, 0 and custom properties", async () => {
    render(jsx("p", { style: { fontSize: 12, opacity: 0.5, zIndex: 2, marginTop: 0, "--gap": 4, WebkitLineClamp: 3 } }) as SinwanNode, container);
    const style = container.querySelector("p")!.style;
    expect(style.fontSize).toBe("12px");
    expect(style.opacity).toBe("0.5");
    expect(style.zIndex).toBe("2");
    expect(styleValueToString("marginTop", 0)).toBe("0"); // the DOM may normalize it to "0px"
    expect(style.getPropertyValue("--gap")).toBe("4");
    expect(renderServerAttribute("style", { fontSize: 12, lineHeight: 1.5 })).toBe(' style="font-size:12px;line-height:1.5"');
    expect(styleValueToString("width", Number.NaN)).toBe("NaN");
    expect(isUnitlessStyleProperty("-webkit-line-clamp")).toBe(true);
    expect(isUnitlessStyleProperty("font-size")).toBe(false);
  });
});
