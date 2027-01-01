import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { cc, inject, onMounted, onUnmounted, provide } from "../src/component/index.ts";
import { Dynamic, For, Index, Key, Match, Show, Switch } from "../src/control-flow/index.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { Fragment, jsx } from "../src/jsx/jsx-runtime.ts";
import { computed, nextTick, signal } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { _$bindText } from "../src/renderer/template-identity.ts";
import { renderToHydratableString } from "../src/server/index.ts";
import type { SinwanComponent, SinwanNode } from "../src/types.ts";
import { compiled } from "./late/tree.ts";

let container: HTMLElement;
beforeEach(() => {
  const win = new Window({ url: "http://localhost" });
  Reflect.set(win, "SyntaxError", SyntaxError);
  for (const name of ["Comment", "document", "DocumentFragment", "Element", "Node"] as const) Reflect.set(globalThis, name, win[name]);
  Reflect.set(globalThis, "window", win);
  container = document.createElement("div");
  document.body.append(container);
});
afterEach(() => mock.restore());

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

const NAME = Symbol("name");
const any = (value: unknown) => value as never;
type Step = ReturnType<typeof signal<number>>;
const log: string[] = [];
/** Shows what the component around it gives, and tells when it comes and goes. */
const Reader = cc<{ n: number }>((props) => {
  const name = inject<string>(NAME, "nobody");
  const { n } = props;
  onMounted(() => void log.push(`in ${n}`));
  onUnmounted(() => void log.push(`out ${n}`));
  return jsx("b", { children: `${name} ${n}` });
});
const reader = (n: number) => jsx(Reader as SinwanComponent<any>, { n });

/** What shows another component when `step` changes. */
const ways: Record<string, (step: Step) => unknown> = {
  "a getter": (step) => () => reader(step.value),
  "a getter of a getter": (step) => () => () => reader(step.value),
  "a getter that shows nothing at first": (step) => () => (step.value === 1 ? null : reader(step.value)),
  "a getter that shows a text at first": (step) => () => (step.value === 1 ? "one" : reader(step.value)),
  "a getter of a list": (step) => () => [reader(step.value), "z"],
  "a computed": (step) => computed(() => reader(step.value)),
  "a computed that holds a text at first": (step) => computed(() => (step.value === 1 ? "one" : reader(step.value))),
  Show: (step) => jsx(Show as any, { when: () => step.value > 1, fallback: () => reader(1), children: () => reader(2) }),
  For: (step) => jsx(For as any, { each: computed(() => [step.value]), children: (n: number) => reader(n) }),
  Index: (step) =>
    jsx(Index as any, { each: computed(() => [...Array(step.value).keys()]), children: (_n: unknown, at: number) => reader(at + 1) }),
  Key: (step) => jsx(Key as any, { when: () => step.value, children: (n: number) => reader(n) }),
  Switch: (step) =>
    jsx(Switch as any, {
      fallback: () => reader(1),
      children: [jsx(Match as any, { when: () => step.value > 1, children: () => reader(2) })],
    }),
  Dynamic: (step) => jsx(Dynamic as any, { component: () => (step.value === 1 ? "i" : Reader), n: 2, children: "one" }),
};
const places: Record<string, (value: unknown) => SinwanNode> = {
  "an element": (value) => jsx("div", { children: [jsx("i", { children: "x" }), any(value), " end"] }),
  "a fragment": (value) => jsx(Fragment, { children: [jsx("i", { children: "x" }), any(value)] }),
  "a compiled template": (value) => compiled("<div><i>x</i><!--s:0--></div>", [1], [value]),
  "a compiled binding": (value) => compiled("<div><i>x</i><!--s:0-->: </div>", [1], [_$bindText(() => any(value))]),
};

describe("what shows later in a hydrated page finds what the components around it give", () => {
  for (const [place, put] of Object.entries(places))
    test.each(Object.keys(ways))(`${place}: %s`, async (way) => {
      const make = (step: Step) =>
        cc(() => {
          provide(NAME, "Ada");
          return put(ways[way]?.(step));
        }) as SinwanComponent;
      const html = await onServer(() => renderToHydratableString(make(signal(1)), {}));
      container.innerHTML = html;
      const step = signal(1);
      const app = hydrate(make(step), container);
      step.value = 2;
      await nextTick();

      const other = document.createElement("div");
      document.body.append(other);
      const same = signal(1);
      const alone = mount(make(same), other);
      same.value = 2;
      await nextTick();
      expect(container.textContent).toContain("Ada 2");
      expect(container.textContent).toBe(other.textContent ?? "");
      alone.unmount();

      log.length = 0;
      app.unmount();
      expect(log).toContain("out 2");
    });
});
