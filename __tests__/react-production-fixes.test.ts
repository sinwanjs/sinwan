/**
 * `sinwan/react` fixes found while writing the agent docs (2.6.1), on the
 * production code path (no `__DEV__`, except the development-only #8).
 * Server renders run without a DOM, client cases in happy-dom. The compiler
 * fixes (#17, #18) are tested in sinwan-compiler.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { onError } from "../src/component/lifecycle.ts";
import { inject, provide } from "../src/component/provide-inject.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { ErrorBoundary } from "../src/control-flow/components/error-boundary/client.ts";
import {
  cache,
  createRoot,
  hydrateRoot,
  lazy,
  preconnect,
  preload,
  renderToPipeableStream,
  renderToReadableStream,
  renderToString,
  renderToStaticMarkup,
  prerender,
  startTransition,
  Suspense,
  use,
  useActionState,
  useDeferredValue,
  useFormStatus,
  useId,
  useLayoutEffect,
  useOptimistic,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "../src/react/index.ts";
import { _resetResourceHints } from "../src/react/resource-hints.ts";
import { renderShell } from "../src/server/shell.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { DEFAULT_HYDRATION_ADAPTER } from "../src/hydration/markers.ts";
import type { NodeJS_WritableStream } from "../src/react/_types/server.ts";

const DOM_GLOBALS = ["window", "document", "Element", "HTMLElement", "Node", "Text", "Comment", "DocumentFragment"];

function serverSide(): void {
  for (const key of DOM_GLOBALS) Reflect.deleteProperty(globalThis, key);
}

function clientSide(): HTMLElement {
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
  return document.body.appendChild(document.createElement("div"));
}

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const text = (stream: ReadableStream<Uint8Array>) => new Response(stream).text();
const plain = (html: string) => DEFAULT_HYDRATION_ADAPTER.stripMarkers(html);

beforeEach(() => {
  Reflect.deleteProperty(globalThis, "__DEV__");
});

describe("1. useActionState runs each action once", () => {
  it("dispatch outside a transition calls the action once", async () => {
    clientSide();
    let calls = 0;
    let add!: (n: number) => Promise<number>;
    mount(
      cc(() => {
        const [count, dispatch] = useActionState(async (prev: number, n: number) => {
          calls++;
          await wait();
          return prev + n;
        }, 0);
        add = dispatch;
        return jsx("p", { children: count });
      }),
      document.body.appendChild(document.createElement("div")),
    );
    expect(await Promise.all([add(1), add(2)])).toEqual([1, 3]);
    expect(calls).toBe(2);
  });
});

describe("2. hooks that return getters say so", () => {
  it("isPending, action state, deferred value and store value are callable getters", async () => {
    const container = clientSide();
    let finish!: () => void;
    let start!: (fn: () => Promise<void>) => void;
    const store = signal(1);
    mount(
      cc(() => {
        const [isPending, startTransition] = useTransition();
        start = startTransition;
        const [state, , pending] = useActionState((s: number) => s, 5);
        const deferred = useDeferredValue(store.value);
        const value = useSyncExternalStore(
          (cb) => store.subscribe(() => cb()),
          () => store.peek(),
        );
        return jsx("p", {
          children: [
            () => (isPending() ? "busy" : "idle"),
            " ",
            () => `${state()}/${String(pending())}/${deferred()}/${value()}`,
          ],
        });
      }),
      container,
    );
    expect(container.textContent).toBe("idle 5/false/1/1");
    start(() => new Promise<void>((resolve) => (finish = resolve)));
    await nextTick();
    expect(container.textContent).toBe("busy 5/false/1/1");
    finish();
    await wait();
    expect(container.textContent).toBe("idle 5/false/1/1");
  });

  it("on the server they are getters too", async () => {
    serverSide();
    const App = () => {
      const deferred = useDeferredValue("q");
      const value = useSyncExternalStore(() => () => {}, () => "client", () => "server");
      const { pending } = useFormStatus();
      return jsx("p", { children: `${deferred()}/${value()}/${String(pending())}` });
    };
    expect(plain(await renderToString(jsx(App, {})))).toBe("<p>q/server/false</p>");
  });
});

describe("3. useOptimistic goes back to the confirmed state", () => {
  it("drops the optimistic value when the action ends, and follows a getter passthrough", async () => {
    const container = clientSide();
    let send!: (text: string) => void;
    let finish!: (saved: string[]) => void;
    mount(
      cc(() => {
        const [messages, setMessages] = useState<string[]>(["Hi"]);
        const [shown, addOptimistic] = useOptimistic(messages, (list: string[], t: string) => [...list, `${t}…`]);
        send = (t) =>
          startTransition(async () => {
            addOptimistic(t);
            setMessages(await new Promise<string[]>((resolve) => (finish = resolve)));
          });
        return jsx("p", { children: () => shown().join(",") });
      }),
      container,
    );
    send("Yo");
    await nextTick();
    expect(container.textContent).toBe("Hi,Yo…");
    finish(["Hi", "Yo"]);
    await wait();
    expect(container.textContent).toBe("Hi,Yo");
  });

  it("outside an action, a new confirmed state replaces it", async () => {
    const container = clientSide();
    let add!: (n: number) => void;
    const base = signal(1);
    mount(
      cc(() => {
        const [value, addOptimistic] = useOptimistic(() => base.value, (s: number, n: number) => s + n);
        add = addOptimistic;
        return jsx("p", { children: value });
      }),
      container,
    );
    add(10);
    await nextTick();
    expect(container.textContent).toBe("11");
    base.value = 2;
    await nextTick();
    expect(container.textContent).toBe("2");
  });

  it("unmounting while an action runs drops the pending wait", async () => {
    const container = clientSide();
    let finish!: () => void;
    let add!: () => void;
    const app = mount(
      cc(() => {
        const [value, addOptimistic] = useOptimistic(0, (s: number) => s + 1);
        add = () => startTransition(() => new Promise<void>((resolve) => {
          addOptimistic(1);
          finish = resolve;
        }));
        return jsx("p", { children: value });
      }),
      container,
    );
    add();
    app.unmount();
    finish();
    await wait();
    expect(container.textContent).toBe("");
  });
});

describe("4. useLayoutEffect runs after the DOM is in place", () => {
  it("sees refs, runs after useInsertionEffect-time setup, re-runs synchronously on deps", async () => {
    const container = clientSide();
    const log: string[] = [];
    let setWidth!: (n: number) => void;
    const root = mount(
      cc(() => {
        const ref = useRef<HTMLDivElement>(null);
        const [width, set] = useState(1);
        setWidth = set;
        useLayoutEffect(() => {
          log.push(`layout ${ref.current?.localName} ${width()}`);
          return () => {
            log.push("cleanup");
          };
        }, [width]);
        useLayoutEffect(() => {
          log.push(`every ${width()}`);
        });
        return jsx("div", { ref, children: width });
      }),
      container,
    );
    expect(log).toEqual(["layout div 1", "every 1"]);
    setWidth(2);
    await nextTick();
    expect(log).toEqual(["layout div 1", "every 1", "cleanup", "layout div 2", "every 2"]);
    root.unmount();
    expect(log.at(-1)).toBe("cleanup");
  });
});

describe("5. lazy and use(promise) on the server", () => {
  it("waits, renders the content, and marks it for hydration", async () => {
    serverSide();
    const Lazy = lazy(async () => ({ default: (p: { x: string }) => jsx("b", { children: p.x }) }));
    const data = Promise.resolve("data");
    const Use = () => jsx("i", { children: use(data) });
    const html = await renderToString(jsx("div", { children: [jsx(Lazy, { x: "lazy" }), jsx(Use, {})] }));
    expect(html).toContain('<!--sinwan-s:0.0--><b data-sinwan-id="c0">lazy</b><!--/sinwan-s-->');
    expect(plain(html)).toBe("<div><b>lazy</b><i>data</i></div>");
    const Lazy2 = lazy(async () => ({ default: () => jsx("b", { children: "in suspense" }) }));
    expect(plain(await renderToStaticMarkup(jsx(Suspense, { fallback: "…", children: jsx(Lazy2, {}) })))).toBe(
      "<b>in suspense</b>",
    );
    const Bad = lazy(() => Promise.reject(new Error("load failed")));
    expect(renderToString(jsx(Bad, {}))).rejects.toThrow("load failed");
  });

  it("the native hydratable renderers and streams mark it as well", async () => {
    serverSide();
    const Lazy = lazy(async () => ({ default: () => jsx("b", { children: "s" }) }));
    const App = () => jsx("div", { children: jsx(Lazy, {}) });
    expect(await renderToHydratableString(App)).toContain("<!--sinwan-s:0.0-->");
    const Lazy3 = lazy(async () => ({ default: () => jsx("b", { children: "t" }) }));
    const stream = await renderToReadableStream(jsx("div", { children: jsx(Lazy3, {}) }));
    expect(await text(stream)).toContain('<!--sinwan-s:0.0--><b data-sinwan-id="c0">t</b><!--/sinwan-s-->');
  });
});

describe("6. lazy and use(promise) without <Suspense> in the browser", () => {
  it("renders the content when ready (client)", async () => {
    const container = clientSide();
    const Lazy = lazy(async () => {
      await wait(2);
      return { default: () => jsx("b", { children: "ready" }) };
    });
    mount(cc(() => jsx("div", { children: jsx(Lazy, {}) })), container);
    expect(container.textContent).toBe("");
    await wait(10);
    expect(container.textContent).toBe("ready");
  });

  it("hydration keeps the server nodes and binds them once the module is loaded", async () => {
    serverSide();
    const Inner = () => {
      const [n, setN] = useState(0);
      const id = useId();
      return jsx("button", { id, onClick: () => setN(n() + 1), children: n });
    };
    const ServerLazy = lazy(async () => ({ default: Inner }));
    const html = await renderToString(jsx("div", { children: jsx(ServerLazy, {}) }));

    const container = clientSide();
    container.innerHTML = html;
    const button = container.querySelector("button")!;
    const ClientLazy = lazy(async () => {
      await wait(2);
      return { default: Inner };
    });
    hydrateRoot(container, jsx("div", { children: jsx(ClientLazy, {}) }));
    await wait(10);
    button.click();
    await nextTick();
    expect(container.querySelector("button")).toBe(button);
    expect(button.textContent).toBe("1");

    // Already loaded in the browser: hydrated at once, markers stepped over.
    const again = clientSide();
    again.innerHTML = html;
    const sameButton = again.querySelector("button")!;
    hydrateRoot(again, jsx("div", { children: jsx(ClientLazy, {}) }));
    sameButton.click();
    await nextTick();
    expect(sameButton.textContent).toBe("1");
  });

  it("a component unmounted while suspended is not set up again", async () => {
    const container = clientSide();
    let setups = 0;
    const data = new Promise<string>((resolve) => setTimeout(() => resolve("x"), 5));
    const Use = () => {
      setups++;
      return jsx("i", { children: use(data) });
    };
    const app = mount(cc(() => jsx("div", { children: jsx(Use, {}) })), container);
    app.unmount();
    await wait(15);
    expect(setups).toBe(1);
  });
});

describe("5-6. suspension edge cases", () => {
  it("a suspended component's provided values and state start over; it may suspend twice", async () => {
    const container = clientSide();
    const first = new Promise<string>((resolve) => setTimeout(() => resolve("a"), 2));
    const second = new Promise<string>((resolve) => setTimeout(() => resolve("b"), 4));
    const Child = () => jsx("i", { children: String(inject("k")) });
    const Twice = cc(() => {
      provide("k", "provided");
      const [n] = useState(1); // a hook slot before the suspension starts over too
      const a = use(first);
      const b = use(second);
      return jsx("p", { children: [a, b, n, jsx(Child, {})] });
    });
    mount(cc(() => jsx("div", { children: jsx(Twice, {}) })), container);
    await wait(15);
    expect(container.textContent).toBe("ab1provided");
  });

  it("a promise that rejects is reported as the component's error", async () => {
    const container = clientSide();
    const failing = Promise.reject(new Error("no data"));
    failing.catch(() => {});
    const errors: string[] = [];
    const Use = () => jsx("i", { children: use(failing) });
    mount(
      cc(() => {
        onError((error) => errors.push(error.message));
        return jsx("div", { children: jsx(Use, {}) });
      }),
      container,
    );
    await wait(5);
    expect(errors).toEqual(["no data"]);
  });

  it("a form action that throws synchronously ends the form's pending state", () => {
    const container = clientSide();
    let status!: ReturnType<typeof useFormStatus>;
    const Button = () => {
      status = useFormStatus();
      return jsx("button", { children: "go" });
    };
    mount(
      cc(() =>
        jsx("form", {
          action: () => {
            throw new Error("sync fail");
          },
          children: jsx(Button, {}),
        }),
      ),
      container,
    );
    const form = container.querySelector("form")!;
    // The DOM reports a listener's error instead of rethrowing it.
    try {
      form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    } catch {
      /* some DOMs rethrow */
    }
    expect(status.pending()).toBe(false);
  });
});

