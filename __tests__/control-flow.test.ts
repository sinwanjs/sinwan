/**
 * SinwanJS Control Flow — Unit Tests
 *
 * Covers the public <Show> and <For> helpers added for 1.0.0.
 */

import { describe, it, expect, beforeEach } from "bun:test";
import { Window } from "happy-dom";
import { signal } from "../src/reactivity/signal.ts";
import { computed, nextTick } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { cc } from "../src/component/create.ts";
import { onMounted, onUnmounted } from "../src/component/lifecycle.ts";
import {
  Dynamic,
  For,
  Index,
  Key,
  Match,
  Portal,
  Show,
  Switch,
  Visible,
  Virtual,
} from "../src/component/control-flow.ts";
import type { SinwanElement } from "../src/types.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { renderToString } from "../src/server/renderer.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { streamPage, streamHydratablePage } from "../src/server/stream.ts";

let win: InstanceType<typeof Window>;
let doc: Document;
let container: HTMLElement;

beforeEach(() => {
  win = new Window({ url: "http://localhost" });
  doc = win.document as unknown as Document;
  (globalThis as any).document = doc;
  (globalThis as any).window = win;

  container = doc.createElement("div");
  doc.body.appendChild(container);
});

function el(
  tag: string | Function,
  props: Record<string, unknown> = {},
  ...children: any[]
): SinwanElement {
  const finalProps = { ...props };
  if (children.length > 0 || finalProps.children === undefined) {
    finalProps.children = children;
  }
  return { tag: tag as any, props: finalProps, children };
}

function byTag(parent: Node, tag: string): HTMLElement[] {
  return Array.from(
    (parent as HTMLElement).getElementsByTagName(tag),
  ) as unknown as HTMLElement[];
}

describe("list index accessor contracts", () => {
  it("keeps index accessors current through append, replace, and keyed reconciliation", async () => {
    const items = signal([
      { id: 1, label: "one" },
      { id: 2, label: "two" },
    ]);
    const indices = new Map<number, () => number>();
    const App = cc(() =>
      For({
        each: items,
        by: (item) => item.id,
        children: (item, index) => {
          indices.set(item.id, index);
          return jsx("span", { children: `${index()}:${item.label}` });
        },
      }),
    );
    const app = mount(App, container);
    try {
      expect(container.textContent).toBe("0:one1:two");
      items.value = [...items.value, { id: 3, label: "three" }];
      await nextTick();
      expect(indices.get(3)!()).toBe(2);
      items.value = [
        { id: 4, label: "four" },
        items.value[2]!,
        items.value[0]!,
      ];
      await nextTick();
      expect(indices.get(4)!()).toBe(0);
      expect(indices.get(3)!()).toBe(1);
      expect(indices.get(1)!()).toBe(2);
      items.value = [
        { id: 4, label: "FOUR" },
        items.value[1]!,
        items.value[2]!,
      ];
      await nextTick();
      expect(container.textContent).toContain("0:FOUR");
    } finally {
      app.unmount();
    }
  });

  for (const virtual of [false, true]) {
    it(`exposes nested ${virtual ? "Virtual" : "For"} indices to Switch predicates`, () => {
      const props = {
        each: ["zero", "one"],
        children: (item: string, index: () => number) =>
          Match({ when: index() === 1, children: item }),
      };
      const App = cc(() =>
        Switch({
          children: virtual
            ? Virtual({ ...props, itemHeight: 10, containerHeight: 10 })
            : For(props),
        }),
      );
      const app = mount(App, container);
      expect(container.textContent).toBe("one");
      app.unmount();
    });
  }

  it("renders Virtual indices through all server serializers", async () => {
    const App = cc(() =>
      Virtual({
        each: ["zero", "one", "two"],
        itemHeight: 10,
        containerHeight: 20,
        overscan: 0,
        children: (item, index) =>
          jsx("span", { children: `${index()}:${item}` }),
      }),
    );
    const results = [
      await renderToString(App({})),
      await renderToHydratableString(App),
      await new Response(streamPage(App, {})).text(),
      await new Response(streamHydratablePage(App)).text(),
    ];
    for (const html of results) {
      expect(html).toContain("0:zero");
      expect(html).toContain("1:one");
      expect(html).not.toContain("2:two");
    }
  });

  for (const hydration of [false, true]) {
    it(`reads Virtual indices during initial rendering and scrolling, hydration=${hydration}`, async () => {
      const App = cc(() =>
        Virtual({
          each: ["zero", "one", "two", "three"],
          itemHeight: 10,
          containerHeight: 20,
          overscan: 0,
          children: (item, index) =>
            jsx("span", { children: `${index()}:${item}` }),
        }),
      );
      if (hydration) container.innerHTML = await renderToHydratableString(App);
      const app = hydration ? hydrate(App, container) : mount(App, container);
      try {
        expect(container.textContent).toBe("0:zero1:one");
        const viewport = container.querySelector("div")!;
        viewport.scrollTop = 20;
        viewport.dispatchEvent(new (win as any).Event("scroll") as Event);
        await nextTick();
        expect(container.textContent).toBe("2:two3:three");
      } finally {
        app.unmount();
      }
    });
  }
});

