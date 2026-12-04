/**
 * Compiled JSX on the server: `_$createTemplate` without a DOM returns a
 * server template result. Before 2.6.1 only the hydratable string renderer
 * understood it: `renderToString`, `streamPage` and `streamHydratablePage`
 * rendered compiled components as nothing.
 */

import { describe, expect, it } from "bun:test";
import { cc } from "../src/component/create.ts";
import { signal } from "../src/reactivity/index.ts";
import {
  SINWAN_SERVER_TEMPLATE,
  _$bindText,
} from "../src/renderer/template-identity.ts";
import type { TemplateDef } from "../src/renderer/template-protocol.ts";
import { renderToString } from "../src/server/renderer.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { streamHydratablePage, streamPage } from "../src/server/stream.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import type { SinwanNode } from "../src/types.ts";

/** What compiled JSX returns on the server (no `document`). */
function serverTemplate(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = { [SINWAN_SERVER_TEMPLATE]: true, def, dynamics };
  return result as SinwanNode;
}

async function text(stream: ReadableStream<Uint8Array>): Promise<string> {
  return await new Response(stream).text();
}

// <button class={…} onclick={…}><!--s:0-->: <!--s:1--></button>, as the compiler emits it.
const BUTTON: TemplateDef = {
  html: '<button class="" onclick=""><!--s:0-->: <!--s:1--></button>',
  slots: [
    { path: [], type: "attr", name: "class" },
    { path: [], type: "event", name: "onclick" },
    { path: [], type: "child" },
    { path: [], type: "child" },
  ],
};

const count = signal(5);
const Counter = cc<{ label: string }>((props) =>
  serverTemplate(BUTTON, [
    () => (count.value > 3 ? "big" : "small"),
    () => count.value++,
    () => props.label,
    () => count.value,
  ]),
);
const Page = cc(() =>
  serverTemplate({ html: "<main></main>", slots: [{ path: [], type: "child" }] }, [
    jsx(Counter, { label: "n" }),
  ]),
);

describe("server template results", () => {
  it("renderToString renders static HTML: no markers, no event attributes", async () => {
    expect(await renderToString(jsx(Page, {}))).toBe('<main><button class="big">n: 5</button></main>');
  });

  it("streamPage renders the same static HTML", async () => {
    expect(await text(streamPage(Page, {}))).toBe('<main><button class="big">n: 5</button></main>');
  });

  it("the hydratable renderers add markers and event indices", async () => {
    const expected =
      '<main><button class="big" data-sinwan-ev="click:0"><!--sinwan-t:0-->n<!--/sinwan-t-->: <!--sinwan-t:1-->5<!--/sinwan-t--></button></main>';
    expect(await renderToHydratableString(Page)).toBe(expected);
    expect(await text(streamHydratablePage(Page))).toBe(expected);
  });

  it("renders binding descriptors (explicitBindings) through their getter", async () => {
    const descriptor: unknown = _$bindText(() => "bound");
    const node = descriptor as SinwanNode;
    expect(await renderToString(node)).toBe("bound");
    expect(await text(streamPage(() => node, {}))).toBe("bound");
    expect(await text(streamHydratablePage(() => node))).toContain("bound");
    const inTemplate = serverTemplate({ html: "<p></p>", slots: [{ path: [], type: "child" }] }, [descriptor]);
    expect(await renderToString(inTemplate)).toBe("<p>bound</p>");
  });

  it("drops an event slot whose placeholder the compiler omitted", async () => {
    const def: TemplateDef = { html: "<a>x</a>", slots: [{ path: [], type: "event", name: "onclick" }] };
    expect(await renderToString(serverTemplate(def, [() => {}]))).toBe("<a>x</a>");
    expect(await renderToHydratableString(() => serverTemplate(def, [() => {}]))).toBe(
      '<a data-sinwan-ev="click:0">x</a>',
    );
  });
});
