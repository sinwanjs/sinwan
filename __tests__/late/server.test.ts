import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { ErrorBoundary, For, Show, Suspense } from "../../src/component/control-flow.ts";
import { inject, island, provide } from "../../src/component/index.ts";
import { useFetch } from "../../src/hook/use-fetch.ts";
import { LATE_SCRIPT } from "../../src/hydration/late-script.ts";
import { jsx } from "../../src/jsx/jsx-runtime.ts";
import { signal } from "../../src/reactivity/index.ts";
import { preload } from "../../src/react/resource-hints.ts";
import { useId } from "../../src/react/use-id.ts";
import {
  LATE_SCRIPT_HASH,
  prepareShell,
  renderShell,
  streamHydratablePage,
  streamPage,
  streamShell,
  type LateOptions,
  type ShellOptions,
} from "../../src/server/index.ts";
import type { SinwanComponent, SinwanNode } from "../../src/types.ts";
import { follow, gate, settle } from "./browser.ts";
import { compiled } from "./tree.ts";

const { window: win, document: doc } = globalThis;
const realFetch = globalThis.fetch;
let logged: Mock<typeof console.error>;
beforeEach(() => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
  logged = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  logged.mockRestore();
  globalThis.fetch = realFetch;
  if (win) Reflect.set(globalThis, "window", win);
  if (doc) Reflect.set(globalThis, "document", doc);
});

const el = (tag: string, children?: SinwanNode, props = {}) => jsx(tag, { ...props, children });
const later = (children: SinwanNode, fallback: SinwanNode = "…", props = {}) =>
  jsx(Suspense, { fallback, children, ...props });
/** An element of an async component. */
const wait = (render: () => Promise<SinwanNode>) => jsx(render as unknown as SinwanComponent, {});
/** Without the late script, so a failed test can be read. */
const read = (html: string) => html.replace(LATE_SCRIPT, "LATE");
const app = (html: string) => read(html).replace(/^.*<div id="app"[^>]*>/s, "").replace(/<\/body>.*/s, "");

/** Starts a page and takes what it sends first. */
async function start(view: () => SinwanNode, late: boolean | LateOptions = true, more: Partial<ShellOptions> = {}) {
  const page = follow(streamShell({ component: view, late, ...more }));
  await settle(12);
  return { ...page, first: await page.next() };
}
async function whole(stream: ReadableStream<Uint8Array>): Promise<string> {
  return read(await new Response(stream).text());
}
const tick = () => Bun.sleep(1);