describe("Show", () => {
  it("swaps truthy and fallback branches reactively", async () => {
    const visible = signal(false);

    const App = cc(() =>
      el(
        "section",
        {},
        el(Show, {
          when: visible,
          fallback: el("p", { id: "fallback" }, "hidden"),
          children: el("strong", { id: "truthy" }, "visible"),
        }),
      ),
    );

    mount(App, container);
    expect(container.textContent).toBe("hidden");
    expect(byTag(container, "strong").length).toBe(0);

    visible.value = true;
    await nextTick();
    expect(container.textContent).toBe("visible");
    expect(byTag(container, "p").length).toBe(0);

    visible.value = false;
    await nextTick();
    expect(container.textContent).toBe("hidden");
  });

  it("passes the non-null value to function children", async () => {
    const name = signal<string | null>("Ada");

    const App = cc(() =>
      el(Show, {
        when: name,
        fallback: "empty",
        children: (value: string) => el("span", {}, value.toUpperCase()),
      }),
    );

    mount(App, container);
    expect(container.textContent).toBe("ADA");

    name.value = null;
    await nextTick();
    expect(container.textContent).toBe("empty");

    name.value = "Linus";
    await nextTick();
    expect(container.textContent).toBe("LINUS");
  });

  it("unmounts the old branch and mounts newly inserted component subtrees", async () => {
    const visible = signal(false);
    const log: string[] = [];

    const Child = cc(() => {
      onMounted(() => log.push("mounted"));
      onUnmounted(() => log.push("unmounted"));
      return el("span", {}, "child");
    });

    const App = cc(() =>
      el(Show, {
        when: visible,
        fallback: "empty",
        children: { tag: Child, props: {}, children: [] },
      }),
    );

    mount(App, container);
    expect(log).toEqual([]);
    expect(container.textContent).toBe("empty");

    visible.value = true;
    await nextTick();
    expect(container.textContent).toBe("child");
    expect(log).toEqual(["mounted"]);

    visible.value = false;
    await nextTick();
    expect(container.textContent).toBe("empty");
    expect(log).toEqual(["mounted", "unmounted"]);
  });
});

