import { Window } from "happy-dom";
import { LATE_SCRIPT } from "../../src/hydration/late-script.ts";
import { lateStore, type LateStore } from "../../src/hydration/late.ts";
import { numbers } from "./tree.ts";

/** Something that happens when a test says so. */
export interface Gate<T = void> {
  readonly open: (value: T) => void;
  readonly fail: (error: unknown) => void;
  readonly passed: Promise<T>;
}

export function gate<T = void>(): Gate<T> {
  let open: (value: T) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const passed = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { open, fail, passed };
}

/** Lets everything run that is ready. */
export async function settle(turns = 3): Promise<void> {
  for (let turn = 0; turn < turns; turn++) await new Promise((resolve) => setImmediate(resolve));
}

/** Reads a stream piece by piece. */
export function follow(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const state = { html: "", ended: false, error: undefined as unknown };
  const done = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        state.html += decoder.decode(value, { stream: true });
      }
    } catch (error) {
      state.error = error;
    }
    state.ended = true;
  })();
  return {
    state,
    done,
    /** What was sent since the last call. */
    next: (() => {
      let from = 0;
      return async () => {
        await settle();
        const piece = state.html.slice(from);
        from = state.html.length;
        return piece;
      };
    })(),
    cancel: () => reader.cancel(),
  };
}

/** Runs `run` as on a server: without a `window`. */
export async function onServer<T>(run: () => T | Promise<T>): Promise<T> {
  const { window: win, document: doc } = globalThis;
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
  try {
    return await run();
  } finally {
    if (win) Reflect.set(globalThis, "window", win);
    if (doc) Reflect.set(globalThis, "document", doc);
  }
}

/**
 * The pieces a server sends of a page whose slow components wait for `gates`,
 * which are opened in the order that `order` gives. The first piece holds
 * everything that stands in front of the late parts.
 */
export async function inPieces(
  stream: (slow: (index: number) => Promise<void>) => Promise<ReadableStream<Uint8Array>> | ReadableStream<Uint8Array>,
  order: number,
): Promise<string[]> {
  const pick = numbers(order);
  const gates: Gate[] = [];
  return onServer(async () => {
    const page = follow(await stream((index) => (gates[index] ??= gate()).passed));
    const pieces: string[] = [];
    let first = await page.next();
    while (!page.state.ended) {
      const open = gates.filter(Boolean);
      for (let count = pick(3); count >= 0; count--) open[pick(open.length)]?.open();
      const sent = await page.next();
      if (!sent) continue;
      if (first.includes(LATE_SCRIPT)) pieces.push(sent);
      else first += sent;
    }
    if (page.state.error) throw page.state.error;
    return [first, ...pieces];
  });
}

/** A document that receives a page in pieces, as a browser parses it. */
export class Browser {
  readonly window = new Window({ url: "http://localhost/start" });
  readonly document: Document;
  /** Where the visitor was sent. */
  readonly left: string[] = [];
  /** What runs at the first paint. */
  readonly frames: (() => void)[] = [];
  private page = "";
  private started = false;

  constructor() {
    Reflect.set(this.window, "SyntaxError", SyntaxError);
    const doc: unknown = this.window.document;
    this.document = doc as Document;
    Reflect.set(globalThis, "window", this.window);
    Reflect.set(globalThis, "document", this.document);
    for (const name of ["DocumentFragment", "Comment", "Text", "Element"] as const) {
      Reflect.set(globalThis, name, this.window[name]);
    }
    this.loading(true);
  }

  private loading(is: boolean): void {
    Object.defineProperty(this.document, "readyState", {
      value: is ? "loading" : "interactive",
      configurable: true,
    });
  }

  get store(): LateStore | undefined {
    return lateStore();
  }

  /** The element the app stands in. */
  get app(): HTMLElement {
    const app = this.document.getElementById("app");
    if (!app) throw new Error("no app");
    return app;
  }

  /** Takes what a stream has sent. The page stands there once everything in front of its late parts has come. */
  async receive(piece: string): Promise<void> {
    let html = piece;
    let rest = "";
    if (!this.started) {
      this.page += piece;
      if (!this.page.includes(LATE_SCRIPT) && !this.page.includes("</html>")) return;
      const script = this.page.indexOf(LATE_SCRIPT);
      const end = script < 0 ? this.page.length : this.page.indexOf("</script>", script) + "</script>".length;
      html = this.page.slice(0, end);
      rest = this.page.slice(end);
      this.started = true;
      const head = /<head>(.*)<\/head>/s.exec(html)?.[1] ?? "";
      this.document.head.innerHTML = head;
      this.document.body.innerHTML = html.replace(/^.*<body[^>]*>/s, "").replace("</body></html>", "");
    } else {
      const holder = this.document.createElement("div");
      holder.innerHTML = html.replace("</body></html>", "");
      for (const node of [...holder.childNodes]) this.document.body.append(node);
    }
    this.runScript();
    await settle(1);
    if (rest) await this.receive(rest);
  }

  private runScript(): void {
    const script = [...this.document.getElementsByTagName("script")].find(
      ({ textContent }) => textContent === LATE_SCRIPT,
    );
    if (!script || this.store) return;
    Object.defineProperty(this.document, "currentScript", { value: script, configurable: true });
    const location = {
      href: "http://localhost/start",
      origin: "http://localhost",
      replace: (to: string) => this.left.push(to),
    };
    const run = new Function(
      "window",
      "document",
      "location",
      "MutationObserver",
      "CustomEvent",
      "requestAnimationFrame",
      LATE_SCRIPT,
    );
    run(
      this.window,
      this.document,
      location,
      this.window.MutationObserver,
      this.window.CustomEvent,
      (frame: () => void) => this.frames.push(frame),
    );
  }

  /** The document has arrived. */
  async end(): Promise<void> {
    this.loading(false);
    const loaded = this.document.createEvent("Event");
    loaded.initEvent("DOMContentLoaded", true, false);
    this.document.dispatchEvent(loaded);
    await settle(1);
  }
}