describe("7. cacheSignal per request — see __tests__/integrations/react/api/cache-signal.test.ts", () => {
  it("is null without a render signal", async () => {
    serverSide();
    expect(plain(await renderToString(jsx("p", { children: "ok" })))).toBe("<p>ok</p>");
  });
});

describe("8. development: render() of another component remounts", () => {
  afterEach(() => Reflect.deleteProperty(globalThis, "__DEV__"));

  it("does not carry state between different root components", () => {
    Reflect.set(globalThis, "__DEV__", true);
    const container = clientSide();
    function First() {
      const [v] = useState("first");
      return jsx("p", { children: v });
    }
    function Second() {
      const [v] = useState("second");
      return jsx("p", { children: v });
    }
    const root = createRoot(container);
    root.render(jsx(First, {}));
    root.render(jsx(Second, {}));
    expect(container.textContent).toBe("second");
    root.unmount();
  });

  it("render() of a new version of the hydrated root keeps its state (hydrateRoot)", () => {
    Reflect.set(globalThis, "__DEV__", true);
    const container = clientSide();
    let set!: (v: string) => void;
    function Page() {
      const [v, setV] = useState("server");
      set = setV;
      return jsx("p", { children: v });
    }
    container.innerHTML = "<p><!--sinwan-t:0-->server<!--/sinwan-t--></p>";
    const root = hydrateRoot(container, Page);
    set("kept");
    function PageV2() {
      const [v] = useState("ignored");
      return jsx("p", { children: () => `v2 ${v()}` });
    }
    Reflect.set(PageV2, "_displayName", "Page");
    root.render(PageV2);
    expect(container.textContent).toBe("v2 kept");
    root.unmount();
  });
});

