import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { ErrorBoundary, Show, Suspense } from "../../src/component/control-flow.ts";
import { inject, onHydrated, onMounted, onUnmounted, provide } from "../../src/component/index.ts";
import {
  createComponentInstance,
  createPartScope,
  handleComponentError,
} from "../../src/component/instance.ts";
import { useFetch } from "../../src/hook/use-fetch.ts";
import { getSinwanData, hydrate } from "../../src/hydration/index.ts";
import { LATE_REDIRECT_EVENT } from "../../src/hydration/late-script.ts";
import { jsx } from "../../src/jsx/jsx-runtime.ts";
import { signal } from "../../src/reactivity/index.ts";
import { lazy } from "../../src/react/lazy.ts";
import { use } from "../../src/react/use.ts";
import { useId } from "../../src/react/use-id.ts";
import { prepareShell, streamShell, type LateOptions } from "../../src/server/index.ts";
import type { SinwanComponent, SinwanNode } from "../../src/types.ts";
import { Browser, follow, gate, onServer, settle } from "./browser.ts";

const realFetch = globalThis.fetch;
let logged: Mock<typeof console.error>;
beforeEach(() => {
  logged = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  logged.mockRestore();
  globalThis.fetch = realFetch;
});

type View = (slow: Promise<void>) => SinwanNode;
const el = (tag: string, children?: SinwanNode, props = {}) => jsx(tag, { ...props, children });
const later = (children: SinwanNode, fallback: SinwanNode = el("i", "…")) =>
  jsx(Suspense, { fallback, children });
const comp = (render: () => SinwanNode | Promise<SinwanNode>) =>
  jsx(render as unknown as SinwanComponent, {});
/** `node`, after `slow`. */
const after = (slow: Promise<void>, node: () => SinwanNode) => comp(async () => (await slow, node()));
const now = Promise.resolve();

/** A page whose parts wait: what is sent first, and what follows. */
async function send(view: View, late: true | LateOptions = true, prepared = false): Promise<[string, string]> {
  return onServer(async () => {
    const slow = gate();
    const options = { component: () => view(slow.passed), late };
    const page = follow(await (prepared ? prepareShell(options) : streamShell(options)));
    await settle(8);
    const first = await page.next();
    slow.open();
    await settle(8);
    return [first, await page.next()];
  });
}

/** Opens `view` in a browser. `early`: the parts arrive before the script of the page runs. */
async function open(view: View, { early = false, late = true as true | LateOptions, prepared = false } = {}) {
  const [first, rest] = await send(view, late, prepared);
  const browser = new Browser();
  await browser.receive(first);
  if (early) await browser.receive(rest);
  const app = hydrate(() => view(now), browser.app);
  await settle();
  return {
    browser,
    app,
    text: () => browser.app.textContent,
    find: (selector: string) => browser.app.querySelector<HTMLElement>(selector),
    async arrive() {
      if (!early) await browser.receive(rest);
      await browser.end();
      await settle();
    },
  };
}

