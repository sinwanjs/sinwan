/**
 * `src/common` fixes found while writing the agent docs (2.6.1), on the
 * production path: `false` on an enumerated attribute (`draggable`,
 * `spellcheck`, `contentEditable`, `autocorrect`, `writingsuggestions`) is
 * written as "false" — a missing attribute is not "false" for them — on the
 * client (also when a reactive value turns false) and on the server.
 */

import { beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { renderToString } from "../src/server/renderer.ts";

beforeEach(() => {
  Reflect.deleteProperty(globalThis, "__DEV__");
});

describe("enumerated attributes set to false", () => {
  it("are written as 'false' on the client, also after a change", async () => {
    const window = new Window();
    Object.assign(globalThis, { window, document: window.document });
    const container = document.body.appendChild(document.createElement("div"));
    const drag = signal(true);
    mount(
      cc(() =>
        jsx("div", {
          children: [
            jsx("img", { src: "a.png", draggable: false }),
            jsx("p", { contentEditable: false, spellcheck: false, autocorrect: false, children: "x" }),
            jsx("li", { draggable: () => drag.value, children: "y" }),
          ],
        }),
      ),
      container,
    );
    expect(container.querySelector("img")!.getAttribute("draggable")).toBe("false");
    const p = container.querySelector("p")!;
    expect([p.getAttribute("contentEditable"), p.getAttribute("spellcheck"), p.getAttribute("autocorrect")]).toEqual([
      "false",
      "false",
      "false",
    ]);
    const li = container.querySelector("li")!;
    expect(li.getAttribute("draggable")).toBe("true");
    drag.value = false;
    await nextTick();
    expect(li.getAttribute("draggable")).toBe("false");
  });

  it("are written as 'false' on the server; other booleans stay absent", async () => {
    for (const key of ["window", "document"]) Reflect.deleteProperty(globalThis, key);
    const html = await renderToString(
      jsx("div", {
        children: [
          jsx("img", { src: "a.png", draggable: false, hidden: false }),
          jsx("p", { spellcheck: false, writingsuggestions: false, children: "x" }),
        ],
      }),
    );
    expect(html).toBe('<div><img src="a.png" draggable="false"><p spellcheck="false" writingsuggestions="false">x</p></div>');
  });
});