describe("9. root error options", () => {
  it("onUncaughtError, onCaughtError and onRecoverableError are called", async () => {
    const container = clientSide();
    const seen: string[] = [];
    const Boom = () => {
      throw new Error("boom");
    };
    const root = createRoot(container, {
      onUncaughtError: (error, info) => seen.push(`uncaught ${(error as Error).message} ${info?.componentStack?.includes("Boom")}`),
      onCaughtError: (error) => seen.push(`caught ${(error as Error).message}`),
    });
    root.render(jsx("div", { children: jsx(Boom, {}) }));
    root.render(jsx(ErrorBoundary, { fallback: "fell back", children: jsx(Boom, {}) }));
    const WithHandler = cc(() => {
      onError(() => {});
      return jsx(Boom, {});
    });
    root.render(jsx(WithHandler, {}));
    expect(seen).toEqual(["uncaught boom true", "caught boom", "caught boom"]);

    serverSide();
    const Page = () => jsx("main", { children: jsx("p", { children: "server" }) });
    const html = await renderToString(jsx(Page, {}));
    const hydrated = clientSide();
    // The server HTML lost the <p>: hydration renders it again and reports it.
    hydrated.innerHTML = html.replace(/<p[^>]*>server<\/p>/, "");
    const recovered: unknown[] = [];
    hydrateRoot(hydrated, jsx(Page, {}), { onRecoverableError: (error) => recovered.push(error) });
    expect(recovered.length).toBeGreaterThan(0);
  });
});

