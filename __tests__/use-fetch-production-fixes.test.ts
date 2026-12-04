/**
 * useFetch fixes found while writing the agent docs (2.6.1), on the
 * production code path (no `__DEV__`):
 *
 *   1. An error response reports the HTTP error even when its body does not
 *      parse (`.json()` on a text 404), and an empty statusText gives `HTTP <status>`.
 *   2. Unmounting the calling component aborts a running request, which then
 *      writes nothing.
 *   3. `error` stays the message string when an `onFetchError` hook leaves it
 *      unchanged (createFetch's combined hooks), so it has one type.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { createFetch, useFetch } from "../src/hook/use-fetch.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { mount } from "../src/renderer/mount.ts";

let container: HTMLElement;

/** A fetch implementation (Bun's `fetch` type also has `preconnect`, which useFetch never uses). */
function asFetch(fn: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  const value: unknown = fn;
  return value as typeof fetch;
}

function respond(body: BodyInit | null, init: ResponseInit): typeof fetch {
  return asFetch(async () => new Response(body, init));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

beforeEach(() => {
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
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
});

describe("1. error responses", () => {
  it("report the HTTP error when the body is not JSON", async () => {
    const result = await useFetch("/x", { fetch: respond("Not Found", { status: 404, statusText: "Not Found" }) }).json();
    expect(result.error.value).toBe("Not Found");
    expect(result.statusCode.value).toBe(404);
    expect(result.data.value).toBeNull();
  });

  it("keep a JSON error body with updateDataOnError", async () => {
    const fetchError = respond(JSON.stringify({ message: "nope" }), { status: 422, statusText: "Unprocessable" });
    const result = await useFetch("/x", { fetch: fetchError, updateDataOnError: true }).json();
    expect(result.error.value).toBe("Unprocessable");
    expect(result.data.value).toEqual({ message: "nope" });
  });

  it("use HTTP <status> when statusText is empty", async () => {
    const result = await useFetch("/x", { fetch: respond("", { status: 503 }) }).json();
    expect(result.error.value).toBe("HTTP 503");
  });

  it("still report a parse error for a successful response with a broken body", async () => {
    const result = await useFetch("/x", { fetch: respond("not json", { status: 200 }) }).json();
    expect(String(result.error.value)).toContain("JSON");
    expect(result.statusCode.value).toBe(200);
  });
});

describe("2. unmount", () => {
  it("aborts a running request, which writes nothing afterwards", async () => {
    let aborted = 0;
    const slow = async (_url: string, init?: RequestInit) => {
      init?.signal?.addEventListener("abort", () => aborted++);
      await wait(20);
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return Response.json({ late: true });
    };
    let result: ReturnType<typeof useFetch> | null = null;
    const app = mount(
      cc(() => {
        result = useFetch("/slow", { fetch: asFetch(slow), timeout: 1000 }).json();
        return jsx("p", { children: "x" });
      }),
      container,
    );
    await wait(2);
    app.unmount();
    await wait(40);
    expect(aborted).toBe(1);
    expect(result!.data.value).toBeNull();
    expect(result!.error.value).toBeNull();
  });

  it("does nothing on unmount when no request is running", async () => {
    let calls = 0;
    const quick = async () => {
      calls++;
      return Response.json({ ok: true });
    };
    let result: ReturnType<typeof useFetch> | null = null;
    const app = mount(
      cc(() => {
        result = useFetch("/quick", { fetch: asFetch(quick) }).json();
        return jsx("p", { children: "x" });
      }),
      container,
    );
    await wait(10);
    app.unmount();
    expect(calls).toBe(1);
    expect(result!.data.value).toEqual({ ok: true });
  });
});

describe("3. one error type", () => {
  const api = createFetch({
    baseUrl: "http://example.test",
    options: { fetch: respond("Not Found", { status: 404, statusText: "Not Found" }) },
  });

  it("createFetch with and without per-call options gives the message", async () => {
    expect((await api("/a", { immediate: true })).error.value).toBe("Not Found");
    expect((await api("/a")).error.value).toBe("Not Found");
  });

  it("a hook can still replace the error, and returning only data keeps it", async () => {
    const replaced = await api("/a", { onFetchError: (ctx) => ({ error: `custom: ${ctx.error.message}` }) });
    expect(replaced.error.value).toBe("custom: Not Found");
    const kept = await useFetch("/a", {
      fetch: respond("Not Found", { status: 404, statusText: "Not Found" }),
      updateDataOnError: true,
      onFetchError: () => ({ data: "fallback" }),
    });
    expect(kept.error.value).toBe("Not Found");
    expect(kept.data.value).toBe("fallback");
  });
});