describe("order and nesting", () => {
  test("content that is ready at once goes into the page, without the script", async () => {
    const { first, state } = await start(() => el("p", later(wait(async () => "now"))));
    expect(first).toContain("<!--sinwan-lr:0.0.S0--><!--sinwan-a-->now<!--/sinwan-a--><!--/sinwan-l:0.0.S0-->");
    expect(first).not.toContain("…");
    expect(first).not.toContain(LATE_SCRIPT);
    expect(state.ended).toBe(true);
  });

  test("the page is sent with the fallback; the parts start together and are sent as they are ready", async () => {
    const gates = [gate<string>(), gate<string>(), gate<string>()];
    let started = 0;
    const view = () =>
      el("main", [
        ...gates.map(({ passed }) => later(wait(async () => ((started += 1), await passed)))),
        el("footer", "end"),
      ]);
    const page = await start(view);
    expect(started).toBe(3);
    expect(app(page.first)).toContain("<!--sinwan-l:0.0.S0-->…<!--/sinwan-l:0.0.S0-->");
    expect(page.first).toContain("end</footer>");
    expect(page.first.split(LATE_SCRIPT)).toHaveLength(2);

    gates[1]?.open("two");
    expect(await page.next()).toBe(
      `<template data-sinwan-late="0.1.S0"><!--sinwan-a-->two<!--/sinwan-a--></template><!--sinwan-late:0.1.S0-->`,
    );
    gates[0]?.open("one");
    gates[2]?.open("three");
    const both = await page.next();
    expect(both).toContain(`data-sinwan-late="0.0.S0"`);
    expect(both).toContain(`data-sinwan-late="0.2.S0"`);
    expect(both).toEndWith("</body></html>");
  });

  test("a part in a part goes into it when it is ready first, and follows when it is not", async () => {
    for (const innerFirst of [true, false]) {
      const [outer, inner] = [gate<string>(), gate<string>()];
      const view = () =>
        later(
          [later(wait(() => inner.passed), "inner…"), wait(() => outer.passed)],
          "outer…",
        );
      const page = await start(view);
      expect(page.first).toContain("outer…");
      (innerFirst ? inner : outer).open("A");
      const next = await page.next();
      if (innerFirst) {
        expect(next).toBe("");
        outer.open("B");
        const all = await page.next();
        expect(all).toContain("<!--sinwan-lr:0.0.S0.0.S0--><!--sinwan-a-->A<!--/sinwan-a--><!--/sinwan-l:0.0.S0.0.S0-->");
        expect(all).not.toContain(`data-sinwan-late="0.0.S0.0.S0"`);
      } else {
        expect(next).toContain("<!--sinwan-l:0.0.S0.0.S0-->inner…<!--/sinwan-l:0.0.S0.0.S0-->");
        inner.open("B");
        expect(await page.next()).toContain(`<template data-sinwan-late="0.0.S0.0.S0">`);
      }
      expect(page.state.ended).toBe(true);
    }
  });

  test("a list where each row has a part", async () => {
    const gates = [gate<string>(), gate<string>()];
    const row = (at: number) => el("li", later(wait(() => gates[at]?.passed ?? Promise.resolve(""))));
    const page = await start(() => el("ul", jsx(For, { each: [0, 1], children: row })));
    gates.forEach(({ open }, at) => open(`row ${at}`));
    const rest = await page.next();
    expect(rest).toContain("row 0");
    expect(rest).toContain("row 1");
  });

  test("a slow component without <Suspense> holds up the page", async () => {
    const slow = gate<string>();
    const page = await start(() => el("main", [wait(() => slow.passed), later("x")]));
    expect(page.first).not.toContain("</main>");
    slow.open("must be there");
    expect(await page.next()).toContain("must be there");
  });

  test("conditional parts do not hold up the page: functions, signals, Show, ErrorBoundary, islands", async () => {
    const slow = gate<string>();
    const part = () => later(wait(() => slow.passed));
    const Island = island((() => el("i", part())) as SinwanComponent, { name: "one" });
    const page = await start(() =>
      el("main", [
        (() => part()) as SinwanNode,
        signal(el("b", part())) as unknown as SinwanNode,
        jsx(Show, { when: () => true, children: part() }),
        jsx(ErrorBoundary, { fallback: "no", children: part() }),
        jsx(Island, {}),
        el("footer", "end"),
      ]),
    );
    expect(page.first).toContain("end</footer>");
    expect(page.first.match(/<!--sinwan-l:/g)).toHaveLength(5);
    slow.open("done");
    expect((await page.next()).match(/<template /g)).toHaveLength(5);
  });

  test("<select>, <title> and <textarea> need all their text and wait", async () => {
    const slow = gate<string>();
    const page = await start(() =>
      el("select", el("option", later(wait(() => slow.passed))), { value: "x" }),
    );
    expect(page.first).not.toContain("<select");
    slow.open("x");
    expect(await page.next()).toContain("<!--sinwan-a-->x<!--/sinwan-a-->");
    expect(page.state.html).not.toContain(LATE_SCRIPT);
  });

  test("fallbackDelay is how long the content may hold up the page", async () => {
    const quick = () => later(wait(async () => (await Bun.sleep(15), "quick")), "…", { fallbackDelay: 2_000 });
    expect(await whole(streamShell({ component: quick, late: true }))).not.toContain("…");
    const slow = gate<string>();
    const page = follow(
      streamShell({ component: () => later(wait(() => slow.passed), "…", { fallbackDelay: 10 }), late: true }),
    );
    expect(await page.next()).not.toContain("…");
    await Bun.sleep(25);
    expect(await page.next()).toContain("…");
    slow.open("x");
    await page.done;
  });

  test("late values belong to their place: provide and useId", async () => {
    const slow = gate();
    const Who = (() => `${inject("who", "nobody")} ${useId()}`) as SinwanComponent;
    const view = () => {
      provide("who", "Mona");
      return later(wait(async () => (await slow.passed, jsx(Who, {}))), jsx(Who, {}));
    };
    const page = await start(view, true, { identifierPrefix: "a/" });
    expect(page.first).toContain("<!--sinwan-l:a%2F0.0.S0-->Mona a/:t0.0.S0.F.0-0:");
    slow.open();
    expect(await page.next()).toContain("Mona a/:t0.0.S0.0.0-0:");
  });
});