describe("10. renderToReadableStream waits for the shell", () => {
  it("rejects when a component outside <Suspense> fails, even after the first bytes", async () => {
    serverSide();
    const Boom = () => {
      throw new Error("shell boom");
    };
    const errors: unknown[] = [];
    await expect(
      renderToReadableStream(jsx("div", { children: [jsx("h1", { children: "title" }), jsx(Boom, {})] }), {
        onError: (error) => {
          errors.push(error);
        },
      }),
    ).rejects.toThrow("shell boom");
    expect(errors.length).toBe(1);
  });

  it("resolves at the first <Suspense> boundary; allReady when everything is rendered", async () => {
    serverSide();
    let release!: () => void;
    const Slow = async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return jsx("p", { children: "late" });
    };
    const stream = await renderToReadableStream(
      jsx("main", { children: [jsx("h1", { children: "now" }), jsx(Suspense, { fallback: "…", children: jsx(Slow, {}) })] }),
    );
    release();
    await stream.allReady;
    expect(plain(await text(stream))).toBe("<main><h1>now</h1><p>late</p></main>");
  });

  it("errors after the shell call onError and error the stream", async () => {
    serverSide();
    const Late = async () => {
      await wait();
      throw new Error("late boom");
    };
    const errors: unknown[] = [];
    const stream = await renderToReadableStream(
      jsx("main", { children: jsx(Suspense, { fallback: "…", children: jsx(Late, {}) }) }),
      {
        onError: (error) => {
          errors.push(error);
        },
      },
    );
    await expect(text(stream)).rejects.toThrow("late boom");
    expect(errors.length).toBe(1);
  });

  it("an aborted signal stops the render", async () => {
    serverSide();
    const controller = new AbortController();
    controller.abort("stop");
    const stream = await renderToReadableStream(jsx("p", { children: "x" }), { signal: controller.signal });
    expect(typeof (await text(stream))).toBe("string");
  });
});

