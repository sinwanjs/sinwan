import { beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { For } from "../src/component/control-flow.ts";
import { cc } from "../src/component/index.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { Fragment, jsx } from "../src/jsx/jsx-runtime.ts";
import { mount } from "../src/renderer/index.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import type { SinwanNode } from "../src/types.ts";

let container: HTMLElement;
beforeEach(() => {
  const win = new Window({ url: "http://localhost" });
  Reflect.set(win, "SyntaxError", SyntaxError);
  Reflect.set(globalThis, "window", win);
  Reflect.set(globalThis, "document", win.document);
  container = document.createElement("div");
  document.body.append(container);
});

const word = (name: string): SinwanNode => jsx("i", { children: name });

/** Kinds of rows whose content is a list of nodes. */
const rows: Record<string, (name: string) => SinwanNode> = {
  "a component that returns a fragment": (name) =>
    jsx(cc<{ name: string }>((props) => jsx(Fragment, { children: word(props.name) })), { name }),
  "a fragment with a getter": (name) => jsx(Fragment, { children: () => word(name) }),
  "a fragment in a fragment": (name) =>
    jsx(Fragment, { children: [jsx(Fragment, { children: word(name) }), ","] }),
  "an empty fragment beside an element": (name) => [jsx(Fragment, { children: [] }), word(name)],
};

const shown = (): string =>
  [...container.querySelectorAll("i")].map((one) => one.textContent).join(" ");

describe("hydrated rows of several nodes", () => {
  for (const [kind, row] of Object.entries(rows)) {
    for (const [name, lists] of Object.entries({
      "the same rows in a new list": [["a", "b", "c", "d"], ["a", "b", "c", "d"]],
      "another order": [["a", "b", "c", "d"], ["d", "b", "a", "c"]],
      "a row less, and back": [["a", "b", "c"], ["a", "c"], ["a", "b", "c"]],
      "more rows at both ends": [["b", "c"], ["a", "b", "c", "d"], ["d"]],
    })) {
      test(`${kind}: ${name}`, async () => {
        const list = signal<string[]>(lists[0]!);
        const view = cc(() =>
          jsx("p", { children: [word("first"), jsx(For, { each: () => list.value, children: row }), word("last")] }),
        );
        container.innerHTML = await renderToHydratableString(view, {});
        const before = [...container.querySelectorAll("i")];
        hydrate(view, container);
        expect([...container.querySelectorAll("i")]).toEqual(before);
        for (const next of lists) {
          list.value = [...next];
          await nextTick();
          expect(shown()).toBe(["first", ...next, "last"].join(" "));
        }
      });
    }
  }

  test("the mark of a fragment stands before its content, as after mount", async () => {
    const view = cc(() => jsx("p", { children: jsx(Fragment, { children: [word("a"), word("b")] }) }));
    const order = (root: HTMLElement): string =>
      [...root.querySelector("p")!.childNodes].map((one) => (one.nodeType === 8 ? "mark" : one.textContent)).join(" ");
    container.innerHTML = await renderToHydratableString(view, {});
    hydrate(view, container);
    const other = document.createElement("div");
    mount(view, other);
    expect(order(container)).toBe("mark a b");
    expect(order(other)).toBe(order(container));
  });
});