for (const early of [false, true]) {
  describe(`hydration, the part arrives ${early ? "before" : "after"} the script of the page`, () => {
    test("the part works, with the server's nodes and the values provided around it", async () => {
      const Counter = (() => {
        const count = signal(0);
        const who = inject("who", "nobody");
        return el("button", [`${who} `, count], { onClick: () => count.value++, title: useId() });
      }) as SinwanComponent;
      const page = await open(
        (slow) => {
          provide("who", "Mona");
          return el("main", [later(after(slow, () => jsx(Counter, {}))), el("footer", "end")]);
        },
        { early },
      );
      const arrived = early ? page.find("button") : null;
      await page.arrive();
      const button = page.find("button");
      if (early) expect(button).toBe(arrived);
      expect(button?.title).toBe(":t0.0.S0.0.0-0:");
      button?.click();
      await settle();
      expect(page.text()).toBe("Mona 1end");
      expect(page.browser.app.innerHTML).not.toContain("sinwan-l");
      expect(logged).not.toHaveBeenCalled();
    });

    test("useFetch takes the answer that came with the part, once", async () => {
      const asked: string[] = [];
      const answer = Object.assign(
        async (url: unknown) => (asked.push(String(url)), Response.json(`answer ${asked.length}`)),
        { preconnect: realFetch.preconnect },
      );
      globalThis.fetch = answer;
      const Reads = (() => {
        const { data, execute } = useFetch<string>("http://api/a").json<string>();
        return el("button", (() => data.value) as SinwanNode, { onClick: () => void execute() });
      }) as SinwanComponent;
      const page = await open((slow) => [jsx(Reads, {}), later(after(slow, () => jsx(Reads, {})))], { early });
      await page.arrive();
      expect(asked).toHaveLength(1);
      expect(page.text()).toBe("answer 1answer 1");
      expect(getSinwanData().fetchData).toEqual({});
      page.browser.app.querySelectorAll("button")[1]?.click();
      await settle();
      expect(page.text()).toBe("answer 1answer 2");
    });

    test("the title of a part is there with it, and the old one is back without it", async () => {
      const on = signal(true);
      const page = await open(
        (slow) => [
          el("title", "Shop"),
          jsx(Show, {
            when: on,
            children: later(after(slow, () => [el("title", "Chair"), jsx("meta", { name: "a" }), "x"])),
          }),
          jsx("meta", { name: "b" }),
        ],
        { early, prepared: true },
      );
      const title = () => page.browser.document.head.querySelector("title")?.textContent;
      await page.arrive();
      expect(title()).toBe("Chair");
      on.value = false;
      await settle();
      expect(title()).toBe("Shop");
      expect(page.browser.document.head.querySelectorAll("title")).toHaveLength(1);
      const metas = [...page.browser.document.head.querySelectorAll("meta[name]")];
      expect(metas.map((meta) => meta.getAttribute("name"))).toEqual(["viewport", "b"]);
      on.value = true;
    });

    test("a part in a part", async () => {
      const page = await open(
        (slow) =>
          later(
            after(slow, () => el("b", ["outer ", later(after(slow, () => el("u", "inner", { onClick() {} })))])),
          ),
        { early },
      );
      await page.arrive();
      expect(page.text()).toBe("outer inner");
      expect(page.browser.store?.wait.size).toBe(0);
    });

    test("lifecycle: the part and its fallback are mounted, hydrated and unmounted once", async () => {
      const log: string[] = [];
      const Says = (({ name }: { name: string }) => {
        onMounted(() => void log.push(`${name} mounted`));
        onHydrated(() => void log.push(`${name} hydrated`));
        onUnmounted(() => void log.push(`${name} unmounted`));
        return el("b", name);
      }) as SinwanComponent;
      const page = await open(
        (slow) => [
          jsx(Says, { name: "page" }),
          later(after(slow, () => jsx(Says, { name: "part" })), jsx(Says, { name: "wait" })),
        ],
        { early },
      );
      await page.arrive();
      page.app.unmount();
      const wait = early ? [] : ["wait mounted", "wait hydrated", "wait unmounted"];
      expect(log.filter((line) => line.startsWith("wait"))).toEqual(wait);
      for (const name of ["page", "part"]) {
        expect(log.filter((line) => line.startsWith(name))).toEqual(
          ["mounted", "hydrated", "unmounted"].map((what) => `${name} ${what}`),
        );
      }
    });

    test("content that throws at once does too, and what stood there is gone", async () => {
      const Fails = (() => {
        if (typeof window !== "undefined") throw "only here";
        return el("b", "fine on the server");
      }) as SinwanComponent;
      const page = await open(
        (slow) =>
          jsx(ErrorBoundary, {
            fallback: el("p", "sorry"),
            children: later([el("u", "first"), jsx(Fails, {}), after(slow, () => "last")]),
          }),
        { early },
      );
      await page.arrive();
      expect(page.text()).toBe("sorry");
    });

    test("content that throws in the browser goes to the ErrorBoundary around it", async () => {
      const Fails = (() => {
        if (typeof window !== "undefined") throw new Error("only here");
        return el("b", "fine on the server");
      }) as SinwanComponent;
      const page = await open(
        (slow) => jsx(ErrorBoundary, { fallback: el("p", "sorry"), children: later(after(slow, () => jsx(Fails, {}))) }),
        { early },
      );
      await page.arrive();
      expect(page.browser.app.querySelectorAll("p,b,i")).toHaveLength(1);
      expect(page.text()).toBe("sorry");
    });
  });
}