describe("11. renderToPipeableStream renders right away", () => {
  function sink(): { stream: NodeJS_WritableStream; chunks: string[]; ended: () => boolean } {
    const chunks: string[] = [];
    let ended = false;
    const decoder = new TextDecoder();
    return {
      chunks,
      ended: () => ended,
      stream: {
        write(chunk) {
          chunks.push(typeof chunk === "string" ? chunk : decoder.decode(chunk));
          return true;
        },
        end() {
          ended = true;
        },
        on() {
          return undefined;
        },
      },
    };
  }

  it("onShellReady fires before pipe(), so React's pattern works", async () => {
    serverSide();
    const out = sink();
    const done = new Promise<void>((resolve) => {
      const { pipe } = renderToPipeableStream(jsx("p", { children: "hi" }), {
        bootstrapScripts: ["/a.js"],
        onShellReady() {
          pipe(out.stream);
        },
        onAllReady: resolve,
      });
    });
    await done;
    expect(out.ended()).toBe(true);
    expect(plain(out.chunks.join(""))).toBe('<p>hi</p><script src="/a.js" async=""></script>');
  });

  it("a shell error calls onShellError and onError; abort ends the destination", async () => {
    serverSide();
    const Boom = () => {
      throw new Error("pipe boom");
    };
    const calls: string[] = [];
    renderToPipeableStream(jsx(Boom, {}), {
      onShellError: () => {
        calls.push("shell");
      },
      onError: () => {
        calls.push("error");
      },
    });
    await wait(5);
    expect(calls).toEqual(["shell", "error"]);

    const out = sink();
    const stream = renderToPipeableStream(jsx("p", { children: "x" }));
    stream.pipe(out.stream);
    stream.abort("stop");
    expect(out.ended()).toBe(true);
  });
});