describe("For", () => {
  it("renders fallback for empty lists", async () => {
    const items = signal<string[]>([]);

    const App = cc(() =>
      el(
        "ul",
        {},
        el(For, {
          each: items,
          fallback: el("li", { id: "empty" }, "empty"),
          children: (item: string) => el("li", {}, item),
        }),
      ),
    );

    mount(App, container);
    expect(container.textContent).toBe("empty");

    items.value = ["A"];
    await nextTick();
    expect(container.textContent).toBe("A");

    items.value = [];
    await nextTick();
    expect(container.textContent).toBe("empty");
  });

  it("does not stack For fallback when the list stays empty across effect re-runs", async () => {
    // DataTable filter: each={(revision, rows)} re-runs while rows stay [].
    const items = signal<string[]>(["A"]);
    const tick = signal(0);

    const App = cc(() =>
      el(
        "ul",
        {},
        el(For, {
          each: () => (tick.value, items.value),
          fallback: el("li", { "data-slot": "empty" }, "No results."),
          children: (item: string) => el("li", {}, item),
        }),
      ),
    );

    mount(App, container);
    expect(container.textContent).toBe("A");

    items.value = [];
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(1);

    tick.value = 1;
    await nextTick();
    tick.value = 2;
    await nextTick();
    tick.value = 3;
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(1);
    expect(container.textContent).toBe("No results.");
  });

  it("does not stack Index fallback when the list stays empty across effect re-runs", async () => {
    const items = signal<string[]>(["A"]);
    const tick = signal(0);

    const App = cc(() =>
      el(
        "ul",
        {},
        el(Index, {
          each: () => (tick.value, items.value),
          fallback: el("li", { "data-slot": "empty" }, "No results."),
          children: (item: { (): string }) => el("li", {}, () => item()),
        }),
      ),
    );

    mount(App, container);
    expect(container.textContent).toBe("A");

    items.value = [];
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(1);

    tick.value = 1;
    await nextTick();
    tick.value = 2;
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(1);
    expect(container.textContent).toBe("No results.");
  });

  it("renders, reorders, inserts, removes, and updates keyed rows", async () => {
    type Item = { id: string; label: string };
    const a = { id: "a", label: "A" };
    const b = { id: "b", label: "B" };
    const c = { id: "c", label: "C" };
    const items = signal<Item[]>([a, b]);
    const clicked: string[] = [];
    const lifecycle: string[] = [];

    const Row = cc<{
      item: Item;
      index: number;
    }>((props) => {
      onMounted(() => lifecycle.push(`mounted:${props.item.id}`));
      onUnmounted(() => lifecycle.push(`unmounted:${props.item.id}`));
      return el(
        "li",
        {
          "data-id": props.item.id,
          onClick: () => clicked.push(`${props.item.id}:${props.index}`),
        },
        props.item.label,
      );
    });

    const App = cc(() =>
      el(
        "ul",
        {},
        el(For, {
          each: items,
          by: (item: Item) => item.id,
          children: (item: Item, index: () => number) => ({
            tag: Row,
            props: { item, index },
            children: [],
          }),
        }),
      ),
    );

    mount(App, container);
    let rows = byTag(container, "li");
    const firstA = rows[0]!;
    expect(rows.map((row) => row.textContent)).toEqual(["A", "B"]);
    expect(lifecycle).toEqual(["mounted:a", "mounted:b"]);

    items.value = [b, a, c];
    await nextTick();
    rows = byTag(container, "li");
    expect(rows.map((row) => row.getAttribute("data-id"))).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(rows[1]).toBe(firstA);
    rows[1]!.click();
    expect(clicked).toEqual(["a:1"]);
    expect(lifecycle).toEqual(["mounted:a", "mounted:b", "mounted:c"]);

    items.value = [b, { id: "a", label: "A2" }];
    await nextTick();
    rows = byTag(container, "li");
    expect(rows.map((row) => row.textContent)).toEqual(["B", "A2"]);
    expect(rows[1]).not.toBe(firstA);
    expect(lifecycle).toEqual([
      "mounted:a",
      "mounted:b",
      "mounted:c",
      "unmounted:a",
      "unmounted:c",
      "mounted:a",
    ]);
  });

  it("swaps two keyed rows via O(1) fast-path without re-mounting", async () => {
    type Item = { id: string; label: string };
    const a = { id: "a", label: "A" };
    const b = { id: "b", label: "B" };
    const c = { id: "c", label: "C" };
    const items = signal<Item[]>([a, b, c]);
    const lifecycle: string[] = [];

    const Row = cc<{ item: Item }>(({ item }) => {
      onMounted(() => lifecycle.push(`mounted:${item.id}`));
      onUnmounted(() => lifecycle.push(`unmounted:${item.id}`));
      return el("li", { "data-id": item.id }, item.label);
    });

    const App = cc(() =>
      el(
        "ul",
        {},
        el(For, {
          each: items,
          by: (item: Item) => item.id,
          children: (item: Item) => el(Row, { item }),
        }),
      ),
    );

    mount(App, container);
    let rows = byTag(container, "li");
    const firstA = rows[0]!;
    const firstB = rows[1]!;
    const firstC = rows[2]!;
    expect(rows.map((r) => r.textContent)).toEqual(["A", "B", "C"]);
    expect(lifecycle).toEqual(["mounted:a", "mounted:b", "mounted:c"]);

    // Swap a and b by exchanging references in a new array
    items.value = [b, a, c];
    await nextTick();
    rows = byTag(container, "li");
    expect(rows.map((r) => r.getAttribute("data-id"))).toEqual(["b", "a", "c"]);
    expect(rows[0]).toBe(firstB);
    expect(rows[1]).toBe(firstA);
    expect(rows[2]).toBe(firstC);
    // No extra unmount/mount should happen for a pure swap
    expect(lifecycle).toEqual(["mounted:a", "mounted:b", "mounted:c"]);
  });

  it("renders keyed rows in correct order on initial create from empty", async () => {
    type Item = { id: string; label: string };
    const items = signal<Item[]>([]);

    const App = cc(() =>
      el(
        "ul",
        {},
        el(For, {
          each: items,
          by: (item: Item) => item.id,
          children: (item: Item) =>
            el("li", { "data-id": item.id }, item.label),
        }),
      ),
    );

    mount(App, container);
    expect(container.textContent).toBe("");

    items.value = [
      { id: "1", label: "One" },
      { id: "2", label: "Two" },
      { id: "3", label: "Three" },
    ];
    await nextTick();
    const rows = byTag(container, "li");
    expect(rows.map((r) => r.getAttribute("data-id"))).toEqual(["1", "2", "3"]);
    expect(rows.map((r) => r.textContent)).toEqual(["One", "Two", "Three"]);
  });

  it("works with Show fallback when list toggles empty/non-empty", async () => {
    type Item = { id: string; label: string };
    const items = signal<Item[]>([]);
    const isEmpty = computed(() => items.value.length === 0);

    const App = cc(() =>
      el(
        "ul",
        {},
        el(Show, {
          when: isEmpty,
          fallback: el(For, {
            each: items,
            by: (item: Item) => item.id,
            children: (item: Item) =>
              el("li", { "data-id": item.id }, item.label),
          }),
          children: el("li", { id: "empty" }, "No todos yet!"),
        }),
      ),
    );

    mount(App, container);
    expect(container.textContent).toBe("No todos yet!");
    expect(byTag(container, "li").length).toBe(1);

    items.value = [{ id: "a", label: "A" }];
    await nextTick();
    expect(container.textContent).toBe("A");
    expect(
      byTag(container, "li").map((row) => row.getAttribute("data-id")),
    ).toEqual(["a"]);

    items.value = [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ];
    await nextTick();
    expect(byTag(container, "li").map((row) => row.textContent)).toEqual([
      "A",
      "B",
    ]);

    items.value = [];
    await nextTick();
    expect(container.textContent).toBe("No todos yet!");
    expect(byTag(container, "li").length).toBe(1);
  });

  it("restores nested Show groups after For fragment mount (sidebar filter)", async () => {
    type Item = { id: string; label: string; group: string };
    const query = signal("");
    const catalog: Item[] = [
      { id: "a1", label: "Alpha", group: "A" },
      { id: "a2", label: "Amber", group: "A" },
      { id: "b1", label: "Beta", group: "B" },
    ];
    const groups = ["A", "B"] as const;

    function itemsFor(group: string): Item[] {
      const needle = query.value.trim().toLowerCase();
      return catalog.filter(
        (item) =>
          item.group === group &&
          (needle.length === 0 || item.label.toLowerCase().includes(needle)),
      );
    }

    const App = cc(() =>
      el(
        "nav",
        {},
        el(For, {
          each: () => [...groups],
          children: (group: string) =>
            el(Show, {
              when: () => itemsFor(group).length > 0,
              children: el(
                "section",
                { "data-group": group },
                el(For, {
                  each: () => itemsFor(group),
                  by: (item: Item) => item.id,
                  children: (item: Item) =>
                    el("a", { "data-id": item.id }, item.label),
                }),
              ),
            }),
        }),
      ),
    );

    mount(App, container);
    expect(
      [...container.querySelectorAll("a")].map((n) => n.textContent),
    ).toEqual(["Alpha", "Amber", "Beta"]);

    query.value = "zz";
    await nextTick();
    expect(container.querySelectorAll("a").length).toBe(0);
    expect(container.querySelectorAll("section").length).toBe(0);

    query.value = "";
    await nextTick();
    expect(
      [...container.querySelectorAll("a")].map((n) => n.textContent),
    ).toEqual(["Alpha", "Amber", "Beta"]);
    expect(
      [...container.querySelectorAll("section")].map((n) =>
        n.getAttribute("data-group"),
      ),
    ).toEqual(["A", "B"]);

    query.value = "Beta";
    await nextTick();
    expect(
      [...container.querySelectorAll("a")].map((n) => n.textContent),
    ).toEqual(["Beta"]);
    expect(container.querySelectorAll("section").length).toBe(1);

    query.value = "";
    await nextTick();
    expect(
      [...container.querySelectorAll("a")].map((n) => n.textContent),
    ).toEqual(["Alpha", "Amber", "Beta"]);
  });

  it("keeps a replaced tail in list order", async () => {
    const items = signal([1, 2, 3]);
    const App = cc(() =>
      el(For, {
        each: items,
        children: (item: number) => el("span", {}, String(item)),
      }),
    );
    mount(App, container);
    expect(byTag(container, "span").map((node) => node.textContent)).toEqual([
      "1",
      "2",
      "3",
    ]);

    items.value = [1, 4, 5];
    await nextTick();
    expect(byTag(container, "span").map((node) => node.textContent)).toEqual([
      "1",
      "4",
      "5",
    ]);

    items.value = [1, 2, 3, 4];
    await nextTick();
    items.value = [1, 8, 9, 4];
    await nextTick();
    expect(byTag(container, "span").map((node) => node.textContent)).toEqual([
      "1",
      "8",
      "9",
      "4",
    ]);
  });

  it("updates a computed row after the list fragment is attached", async () => {
    const items = signal([1]);
    const label = signal(0);
    const App = cc(() =>
      el(For, {
        each: items,
        children: (item: number) =>
          computed(() => el("span", {}, `${item}:${label.value}`)),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("1:0");

    label.value = 4;
    await nextTick();
    expect(container.textContent).toBe("1:4");

    items.value = [1, 2];
    await nextTick();
    expect(byTag(container, "span").map((node) => node.textContent)).toEqual([
      "1:4",
      "2:4",
    ]);
    label.value = 7;
    await nextTick();
    expect(byTag(container, "span").map((node) => node.textContent)).toEqual([
      "1:7",
      "2:7",
    ]);
  });

  it("inserts a promised row after the list fragment is attached", async () => {
    const items = signal([1, 2]);
    const App = cc(() =>
      el(For, {
        each: items,
        children: (item: number) =>
          Promise.resolve(el("span", {}, String(item))),
      }),
    );
    mount(App, container);
    await nextTick();
    expect(byTag(container, "span").map((node) => node.textContent)).toEqual([
      "1",
      "2",
    ]);
  });
});

describe("Switch/Match", () => {
  it("renders the first truthy match and then fallback", async () => {
    const status = signal<"idle" | "loading" | "done">("idle");

    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "fallback"),
        children: [
          el(Match, {
            when: computed(() => status.value === "loading"),
            children: el("p", {}, "loading"),
          }),
          el(Match, {
            when: computed(() => status.value === "done"),
            children: (value: boolean) => el("p", {}, value ? "done" : "nope"),
          }),
        ],
      }),
    );

    mount(App, container);
    expect(container.textContent).toBe("fallback");

    status.value = "loading";
    await nextTick();
    expect(container.textContent).toBe("loading");

    status.value = "done";
    await nextTick();
    expect(container.textContent).toBe("done");
  });

  it("renders Match elements nested inside other control flow components", async () => {
    const list = signal([0, 1, 2, 3]);
    const target = signal(2);
    const showMatch = signal(true);

    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "fallback"),
        children: [
          el(Show, {
            when: showMatch,
            children: el(For, {
              each: list,
              children: (n: number) =>
                el(Match, {
                  when: () => n === target.value,
                  children: el("p", {}, `Count is ${n}`),
                }),
            }),
          }),
          el(Match, {
            when: true,
            children: "Outer Match",
          }),
        ],
      }),
    );

    mount(App, container);
    expect(container.textContent).toBe("Count is 2");

    target.value = 1;
    await nextTick();
    expect(container.textContent).toBe("Count is 1");

    showMatch.value = false;
    await nextTick();
    expect(container.textContent).toBe("Outer Match");

    showMatch.value = true;
    target.value = 5; // Not in list
    await nextTick();
    expect(container.textContent).toBe("Outer Match");
  });

  it("renders fallback when top-level when prop is falsy", () => {
    const App = cc(() =>
      el(Switch, {
        when: false,
        fallback: el("p", {}, "gated-fallback"),
        children: el(Match, { when: true, children: "match" }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("gated-fallback");
  });

  it("finds truthy match inside nested Show fallback", () => {
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "switch-fallback"),
        children: el(Show, {
          when: false,
          fallback: el("p", {}, "show-fallback"),
          children: "show-content",
        }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("show-fallback");
  });

  it("finds truthy match inside nested Index", () => {
    const items = signal(["a", "b", "c"]);
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "switch-fallback"),
        children: el(Index, {
          each: items,
          children: (item: () => string, i: number) =>
            i === 1 ? el("p", {}, `idx-${item()}`) : null,
        }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("idx-b");
  });

  it("finds truthy match inside nested Key", () => {
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "switch-fallback"),
        children: el(Key, { when: "k1", children: el("p", {}, "key-content") }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("key-content");
  });

  it("finds truthy match inside nested Dynamic", () => {
    const Comp = cc(() => el("p", {}, "dynamic-content"));
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "switch-fallback"),
        children: el(Dynamic, { component: Comp }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("dynamic-content");
  });

  it("finds truthy match inside nested Virtual", () => {
    const items = signal([1, 2, 3]);
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "switch-fallback"),
        children: el(Virtual, {
          each: items,
          children: (n: number) => el("p", {}, `v-${n}`),
        }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("v-1");
  });

  it("finds truthy match inside nested Virtual fallback when list is empty", () => {
    const items: number[] = [];
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "switch-fallback"),
        children: el(Virtual, {
          each: items,
          fallback: el("p", {}, "virtual-fallback"),
          children: (n: number) => el("p", {}, `v-${n}`),
        }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("virtual-fallback");
  });

  it("finds truthy match inside nested arrays", () => {
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "switch-fallback"),
        children: [[null, el("p", {}, "array-match")]],
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("array-match");
  });
});

describe("Index", () => {
  it("keeps rows mounted by index while item accessors update", async () => {
    const items = signal([{ label: "A" }, { label: "B" }]);
    const lifecycle: string[] = [];

    const Row = cc<{
      item: { label: string };
      index: number;
    }>((props) => {
      const label = computed(() => props.item.label);
      onMounted(() => lifecycle.push(`mounted:${props.index}`));
      onUnmounted(() => lifecycle.push(`unmounted:${props.index}`));
      return el("li", { "data-index": props.index }, label as any);
    });

    const App = cc(() =>
      el(
        "ul",
        {},
        el(Index, {
          each: items,
          fallback: el("li", {}, "empty"),
          children: (item: () => { label: string }, index: number) => ({
            tag: Row,
            props: { item, index },
            children: [],
          }),
        }),
      ),
    );

    mount(App, container);
    let rows = byTag(container, "li");
    const firstRow = rows[0]!;
    expect(rows.map((row) => row.textContent)).toEqual(["A", "B"]);
    expect(lifecycle).toEqual(["mounted:0", "mounted:1"]);

    items.value = [{ label: "A2" }, { label: "B2" }];
    await nextTick();
    rows = byTag(container, "li");
    expect(rows[0]).toBe(firstRow);
    expect(rows.map((row) => row.textContent)).toEqual(["A2", "B2"]);
    expect(lifecycle).toEqual(["mounted:0", "mounted:1"]);

    items.value = [];
    await nextTick();
    expect(container.textContent).toBe("empty");
    expect(lifecycle).toEqual([
      "mounted:0",
      "mounted:1",
      "unmounted:0",
      "unmounted:1",
    ]);
  });

  it("updates a computed row after the index fragment is attached", async () => {
    const items = signal(["a"]);
    const n = signal(0);
    const App = cc(() =>
      el(Index, {
        each: items,
        children: (item: () => string) =>
          computed(() => el("span", {}, `${item()}:${n.value}`)),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("a:0");
    n.value = 3;
    await nextTick();
    expect(container.textContent).toBe("a:3");
  });
});

describe("Key", () => {
  it("remounts its subtree when the key changes", async () => {
    const id = signal("a");
    const lifecycle: string[] = [];

    const Child = cc<{ id: string }>(({ id }) => {
      onMounted(() => lifecycle.push(`mounted:${id}`));
      onUnmounted(() => lifecycle.push(`unmounted:${id}`));
      return el("span", {}, id);
    });

    const App = cc(() =>
      el(Key, {
        when: id,
        children: (value: string) => ({
          tag: Child,
          props: { id: value },
          children: [],
        }),
      }),
    );

    mount(App, container);
    expect(container.textContent).toBe("a");
    expect(lifecycle).toEqual(["mounted:a"]);

    id.value = "b";
    await nextTick();
    expect(container.textContent).toBe("b");
    expect(lifecycle).toEqual(["mounted:a", "unmounted:a", "mounted:b"]);
  });
});

describe("Dynamic", () => {
  it("remounts when the dynamic tag changes", async () => {
    const tag = signal<"button" | "a">("button");

    const App = cc(() =>
      el(Dynamic, {
        component: tag,
        href: "/next",
        children: "Go",
      }),
    );

    mount(App, container);
    expect(byTag(container, "button").length).toBe(1);
    expect(container.textContent).toBe("Go");

    tag.value = "a";
    await nextTick();
    expect(byTag(container, "button").length).toBe(0);
    expect(byTag(container, "a")[0]!.getAttribute("href")).toBe("/next");
  });
});

describe("Visible", () => {
  it("toggles display without unmounting children", async () => {
    const visible = signal(false);
    const lifecycle: string[] = [];

    const Child = cc(() => {
      onMounted(() => lifecycle.push("mounted"));
      onUnmounted(() => lifecycle.push("unmounted"));
      return el("span", {}, "child");
    });

    const App = cc(() =>
      el(
        Visible,
        { when: visible, as: "div", class: "panel" },
        { tag: Child, props: {}, children: [] },
      ),
    );

    mount(App, container);
    const panel = byTag(container, "div")[0]!;
    expect(panel.style.display).toBe("none");
    expect(lifecycle).toEqual(["mounted"]);

    visible.value = true;
    await nextTick();
    expect(panel.style.display).toBe("");
    expect(lifecycle).toEqual(["mounted"]);
  });
});

describe("Portal", () => {
  it("renders into a target and cleans up on unmount", () => {
    const target = doc.createElement("div");
    doc.body.appendChild(target);

    const App = cc(() =>
      el(
        "section",
        {},
        el(Portal, { mount: target, children: el("span", {}, "ported") }),
      ),
    );

    const app = mount(App, container);
    expect(container.textContent).toBe("");
    expect(target.textContent).toBe("ported");

    app.unmount();
    expect(target.textContent).toBe("");
  });

  it("renders children in the target's namespace, not the placeholder's", () => {
    const SVG = "http://www.w3.org/2000/svg";
    const htmlTarget = doc.createElement("div");
    const svgTarget = doc.createElementNS(SVG, "svg");
    doc.body.appendChild(htmlTarget);
    doc.body.appendChild(svgTarget);

    const App = cc(() =>
      el(
        "div",
        {},
        el("svg", {}, el(Portal, { mount: htmlTarget, children: el("div", { id: "html-label" }, "label") })),
        el(Portal, { mount: svgTarget, children: el("circle", { id: "svg-dot", r: 2 }) }),
      ),
    );

    const app = mount(App, container);
    expect(htmlTarget.querySelector("#html-label")?.namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    expect(svgTarget.querySelector("#svg-dot")?.namespaceURI).toBe(SVG);
    app.unmount();
  });

  it("does not remount children when a descendant signal changes", async () => {
    const target = doc.createElement("div");
    doc.body.appendChild(target);
    const label = signal("one");
    const tick = signal(0);

    const App = cc(() =>
      el(Portal, {
        mount: () => {
          tick.value;
          return target;
        },
        children: el("span", {
          id: "ported",
          "data-label": () => label.value,
        }),
      }),
    );

    mount(App, container);
    const first = target.querySelector("#ported");
    expect(first).toBeTruthy();
    expect(first!.getAttribute("data-label")).toBe("one");

    label.value = "two";
    await nextTick();
    expect(target.querySelector("#ported")).toBe(first);
    expect(first!.getAttribute("data-label")).toBe("two");

    tick.value += 1;
    await nextTick();
    expect(target.querySelector("#ported")).toBe(first);
    expect(first!.getAttribute("data-label")).toBe("two");
  });
});

describe("Virtual", () => {
  it("renders only visible items on initial mount", async () => {
    const items = signal(Array.from({ length: 100 }, (_, i) => `item-${i}`));

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 200,
        overscan: 2,
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    const rows = byTag(container, "div");
    // Container + content wrapper + 6 visible rows (0..5)
    // container(1) + content(1) + rows(6) = 8 divs
    expect(rows.length).toBe(8);

    const rowEls = rows.filter((r) => r.classList.contains("row"));
    expect(rowEls.length).toBe(6);
    expect(rowEls[0]!.textContent).toBe("item-0");
    expect(rowEls[5]!.textContent).toBe("item-5");
  });

  it("updates visible items on scroll", async () => {
    const items = signal(Array.from({ length: 100 }, (_, i) => `item-${i}`));

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 200,
        overscan: 2,
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    const virtualContainer = Array.from(container.children).find(
      (c) => (c as any).style?.overflow === "auto",
    ) as HTMLElement;
    expect(virtualContainer).toBeTruthy();

    virtualContainer.scrollTop = 400;
    virtualContainer.dispatchEvent(new (win as any).Event("scroll") as Event);
    await nextTick();

    const rows = byTag(container, "div").filter((r) =>
      r.classList.contains("row"),
    );
    // scrollTop=400 => startIndex=floor(400/50)=8, endIndex=ceil((400+200)/50)=12
    // with overscan 2: start=6, end=14 => 8 items (6..13)
    expect(rows.length).toBe(8);
    expect(rows[0]!.textContent).toBe("item-6");
    expect(rows[7]!.textContent).toBe("item-13");
  });

  it("renders fallback when list is empty", async () => {
    const items = signal<string[]>([]);

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 200,
        fallback: el("p", { id: "empty" }, "No items"),
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    expect(container.textContent).toBe("No items");
    expect(doc.getElementById("empty")).toBeTruthy();
  });

  it("does not stack Virtual fallback when the list stays empty across effect re-runs", async () => {
    const items = signal<string[]>(["A"]);
    const tick = signal(0);

    const App = cc(() =>
      el(Virtual, {
        each: () => (tick.value, items.value),
        itemHeight: 50,
        containerHeight: 200,
        fallback: el("div", { "data-slot": "empty" }, "No results."),
        children: (item: string) => el("div", { "data-slot": "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();
    expect(container.textContent).toContain("A");

    items.value = [];
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(1);

    tick.value = 1;
    await nextTick();
    tick.value = 2;
    await nextTick();
    tick.value = 3;
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(1);
    expect(container.textContent).toBe("No results.");

    items.value = ["B"];
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(0);
    expect(container.querySelectorAll('[data-slot="row"]').length).toBe(1);
    expect(container.textContent).toBe("B");

    // Filter empty → clear → filter empty again must remount fallback.
    items.value = [];
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(1);
    expect(container.textContent).toBe("No results.");
  });

  it("unmounts a parked Virtual fallback with the list", async () => {
    const items = signal<string[]>([]);
    const log: string[] = [];
    const Empty = cc(() => {
      onUnmounted(() => log.push("fallback unmounted"));
      return el("p", { "data-slot": "empty" }, "No results.");
    });

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 200,
        fallback: el(Empty),
        children: (item: string) => el("div", { "data-slot": "row" }, item),
      }),
    );

    const app = mount(App, container);
    await nextTick();
    expect(container.textContent).toBe("No results.");

    items.value = ["A"];
    await nextTick();
    expect(container.textContent).toBe("A");
    expect(log).toEqual([]);

    app.unmount();
    expect(log).toEqual(["fallback unmounted"]);
  });

  it("unmounts the Virtual fallback when children stop being a renderer", async () => {
    const hasRenderer = signal(true);
    const log: string[] = [];
    const Empty = cc(() => {
      onUnmounted(() => log.push("fallback unmounted"));
      return el("p", { "data-slot": "empty" }, "No results.");
    });
    const renderRow = (item: string) => el("div", { "data-slot": "row" }, item);

    const items = signal<string[]>([]);
    const App = cc(() =>
      Virtual({
        each: items,
        itemHeight: 50,
        containerHeight: 200,
        fallback: el(Empty),
        get children() {
          return hasRenderer.value ? renderRow : undefined;
        },
      }),
    );

    mount(App, container);
    await nextTick();
    expect(container.textContent).toBe("No results.");

    hasRenderer.value = false;
    await nextTick();
    expect(container.textContent).toBe("");
    expect(log).toEqual(["fallback unmounted"]);

    hasRenderer.value = true;
    await nextTick();
    expect(container.querySelectorAll('[data-slot="empty"]').length).toBe(1);

    items.value = ["A"];
    await nextTick();
    expect(container.querySelectorAll('[data-slot="row"]').length).toBe(1);

    hasRenderer.value = false;
    await nextTick();
    expect(container.querySelectorAll('[data-slot="row"]').length).toBe(0);
    expect(container.textContent).toBe("");
  });

  it("updates visible window when list changes", async () => {
    const items = signal(Array.from({ length: 20 }, (_, i) => `item-${i}`));

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 200,
        overscan: 0,
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    let rows = byTag(container, "div").filter((r) =>
      r.classList.contains("row"),
    );
    expect(rows.length).toBe(4);
    expect(rows[0]!.textContent).toBe("item-0");

    items.value = Array.from({ length: 50 }, (_, i) => `new-${i}`);
    await nextTick();

    rows = byTag(container, "div").filter((r) => r.classList.contains("row"));
    expect(rows.length).toBe(4);
    expect(rows[0]!.textContent).toBe("new-0");
  });

  it("positions items with absolute positioning", async () => {
    const items = signal(["a", "b", "c"]);

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 200,
        overscan: 0,
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    const rows = byTag(container, "div").filter((r) =>
      r.classList.contains("row"),
    );
    expect(rows.length).toBe(3);
    expect(rows[0]!.style.position).toBe("absolute");
    expect(rows[0]!.style.top).toBe("0px");
    expect(rows[1]!.style.top).toBe("50px");
    expect(rows[2]!.style.top).toBe("100px");
  });

  it("reuses keyed items when scrolling", async () => {
    type Item = { id: string; label: string };
    const data = Array.from({ length: 20 }, (_, i) => ({
      id: String(i),
      label: `item-${i}`,
    }));
    const items = signal<Item[]>(data);
    const mountedIds: string[] = [];

    const Row = cc<{ item: Item }>(({ item }) => {
      onMounted(() => mountedIds.push(item.id));
      return el("div", { class: "row" }, item.label);
    });

    const App = cc(() =>
      el(Virtual, {
        each: items,
        by: (item: Item) => item.id,
        itemHeight: 50,
        containerHeight: 200,
        overscan: 2,
        children: (item: Item) => el(Row, { item }),
      }),
    );

    mount(App, container);
    await nextTick();

    // scrollTop=0, overscan=2 => items 0..5 visible
    expect(mountedIds).toEqual(["0", "1", "2", "3", "4", "5"]);

    const virtualContainer = Array.from(container.children).find(
      (c) => (c as any).style?.overflow === "auto",
    ) as HTMLElement;
    // scroll to show items 0..7 (overlap 0..5 reused, 6..7 new)
    virtualContainer.scrollTop = 100;
    virtualContainer.dispatchEvent(new (win as any).Event("scroll") as Event);
    await nextTick();

    expect(mountedIds).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
  });

  it("clamps overscan at start boundary so window does not exceed list length", async () => {
    const items = signal(Array.from({ length: 10 }, (_, i) => `item-${i}`));

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 100,
        overscan: 5,
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    const rows = byTag(container, "div").filter((r) =>
      r.classList.contains("row"),
    );
    // scrollTop=0, container fits 2 items, overscan=5
    // startIndex = max(0, 0-5) = 0, endIndex = min(10, 2+5) = 7
    expect(rows.length).toBe(7);
    expect(rows[0]!.textContent).toBe("item-0");
    expect(rows[6]!.textContent).toBe("item-6");
  });

  it("expands window symmetrically after scrolling with overscan", async () => {
    const items = signal(Array.from({ length: 100 }, (_, i) => `item-${i}`));

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 200,
        overscan: 3,
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    const virtualContainer = Array.from(container.children).find(
      (c) => (c as any).style?.overflow === "auto",
    ) as HTMLElement;
    expect(virtualContainer).toBeTruthy();

    virtualContainer.scrollTop = 500;
    virtualContainer.dispatchEvent(new (win as any).Event("scroll") as Event);
    await nextTick();

    const rows = byTag(container, "div").filter((r) =>
      r.classList.contains("row"),
    );
    // scrollTop=500 => startIndex=floor(500/50)=10
    // endIndex=ceil((500+200)/50)=14
    // with overscan 3: start=7, end=17 => 10 items (7..16)
    expect(rows.length).toBe(10);
    expect(rows[0]!.textContent).toBe("item-7");
    expect(rows[9]!.textContent).toBe("item-16");
  });

  it("enforces minRendered near start boundary", async () => {
    const items = signal(Array.from({ length: 100 }, (_, i) => `item-${i}`));

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 100,
        overscan: 0,
        minRendered: 8,
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    const rows = byTag(container, "div").filter((r) =>
      r.classList.contains("row"),
    );
    // Without minRendered: viewport fits 2 items (0..1)
    // With minRendered=8: expanded to 8 items (0..7)
    expect(rows.length).toBe(8);
    expect(rows[0]!.textContent).toBe("item-0");
    expect(rows[7]!.textContent).toBe("item-7");
  });

  it("enforces minRendered near end boundary", async () => {
    const items = signal(Array.from({ length: 10 }, (_, i) => `item-${i}`));

    const App = cc(() =>
      el(Virtual, {
        each: items,
        itemHeight: 50,
        containerHeight: 100,
        overscan: 0,
        minRendered: 8,
        children: (item: string) => el("div", { class: "row" }, item),
      }),
    );

    mount(App, container);
    await nextTick();

    const virtualContainer = Array.from(container.children).find(
      (c) => (c as any).style?.overflow === "auto",
    ) as HTMLElement;
    expect(virtualContainer).toBeTruthy();

    // Scroll to end: scrollTop = 300 (items 0..9, total height 500, container 100)
    virtualContainer.scrollTop = 300;
    virtualContainer.dispatchEvent(new (win as any).Event("scroll") as Event);
    await nextTick();

    const rows = byTag(container, "div").filter((r) =>
      r.classList.contains("row"),
    );
    // At end: visible items 6..9 (4 items), minRendered=8 => expand to 2..9 (8 items)
    expect(rows.length).toBe(8);
    expect(rows[0]!.textContent).toBe("item-2");
    expect(rows[7]!.textContent).toBe("item-9");
  });
});

// ─── findTruthyMatch and resolveSwitchContent edge cases ───────────────────

describe("findTruthyMatch edge cases", () => {
  it("returns undefined for array of nulls", () => {
    const { findTruthyMatch } = require("../src/component/control-flow.ts");
    expect(findTruthyMatch([null, null, false])).toBeUndefined();
  });

  it("continues past empty nested array to find match in sibling", () => {
    const { findTruthyMatch } = require("../src/component/control-flow.ts");
    const match = findTruthyMatch([[null, false], "found"]);
    expect(match).toBe("found");
  });

  it("finds match in nested Switch", () => {
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "outer-fallback"),
        children: el(Switch, {
          fallback: el("p", {}, "inner-fallback"),
          children: el(Match, { when: true, children: "inner-match" }),
        }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("inner-match");
  });

  it("returns undefined when Index children are all null", () => {
    const items = signal(["a", "b", "c"]);
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "index-fallback"),
        children: el(Index, {
          each: items,
          children: () => null,
        }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("index-fallback");
  });

  it("returns undefined when Dynamic component is falsy", () => {
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "dynamic-fallback"),
        children: el(Dynamic, { component: null }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("dynamic-fallback");
  });

  it("returns undefined when Dynamic expands to a falsy Match", () => {
    // cc components have arity > 0 so resolve() keeps the function identity
    // (zero-arity arrows are invoked by resolve and never reach createDynamicElement).
    const Comp = cc(() => Match({ when: false, children: "no" }));
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "dynamic-match-fallback"),
        children: el(Dynamic, { component: Comp }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("dynamic-match-fallback");
  });

  it("returns undefined when Virtual list is empty and no fallback", () => {
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "virtual-fallback"),
        children: el(Virtual, {
          each: [] as number[],
          children: (n: number) => el("p", {}, `v-${n}`),
        }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("virtual-fallback");
  });

  it("returns undefined when Virtual children all return null", () => {
    const items = signal([1, 2, 3]);
    const App = cc(() =>
      el(Switch, {
        fallback: el("p", {}, "virtual-null-fallback"),
        children: el(Virtual, {
          each: items,
          children: () => null,
        }),
      }),
    );
    mount(App, container);
    expect(container.textContent).toBe("virtual-null-fallback");
  });
});

describe("resolveSwitchContent direct calls", () => {
  it("returns fallback when top-level when is falsy", () => {
    const {
      resolveSwitchContent,
      Switch,
    } = require("../src/component/control-flow.ts");
    const element = Switch({
      when: false,
      fallback: el("p", {}, "gated"),
      children: el(Match, { when: true, children: "match" }),
    });
    const result = resolveSwitchContent(element);
    expect(result).toBeDefined();
  });

  it("returns match when top-level when is truthy", () => {
    const {
      resolveSwitchContent,
      Switch,
    } = require("../src/component/control-flow.ts");
    const element = Switch({
      when: true,
      fallback: el("p", {}, "gated"),
      children: el(Match, { when: true, children: "match-content" }),
    });
    const result = resolveSwitchContent(element);
    expect(result).toBeDefined();
  });
});

describe("Visible with style prop", () => {
  it("appends display:none to string style when hidden", async () => {
    const visible = signal(false);
    const App = cc(() =>
      el(
        Visible,
        { when: visible, style: "color:red" },
        el("span", {}, "content"),
      ),
    );
    mount(App, container);
    const panel = container.firstElementChild as HTMLElement;
    expect(panel.style.display).toBe("none");
    expect(panel.style.color).toBe("red");

    visible.value = true;
    await nextTick();
    expect(panel.style.display).toBe("");
  });

  it("appends display:none to string style without trailing semicolon", async () => {
    const visible = signal(false);
    const App = cc(() =>
      el(
        Visible,
        { when: visible, style: "color:red;" },
        el("span", {}, "content"),
      ),
    );
    mount(App, container);
    const panel = container.firstElementChild as HTMLElement;
    expect(panel.style.display).toBe("none");
  });
});

describe("createDynamicElement", () => {
  it("returns null for non-string non-function tag", () => {
    const {
      createDynamicElement,
    } = require("../src/component/control-flow.ts");
    const result = createDynamicElement(
      { tag: "div", props: {}, children: [] } as any,
      42,
    );
    expect(result).toBeNull();
  });

  it("returns element for string tag", () => {
    const {
      createDynamicElement,
    } = require("../src/component/control-flow.ts");
    const result = createDynamicElement(
      { tag: "div", props: { id: "test" }, children: ["hello"] } as any,
      "span",
    );
    expect(result).toBeDefined();
    expect(result.tag).toBe("span");
  });
});

describe("ErrorBoundary direct call", () => {
  it("creates an element with ERROR_BOUNDARY_TYPE tag", () => {
    const { ErrorBoundary } = require("../src/component/control-flow.ts");
    const result = ErrorBoundary({
      fallback: "caught",
      children: el("div", {}, "content"),
    });
    expect(result).toBeDefined();
    expect(result.tag).toBeDefined();
    expect(result.props.fallback).toBe("caught");
  });
});
