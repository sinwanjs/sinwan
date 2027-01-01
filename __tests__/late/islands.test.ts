import { afterEach, describe, expect, test } from "bun:test";
import { Suspense } from "../../src/component/control-flow.ts";
import { island } from "../../src/component/index.ts";
import { useFetch } from "../../src/hook/use-fetch.ts";
import { hydrateIslands, type HydratedIsland } from "../../src/hydration/index.ts";
import { latePartPath } from "../../src/hydration/markers.ts";
import { jsx } from "../../src/jsx/jsx-runtime.ts";
import { signal } from "../../src/reactivity/index.ts";
import { useId } from "../../src/react/use-id.ts";
import { streamPage, streamShell } from "../../src/server/index.ts";
import type { SinwanComponent, SinwanNode } from "../../src/types.ts";
import { Browser, follow, gate, onServer, settle } from "./browser.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const Counter = (({ name }: { name: string }) => {
  const count = signal(0);
  return jsx("button", { title: useId(), onClick: () => count.value++, children: [`${name} `, count] });
}) as SinwanComponent;
const Reads = (() => {
  const { data } = useFetch<string>("http://api/a").json<string>();
  return jsx("b", { children: () => data.value });
}) as SinwanComponent;
const registry = { Counter, Reads };
const CounterIsland = island(Counter, { name: "Counter" });
const ReadsIsland = island(Reads, { name: "Reads" });
const count = (name: string) => jsx(CounterIsland, { name });
const later = (children: SinwanNode, fallback: SinwanNode = "…") => jsx(Suspense, { fallback, children });

/** What is sent first and after each gate. */
async function send(view: (slow: Promise<void>[]) => SinwanNode, documented = true): Promise<string[]> {
  return onServer(async () => {
    const gates = [gate(), gate()];
    const component = () => view(gates.map(({ passed }) => passed));
    const page = follow(
      documented
        ? streamShell({ component, late: true, identifierPrefix: "p" })
        : streamPage(component, {}, { late: true, identifierPrefix: "p" }),
    );
    await settle(8);
    const pieces = [await page.next()];
    for (const { open } of gates) {
      open();
      await settle(8);
      pieces.push(await page.next());
    }
    return pieces;
  });
}
const after = (slow: Promise<void> | undefined, node: () => SinwanNode) =>
  jsx((async () => (await slow, node())) as unknown as SinwanComponent, {});

describe("islands in late parts", () => {
  test("are live when their part arrives; the static page around them needs no hydration", async () => {
    const pieces = await send(([one, two]) => [
      count("page"),
      later(
        after(one, () => [count("part"), later(after(two, () => count("inner")), count("wait inner"))]),
        count("wait"),
      ),
    ]);
    const browser = new Browser();
    const told: HydratedIsland[] = [];
    await browser.receive(pieces[0] ?? "");
    const first = hydrateIslands(registry, browser.document, {
      identifierPrefix: "p",
      onHydrated: (one) => told.push(one),
    });
    expect(first.map(({ element }) => element.textContent)).toEqual(["page 0", "wait 0"]);
    expect(hydrateIslands(registry, browser.document)).toEqual([]);

    await browser.receive(pieces[1] ?? "");
    expect(first).toHaveLength(2);
    expect(told.map(({ element }) => element.textContent)).toEqual(["page 0", "wait 0", "part 0", "wait inner 0"]);
    await browser.receive(pieces[2] ?? "");
    for (const button of browser.app.querySelectorAll("button")) button.click();
    await settle();
    expect(browser.app.textContent).toBe("page 1part 1inner 1");
    const ids = [...browser.app.querySelectorAll("button")].map(({ title }) => title);
    expect(pieces.join("")).toContain(ids[2] ?? "none");
    expect(new Set(ids).size).toBe(3);
  });

  test("an island with a late part inside waits for it itself", async () => {
    const Inside = ((props: { slow?: Promise<void> }) =>
      jsx("p", { children: ["in ", later(after(props.slow, () => jsx(Counter, { name: "there" })))] })) as SinwanComponent;
    const Island = island(Inside, { name: "Inside", serializeProps: () => "{}" });
    const pieces = await send(([one]) => jsx(Island, { slow: one }));
    const browser = new Browser();
    await browser.receive(pieces[0] ?? "");
    hydrateIslands({ Inside }, browser.document, { identifierPrefix: "p" });
    await browser.receive(pieces[1] ?? "");
    await settle();
    browser.app.querySelector("button")?.click();
    await settle();
    expect(browser.app.textContent).toBe("in there 1");
  });

  test("useFetch in an island takes the answer that came with its part", async () => {
    let asked = 0;
    globalThis.fetch = Object.assign(async () => Response.json(`answer ${++asked}`), {
      preconnect: realFetch.preconnect,
    });
    for (const early of [false, true]) {
      asked = 0;
      const pieces = await send(([one]) => later(after(one, () => jsx(ReadsIsland, {}))));
      const browser = new Browser();
      const start = () => hydrateIslands(registry, browser.document, { identifierPrefix: "p" });
      await browser.receive(pieces[0] ?? "");
      if (!early) start();
      await browser.receive(pieces[1] ?? "");
      if (early) start();
      await settle();
      expect(asked).toBe(1);
      expect(browser.app.textContent).toBe("answer 1");
    }
  });

  test("a part that does not come keeps its fallback, which is live", async () => {
    const pieces = await send(([one]) => later(after(one, () => count("part")), count("wait")));
    const browser = new Browser();
    await browser.receive(pieces[0] ?? "");
    hydrateIslands(registry, browser.document);
    await browser.end();
    browser.app.querySelector("button")?.click();
    await settle();
    expect(browser.app.textContent).toBe("wait 1");
    expect(hydrateIslands(registry, browser.document)).toEqual([]);
  });

  test("streamPage without a document around it", async () => {
    const pieces = await send(([one]) => [later(after(one, () => count("part"))), "rest"], false);
    const browser = new Browser();
    await browser.receive(`<!doctype html><html><head></head><body><div id="app">${pieces[0]?.replace("<script", "</div><script")}`);
    hydrateIslands(registry, browser.document);
    await browser.receive(pieces[1] ?? "");
    browser.app.querySelector("button")?.click();
    await settle();
    expect(browser.app.textContent).toBe("part 1rest");
  });
});

test("the part a position is in", () => {
  expect(latePartPath("0.1")).toBeUndefined();
  expect(latePartPath("0.S1.0.2")).toBe("0.S1");
  expect(latePartPath("0.S1.F.0")).toBeUndefined();
  expect(latePartPath("0.S1.0.S0.F.0")).toBe("0.S1");
  expect(latePartPath("0.S1.F.0.S0")).toBe("0.S1.F.0.S0");
});