describe("failures", () => {
  test("an ErrorBoundary inside the part is its content", async () => {
    const slow = gate();
    const page = await start(() =>
      later(jsx(ErrorBoundary, { fallback: "sorry", children: wait(() => slow.passed.then(() => "x")) })),
    );
    slow.fail(new Error("no"));
    expect(await page.next()).toContain("sorry");
    expect(logged).not.toHaveBeenCalled();
  });

  test("without one onError hears of it and the browser draws the part; the reason is not sent", async () => {
    const slow = gate<string>();
    const errors: unknown[] = [];
    const page = await start(() => [later(wait(() => slow.passed)), "rest"], {
      onError: (error) => void errors.push(error),
    });
    const secret = new Error("password 1234");
    slow.fail(secret);
    expect(await page.next()).toBe("<!--sinwan-late-x:0.0.S0--></body></html>");
    expect(errors).toEqual([secret]);
  });

  test("a part that fails at once stands in the page as missing", async () => {
    const view = () => [later(wait(async () => Promise.reject(new Error("no"))), "…")];
    const page = await start(view);
    expect(app(page.first)).toContain("<!--sinwan-lx:0.0.S0-->…<!--/sinwan-l:0.0.S0-->");
    expect(page.state.ended).toBe(true);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  test("a part that takes longer than `timeout` fails, and its request is stopped", async () => {
    let stopped = false;
    globalThis.fetch = Object.assign(
      (_: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            stopped = true;
            reject(new Error("aborted"));
          });
        }),
      { preconnect: realFetch.preconnect },
    );
    const errors: string[] = [];
    const Slow = (() => {
      const { data } = useFetch<string>("http://api/slow");
      return () => data.value;
    }) as SinwanComponent;
    const html = await whole(
      streamShell({
        component: () => later(jsx(Slow, {})),
        late: { timeout: 20, onError: (error) => void errors.push(String(error)) },
      }),
    );
    expect(errors).toEqual(["Error: A late part took longer than 20 ms."]);
    expect(stopped).toBe(true);
    expect(html).toContain(`<script data-sinwan-limit="5020">LATE</script>`);
    expect(html).toContain("<!--sinwan-late-x:0.0.S0-->");
  });

  test("without a time limit nothing is measured", async () => {
    const slow = gate<string>();
    const page = await start(() => later(wait(() => slow.passed)), { timeout: Infinity });
    expect(read(page.first)).toContain("<script>LATE</script>");
    slow.open("x");
    await page.done;
  });

  test("onError that fails itself, or gives a bad address, counts as a failure", async () => {
    for (const onError of [
      () => {
        throw new Error("broken handler");
      },
      () => ({ redirect: "javascript:alert(1)" }),
      () => ({ redirect: "//other.site" }),
    ]) {
      const slow = gate<string>();
      const page = await start(() => later(wait(() => slow.passed)), { onError });
      slow.fail(new Error("no"));
      expect(await page.next()).toContain("sinwan-late-x:0.0.S0");
      expect(logged).toHaveBeenCalled();
    }
  });

  test("a fallback that fails fails the page", async () => {
    const slow = gate<string>();
    const Broken = (() => {
      throw new Error("broken fallback");
    }) as SinwanComponent;
    const view = () => later(wait(() => slow.passed), jsx(Broken, {}));
    expect(prepareShell({ component: view, late: true })).rejects.toThrow("broken fallback");
    await settle();
  });

  test("the page itself fails: prepareShell rejects, a stream that began ends with the error", async () => {
    const view = () => [later(wait(() => new Promise<never>(() => {}))), wait(async () => Promise.reject(new Error("page")))];
    expect(prepareShell({ component: view, late: true })).rejects.toThrow("page");
    const page = await start(view);
    expect(String(page.state.error)).toContain("page");
  });

  test("an ErrorBoundary that falls back drops the parts it had started", async () => {
    let reached = false;
    const slow = gate();
    const view = () =>
      jsx(ErrorBoundary, {
        fallback: "sorry",
        children: [
          later(
            wait(async () => {
              await slow.passed;
              return later(wait(async () => ((reached = true), "x")));
            }),
          ),
          wait(async () => Promise.reject(new Error("no"))),
        ],
      });
    const page = await start(view);
    expect(app(page.first)).toContain("sorry");
    expect(page.first).not.toContain("sinwan-l:");
    expect(page.state.ended).toBe(true);
    slow.open();
    await settle();
    expect(reached).toBe(false);
  });

  test("the visitor leaves: nothing more is rendered, the requests are aborted", async () => {
    const signals: AbortSignal[] = [];
    globalThis.fetch = Object.assign(
      (_: unknown, init?: RequestInit) => {
        if (init?.signal) signals.push(init.signal);
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", reject));
      },
      { preconnect: realFetch.preconnect },
    );
    const slow = gate();
    let reached = false;
    const Late = (() => {
      reached = true;
      return "x";
    }) as SinwanComponent;
    const Asks = (() => {
      useFetch("http://api/1");
      return "x";
    }) as SinwanComponent;
    const page = await start(() => [
      later(jsx(Asks, {})),
      later(jsx(Asks, {})),
      later(wait(async () => (await slow.passed, jsx(Late, {})))),
    ]);
    expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
    await page.cancel();
    expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
    slow.open();
    await settle();
    expect(signals).toHaveLength(1);
    expect(reached).toBe(false);
    expect(logged).not.toHaveBeenCalled();
  });

  test("the signal of the render stops the parts", async () => {
    const stop = new AbortController();
    const page = follow(
      streamHydratablePage(() => later(wait(() => new Promise<never>(() => {}))), {}, { late: true, signal: stop.signal }),
    );
    await page.next();
    stop.abort();
    await page.cancel();
    const already = new AbortController();
    already.abort();
    const other = follow(streamHydratablePage(() => "x", {}, { late: true, signal: already.signal }));
    await other.done;
    expect(other.state.html).toBe("x");
  });
});

