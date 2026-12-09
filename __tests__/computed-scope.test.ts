import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { computed } from "../src/reactivity/computed.ts";
import { effect, setActiveEffectScope, type EffectScope } from "../src/reactivity/effect.ts";
import { nextTick } from "../src/reactivity/scheduler.ts";
import { signal } from "../src/reactivity/signal.ts";
import { mount } from "../src/renderer/mount.ts";

let container: HTMLElement;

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
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  setActiveEffectScope(null);
  container.remove();
});

describe("computed created in an effect scope", () => {
  it("stops tracking its sources when the scope is disposed and keeps its last value", () => {
    const scope: EffectScope = { effects: [] };
    setActiveEffectScope(scope);
    const source = signal(2);
    let runs = 0;
    const doubled = computed(() => {
      runs++;
      return source.value * 2;
    });
    setActiveEffectScope(null);
    expect(scope.effects.length).toBe(1);

    source.value = 3;
    expect(doubled.value).toBe(6);
    expect(runs).toBe(2);

    for (const dispose of scope.effects) dispose();
    source.value = 10;
    expect(doubled.value).toBe(6);
    expect(doubled.peek()).toBe(6);
    expect(runs).toBe(2);
  });

  it("keeps a computed created outside a scope live", () => {
    setActiveEffectScope(null);
    const source = signal(1);
    const plusOne = computed(() => source.value + 1);
    source.value = 5;
    expect(plusOne.value).toBe(6);
  });

  it("stops a component's computed over a module-level signal on unmount", async () => {
    const shared = signal(1);
    let runs = 0;
    const seen: number[] = [];
    const kept: { total?: { readonly value: number } } = {};
    const Total = cc(() => {
      const total = computed(() => {
        runs++;
        return shared.value * 10;
      });
      kept.total = total;
      effect(() => {
        seen.push(total.value);
      });
      return jsx("p", { children: () => total.value });
    });

    const app = mount(Total, container);
    expect(container.textContent).toBe("10");
    shared.value = 2;
    await nextTick();
    expect(container.textContent).toBe("20");
    expect(runs).toBe(2);

    app.unmount();
    shared.value = 3;
    shared.value = 4;
    await nextTick();
    expect(kept.total?.value).toBe(20);
    expect(runs).toBe(2);
    expect(seen).toEqual([10, 20]);
  });
});
