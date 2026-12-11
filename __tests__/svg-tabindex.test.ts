/**
 * JSX types name the focus order prop `tabIndex` (the DOM property). An HTML
 * element lowercases `setAttribute` names, so writing `tabIndex` happens to
 * work there; SVG attribute names are case-sensitive, and browsers ignore an
 * SVG `tabIndex` attribute. The client renderer writes `tabindex`.
 */

import { describe, it, expect, beforeEach } from "bun:test";
import { Window } from "happy-dom";
import { signal } from "../src/reactivity/signal.ts";
import { nextTick } from "../src/reactivity/index.ts";
import { render } from "../src/renderer/mount.ts";
import { setSingleAttribute } from "../src/renderer/set-attribute.ts";
import { _$createTemplate } from "../src/renderer/template.ts";
import { SINWAN_TEMPLATE } from "../src/renderer/template-identity.ts";
import type { TemplateDef } from "../src/renderer/template-protocol.ts";
import type { SinwanElement, SinwanNode } from "../src/types.ts";

function el(
  tag: string,
  props: Record<string, unknown> = {},
  ...children: SinwanNode[]
): SinwanElement {
  return { tag, props: { ...props, children }, children };
}

const SVG_NS = "http://www.w3.org/2000/svg";

function attributeNames(node: Element): string[] {
  return [...node.attributes].map((attribute) => attribute.name);
}

describe("tabIndex on SVG elements", () => {
  let doc: Document;
  let container: HTMLElement;

  beforeEach(() => {
    const win = new Window({ url: "http://localhost" });
    doc = win.document as unknown as Document;
    Object.assign(globalThis, {
      document: doc,
      window: win,
      Element: win.Element,
      Comment: win.Comment,
      Text: win.Text,
      DocumentFragment: win.DocumentFragment,
    });
    Object.assign(win, { SyntaxError });
    container = doc.createElement("div");
    doc.body.appendChild(container);
  });

  function group(): SVGGElement {
    const found = container.querySelector("g");
    if (!found) throw new Error("g not rendered");
    return found as SVGGElement;
  }

  it("writes `tabindex` through the element path, and updates and clears it", async () => {
    const order = signal<number | undefined>(0);
    render(el("svg", {}, el("g", { tabIndex: order })), container);
    expect(group().namespaceURI).toBe(SVG_NS);
    expect(group().getAttribute("tabindex")).toBe("0");
    expect(attributeNames(group())).not.toContain("tabIndex");

    order.value = -1;
    await nextTick();
    expect(group().getAttribute("tabindex")).toBe("-1");

    order.value = undefined;
    await nextTick();
    expect(group().hasAttribute("tabindex")).toBe(false);
    expect(attributeNames(group())).not.toContain("tabIndex");
  });

  it("writes `tabindex` through compiled template attr slots", () => {
    const def: TemplateDef = {
      html: '<svg><g tabIndex=""></g></svg>',
      slots: [{ path: [0], type: "attr", name: "tabIndex" }],
    };
    const result = _$createTemplate(def, [0]);
    if (!(SINWAN_TEMPLATE in result)) throw new Error("expected a live template result");
    container.appendChild(result.fragment);
    expect(group().getAttribute("tabindex")).toBe("0");
    expect(attributeNames(group())).not.toContain("tabIndex");
  });

  it("setSingleAttribute maps tabIndex for direct callers, on SVG and HTML", () => {
    const svgGroup = doc.createElementNS(SVG_NS, "g");
    setSingleAttribute(svgGroup, "tabIndex", 0);
    expect(attributeNames(svgGroup)).toEqual(["tabindex"]);
    setSingleAttribute(svgGroup, "tabIndex", null);
    expect(svgGroup.hasAttribute("tabindex")).toBe(false);

    const div = doc.createElement("div");
    setSingleAttribute(div, "tabIndex", 2);
    expect(div.getAttribute("tabindex")).toBe("2");
    expect(div.tabIndex).toBe(2);
  });
});
