import { describe, it, expect } from "bun:test";
import { signal } from "../src/reactivity/signal.ts";
import { computed } from "../src/reactivity/index.ts";
import {
  registerPage,
  getPage,
  hasPage,
  renderPage,
  renderToString,
  isSlots,
} from "../src/server/renderer.ts";
import { HtmlEscapedString, raw } from "../src/common/escaper.ts";
import {
  Show,
  For,
  Switch,
  Match,
  Index,
  Key,
  Dynamic,
  Portal,
  Visible,
  SHOW_TYPE,
} from "../src/component/control-flow.ts";
import { cc } from "../src/component/create.ts";
import { ACTIVITY_TYPE } from "../src/component/control-flow.ts";
import { island } from "../src/component/island.ts";
import type { SinwanElement, SinwanNode } from "../src/types.ts";
import { renderToHydratablePage } from "../src/server/renderer.ts";
import {
  renderNodeToHydratableString,
  renderToHydratableString,
} from "../src/server/hydration-markers.ts";
import { renderServerAttribute } from "../src/server/attribute-utils.ts";
import { streamHydratableNode } from "../src/server/stream.ts";
import { ErrorBoundary, Virtual } from "../src/component/control-flow.ts";
import { Suspense } from "../src/react/suspense.ts";
import { Activity } from "../src/react/activity.ts";
import { ViewTransition } from "../src/react/view-transition.ts";

const STATE_GETTER_MARKER = Symbol.for("sinwan.state_getter");

function el(
  tag: string | Function,
  props: Record<string, unknown> = {},
  ...children: any[]
): SinwanElement {
  return { tag: tag as any, props: { ...props, children }, children };
}

describe("page registry", () => {
  it("registerPage, getPage, hasPage, renderPage work end-to-end", async () => {
    const Home = cc<{ title: string }>((data) => el("h1", {}, data.title));
    registerPage("home", Home as any);
    expect(hasPage("home")).toBe(true);
    expect(getPage<{ title: string }>("home" as any)).toBe(Home);
    const html = await renderPage("home", { title: "Hello" });
    expect(html).toContain("<h1>Hello</h1>");
  });

  it("renderPage throws when page is not registered", async () => {
    expect(renderPage("missing", {})).rejects.toThrow(
      'Page "missing" not found in registry',
    );
  });

  it("getPage returns undefined for missing pages", () => {
    expect(getPage("missing")).toBeUndefined();
  });

  it("hasPage returns false for missing pages", () => {
    expect(hasPage("missing")).toBe(false);
  });
});

describe("renderToString primitives", () => {
  it("renders null, undefined, and boolean as empty string", async () => {
    expect(await renderToString(null)).toBe("");
    expect(await renderToString(undefined)).toBe("");
    expect(await renderToString(true)).toBe("");
    expect(await renderToString(false)).toBe("");
  });

  it("renders and escapes strings", async () => {
    expect(await renderToString("<script>")).toBe("&lt;script&gt;");
  });

  it("renders numbers", async () => {
    expect(await renderToString(42)).toBe("42");
    expect(await renderToString(0)).toBe("0");
  });

  it("renders HtmlEscapedString raw", async () => {
    const safe = raw("<b>bold</b>");
    expect(await renderToString(safe)).toBe("<b>bold</b>");
  });

  it("renders signals as escaped text", async () => {
    const s = signal("<tag>");
    expect(await renderToString(s as any)).toBe("&lt;tag&gt;");
  });

  it("renders computed as escaped text", async () => {
    const s = signal(1);
    const c = computed(() => s.value + 1);
    expect(await renderToString(c as any)).toBe("2");
  });

  it("renders state getter functions", async () => {
    const getter = () => "hello";
    (getter as any)[STATE_GETTER_MARKER] = true;
    expect(await renderToString(getter as any)).toBe("hello");
  });

  it("renders arrays by concatenating children", async () => {
    const html = await renderToString([
      el("span", {}, "a"),
      el("span", {}, "b"),
    ]);
    expect(html).toBe("<span>a</span><span>b</span>");
  });

  it("renders promises by awaiting", async () => {
    const html = await renderToString(Promise.resolve(el("div", {}, "async")));
    expect(html).toBe("<div>async</div>");
  });
});

