import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { ErrorBoundary, Show, Suspense } from "../src/component/control-flow.ts";
import { onHydrated, onMounted, onUnmounted } from "../src/component/lifecycle.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { DEFAULT_HYDRATION_ADAPTER } from "../src/hydration/markers.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { use } from "../src/react/use.ts";
import { mount } from "../src/renderer/mount.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { streamHydratablePage } from "../src/server/stream.ts";
import type { SinwanComponent, SinwanNode } from "../src/types.ts";

let container: HTMLElement;
let log: string[];
beforeEach(() => {
  const win = new Window({ url: "http://localhost" });
  Reflect.set(win, "SyntaxError", SyntaxError);
  for (const name of ["document", "DocumentFragment"] as const) Reflect.set(globalThis, name, win[name]);
  Reflect.set(globalThis, "window", win);
  container = document.createElement("div");
  document.body.append(container);
  log = [];
});

/** Whether the page is rendered on the server now. */
const onServer = () => typeof window === "undefined";
const el = (tag: string, children: unknown, props: Record<string, unknown> = {}): SinwanNode =>
  jsx(tag, { ...props, children });
const component = (render: () => unknown): SinwanNode => jsx(render as SinwanComponent, {});
/** Throws where `when` says so, and is `<b>name</b>` elsewhere. */
const fails = (when: () => boolean, name = "works"): SinwanNode =>
  component(() => {
    if (when()) throw new Error("made up");
    return el("b", name);
  });
const always = () => true;
const inBrowser = () => !onServer();
const fallback = (error: Error, reset: () => void): SinwanNode =>
  el("button", ["sorry: ", error.message], { onClick: reset });
const boundary = (children: unknown, shown: unknown = fallback) =>
  jsx(ErrorBoundary, { fallback: shown as SinwanNode, children: children as SinwanNode });
/** Logs what happens to it. */
const watched = (name: string): SinwanNode =>
  component(() => {
    onMounted(() => void log.push(`${name} mounted`));
    onHydrated(() => void log.push(`${name} hydrated`));
    onUnmounted(() => void log.push(`${name} unmounted`));
    return el("i", name);
  });

const strip = (html: string) => DEFAULT_HYDRATION_ADAPTER.stripMarkers(html);
const shown = () => strip(container.innerHTML).replace(/<!--.*?-->/g, "");

/** Renders the page on the server, puts it in the document, and hydrates it. */
async function open(inside: () => SinwanNode, change: (html: string) => string = (html) => html) {
  const Page = () => el("main", [inside(), el("p", "after")]);
  const win = globalThis.window;
  Reflect.deleteProperty(globalThis, "window");
  let html: string;
  try {
    html = await renderToHydratableString(Page);
    expect(await new Response(streamHydratablePage(Page)).text()).toBe(html);
  } finally {
    Reflect.set(globalThis, "window", win);
  }
  container.innerHTML = change(html);
  const before = { html: shown(), nodes: [...container.querySelectorAll("*")], button: container.querySelector("button") };
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const error = spyOn(console, "error").mockImplementation(() => {});
  const app = hydrate(Page, container);
  const after = container.querySelector("p");
  return {
    app,
    html,
    before,
    /** Nothing was reported, and what stands after the boundary is the server's. */
    clean() {
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(after && before.nodes.includes(after)).toBe(true);
      warn.mockRestore();
      error.mockRestore();
    },
  };
}

const main = (inside: string) => `<main>${inside}<p>after</p></main>`;