describe("while a part is on its way", () => {
  for (const [until, act] of [
    ["the first paint", (browser: Browser) => browser.frames.forEach((frame) => frame())],
    ["the end of a page that was never painted", (browser: Browser) => browser.end()],
  ] as const) {
    test(`the page has enough text for Safari to paint it, until ${until}`, async () => {
      const [first] = await send((slow) => later(after(slow, () => "content")));
      const browser = new Browser();
      await browser.receive(first);
      const hidden = () => browser.document.querySelector<HTMLElement>("body > [aria-hidden]");
      expect(hidden()?.textContent).toHaveLength(400);
      expect(hidden()?.textContent?.replaceAll("\u200b", "")).toBe("");
      await act(browser);
      expect(hidden()).toBeNull();
    });
  }

  test("the fallback works", async () => {
    const Wait = (() => {
      const count = signal(0);
      return el("button", ["wait ", count], { onClick: () => count.value++ });
    }) as SinwanComponent;
    const page = await open((slow) => later(after(slow, () => "there"), jsx(Wait, {})));
    page.find("button")?.click();
    await settle();
    expect(page.text()).toBe("wait 1");
    await page.arrive();
    expect(page.text()).toBe("there");
  });

  test("a part whose place is gone is dropped", async () => {
    const on = signal(true);
    const page = await open((slow) => [
      jsx(Show, { when: on, children: later(after(slow, () => el("b", "part"))) }),
      "rest",
    ]);
    expect(page.browser.store?.wait.size).toBe(1);
    on.value = false;
    await settle();
    expect(page.browser.store?.wait.size).toBe(0);
    expect(page.browser.app.innerHTML).not.toContain("sinwan-l");
    await page.arrive();
    expect(page.text()).toBe("rest");
    expect(page.browser.store?.data).toEqual({});
  });

  test("unmounting the app removes the waiting entry", async () => {
    const page = await open((slow) => later(after(slow, () => "part")));
    page.app.unmount();
    await page.arrive();
    expect(page.browser.app.innerHTML).toBe("");
  });

  test("a signal that changed meanwhile: the part takes the value of now", async () => {
    const count = signal(1);
    const page = await open((slow) => later(after(slow, () => el("b", ["count ", (() => count.value) as SinwanNode]))));
    count.value = 2;
    await page.arrive();
    count.value = 3;
    await settle();
    expect(page.text()).toBe("count 3");
  });

  test("focus inside the fallback goes to the first element of the part that takes it", async () => {
    const page = await open((slow) =>
      later(after(slow, () => el("p", ["a", el("button", "b")])), el("button", "wait")),
    );
    page.find("button")?.focus();
    await page.arrive();
    expect(page.browser.document.activeElement).toBe(page.find("button"));
    expect(page.text()).toBe("ab");
  });

  test("content that waits only in the browser stays visible until it is ready", async () => {
    const data = gate<string>();
    const Asks = (() => {
      if (typeof window === "undefined") return el("em", "server ");
      return el("em", use(data.passed));
    }) as SinwanComponent;
    const page = await open((slow) => later([el("b", "one "), after(slow, () => ""), jsx(Asks, {})]));
    await page.arrive();
    expect(page.text()).toBe("one server ");
    data.open("browser ");
    await settle();
    expect(page.text()).toBe("one browser ");
  });

  test("lazy and use() inside a part", async () => {
    const Loaded = (() => el("button", "loaded")) as SinwanComponent;
    const text = Promise.resolve("used ");
    const view = () => {
      const Lazy = lazy(async () => ({ default: Loaded }));
      return (slow: Promise<void>) =>
        later(after(slow, () => [comp(() => use(text)), jsx(Lazy as unknown as SinwanComponent, {})]));
    };
    const page = await open(view());
    await page.arrive();
    expect(page.text()).toBe("used loaded");
  });
});