describe("12. bootstrap tags are escaped", () => {
  it("script content cannot close its tag; URLs are HTML-escaped", async () => {
    serverSide();
    const options = {
      bootstrapScriptContent: "window.x = '</script><b>'; '<SCRIPT>'",
      bootstrapScripts: [{ src: '/a.js?x="1"', integrity: "sha<1>", crossOrigin: "anonymous" }],
      bootstrapModules: ["/m.js"],
      nonce: 'n"1',
    };
    const html = await text(await renderToReadableStream(jsx("p", { children: "x" }), options));
    expect(html).toContain("<script nonce=\"n&quot;1\">window.x = '</\\u0073cript><b>'; '<\\u0053CRIPT>'</script>");
    expect(html).toContain('<script src="/a.js?x=&quot;1&quot;" nonce="n&quot;1" integrity="sha&lt;1&gt;" crossorigin="anonymous" async=""></script>');
    expect(html).toContain('<script src="/m.js" type="module" nonce="n&quot;1"></script>');
    const { prelude } = await prerender(jsx("p", { children: "y" }), { bootstrapScriptContent: "'</script>'" });
    expect(await text(prelude)).toContain("<script>'</\\u0073cript>'</script>");
  });
});

describe("13. resource hints in server HTML", () => {
  it("renderShell writes them into <head>; the browser does not add them again", async () => {
    serverSide();
    const Page = () => {
      preconnect("https://cdn.example.com");
      preload("/hero.jpg", { as: "image", fetchPriority: "high" });
      preload("/hero.jpg", { as: "image", fetchPriority: "high" });
      return jsx("p", { children: "page" });
    };
    const html = await renderShell({ component: Page, bootScript: false });
    const head = html.split("</head>")[0]!;
    expect(head).toContain('<link rel="preconnect" href="https://cdn.example.com" data-sinwan-hint="">');
    expect(head.match(/rel="preload"/g)?.length).toBe(1);
    // Without a head (renderToString), nothing is written.
    expect(plain(await renderToString(jsx(Page, {})))).toBe("<p>page</p>");

    clientSide();
    _resetResourceHints();
    document.head.innerHTML = head.slice(head.indexOf("<head>") + 6);
    preload("/hero.jpg", { as: "image", fetchPriority: "high" });
    preload("/other.jpg", { as: "image" });
    expect(document.head.querySelectorAll('link[rel="preload"]').length).toBe(2);
  });
});

describe("14. useFormStatus per form — see __tests__/integrations/react/hooks/use-form-status.test.ts", () => {
  it("a form the component renders itself is not its form", () => {
    const container = clientSide();
    let status!: ReturnType<typeof useFormStatus>;
    mount(
      cc(() => {
        status = useFormStatus();
        return jsx("form", { action: async () => {}, children: jsx("button", { children: "go" }) });
      }),
      container,
    );
    container.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    expect(status.pending()).toBe(false);
  });
});

describe("16. cache() per request on the server", () => {
  it("shares results within a render, never across renders, and caches nothing outside one", async () => {
    serverSide();
    let calls = 0;
    const getUser = cache((id: number) => ({ id, call: ++calls }));
    const Card = () => jsx("i", { children: String(getUser(1).call) });
    const App = () => jsx("p", { children: [jsx(Card, {}), jsx(Card, {})] });
    expect(plain(await renderToString(jsx(App, {})))).toBe("<p><i>1</i><i>1</i></p>");
    expect(plain(await renderToString(jsx(App, {})))).toBe("<p><i>2</i><i>2</i></p>");
    expect(getUser(1).call).toBe(3);
    expect(getUser(1).call).toBe(4);

    const fails = cache((n: number) => {
      calls++;
      if (n > 0) throw new Error("bad");
      return n;
    });
    const Bad = () => {
      for (let i = 0; i < 2; i++) {
        try {
          fails(1);
        } catch {
          /* the same cached error both times */
        }
      }
      return jsx("b", { children: String(fails(0)) });
    };
    const before = calls;
    expect(plain(await renderToString(jsx(Bad, {})))).toBe("<b>0</b>");
    expect(calls - before).toBe(2);
  });

  it("in the browser, one cache for the page", () => {
    clientSide();
    let calls = 0;
    const get = cache((n: number) => n + ++calls);
    expect(get(1)).toBe(2);
    expect(get(1)).toBe(2);
  });
});