describe("content that fails on the server and in the browser", () => {
  test("the fallback is there once, on the server's nodes, and works", async () => {
    let broken = true;
    const page = await open(() => boundary([el("b", "one"), fails(() => broken), el("b", "two")]));
    expect(strip(page.html)).toBe(main("<button>sorry: made up</button>"));
    expect(shown()).toBe(main("<button>sorry: made up</button>"));
    const button = container.querySelector("button");
    expect(button).toBe(page.before.button);
    page.clean();

    broken = false;
    button?.click();
    await nextTick();
    expect(shown()).toBe(main("<b>one</b><b>works</b><b>two</b>"));
    page.app.unmount();
    expect(container.innerHTML).toBe("");
  });

  test("a handler of the content is not left on the fallback", async () => {
    const onClick = () => log.push("clicked");
    const page = await open(() => boundary([el("b", "one", { onClick }), fails(always)], el("b", "sorry")));
    container.querySelector("b")?.click();
    expect(log).toEqual([]);
    expect(shown()).toBe(main("<b>sorry</b>"));
    page.clean();
  });

  test("without a fallback there is nothing", async () => {
    const page = await open(() => boundary([el("b", "one"), fails(always)], null));
    expect(shown()).toBe(main(""));
    page.clean();
  });

  test("only the boundary whose content fails shows its fallback", async () => {
    const page = await open(() =>
      boundary([el("i", "outer"), boundary([el("b", "one"), fails(always)], "inner "), boundary(el("u", "fine"))]),
    );
    expect(shown()).toBe(main("<i>outer</i>inner <u>fine</u>"));
    page.clean();
  });

  test("a fallback that fails goes to the boundary around it", async () => {
    const page = await open(() => boundary([el("i", "outer"), boundary(fails(always), fails(always))]));
    expect(shown()).toBe(main("<button>sorry: made up</button>"));
    page.clean();
  });

  test("its components are mounted and hydrated once, those of the content never", async () => {
    const page = await open(() => boundary([watched("content"), fails(always)], watched("fallback")));
    expect(log).toEqual(["fallback mounted", "fallback hydrated"]);
    page.app.unmount();
    expect(log.at(-1)).toBe("fallback unmounted");
  });
});

describe("content that fails only on the server", () => {
  test("takes the place of the fallback", async () => {
    const page = await open(() => boundary([el("i", "one "), fails(onServer)]));
    expect(page.before.html).toContain("sorry");
    expect(shown()).toBe(main("<i>one </i><b>works</b>"));
    page.clean();
  });

  test("a later error shows the fallback, and its reset the content", async () => {
    const broken = signal(false);
    await open(() => boundary(jsx(Show, { when: () => broken.value, fallback: fails(onServer), children: fails(() => broken.value) })));
    expect(shown()).toBe(main("<b>works</b>"));
    broken.value = true;
    await nextTick();
    await nextTick();
    expect(shown()).toBe(main("<button>sorry: made up</button>"));
    broken.value = false;
    container.querySelector("button")?.click();
    await nextTick();
    expect(shown()).toBe(main("<b>works</b>"));
  });
});

describe("content that fails only in the browser", () => {
  test("gives way to the fallback, and nothing after it moves", async () => {
    const page = await open(() => boundary([el("i", "one"), fails(inBrowser), el("i", "two")]));
    expect(page.before.html).toContain("<i>one</i><b>works</b><i>two</i>");
    expect(shown()).toBe(main("<button>sorry: made up</button>"));
    page.clean();
  });
});

/** An async component that settles after a moment. */
const slow = (when: () => boolean): SinwanNode =>
  component(async () => {
    await Bun.sleep(3);
    if (when()) throw "too late";
    return el("b", "loaded");
  });

describe("slow content that failed on the server", () => {
  test("the server's fallback stays until the content is there", async () => {
    const page = await open(() => boundary([watched("content"), slow(onServer)]));
    expect(shown()).toBe(page.before.html);
    expect(container.querySelector("button")).toBe(page.before.button);
    await Bun.sleep(12);
    expect(shown()).toBe(main("<i>content</i><b>loaded</b>"));
    expect(log).toEqual(["content mounted"]);
    page.clean();
  });

  test("it is hydrated when the content fails again", async () => {
    const page = await open(() => boundary([el("b", "one"), slow(always)], () => watched("fallback")));
    const server = container.querySelector("i");
    expect(log).toEqual([]);
    await Bun.sleep(12);
    expect(shown()).toBe(main("<i>fallback</i>"));
    expect(container.querySelector("i")).toBe(server);
    expect(log).toEqual(["fallback mounted", "fallback hydrated"]);
    page.clean();
  });

  test("waits for each promise of it in turn", async () => {
    await open(() => boundary([slow(onServer), slow(onServer)]));
    await Bun.sleep(20);
    expect(shown()).toBe(main("<b>loaded</b><b>loaded</b>"));
  });

  test("a page that is left meanwhile stays empty", async () => {
    const page = await open(() => boundary(slow(onServer)));
    page.app.unmount();
    await Bun.sleep(12);
    expect(container.innerHTML).toBe("");
  });

  test("a <Suspense> in it shows its own fallback", async () => {
    await open(() => boundary(jsx(Suspense, { fallback: "wait", children: slow(onServer) })));
    expect(shown()).toBe(main("wait"));
    await Bun.sleep(12);
    expect(shown()).toBe(main("<b>loaded</b>"));
  });
});

