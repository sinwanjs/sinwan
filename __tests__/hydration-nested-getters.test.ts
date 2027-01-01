import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { computed, nextTick, signal } from "../src/reactivity/index.ts";
import { useState } from "../src/react/use-state.ts";
import { mount } from "../src/renderer/mount.ts";
import { _$bindAttr, _$bindText, SINWAN_SERVER_TEMPLATE } from "../src/renderer/template-identity.ts";
import { renderToHydratableString, renderToString, streamHydratablePage } from "../src/server/index.ts";
import type { SinwanComponent, SinwanNode } from "../src/types.ts";
import { compiled } from "./late/tree.ts";

let container: HTMLElement;
beforeEach(() => {
  const win = new Window({ url: "http://localhost" });
  Reflect.set(win, "SyntaxError", SyntaxError);
  for (const name of ["document", "DocumentFragment", "Element", "Node"] as const) Reflect.set(globalThis, name, win[name]);
  Reflect.set(globalThis, "window", win);
  container = document.createElement("div");
  document.body.append(container);
});
afterEach(() => mock.restore());

type Step = ReturnType<typeof signal<number>>;
const asNode = (value: unknown) => value as SinwanNode;
const b = (children: unknown) => jsx("b", { children: asNode(children) });
const label = (step: Step) => () => `n${step.value}`;

/** What a prop can be once it was handed on through a few components. */
const values: Record<string, (step: Step) => unknown> = {
  "a getter": label,
  "a getter of a getter": (step) => () => label(step),
  "three getters": (step) => () => () => label(step),
  "a getter of a signal": (step) => () => step,
  "a getter of a computed": (step) => () => computed(label(step)),
  "a signal that holds a getter": (step) => signal(label(step)),
  "a getter of nothing, then of a text": (step) => () => () => (step.value === 1 ? null : "here"),
  "a getter of an element": (step) => () => () => b(step.value),
  "a getter of a text, then of an element": (step) => () => () => (step.value === 1 ? "one" : b("two")),
  "a getter of an element, then of a text": (step) => () => () => (step.value === 1 ? b("one") : "two"),
  "a getter of a list that starts with a getter": (step) => () => [label(step), "z"],
  "a getter of a component that returns a getter": (step) => () => jsx((() => label(step)) as SinwanComponent, {}),
  "a getter of a binding": (step) => () => _$bindText(label(step)),
};

/** Where the value stands: at the end of an element, and in front of other content. */
const places: Record<string, (value: unknown) => SinwanNode> = {
  "a compiled template": (value) => compiled("<div><b>x</b><!--s:0--></div>", [1], [value]),
  "a compiled template, with text behind it": (value) =>
    compiled("<div><b>x</b><!--s:0-->: <i>z</i></div>", [1], [value]),
  "a compiled binding": (value) =>
    compiled("<div><b>x</b><!--s:0-->: <i>z</i></div>", [1], [_$bindText(() => asNode(value))]),
  "an element": (value) => jsx("div", { children: [b("x"), asNode(value), ": ", jsx("i", { children: "z" })] }),
  "an element, between numbers": (value) => jsx("div", { children: [1, asNode(value), 2, b("x")] }),
};

async function onServer<T>(run: () => Promise<T>): Promise<T> {
  const { window: win, document: doc } = globalThis;
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
  try {
    return await run();
  } finally {
    Reflect.set(globalThis, "window", win);
    Reflect.set(globalThis, "document", doc);
  }
}

