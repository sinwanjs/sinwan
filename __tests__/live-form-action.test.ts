import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { resetDevWarnings } from "../src/dev/warn.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { computed, nextTick, signal } from "../src/reactivity/index.ts";
import { useState } from "../src/react/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { _$bindAttr } from "../src/renderer/web.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { renderToString } from "../src/server/renderer.ts";

type Action = (formData: FormData) => void;

let window: Window;
let container: HTMLElement;

beforeEach(() => {
  window = new Window({ url: "http://localhost" });
  Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    Node: window.Node,
    Text: window.Text,
    Comment: window.Comment,
    DocumentFragment: window.DocumentFragment,
    FormData: window.FormData,
  });
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "__DEV__");
});

function find(selector: string): Element {
  const element = container.querySelector(selector);
  if (!element) throw new Error(`no ${selector}`);
  return element;
}

/** Submits the form and tells whether its default (sending it to the URL) was prevented. */
async function submit(submitter: Element | null = null): Promise<boolean> {
  const event = new window.Event("submit", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "submitter", { value: submitter });
  Reflect.apply(Reflect.get(find("form"), "dispatchEvent"), find("form"), [event]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return event.defaultPrevented;
}

/** Runs `render` where there is no DOM, as on a server. */
async function onServer(render: () => Promise<string>): Promise<string> {
  const dom = { window: globalThis.window, document: globalThis.document };
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
  try {
    return await render();
  } finally {
    Object.assign(globalThis, dom);
  }
}

describe("<form action> read live", () => {
  const url = signal("/a");
  const sources: Array<[string, () => unknown]> = [
    ["a compiled read", () => _$bindAttr("action", () => url.value)],
    ["a signal", () => url],
    ["a computed", () => computed(() => url.value)],
    ["a compiled read of a signal", () => _$bindAttr("action", () => url)],
  ];

  beforeEach(() => {
    url.value = "/a";
  });

  for (const [name, source] of sources) {
    it(`keeps the URL of ${name} and lets the browser send the form`, async () => {
      mount(cc(() => jsx("form", { action: source(), method: "get" })), container);
      expect(find("form").getAttribute("action")).toBe("/a");
      expect(find("form").getAttribute("method")).toBe("get");
      expect(await submit()).toBe(false);
      url.value = "/b";
      await nextTick();
      expect(find("form").getAttribute("action")).toBe("/b");
    });

    it(`writes the URL of ${name} in server HTML`, async () => {
      const form = () => jsx("form", { action: source() });
      expect(await onServer(() => renderToString(form()))).toBe('<form action="/a"></form>');
      expect(await onServer(() => renderToHydratableString(cc(form), {}))).toContain('action="/a"');
    });
  }

  it("keeps the URL of a useState getter", async () => {
    let setUrl: (next: string) => void = () => {};
    mount(
      cc(() => {
        const [current, setCurrent] = useState("/a");
        setUrl = setCurrent;
        return jsx("form", { action: current });
      }),
      container,
    );
    expect(find("form").getAttribute("action")).toBe("/a");
    setUrl("/b");
    await nextTick();
    expect(find("form").getAttribute("action")).toBe("/b");
  });

  it("follows the URL after hydration", async () => {
    const App = cc(() => jsx("form", { action: _$bindAttr("action", () => url.value) }));
    container.innerHTML = await onServer(() => renderToHydratableString(App, {}));
    const server = find("form");
    hydrate(App, container);
    expect(find("form")).toBe(server);
    url.value = "/b";
    await nextTick();
    expect(server.getAttribute("action")).toBe("/b");
    expect(await submit()).toBe(false);
  });

  it("has no action attribute while the value is empty", async () => {
    const target = signal<string | undefined>(undefined);
    mount(cc(() => jsx("form", { action: target })), container);
    expect(find("form").hasAttribute("action")).toBe(false);
    expect(find("form").hasAttribute("method")).toBe(false);
    target.value = "/late";
    await nextTick();
    expect(find("form").getAttribute("action")).toBe("/late");
  });

  it("treats null as no action", async () => {
    mount(cc(() => jsx("form", { action: null })), container);
    expect(find("form").hasAttribute("action")).toBe(false);
    expect(await submit()).toBe(false);
  });

  it("runs a function read live on submit only, and switches to a URL", async () => {
    const calls: string[] = [];
    const save: Action = () => {
      calls.push("save");
    };
    const target = signal<Action | string>(save);
    mount(cc(() => jsx("form", { action: _$bindAttr("action", () => target.value), method: () => "get" })), container);
    expect(calls).toEqual([]);
    expect(find("form").hasAttribute("action")).toBe(false);
    expect(find("form").getAttribute("method")).toBe("post");
    expect(await submit()).toBe(true);
    expect(calls).toEqual(["save"]);
    target.value = "/send";
    await nextTick();
    expect(find("form").getAttribute("action")).toBe("/send");
    expect(find("form").getAttribute("method")).toBe("get");
    expect(await submit()).toBe(false);
    expect(calls).toEqual(["save"]);
  });

  for (const handler of ["onSubmit", "onsubmit"]) {
    it(`calls ${handler} with a live URL and with a function`, async () => {
      const calls: string[] = [];
      const target = signal<Action | string>("/a");
      mount(cc(() => jsx("form", { action: target, [handler]: () => calls.push("handler") })), container);
      expect(await submit()).toBe(false);
      expect(calls).toEqual(["handler"]);
      target.value = () => {
        calls.push("action");
      };
      await nextTick();
      expect(await submit()).toBe(true);
      expect(calls).toEqual(["handler", "handler", "action"]);
    });
  }

  it("never calls a plain zero-argument function before the submit", async () => {
    let runs = 0;
    const form = () => jsx("form", { action: () => void runs++ });
    await onServer(() => renderToString(form()));
    mount(cc(form), container);
    expect(runs).toBe(0);
    expect(await submit()).toBe(true);
    expect(runs).toBe(1);
  });

  it("warns once in development when a plain function returned a URL", async () => {
    resetDevWarnings();
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    mount(cc(() => jsx("form", { action: () => url.value })), container);
    await submit();
    expect(warn).not.toHaveBeenCalled();
    Reflect.set(globalThis, "__DEV__", true);
    await submit();
    await submit();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toStartWith('[Sinwan] SW213: a form action returned "/a"');
    warn.mockRestore();
  });
});

describe("formAction read live", () => {
  for (const tag of ["button", "input"]) {
    it(`keeps the URL on <${tag}> and follows it`, async () => {
      const url = signal("/a");
      const element = () => jsx(tag, { type: "submit", formAction: _$bindAttr("formAction", () => url.value) });
      expect((await onServer(() => renderToString(element()))).toLowerCase()).toContain('formaction="/a"');
      mount(cc(element), container);
      expect(find(tag).getAttribute("formaction")).toBe("/a");
      expect(find(tag).hasAttribute("data-sinwan-formaction")).toBe(false);
      url.value = "/b";
      await nextTick();
      expect(find(tag).getAttribute("formaction")).toBe("/b");
    });

    it(`runs a function read live from <${tag}> instead of the form's action`, async () => {
      const calls: string[] = [];
      const draft: Action = () => {
        calls.push("draft");
      };
      const App = cc(() =>
        jsx("form", {
          action: () => calls.push("form"),
          children: jsx(tag, { type: "submit", formAction: _$bindAttr("formAction", () => draft) }),
        }),
      );
      mount(App, container);
      expect(find(tag).hasAttribute("formaction")).toBe(false);
      expect(find(tag).getAttribute("data-sinwan-formaction")).toBe("");
      expect(calls).toEqual([]);
      expect(await submit(find(tag))).toBe(true);
      expect(calls).toEqual(["draft"]);
    });
  }

  it("blocks a javascript: URL in server HTML", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const url = signal("javascript:alert(1)");
    expect(await onServer(() => renderToString(jsx("button", { formAction: url })))).not.toContain("javascript:");
    expect(await onServer(() => renderToString(jsx("form", { action: url })))).not.toContain("javascript:");
    warn.mockRestore();
  });
});
