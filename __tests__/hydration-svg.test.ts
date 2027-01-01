import { beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
  Dynamic,
  ErrorBoundary,
  For,
  Index,
  Key,
  Match,
  Show,
  Switch,
} from "../src/component/control-flow.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import type { SinwanNode } from "../src/types.ts";

const SVG = "http://www.w3.org/2000/svg";
const HTML = "http://www.w3.org/1999/xhtml";

let container: HTMLElement;
beforeEach(() => {
  const win = new Window({ url: "http://localhost" });
  Reflect.set(win, "SyntaxError", SyntaxError);
  Reflect.set(globalThis, "window", win);
  Reflect.set(globalThis, "document", win.document);
  container = document.createElement("div");
  document.body.append(container);
});

const shape = (name: string): SinwanNode => jsx("circle", { class: name });
type Step = ReturnType<typeof signal<number>>;

/** Each draws `.old` at first, and `.new` once `step` is 1. */
const changes: Record<string, (step: Step) => SinwanNode> = {
  Show: (step) => jsx(Show, { when: () => step.value === 0, fallback: shape("new"), children: shape("old") }),
  Switch: (step) =>
    jsx(Switch, {
      fallback: shape("new"),
      children: jsx(Match, { when: () => step.value === 0, children: shape("old") }),
    }),
  For: (step) =>
    jsx(For, { each: () => (step.value ? ["old", "new"] : ["old"]), children: (name: string) => shape(name) }),
  "For, empty at first": (step) =>
    jsx("g", {
      children: [
        shape("old"),
        jsx(For, { each: () => (step.value ? ["new"] : []), fallback: shape("none"), children: (name: string) => shape(name) }),
      ],
    }),
  Index: (step) =>
    jsx(Index, {
      each: () => (step.value ? ["old", "new"] : ["old"]),
      children: (_: unknown, at: number) => shape(at ? "new" : "old"),
    }),
  Key: (step) => jsx(Key, { when: () => step.value, children: () => shape(step.peek() ? "new" : "old") }),
  "Key, cached": (step) =>
    jsx(Key, { when: () => step.value, cache: true, children: () => shape(step.peek() ? "new" : "old") }),
  Dynamic: (step) =>
    jsx("g", {
      children: [shape("old"), jsx(Dynamic, { component: () => (step.value ? "circle" : "rect"), class: "new" })],
    }),
  "a getter": (step) => (() => shape(step.value ? "new" : "old")) as SinwanNode,
  ErrorBoundary: (step) => {
    const Child = () => {
      throw new Error("made up");
    };
    return jsx(ErrorBoundary, {
      fallback: shape("new"),
      children: [() => step.value, jsx(Show, { when: () => step.value === 0, fallback: jsx(Child, {}), children: shape("old") })],
    });
  },
};

async function change(inside: (step: Step) => SinwanNode, around: string): Promise<Element | null> {
  const win = globalThis.window;
  const view = (step: Step) => () =>
    jsx("svg", { children: around === "svg" ? inside(step) : jsx(around, { children: inside(step) }) });
  Reflect.deleteProperty(globalThis, "window");
  let html = "";
  try {
    html = await renderToHydratableString(view(signal(0)));
  } finally {
    Reflect.set(globalThis, "window", win);
  }
  container.innerHTML = html;
  expect(container.querySelector(".old")).not.toBeNull();
  const step = signal(0);
  hydrate(view(step), container);
  step.value = 1;
  await nextTick();
  await nextTick();
  return container.querySelector(".new");
}

describe("what changes inside an <svg> after hydration", () => {
  for (const [name, inside] of Object.entries(changes)) {
    test(`${name} draws SVG elements`, async () => {
      expect((await change(inside, "svg"))?.namespaceURI).toBe(SVG);
    });
  }

  test("inside a <foreignObject> it draws HTML elements", async () => {
    const inside = changes.Show;
    expect((await change(inside ?? (() => null), "foreignObject"))?.namespaceURI).toBe(HTML);
  });
});