describe("a value behind several getters", () => {
  for (const [place, put] of Object.entries(places)) {
    for (const [name, make] of Object.entries(values)) {
      test(`${name}, in ${place}`, async () => {
        const warn = spyOn(console, "warn").mockImplementation(() => {});
        const error = spyOn(console, "error").mockImplementation(() => {});
        const step = signal(1);
        const Page = (() => put(make(step))) as SinwanComponent;
        const change = async (to: number) => {
          step.value = to;
          await nextTick();
          await nextTick();
        };

        const drawn = mount((() => jsx("div", { children: [asNode(make(step))] })) as SinwanComponent, container);
        const alone = [container.textContent];
        await change(2);
        alone.push(container.textContent);
        drawn.unmount();
        await change(1);
        expect(alone[0]).not.toBe(alone[1]);

        const around = put("|");
        const texts = await onServer(async () => {
          const html = (await renderToString(around)).replace(/<[^>]*>/g, "");
          return alone.map((text) => html.replace("|", text ?? ""));
        });
        const html = await onServer(() => renderToHydratableString(Page));
        expect(await onServer(() => new Response(streamHydratablePage(Page)).text())).toBe(html);
        container.innerHTML = await onServer(() => renderToString(jsx(Page, {})));
        expect(container.textContent).toBe(texts[0] ?? "");
        container.innerHTML = html;
        expect(container.textContent).toBe(texts[0] ?? "");
        const nodes = [...container.querySelectorAll("*")];

        const app = hydrate(Page, container);
        expect(container.textContent).toBe(texts[0] ?? "");
        const now = [...container.querySelectorAll("*")];
        expect(now.length === nodes.length && now.every((node, at) => node === nodes[at])).toBe(true);
        await change(2);
        expect(container.textContent).toBe(texts[1] ?? "");
        await change(1);
        expect(container.textContent).toBe(texts[0] ?? "");
        expect(warn.mock.calls).toEqual([]);
        expect(error.mock.calls).toEqual([]);
        app.unmount();
        expect(container.innerHTML).toBe("");
      });
    }
  }
});

test("a state getter behind a getter", async () => {
  let set: (value: string) => void = () => {};
  const Page = (() => {
    const [name, setName] = useState("Ada");
    set = setName;
    return jsx("p", { children: [(() => name) as SinwanNode, "!"] });
  }) as SinwanComponent;
  container.innerHTML = await onServer(() => renderToHydratableString(Page));
  hydrate(Page, container);
  expect(container.textContent).toBe("Ada!");
  set("Bo");
  await nextTick();
  expect(container.textContent).toBe("Bo!");
});

describe("an attribute behind several getters", () => {
  const own: Record<string, (step: Step) => unknown> = {
    "a getter of a getter": values["a getter of a getter"]!,
    "a getter of a signal": (step) => () => step,
    "a signal that holds a getter": values["a signal that holds a getter"]!,
  };
  for (const [name, make] of Object.entries(own)) {
    test(name, async () => {
      const step = signal(1);
      const element = (() =>
        jsx("p", { title: make(step), class: make(step), children: "x" })) as SinwanComponent;
      const plain = await onServer(() => renderToString(jsx(element, {})));
      const html = await onServer(() => renderToHydratableString(element));
      const value = name === "a getter of a signal" ? "1" : "n1";
      expect(plain).toBe(`<p title="${value}" class="${value}">x</p>`);
      expect(html.replace(/ data-sinwan-id="[^"]*"/, "")).toBe(plain);
      container.innerHTML = html;
      hydrate(element, container);
      step.value = 2;
      await nextTick();
      expect(container.querySelector("p")?.getAttribute("title")).toBe(value.replace("1", "2"));

      const nested = make(step);
      const bound = _$bindAttr("title", () => nested);
      const template: unknown = {
        [SINWAN_SERVER_TEMPLATE]: true,
        def: { html: '<p title="">x</p>', slots: [{ path: [], type: "attr", name: "title" }] },
        dynamics: [bound],
      };
      const Compiled = (() => template) as SinwanComponent;
      const sent = await onServer(() => renderToHydratableString(Compiled));
      expect(sent).toContain(`title="${value.replace("1", "2")}"`);
      expect(await onServer(() => renderToString(jsx(Compiled, {})))).toContain(`title="${value.replace("1", "2")}"`);
    });
  }
});
