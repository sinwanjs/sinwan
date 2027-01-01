import { safeHtml } from "../../src/common/escaper.ts";
import {
  Dynamic,
  ErrorBoundary,
  For,
  Index,
  Key,
  Show,
  Suspense,
  Switch,
  Match,
} from "../../src/component/control-flow.ts";
import { inject, island, provide } from "../../src/component/index.ts";
import { jsx } from "../../src/jsx/jsx-runtime.ts";
import { signal } from "../../src/reactivity/index.ts";
import { useId } from "../../src/react/use-id.ts";
import { SINWAN_SERVER_TEMPLATE, _$bindText } from "../../src/renderer/template-identity.ts";
import type { TemplateDef } from "../../src/renderer/template-protocol.ts";
import type { SinwanComponent, SinwanNode } from "../../src/types.ts";

/** What the trees are made with, so an older build can make the same ones. */
export const lib = {
  safeHtml,
  Dynamic,
  ErrorBoundary,
  For,
  Index,
  Key,
  Show,
  Suspense,
  Switch,
  Match,
  inject,
  island,
  provide,
  jsx,
  signal,
  useId,
  _$bindText,
};
export type Lib = typeof lib;

/** Numbers that are the same for the same seed. */
export function numbers(seed: number): (below: number) => number {
  let state = seed + 0x6d2b79f5;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/** What compiled JSX returns on the server and in hydration. `at`: which node of the root each child is. */
export function compiled(html: string, at: number[], children: unknown[]): SinwanNode {
  const def: TemplateDef = {
    html,
    slots: at.map((index) => ({ path: [index], type: "child" as const })),
  };
  const result: unknown = { [SINWAN_SERVER_TEMPLATE]: true, def, dynamics: children };
  return result as SinwanNode;
}

/**
 * A made-up page: every kind of node in every other one. `slow(n)` is what the
 * n-th slow component waits for. `failing: false`: no component throws.
 */
export function randomTree(
  { jsx, ...of }: Lib,
  seed: number,
  slow: (index: number) => Promise<void>,
  failing = true,
): SinwanComponent {
  const pick = numbers(seed);
  let count = 0;
  const component = (render: () => SinwanNode): SinwanNode => jsx(render as SinwanComponent, {});
  const list = (depth: number) => Array.from({ length: 1 + pick(3) }, () => node(depth - 1));
  const text = () => ["a", "b & c", "<d>", " ", "0"][pick(5)] ?? "";
  const suspense = (depth: number, inside: SinwanNode) =>
    jsx(of.Suspense, { fallback: pick(4) ? jsx("i", { children: text() }) : node(Math.min(depth, 1)), children: inside });

  function slowNode(depth: number): SinwanNode {
    const index = count++;
    const inside = node(depth - 1);
    return component((async () => {
      await slow(index);
      return inside;
    }) as unknown as () => SinwanNode);
  }

  const leaves: (() => SinwanNode)[] = [
    text,
    () => pick(100),
    () => null,
    () => jsx("br", {}),
    () => of.signal(text()) as SinwanNode,
    () => {
      const value = text();
      return (() => value) as SinwanNode;
    },
    () => of.safeHtml("<u>raw</u>!"),
    () => component(() => jsx("em", { children: of.useId() })),
    () => component(() => jsx("s", { children: of.inject("who", "nobody") })),
    () => jsx("select", { value: "2", children: [jsx("option", { value: "1", children: "1" }), jsx("option", { value: "2", children: "2" })] }),
    () => jsx("textarea", { defaultValue: text() }),
  ];

  const branches: ((depth: number) => SinwanNode)[] = [
    (depth) => jsx(["div", "span", "section"][pick(3)] ?? "div", { class: "x", onClick: () => {}, children: list(depth) }),
    (depth) => list(depth),
    (depth) => jsx("", { children: list(depth) }),
    (depth) => {
      const inside = list(depth);
      return component(() => {
        of.provide("who", `p${depth}`);
        return jsx("div", { children: inside });
      });
    },
    (depth) => {
      const inside = node(depth - 1);
      return (() => inside) as SinwanNode;
    },
    (depth) => of.signal(jsx("b", { children: node(depth - 1) })) as unknown as SinwanNode,
    (depth) => {
      const inside = node(depth - 1);
      return of._$bindText(() => inside) as unknown as SinwanNode;
    },
    (depth) => jsx(of.Show, { when: pick(2) === 0, fallback: node(depth - 1), children: node(depth - 1) }),
    (depth) => {
      const rows = list(depth);
      return jsx(of.For, { each: rows.map((_, at) => at), children: (at: number) => rows[at] });
    },
    (depth) => {
      const rows = list(depth);
      return jsx(of.Index, { each: rows.map((_, at) => at), children: (_: unknown, at: number) => rows[at] });
    },
    (depth) => jsx(of.Key, { when: 1, children: node(depth - 1) }),
    (depth) => jsx(of.Dynamic, { component: "article", children: node(depth - 1) }),
    (depth) => jsx(of.Switch, { fallback: node(depth - 1), children: jsx(of.Match, { when: pick(2) === 0, children: node(depth - 1) }) }),
    (depth) => jsx(of.ErrorBoundary, { fallback: node(depth - 1), children: node(depth - 1) }),
    (depth) =>
      jsx(of.ErrorBoundary, {
        fallback: node(depth - 1),
        children: [
          node(depth - 1),
          component(() => {
            if (failing) throw new Error("made up");
            return null;
          }),
        ],
      }),
    (depth) => {
      const inside = node(depth - 1);
      const Island = of.island((() => jsx("div", { children: [of.useId(), inside] })) as SinwanComponent, { name: "made-up" });
      return jsx(Island, {});
    },
    (depth) => compiled("<div><!--s:0-->: <!--s:1--></div>", [0, 2], [node(depth - 1), () => "live"]),
    (depth) => {
      const inside = node(depth - 1);
      return compiled("<div><b>x</b><!--s:0--></div>", [1], [() => inside]);
    },
    (depth) => suspense(depth, slowNode(depth)),
    (depth) => suspense(depth, [node(depth - 1), slowNode(depth), node(depth - 1)]),
    (depth) => suspense(depth, node(depth - 1)),
    (depth) => suspense(depth, slowNode(depth)),
  ];

  function node(depth: number): SinwanNode {
    const kinds = depth > 0 && pick(8) > 0 ? branches : leaves;
    return kinds[pick(kinds.length)]?.(depth) ?? null;
  }

  const page = list(4);
  return () => {
    of.provide("who", "page");
    return jsx("main", { children: page });
  };
}