describe("renderToString elements", () => {
  it("renders void elements without closing tag", async () => {
    expect(await renderToString(el("input", { type: "text" }))).toBe(
      '<input type="text">',
    );
  });

  it("renders intrinsic elements with children", async () => {
    expect(await renderToString(el("p", {}, "hello"))).toBe("<p>hello</p>");
  });

  it("renders enumerated boolean attributes as true/false strings", async () => {
    const html = await renderToString(el("div", { draggable: true }));
    expect(html).toBe('<div draggable="true"></div>');
  });

  it("strips event props", async () => {
    const html = await renderToString(
      el("button", { onClick: () => {} }, "click"),
    );
    expect(html).toBe("<button>click</button>");
  });

  it("strips null/false attributes", async () => {
    const html = await renderToString(
      el("div", { hidden: null, active: false, title: "ok" }),
    );
    expect(html).toBe('<div title="ok"></div>');
  });

  it("supports dangerouslySetInnerHTML", async () => {
    const html = await renderToString(
      el("div", { dangerouslySetInnerHTML: { __html: "<b>raw</b>" } }),
    );
    expect(html).toBe("<div><b>raw</b></div>");
  });

  it("renders functional components", async () => {
    const Comp = cc<{ msg: string }>(({ msg }) => el("span", {}, msg));
    expect(await renderToString(el(Comp, { msg: "hi" }))).toBe(
      "<span>hi</span>",
    );
  });

  it("renders async functional components", async () => {
    const AsyncComp = cc(async () => el("div", {}, "async"));
    expect(await renderToString(el(AsyncComp, {}))).toBe("<div>async</div>");
  });
});

describe("renderToString control flow", () => {
  it("renders Show when true", async () => {
    const html = await renderToString({
      tag: Show,
      props: { when: true, fallback: "no", children: () => el("b", {}, "yes") },
      children: [],
    });
    expect(html).toBe("<b>yes</b>");
  });

  it("renders Show when false with fallback", async () => {
    const html = await renderToString({
      tag: Show,
      props: { when: false, fallback: el("i", {}, "no") },
      children: [],
    });
    expect(html).toBe("<i>no</i>");
  });

  it("renders Show when false without fallback", async () => {
    const html = await renderToString({
      tag: Show,
      props: { when: false },
      children: [],
    });
    expect(html).toBe("");
  });

  it("renders Show fallback from a Show type element", async () => {
    const html = await renderToString({
      tag: SHOW_TYPE,
      props: { when: false, fallback: el("i", {}, "no") },
      children: [],
    });
    expect(html).toBe("<i>no</i>");
  });

  it("falls back to children for unknown element tags", async () => {
    const html = await renderToString({
      tag: 42 as any,
      props: {},
      children: [el("span", {}, "child")],
    });
    expect(html).toBe("<span>child</span>");
  });

  it("renders For with items", async () => {
    const html = await renderToString({
      tag: For,
      props: {
        each: ["a", "b", "c"],
        children: (item: string) => el("li", {}, item),
      },
      children: [],
    });
    expect(html).toBe("<li>a</li><li>b</li><li>c</li>");
  });

  it("renders For with empty array and fallback", async () => {
    const html = await renderToString({
      tag: For,
      props: {
        each: [],
        fallback: el("p", {}, "empty"),
        children: (item: string) => el("li", {}, item),
      },
      children: [],
    });
    expect(html).toBe("<p>empty</p>");
  });

  it("renders For without children function", async () => {
    const html = await renderToString({
      tag: For,
      props: { each: [1, 2] },
      children: [],
    });
    expect(html).toBe("");
  });

  it("renders Switch/Match", async () => {
    const html = await renderToString({
      tag: Switch,
      props: {
        children: [
          {
            tag: Match,
            props: { when: false, children: "a" },
            children: ["a"],
          },
          { tag: Match, props: { when: true, children: "b" }, children: ["b"] },
          { tag: Match, props: { when: true, children: "c" }, children: ["c"] },
        ],
      },
      children: [],
    });
    expect(html).toBe("b");
  });

  it("renders Match with function children", async () => {
    const html = await renderToString({
      tag: Match,
      props: { when: true, children: (v: boolean) => el("span", {}, "ok") },
      children: [],
    });
    expect(html).toBe("<span>ok</span>");
  });

  it("renders Match when false as empty", async () => {
    const html = await renderToString({
      tag: Match,
      props: { when: false, fallback: "fallback", children: "content" },
      children: [],
    });
    expect(html).toBe("");
  });

  it("renders Index with items", async () => {
    const html = await renderToString({
      tag: Index,
      props: {
        each: ["x", "y"],
        children: (item: () => string, index: number) =>
          el("span", {}, `${index}-${item()}`),
      },
      children: [],
    });
    expect(html).toBe("<span>0-x</span><span>1-y</span>");
  });

  it("renders Index with empty array and fallback", async () => {
    const html = await renderToString({
      tag: Index,
      props: {
        each: [],
        fallback: "empty",
        children: (item: any, i: number) => "x",
      },
      children: [],
    });
    expect(html).toBe("empty");
  });

  it("renders Key", async () => {
    const html = await renderToString({
      tag: Key,
      props: { when: "mykey", children: (k: string) => el("b", {}, k) },
      children: [],
    });
    expect(html).toBe("<b>mykey</b>");
  });

  it("renders Dynamic with string tag", async () => {
    const html = await renderToString(
      el(Dynamic, { component: "section" }, "content"),
    );
    expect(html).toBe("<section>content</section>");
  });

  it("renders Dynamic with function tag", async () => {
    const Func = cc(() => el("em", {}, "func"));
    const html = await renderToString(
      el(Dynamic, { component: Func }, "ignored"),
    );
    expect(html).toBe("<em>func</em>");
  });

  it("renders Dynamic with invalid tag as empty", async () => {
    const html = await renderToString(
      el(Dynamic, { component: 123 }, "content"),
    );
    expect(html).toBe("");
  });

  it("renders Portal as empty", async () => {
    const html = await renderToString(
      el(Portal, { mount: "body" }, el("div", {}, "portal")),
    );
    expect(html).toBe("");
  });

  it("renders Visible", async () => {
    const html = await renderToString(el(Visible, { when: true }, "shown"));
    expect(html).toContain("shown");
  });

  it("renders Activity visible mode", async () => {
    const html = await renderToString({
      tag: ACTIVITY_TYPE,
      props: { mode: "visible", children: "hello" },
      children: ["hello"],
    });
    expect(html).toBe('<div data-sinwan-activity="visible">hello</div>');
  });

  it("renders Activity hidden mode", async () => {
    const html = await renderToString({
      tag: ACTIVITY_TYPE,
      props: { mode: "hidden", children: "hello" },
      children: ["hello"],
    });
    expect(html).toBe('<div data-sinwan-activity="hidden" hidden>hello</div>');
  });
});