describe("useFetch in late parts", () => {
  const answers = (log: string[], hold?: Promise<void>) =>
    Object.assign(
      async (url: unknown) => {
        log.push(String(url));
        await hold;
        return Response.json({ url });
      },
      { preconnect: realFetch.preconnect },
    );
  const Reads = (({ url }: { url: string }) => {
    const { data } = useFetch<{ url: string }>(url).json<{ url: string }>();
    return () => data.value?.url ?? "nothing";
  }) as SinwanComponent;

  test("each part brings the answers it used, the page keeps its own, and nothing is asked twice", async () => {
    const asked: string[] = [];
    const slow = gate();
    globalThis.fetch = answers(asked, slow.passed);
    const page = await start(() => [
      later(jsx(Reads, { url: "http://api/a" })),
      later([jsx(Reads, { url: "http://api/a" }), jsx(Reads, { url: "http://api/b" })]),
      "page",
    ]);
    expect(page.first).not.toContain("__SINWAN_DATA__");
    slow.open();
    await page.done;
    expect(asked.sort()).toEqual(["http://api/a", "http://api/b"]);
    const data = [...page.state.html.matchAll(/data-sinwan-late-data="([^"]+)">(.*?)<\/script>/g)];
    const keys = Object.fromEntries(
      data.map(([, id, json]) => [id, Object.keys(JSON.parse(json ?? "").lateData[id ?? ""])]),
    );
    expect(keys).toEqual({ "0.0.S0": ["GET:http://api/a"], "0.1.S0": ["GET:http://api/a", "GET:http://api/b"] });
  });

  test("a part that was ready in time has its answers in the data script of the page", async () => {
    globalThis.fetch = answers([]);
    const view = () => [
      jsx(Reads, { url: "http://api/page" }),
      later(jsx(Reads, { url: "http://api/a" }), "…", { fallbackDelay: 5_000 }),
    ];
    const html = await whole(streamShell({ component: view, late: true }));
    const json = JSON.parse(/__SINWAN_DATA__" type="application\/json">(.*?)<\/script>/.exec(html)?.[1] ?? "{}");
    expect(Object.keys(json.fetchData)).toEqual(["GET:http://api/page"]);
    expect(Object.keys(json.lateData["0.1.S0"])).toEqual(["GET:http://api/a"]);
  });

  test("embedData: false sends none", async () => {
    const slow = gate();
    globalThis.fetch = answers([], slow.passed);
    const page = await start(() => later(jsx(Reads, { url: "http://api/a" })), true, { embedData: false });
    slow.open();
    await page.done;
    expect(page.state.html).toContain("http://api/a");
    expect(page.state.html).not.toContain("late-data");
  });

  test("when the first reader is stopped, the next one asks itself", async () => {
    const asked: string[] = [];
    const slow = gate();
    globalThis.fetch = Object.assign(
      (url: unknown, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          asked.push(String(url));
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          void slow.passed.then(() => resolve(Response.json({ url })));
        }),
      { preconnect: realFetch.preconnect },
    );
    const asks = (url: string) =>
      wait(async () => {
        const { data } = await useFetch<{ url: string }>(url).json<{ url: string }>();
        return data.value?.url ?? "nothing";
      });
    const stop = gate();
    const page = await start(() => [
      jsx(ErrorBoundary, {
        fallback: "sorry",
        children: [later(asks("http://api/a")), wait(() => stop.passed.then(() => "x"))],
      }),
      later(asks("http://api/a")),
    ]);
    expect(asked).toHaveLength(1);
    stop.fail(new Error("no"));
    await settle(10);
    expect(asked).toHaveLength(2);
    slow.open();
    await page.done;
    expect(page.state.html).toContain("sorry");
    expect(app(page.state.html).split("</template>")[0]).toContain("http://api/a");
  });

  test("two visitors at once see nothing of each other", async () => {
    const visit = async (who: string) => {
      const slow = gate();
      globalThis.fetch = answers([], slow.passed);
      const Who = (() => `<${inject("who", "nobody")}>`) as SinwanComponent;
      const page = await start(() => {
        provide("who", who);
        return later([jsx(Reads, { url: `http://api/${who}` }), wait(async () => (await slow.passed, jsx(Who, {})))]);
      });
      return { slow, page };
    };
    const [mona, omar] = [await visit("mona"), await visit("omar")];
    omar.slow.open();
    mona.slow.open();
    await Promise.all([mona.page.done, omar.page.done]);
    expect(mona.page.state.html).toContain("&lt;mona&gt;");
    expect(mona.page.state.html).not.toContain("omar");
    expect(omar.page.state.html).toContain("&lt;omar&gt;");
    expect(omar.page.state.html).not.toContain("mona");
  });
});

