import { describe, expect, test } from "bun:test";
import { Suspense } from "../../src/component/control-flow.ts";
import { cc } from "../../src/component/create.ts";
import { hydrate } from "../../src/hydration/index.ts";
import { jsx } from "../../src/jsx/jsx-runtime.ts";
import { signal } from "../../src/reactivity/index.ts";
import { _$createTemplate } from "../../src/renderer/template.ts";
import { streamShell } from "../../src/server/index.ts";
import type { SinwanComponent } from "../../src/types.ts";
import { Browser, follow, gate, onServer, settle } from "./browser.ts";

/** What `code` exports as `Page`, compiled by the sibling `sinwan-compiler`; `undefined` without it. */
async function compile(code: string): Promise<SinwanComponent | undefined> {
  const path = `${import.meta.dir}/../../../sinwan-compiler/src/transform.ts`;
  if (!(await Bun.file(path).exists())) return undefined;
  const { transformJSX }: { transformJSX: (code: string, file: string) => { code: string } } = await import(path);
  const plain = new Bun.Transpiler({
    loader: "tsx",
    tsconfig: { compilerOptions: { jsx: "react", jsxFactory: "createElement" } },
  }).transformSync(
    transformJSX(code, "page.tsx")
      .code.replace(/import\s*[\s\S]*?\s*from\s*["'][^"']+["']\s*;?\n*/g, "")
      .replace("export const Page", "const Page"),
  );
  const createElement = (type: Parameters<typeof jsx>[0], props: object | null, ...children: unknown[]) =>
    jsx(type, children.length ? { ...props, children: children.length === 1 ? children[0] : children } : { ...props });
  const parts = { cc, signal, Suspense, createElement, _$createTemplate };
  const make = new Function(...Object.keys(parts), `${plain}; return Page;`);
  const page: SinwanComponent = make(...Object.values(parts));
  return page;
}

const Page = await compile(`
import { signal } from "sinwan/reactivity";
import { Suspense } from "sinwan/component";
export const Page = ({ slow }: { slow: Promise<void> }) => {
  const open = signal(true);
  const Part = async () => {
    await slow;
    const count = signal(0);
    return <button class={count.value > 0 ? "on" : "off"} onClick={() => count.value++}>part {count.value}</button>;
  };
  const Dot = async () => {
    await slow;
    return <circle r="1" />;
  };
  return <main>
    <h1>Shop</h1>
    {open.value && <Suspense fallback={<i>Loading</i>}><Part /></Suspense>}
    <svg><Suspense fallback={<g />}><Dot /></Suspense></svg>
    <footer onClick={() => (open.value = !open.value)}>end</footer>
  </main>;
};`);

describe.skipIf(!Page)("late parts in compiled JSX", () => {
  for (const early of [false, true]) {
    test(`a conditional part does not hold up the page and works, arrived ${early ? "before" : "after"} hydration`, async () => {
      if (!Page) return;
      const [first, rest] = await onServer(async () => {
        const slow = gate();
        const page = follow(streamShell({ component: Page, props: { slow: slow.passed }, embedProps: false, late: true }));
        await settle(8);
        const sent = await page.next();
        slow.open();
        await page.done;
        return [sent, await page.next()];
      });
      expect(first).toContain("Loading");
      expect(first).toContain("end</footer>");
      expect(rest).toContain("<svg data-sinwan-in>");

      const browser = new Browser();
      await browser.receive(first ?? "");
      if (early) await browser.receive(rest ?? "");
      hydrate(Page, browser.app, { slow: Promise.resolve() });
      await settle();
      if (!early) await browser.receive(rest ?? "");
      await browser.end();
      await settle();
      const find = (selector: string) => browser.app.querySelector<HTMLElement>(selector);
      expect(browser.app.textContent).toBe("Shoppart 0end");
      expect(find("circle")?.parentElement?.localName).toBe("svg");
      find("button")?.click();
      await settle();
      expect(find("button")?.outerHTML).toBe('<button class="on">part 1</button>');
      find("footer")?.click();
      await settle();
      expect(browser.app.textContent).toBe("Shopend");
      expect(browser.app.innerHTML).not.toContain("sinwan-l");
    });
  }
});