describe("content the server had and the browser waits for", () => {
  const later = (then: () => unknown) => {
    const ready = Bun.sleep(3).then(then);
    return component(() => el("b", onServer() ? "same" : use(ready as Promise<string>)));
  };

  test("stays until it is ready", async () => {
    let part: SinwanNode;
    const page = await open(() => boundary([el("i", "one"), (part ??= later(() => "same"))]));
    expect(shown()).toBe(page.before.html);
    await Bun.sleep(12);
    expect(shown()).toBe(page.before.html);
    page.clean();
  });

  test("gives way to the fallback when it fails", async () => {
    let part: SinwanNode;
    await open(() =>
      boundary([
        el("i", "one"),
        (part ??= later(() => {
          throw new Error("late");
        })),
      ]),
    );
    await Bun.sleep(12);
    expect(shown()).toBe(main("<button>sorry: late</button>"));
  });
});

describe("HTML of another version or a broken connection", () => {
  const unmarked = (html: string) => html.replace(/<!--\/?sinwan-ef?-->/g, "");

  test("without the comments the content is hydrated where it stands", async () => {
    const page = await open(() => boundary([el("b", "one"), el("b", "two")]), unmarked);
    expect(shown()).toBe(page.before.html);
    page.clean();
  });

  test("without the comments the fallback is hydrated where it stands", async () => {
    const page = await open(() => boundary(fails(always)), unmarked);
    expect(shown()).toBe(main("<button>sorry: made up</button>"));
    page.clean();
  });

  test("without the comments a <Suspense> around it waits", async () => {
    const ready = Bun.sleep(3).then(() => "here");
    await open(
      () =>
        jsx(Suspense, {
          fallback: "wait",
          children: boundary(component(() => el("b", onServer() ? "here" : use(ready)))),
        }),
      unmarked,
    );
    expect(shown()).not.toContain("sorry");
    await Bun.sleep(12);
    expect(shown()).toContain("<b>here</b>");
    expect(shown()).not.toContain("sorry");
  });

  test("without the closing comment the rest of the element is the boundary's", async () => {
    container.innerHTML = "<main><!--sinwan-ef-->sorry</main>";
    hydrate((() => el("main", boundary(fails(always), "sorry"))) as SinwanComponent, container);
    expect(container.innerHTML).toBe("<main><!--sinwan-ef-->sorry<!--/sinwan-e--></main>");
  });
});

describe("a <Suspense> around an ErrorBoundary, in the browser", () => {
  const draw = (inside: SinwanNode) => {
    mount((() => jsx(Suspense, { fallback: "wait", children: boundary(["one ", inside]) })) as SinwanComponent, container);
  };

  test("waits for async content instead of showing the error fallback", async () => {
    draw(slow(() => false));
    expect(shown()).toBe("wait");
    await Bun.sleep(12);
    expect(shown()).toBe("one <b>loaded</b>");
  });

  test("one in content that failed stays away when its own content is ready", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const inner = jsx(Suspense, { fallback: "wait", children: slow(() => false) });
    mount((() => boundary([[inner, fails(always)]])) as SinwanComponent, container);
    await Bun.sleep(12);
    expect(shown()).toBe("<button>sorry: made up</button>");
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  test("the boundary gets what it fails with", async () => {
    draw(slow(always));
    expect(shown()).toBe("wait");
    await Bun.sleep(12);
    expect(shown()).toBe("<button>sorry: too late</button>");
  });
});
