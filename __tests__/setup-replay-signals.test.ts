/**
 * Setup replays keep component state in every build.
 *
 * `Activity` re-runs a component's setup when it shows it again. Before
 * 2.6.1, `signal()` returned its previous signal only in development (HMR
 * slots): in production the replay created new signals, so the kept DOM and
 * its handlers used the old state while replayed effects followed a fresh one.
 * These tests run without `__DEV__`, which is the production code path.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { getCurrentInstance, type ComponentInstance } from "../src/component/instance.ts";
import { onMounted } from "../src/component/lifecycle.ts";
import { Activity } from "../src/react/activity.ts";
import { effect, nextTick, signal, type Signal } from "../src/reactivity/index.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { mount } from "../src/renderer/mount.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import type { SinwanComponent } from "../src/types.ts";

const SIGNAL_SLOTS_KEY = Symbol.for("sinwan.signal_slots");

function slotCount(instance: ComponentInstance | null): number {
  const slots: unknown = instance ? Reflect.get(instance, SIGNAL_SLOTS_KEY) : undefined;
  if (slots && typeof slots === "object" && "signals" in slots && Array.isArray(slots.signals)) {
    return slots.signals.length;
  }
  return 0;
}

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
  Reflect.deleteProperty(globalThis, "__DEV__"); // production code path
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
});

describe("Activity hide/show keeps signals created in setup", () => {
  it("the replayed effects and the kept DOM share one state", async () => {
    const mode = signal<"visible" | "hidden">("visible");
    const seen: number[] = [];
    let created = 0;

    const Panel = cc(() => {
      const count = signal(0);
      created++;
      effect(() => {
        seen.push(count.value);
      });
      return jsx("button", {
        onclick: () => {
          count.value++;
        },
        children: () => count.value,
      });
    });

    const app = mount(
      cc(() => jsx(Activity, { mode: () => mode.value, children: jsx(Panel, {}) })),
      container,
    );
    const button = () => container.querySelector("button")!;

    button().click();
    button().click();
    await nextTick();
    expect(button().textContent).toBe("2");

    mode.value = "hidden";
    await nextTick();
    mode.value = "visible";
    await nextTick();
    expect(created).toBe(2); // setup ran again
    expect(seen.at(-1)).toBe(2); // the replayed effect sees the kept state

    button().click();
    await nextTick();
    expect(button().textContent).toBe("3");
    expect(seen.at(-1)).toBe(3); // and still follows it
    app.unmount();
  });
});

describe("only setup registers signal slots", () => {
  it("does not register signals created after setup under the same owner", async () => {
    const rows = signal([1, 2]);
    let owner: ComponentInstance | null = null;
    const made: Signal<number>[] = [];

    const List = cc(() => {
      owner = getCurrentInstance();
      signal("setup");
      onMounted(() => {
        made.push(signal(-1)); // lifecycle callback: not setup
      });
      return jsx("ul", {
        children: () =>
          rows.value.map((id) => {
            made.push(signal(id)); // a render after setup
            return jsx("li", { children: String(id) });
          }),
      });
    });

    const app = mount(List, container);
    rows.value = [1, 2, 3];
    await nextTick();
    rows.value = [4];
    await nextTick();

    expect(made.length).toBe(1 + 2 + 3 + 1); // onMounted + three renders
    expect(slotCount(owner)).toBe(1); // only the signal created in setup
    app.unmount();
  });

  it("does not register signals outside any component", () => {
    const outside = signal(1);
    expect(outside.value).toBe(1);
    expect(getCurrentInstance()).toBeNull();
  });

  it("registers the signals of a hydrated component's setup", () => {
    container.innerHTML = "<p>0</p>";
    let instance: ComponentInstance | null = null;
    const Hydrated: SinwanComponent = () => {
      instance = getCurrentInstance();
      signal(0);
      signal(1);
      return jsx("p", { children: "0" });
    };
    const app = hydrate(Hydrated, container);
    expect(slotCount(instance)).toBe(2);
    app.unmount();
  });
});