describe("a part that does not come", () => {
  const failing =
    (inBrowser: () => SinwanNode | Promise<SinwanNode>): View =>
    (slow) => [
      later(
        comp(async () => {
          await slow;
          if (typeof window === "undefined") throw new Error("not on the server");
          return inBrowser();
        }),
      ),
      "rest",
    ];

  test("the browser draws it, and keeps the fallback until it is there", async () => {
    const data = gate<string>();
    const page = await open(failing(async () => el("b", await data.passed)));
    const wait = page.find("i");
    await page.arrive();
    expect(page.find("i")).toBe(wait);
    data.open("drawn here ");
    await settle();
    expect(page.browser.app.innerHTML).not.toContain("sinwan-l");
    expect(page.text()).toBe("drawn here rest");
  });

  test("the same when that is known before the page starts", async () => {
    const page = await open(failing(() => el("b", "drawn here ")), { early: true });
    await settle();
    expect(page.text()).toBe("drawn here rest");
  });

  test("the document ends early: the rest of the page works", async () => {
    const [first] = await send(failing(() => "drawn here "));
    const browser = new Browser();
    await browser.receive(first);
    hydrate(() => failing(() => "drawn here ")(now), browser.app);
    await browser.end();
    await settle();
    expect(browser.app.textContent).toBe("drawn here rest");
    expect(browser.store?.over).toBe(true);
  });

  test("the page starts when the document is over already", async () => {
    const [first] = await send(failing(() => "drawn here "));
    const browser = new Browser();
    await browser.receive(first);
    await browser.end();
    hydrate(() => failing(() => "drawn here ")(now), browser.app);
    await settle();
    expect(browser.app.textContent).toBe("drawn here rest");
  });

  test("nothing comes for too long: the browser stops waiting by itself", async () => {
    const [first] = await send(failing(() => "drawn here "), { timeout: 20 });
    const browser = new Browser();
    await browser.receive(first.replace(/data-sinwan-limit="\d+"/, 'data-sinwan-limit="15"'));
    hydrate(() => failing(() => "drawn here ")(now), browser.app);
    await Bun.sleep(40);
    expect(browser.app.textContent).toBe("drawn here rest");
  });

  test("when it fails in the browser too, the nearest ErrorBoundary takes it", async () => {
    const view: View = (slow) =>
      jsx(ErrorBoundary, {
        fallback: el("p", "sorry"),
        children: failing(() => Promise.reject(new Error("nor here")))(slow),
      });
    const page = await open(view);
    await page.arrive();
    expect(page.text()).toBe("sorry");
  });
});

test("the title of a part wins however it came: in time, late, or drawn by the browser", async () => {
  const view =
    (inBrowser: boolean): View =>
    (slow) => [
      el("title", "Shop"),
      later(
        after(slow, () => {
          if (inBrowser && typeof window === "undefined") throw new Error("not on the server");
          return [el("title", "Chair"), "x"];
        }),
      ),
    ];
  for (const prepared of [true, false]) {
    for (const [slowly, inBrowser] of [[false, false], [true, false], [true, true]] as const) {
      const [first, rest] = await send((slow) => view(inBrowser)(slowly ? slow : now), true, prepared);
      const browser = new Browser();
      await browser.receive(first);
      hydrate(() => view(inBrowser)(now), browser.app);
      await browser.receive(rest);
      await browser.end();
      await settle();
      const titles = [...browser.document.head.querySelectorAll("title")];
      expect(titles.map(({ textContent }) => textContent)).toEqual(["Chair", "Shop"]);
    }
  }
});