describe("renderToString islands", () => {
  it("renders an island element", async () => {
    const Inner = cc<{ msg: string }>(({ msg }) => el("span", {}, msg));
    const Island = island(Inner, { name: "test" });
    const html = await renderToString(el(Island as any, { msg: "hi" }));
    expect(html).toContain('data-sinwan-island="test"');
    expect(html).toContain("<span");
    expect(html).toContain(">hi</span>");
  });

  it("throws when island props serialization fails", async () => {
    const Inner = cc(() => el("span", {}, "x"));
    const Island = island(Inner, { name: "bad" });
    const node = (Island as any)({});
    // Mutate serializeProps to throw
    (node.props as any).__island.serializeProps = () => {
      throw new Error("bad props");
    };
    expect(renderToString(node)).rejects.toThrow("bad props");
  });
});

describe("server rendering contracts", () => {
  for (const [name, render] of [
    ["plain", renderToString],
    ["hydratable", renderNodeToHydratableString],
  ] as const) {
    describe(name, () => {
      it("renders fragments containing text and elements", async () => {
        expect(
          await render(el("", {}, "before", null, el("b", {}, "after"))),
        ).toBe("before<b>after</b>");
      });

      it("resolves nested and empty state getters", async () => {
        for (const value of [null, false, [el("b", {}, "nested"), "&"]]) {
          const getter = Object.assign(() => value, {
            [STATE_GETTER_MARKER]: true,
          });
          expect(await render(getter)).toBe(
            value == null || value === false ? "" : "<b>nested</b>&amp;",
          );
        }
      });

      it("resolves plain getters returning trees", async () => {
        expect(await render(() => [el("b", {}, "nested"), "&"])).toBe(
          "<b>nested</b>&amp;",
        );
      });

      it("catches non-Error throws and provides a callable reset", async () => {
        const broken = (): never => {
          throw "render failed";
        };
        const node = ErrorBoundary({
          children: el(broken),
          fallback(error, reset) {
            expect(error).toBeInstanceOf(Error);
            reset();
            return el("output", {}, error.message);
          },
        });
        const output = "<output>render failed</output>";
        expect(await render(node)).toBe(name === "plain" ? output : `<!--sinwan-ef-->${output}<!--/sinwan-e-->`);
      });

      it("renders static error fallbacks and successful boundary children", async () => {
        const broken = (): never => {
          throw new Error("broken");
        };
        expect(
          await render(
            ErrorBoundary({ children: el(broken), fallback: "safe" }),
          ),
        ).toBe(name === "plain" ? "safe" : "<!--sinwan-ef-->safe<!--/sinwan-e-->");
        expect(
          await render(
            ErrorBoundary({ children: "healthy", fallback: "wrong" }),
          ),
        ).toBe(name === "plain" ? "healthy" : "<!--sinwan-e-->healthy<!--/sinwan-e-->");
      });

      it("awaits suspense children instead of emitting the fallback", async () => {
        expect(
          await render(
            Suspense({
              children: Promise.resolve("ready"),
              fallback: "loading",
            }),
          ),
        ).toBe(name === "plain" ? "ready" : "<!--sinwan-a-->ready<!--/sinwan-a-->");
      });

      it("renders view transition wrappers only when named", async () => {
        expect(await render(ViewTransition({ children: "plain" }))).toBe(
          "plain",
        );
        expect(
          await render(
            ViewTransition({ name: "card", as: "section", children: "named" }),
          ),
        ).toBe('<section style="view-transition-name:card">named</section>');
        expect(
          await render(ViewTransition({ name: "card", children: "default" })),
        ).toBe('<div style="view-transition-name:card">default</div>');
      });

      it("renders activity using its selected wrapper and reactive mode", async () => {
        const mode = signal<"hidden" | "visible">("hidden");
        expect(
          await render(Activity({ mode, as: "section", children: "retained" })),
        ).toBe(
          '<section data-sinwan-activity="hidden" hidden>retained</section>',
        );
        mode.value = "visible";
        expect(await render(Activity({ mode, children: "retained" }))).toBe(
          '<div data-sinwan-activity="visible">retained</div>',
        );
      });

      for (const [minRendered, expectedCount] of [
        [0, 1],
        [5, 5],
        [20, 8],
      ] as const) {
        it(`bounds the virtual window with minRendered=${minRendered}`, async () => {
          const calls: number[] = [];
          const node = Virtual({
            each: Array.from({ length: 8 }, (_, i) => `item-${i}`),
            itemHeight: 10,
            containerHeight: 10,
            overscan: 0,
            minRendered,
            children(item, index) {
              calls.push(index());
              return el("span", {}, item);
            },
          });
          const html = await render(node);
          expect(calls).toEqual(
            Array.from({ length: expectedCount }, (_, i) => i),
          );
          expect(html).toStartWith(
            '<div style="overflow:auto;height:10px"><div style="position:relative;height:80px">',
          );
          for (let i = 0; i < expectedCount; i++) {
            expect(html).toContain(
              `<div style="position:absolute;top:${i * 10}px;left:0;right:0"><span>item-${i}</span></div>`,
            );
          }
          expect(html).toEndWith("</div></div>");
        });
      }

      it("uses virtual defaults and empty-list fallbacks", async () => {
        const children = (item: number, index: () => number): SinwanNode =>
          `${index()}:${item};`;
        expect(
          await render(
            Virtual({
              each: [],
              itemHeight: 10,
              containerHeight: 20,
              children,
              fallback: "empty",
            }),
          ),
        ).toBe("empty");
        expect(
          await render(
            Virtual({
              each: [],
              itemHeight: 10,
              containerHeight: 20,
              children,
            }),
          ),
        ).toBe("");
        const html = await render(
          Virtual({
            each: [1, 2],
            itemHeight: 10,
            containerHeight: 20,
            children,
          }),
        );
        expect(html).toContain("0:1;");
        expect(html).toContain("1:2;");
      });

      it("handles index and for fallbacks without render functions", async () => {
        for (const tag of [Index, For]) {
          expect(
            await render({
              tag,
              props: { each: [1], fallback: "missing renderer" },
              children: [],
            }),
          ).toBe("missing renderer");
          expect(
            await render({ tag, props: { each: [1] }, children: [] }),
          ).toBe("");
        }
        expect(
          await render(
            Index({
              each: [],
              children: (item: () => number) => item(),
              fallback: "empty",
            }),
          ),
        ).toBe("empty");
      });
    });
  }

  it("renders plain scalar and empty getters", async () => {
    for (const [getter, expected] of [
      [() => null, ""],
      [() => false, ""],
      [() => "<&", "&lt;&amp;"],
      [() => 12, "12"],
    ] as const) {
      expect(await renderToString(getter)).toBe(expected);
    }
  });

  it("renders registered hydratable pages and rejects absent registrations", async () => {
    const Page = cc<{ title: string }>(({ title }) => el("h1", {}, title));
    registerPage("server-coverage-hydratable", Page);
    expect(
      await renderToHydratablePage(
        "server-coverage-hydratable",
        { title: "<&" },
        { identifierPrefix: "page-" },
      ),
    ).toBe('<h1 data-sinwan-id="c0">&lt;&amp;</h1>');
    await expect(
      renderToHydratablePage("server-coverage-unregistered", {}),
    ).rejects.toThrow('Page "server-coverage-unregistered" not found');
  });

  it("renders async nested scalar components and promised nodes", async () => {
    const Child = async () => "<&";
    // Async output is wrapped in async markers, so hydration can adopt it.
    expect(await renderNodeToHydratableString(el(Child))).toBe("<!--sinwan-a-->&lt;&amp;<!--/sinwan-a-->");
    expect(
      await renderNodeToHydratableString(Promise.resolve(el("b", {}, "ready"))),
    ).toBe("<!--sinwan-a--><b>ready</b><!--/sinwan-a-->");
    expect(await new Response(streamHydratableNode(Promise.resolve(el("b", {}, "ready")))).text()).toBe(
      "<!--sinwan-a--><b>ready</b><!--/sinwan-a-->",
    );
  });

  it("marks the first intrinsic root after fragment text", async () => {
    expect(
      await renderToHydratableString(() =>
        el("", {}, "before", el("b", {}, "first"), el("i", {}, "second")),
      ),
    ).toBe('before<b data-sinwan-id="c0">first</b><i>second</i>');
  });

  it("supports standalone Match and Portal elements in hydratable output", async () => {
    expect(
      await renderNodeToHydratableString(
        Match({ when: "yes", children: (value) => value }),
      ),
    ).toBe("yes");
    expect(
      await renderNodeToHydratableString(
        Match({ when: false, children: "hidden" }),
      ),
    ).toBe("");
    expect(
      await renderNodeToHydratableString(Portal({ children: "client-only" })),
    ).toBe("");
  });

  it("resolves getter attributes and omits non-renderable values", async () => {
    expect(
      await renderNodeToHydratableString(
        el("label", {
          htmlFor: () => "field<&",
          title: () => null,
          extra: Symbol("omitted"),
        }),
      ),
    ).toBe('<label for="field&lt;&amp;"></label>');
  });
});

