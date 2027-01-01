import { beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { ErrorBoundary, For, Index, Virtual } from "../src/component/control-flow.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { useId } from "../src/react/use-id.ts";
import {
  renderToHydratableString,
  renderToString,
  streamHydratablePage,
  streamPage,
} from "../src/server/index.ts";
import type { SinwanComponent, SinwanNode } from "../src/types.ts";
import { compiled } from "./late/tree.ts";

/** What each component in the browser has as its ID, beside the element that shows the server's. */
let drawn: { own: string; element: Element }[] = [];
const Id = (() => {
  const own = useId();
  return jsx("em", { children: own, ref: (element: Element | null) => element && drawn.push({ own, element }) });
}) as SinwanComponent;
const component = (render: () => unknown): SinwanNode => jsx(render as SinwanComponent, {});
const after = (ms: number, node: SinwanNode): SinwanNode =>
  component(async () => {
    await Bun.sleep(ms);
    return node;
  });
const late = (ms: number, node: SinwanNode): SinwanNode =>
  Bun.sleep(ms).then(() => node) as unknown as SinwanNode;
const id = () => jsx(Id, {});
const fails = (): SinwanNode =>
  component(() => {
    throw new Error("made up");
  });
const boundary = (children: SinwanNode, fallback: SinwanNode = id()) =>
  jsx(ErrorBoundary, { fallback, children });

/** Each stands in front of a component that must keep its number. */
const pages: Record<string, () => SinwanNode> = {
  "slow rows of a For": () => jsx(For, { each: [1, 2], children: () => [after(3, id()), id()] }),
  "slow rows of an Index": () => jsx(Index, { each: [1, 2], children: () => [after(3, id()), id()] }),
  "slow rows of a Virtual": () =>
    jsx(Virtual, { each: [1, 2], itemHeight: 10, containerHeight: 20, children: () => [after(3, id()), id()] }),
  "a slow part of a fragment": () => jsx("", { children: [after(3, id()), id()] }),
  "a slow part of a template": () =>
    compiled("<div><!--s:0-->: <!--s:1--></div>", [0, 2], [after(3, id()), id()]),
  "promises, the first one slower": () => [late(4, id()), late(1, [id(), late(1, id())]), id()],
  "a promise in a slow component": () => after(1, [late(3, id()), id()]),
  "content that fails": () => boundary([id(), fails(), id()]),
  "slow content that fails": () => boundary([id(), after(2, fails()), id()]),
  "a fallback that fails": () => boundary(boundary([id(), fails()], fails()), [id(), id()]),
  "content that works": () => boundary([id(), after(2, id())]),
};

const idsIn = (html: string) => [...html.matchAll(/:t[\w.]+-\d+:/g)].map(([found]) => found);

let container: HTMLElement;
beforeEach(() => {
  const win = new Window({ url: "http://localhost" });
  Reflect.set(win, "SyntaxError", SyntaxError);
  Reflect.set(globalThis, "window", win);
  Reflect.set(globalThis, "document", win.document);
  Reflect.set(globalThis, "DocumentFragment", win.DocumentFragment);
  container = document.createElement("div");
  document.body.append(container);
});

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

describe("useId is the same everywhere, whatever is ready first", () => {
  for (const [name, inside] of Object.entries(pages)) {
    test(name, async () => {
      const Page = () => jsx("main", { children: [inside(), id(), inside()] });
      const [string, hydratable, stream, page] = await onServer(() =>
        Promise.all([
          renderToString(jsx(Page, {})),
          renderToHydratableString(Page),
          new Response(streamHydratablePage(Page)).text(),
          new Response(streamPage(Page, {})).text(),
        ]),
      );
      const ids = idsIn(stream);
      expect(new Set(ids).size).toBe(ids.length);
      expect(idsIn(page)).toEqual(ids);
      expect(idsIn(hydratable)).toEqual(ids);
      expect(idsIn(string).map((found) => found.replace(":t0.0", ":t0"))).toEqual(ids);

      container.innerHTML = hydratable;
      drawn = [];
      hydrate(Page, container);
      await Bun.sleep(12);
      const inPage = drawn.filter(({ element }) => element.isConnected);
      expect(inPage.map(({ own }) => own)).toEqual(inPage.map(({ element }) => element.textContent ?? ""));
      expect(new Set(inPage.map(({ element }) => element)).size).toBe(ids.length);
    });
  }
});