describe("redirects", () => {
  const view: View = (slow) => later(after(slow, () => Promise.reject(new Error("moved")) as never));

  test("the browser goes there without leaving a trace", async () => {
    const page = await open(view, { late: { onError: () => ({ redirect: "/new" }) } });
    await page.arrive();
    expect(page.browser.left).toEqual(["http://localhost/new"]);
  });

  test("a router can take it over", async () => {
    const page = await open(view, { late: { onError: () => ({ redirect: "/new" }) } });
    const taken: unknown[] = [];
    page.browser.document.addEventListener(LATE_REDIRECT_EVENT, (event) => {
      event.preventDefault();
      if ("detail" in event) taken.push(event.detail);
    });
    await page.arrive();
    expect(taken).toEqual([{ to: "/new" }]);
    expect(page.browser.left).toEqual([]);
  });

  test("the script refuses an address that is not allowed", async () => {
    const [first, rest] = await send(view, { onError: () => ({ redirect: "/new" }) });
    for (const to of ["//other.site", "javascript:alert(1)", "/\\\\other.site"]) {
      const browser = new Browser();
      await browser.receive(first);
      await browser.receive(rest.replace('"/new"', `"${to}"`));
      expect(browser.left).toEqual([]);
    }
  });
});

test("an error that nobody catches names the <Suspense> it came through", async () => {
  const scope = createPartScope(createComponentInstance(() => null, {}, null), "0.S0");
  expect(scope.component({})).toBeNull();
  let stack = "";
  const root = scope.parent;
  if (root) root._rootErrors = { uncaught: (_, info) => void (stack = info.componentStack) };
  handleComponentError(scope, new Error("x"));
  expect(stack).toContain("at Suspense");
});

test("the script starts the async modules after it; WebKit would keep them back until the end", async () => {
  const [first] = await send((slow) => later(after(slow, () => "part")));
  const ran = async (within: number, ...tags: string[]) => {
    const end = Date.now() + within;
    await new Browser().receive(first + tags.map((attributes) => `<script ${attributes}></script>`).join(""));
    const hasRun = () => Reflect.get(globalThis, "lateScriptRan") === true;
    while (!hasRun() && Date.now() < end) await Bun.sleep(5);
    return hasRun();
  };
  const src = `src="${new URL("./module-script.ts", import.meta.url)}"`;
  expect(await ran(50, `type="module" ${src}`, `async ${src}`, `type="module" async src="file:///no.js"`)).toBe(false);
  expect(await ran(5_000, `type="module" async ${src}`)).toBe(true);
  Reflect.deleteProperty(globalThis, "lateScriptRan");
});

test("a page without the script (blocked by a policy) draws the parts itself", async () => {
  const view: View = (slow) => later(after(slow, () => "drawn here"));
  const [first] = await send(view);
  const browser = new Browser();
  await browser.receive(first.replace(/<script data-sinwan-limit.*?<\/script>/s, "") + "</body></html>");
  hydrate(() => view(now), browser.app);
  await settle();
  expect(browser.app.textContent).toBe("drawn here");
});

test("a closing marker that the parser moved away does not matter", async () => {
  const view: View = (slow) => el("p", later(after(slow, () => "part")));
  const [first, rest] = await send(view);
  const browser = new Browser();
  await browser.receive(first.replace("<!--/sinwan-l:0.0.0.S0-->", "").replace("<!--/sinwan-l:0.0.S0-->", ""));
  hydrate(() => view(now), browser.app);
  await browser.receive(rest);
  await settle();
  expect(browser.app.textContent).toBe("part");
});