describe("server attribute serialization", () => {
  it("renders defaultValue and defaultChecked as HTML value/checked", () => {
    expect(renderServerAttribute("defaultValue", "/api/hello")).toBe(
      ' value="/api/hello"',
    );
    expect(renderServerAttribute("defaultChecked", true)).toBe(" checked");
    expect(renderServerAttribute("defaultChecked", false)).toBe("");
  });
  it("filters non-renderable values", () => {
    for (const value of [
      undefined,
      null,
      false,
      Symbol("x"),
      1n,
      NaN,
      Infinity,
      {},
      (value: string) => value,
    ]) {
      expect(renderServerAttribute("title", value)).toBe("");
    }
  });

  it("serializes class arrays and ignores inherited class/style entries", () => {
    expect(renderServerAttribute("class", ["one", false, null, "two", 0])).toBe(
      ' class="one two"',
    );
    const classes = { active: true, disabled: false };
    Object.setPrototypeOf(classes, { inherited: true });
    expect(renderServerAttribute("class", classes)).toBe(' class="active"');
    const style = { backgroundColor: "red", "--accent": "blue", hidden: null };
    Object.setPrototypeOf(style, { inherited: "wrong" });
    expect(renderServerAttribute("style", style)).toBe(
      ' style="background-color:red;--accent:blue"',
    );
  });

  it("blocks dangerous protocols while preserving safe URLs", () => {
    const previous = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    try {
      for (const url of [
        " javascript:alert(1)",
        "VBScript:run",
        "data:text/html,<b>",
        "data:image/svg+xml,<svg>",
      ]) {
        expect(renderServerAttribute("href", url)).toBe("");
      }
      expect(warnings).toHaveLength(4);
      expect(renderServerAttribute("href", "/safe?a=1&b=2")).toBe(
        ' href="/safe?a=1&amp;b=2"',
      );
      expect(renderServerAttribute("src", "data:image/png;base64,abc")).toBe(
        ' src="data:image/png;base64,abc"',
      );
    } finally {
      console.warn = previous;
    }
  });
});

describe("isSlots", () => {
  it("returns true for plain objects", () => {
    expect(isSlots({ header: "hi" })).toBe(true);
  });

  it("returns false for arrays", () => {
    expect(isSlots(["a", "b"])).toBe(false);
  });

  it("returns false for null", () => {
    expect(isSlots(null)).toBe(false);
  });

  it("returns false for HtmlEscapedString", () => {
    expect(isSlots(raw("<b>"))).toBe(false);
  });
});