describe("the document", () => {
  const view = (slow: Promise<string>) => () => el("main", later(wait(() => slow)));

  test("the scripts stand in front of the parts and start at once; one from the head is loaded early", async () => {
    const slow = gate<string>();
    const page = await start(view(slow.passed), { nonce: 'n"1' }, {
      scripts: [
        { src: "/head.js", placement: "head" },
        "/body.js",
        { src: "/last.js", async: false },
        { src: "/old.js", module: false },
      ],
    });
    const nonce = ` nonce="n&quot;1"`;
    const [head = "", body = ""] = read(page.first).split("</head>");
    expect(head).toContain(`<link rel="modulepreload" href="/head.js"`);
    expect(head).not.toContain("<script");
    expect(body).toContain(`<script data-sinwan-limit="15000"${nonce}>LATE</script>`);
    for (const src of ["/head.js", "/body.js"]) {
      expect(body).toMatch(new RegExp(`<script src="${src}"[^>]* async`));
    }
    expect(body.match(/<script src="\/last.js"[^>]*>/)?.[0]).not.toContain("async");
    expect(body.match(/<script (?!type="application)[^>]*>/g)?.every((tag) => tag.includes(nonce))).toBe(true);
    slow.open("x");
    expect(await page.next()).toStartWith("<template");
  });

  test("the boot script starts at once: a classic script with late, a module without", async () => {
    const component = () => later(wait(() => new Promise<never>(() => {})));
    const page = await start(component, true, { scripts: ["/client.js"] });
    expect(page.first).toContain(`<script>(async()=>{const m=await import("/client.js");`);
    await page.cancel();
    const own = await start(component, true, { bootScript: "start()" });
    expect(own.first).toContain(`<script type="module" async>start()</script>`);
    await own.cancel();
    const without = await whole(streamShell({ component: () => "x", scripts: ["/client.js"] }));
    expect(without).toContain(`<script type="module">(async()=>{const m=await import("/client.js");`);
  });

  test("the hash belongs to the script", () => {
    const hash = new Bun.CryptoHasher("sha256").update(LATE_SCRIPT).digest("base64");
    expect(LATE_SCRIPT_HASH).toBe(`sha256-${hash}`);
    expect(LATE_SCRIPT).not.toContain("</script");
  });

  test("head elements of the page stand in the head, those of a part come with it", async () => {
    const slow = gate();
    const component = () => [
      el("title", "Shop"),
      later(wait(async () => (await slow.passed, [el("title", "Chair"), jsx("meta", { name: "robots", content: "noindex" }), "x"]))),
    ];
    const page = follow(await prepareShell({ component, late: true }));
    const first = await page.next();
    expect(first.split("</head>")[0]).toContain(`<title data-sinwan-head="">Shop</title>`);
    slow.open();
    const part = await page.next();
    expect(part).toStartWith(
      `<template data-sinwan-late="0.0.S0"><title data-sinwan-head="0.0.S0">Chair</title><meta data-sinwan-head="0.0.S0"`,
    );
  });

  test("head elements of a part that was ready in time stand in the head too", async () => {
    const component = () => later([el("title", "Chair"), "x"]);
    const html = await whole(await prepareShell({ component, late: true }));
    expect(html.split("</head>")[0]).toContain(`<title data-sinwan-head="0.0.S0">Chair</title>`);
  });

  test("resource hints of a part go to the head with it", async () => {
    const slow = gate();
    const Hints = (() => {
      preload("/a.css", { as: "style" });
      return "x";
    }) as SinwanComponent;
    const component = () => [
      later(wait(async () => (await slow.passed, jsx(Hints, {})))),
      later(jsx(Hints, {}), "…", { fallbackDelay: 5 }),
    ];
    const page = follow(await prepareShell({ component, late: true }));
    expect((await page.next()).split("</head>")[0]).toContain(`<link rel="preload" href="/a.css"`);
    slow.open();
    expect(await page.next()).toStartWith(
      `<template data-sinwan-late="0.0.S0"><link data-sinwan-head="0.0.S0:hint" rel="preload" href="/a.css"`,
    );
  });

  test("streamShell has sent the head: title and meta stay where they are", async () => {
    const { first } = await start(() => later([el("title", "Chair"), "x"]));
    expect(app(first)).toContain("<title>Chair</title>x");
  });

  test("a redirect ends the answer; before the first byte prepareShell rejects with the error", async () => {
    class Moved extends Error {}
    const late: LateOptions = {
      onError: (error) => (error instanceof Moved ? { redirect: "/new?a=<b>" } : undefined),
    };
    const slow = gate<string>();
    const never = new Promise<never>(() => {});
    const page = await start(() => [later(wait(() => slow.passed)), later(wait(() => never))], late);
    slow.fail(new Moved());
    const end = await page.next();
    expect(end).toBe(
      `<script type="application/json" data-sinwan-late-data="0.0.S0">{"redirect":"/new?a=\\u003cb\\u003e"}</script><!--sinwan-late-go:0.0.S0--></body></html>`,
    );
    const now = () => later(wait(async () => Promise.reject(new Moved())));
    expect(prepareShell({ component: now, late })).rejects.toBeInstanceOf(Moved);
  });

  test("a part in an <svg> or <math> is sent in that element", async () => {
    const slow = gate<string>();
    const part = (tag: string) => later(wait(async () => (await slow.passed, el(tag, ""))), "");
    const page = await start(() => [
      el("svg", [part("circle"), el("foreignObject", part("p"))]),
      el("math", part("mi")),
      (() => el("svg", part("path"))) as SinwanNode,
      compiled("<svg><g><!--s:0--></g><foreignObject><!--s:1--></foreignObject></svg>", [0, 1], [part("g"), part("b")]),
    ]);
    slow.open("x");
    const rest = await page.next();
    const starts = [...rest.matchAll(/<template [^>]*>(?:<(\w+) data-sinwan-in>)?<!--sinwan-a--><(\w+)/g)];
    expect(starts.map(([, around = "", element = ""]) => [around, element])).toEqual([
      ["svg", "circle"],
      ["", "p"],
      ["math", "mi"],
      ["svg", "path"],
      ["svg", "g"],
      ["", "b"],
    ]);
  });

  test("renderShell waits for everything", async () => {
    const html = await renderShell({ component: () => later(wait(async () => (await tick(), "x"))), late: true });
    expect(html).not.toContain("…");
    expect(html).not.toContain("sinwan-l");
  });

  test("streamPage sends late parts without anything for hydration", async () => {
    const slow = gate<string>();
    const page = follow(streamPage(() => el("p", later(wait(() => slow.passed))), {}, { late: true }));
    expect(read(await page.next())).toBe(
      `<p><!--sinwan-l:0.0.S0-->…<!--/sinwan-l:0.0.S0--></p><script data-sinwan-limit="15000">LATE</script>`,
    );
    slow.open("x");
    const select = streamPage(() => el("select", el("option", "a")), {}, { late: true });
    expect(await whole(select)).toBe("<select><option>a</option></select>");
    expect(await page.next()).toBe(`<template data-sinwan-late="0.0.S0">x</template><!--sinwan-late:0.0.S0-->`);
  });
});

describe("many visitors", () => {
  test("1,000 who leave early leave no timer and nothing running", async () => {
    const timers = spyOn(globalThis, "setTimeout");
    const cleared = spyOn(globalThis, "clearTimeout");
    let left = 0;
    try {
      for (let visitor = 0; visitor < 1_000; visitor++) {
        const page = follow(
          streamShell({ component: () => later(wait(() => new Promise<never>(() => {}))), late: true }),
        );
        if (visitor % 2) await page.next();
        await page.cancel();
        left += 1;
      }
      await settle();
      const ids = new Set<unknown>(cleared.mock.calls.map(([id]) => id));
      const own = timers.mock.results.filter((_, index) => Number(timers.mock.calls[index]?.[1]) >= 1_000);
      expect(left).toBe(1_000);
      expect(own.length).toBeGreaterThan(400);
      expect(own.filter(({ value }) => !ids.has(value))).toHaveLength(0);
    } finally {
      timers.mockRestore();
      cleared.mockRestore();
    }
  });
});
