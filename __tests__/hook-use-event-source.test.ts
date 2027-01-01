import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";

import { cc } from "../src/component/create.ts";
import { useEventSource, type EventSourceMessage } from "../src/hook/use-event-source.ts";
import { signal } from "../src/reactivity/signal.ts";
import { mount } from "../src/renderer/mount.ts";
import { FakeEventSource, asEventSource, resetFakes, settle } from "./support/realtime-fakes.ts";

const Source = asEventSource(FakeEventSource);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  resetFakes();
  Object.assign(globalThis, { window: globalThis });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});

describe("useEventSource", () => {
  it("connects at once, reports its status and delivers messages with their name and id", () => {
    const live = useEventSource("/live", { EventSource: Source, events: ["orders"] });
    const fake = FakeEventSource.last();
    expect(fake.url).toBe("/live");
    expect(fake.options).toEqual({ withCredentials: false });
    expect(live.status.value).toBe("CONNECTING");
    expect(live.source.value).not.toBeNull();
    const calls: string[] = [];
    const messages: EventSourceMessage<string>[] = [];
    live.onOpen(() => calls.push("open"));
    live.onError(() => calls.push("error"));
    live.onMessage((message) => messages.push(message));

    fake.open();
    expect(live.status.value).toBe("OPEN");
    expect(live.isOpen.value).toBe(true);
    fake.receive("one");
    fake.receive("two", "orders", "7");
    fake.receive("not asked for", "other", "8");
    expect(messages).toEqual([
      { event: "message", id: "", data: "one" },
      { event: "orders", id: "7", data: "two" },
    ]);
    expect(live.data.value).toBe("two");
    expect(live.lastEventId.value).toBe("7");
    fake.lose();
    expect(calls).toEqual(["open", "error"]);
  });

  it("leaves a lost connection to the browser, and says so", async () => {
    const live = useEventSource("/live", {
      EventSource: Source,
      withCredentials: true,
      autoReconnect: { delay: 1 },
    });
    const fake = FakeEventSource.last();
    expect(fake.options).toEqual({ withCredentials: true });
    fake.open();
    fake.lose();
    expect(live.status.value).toBe("CONNECTING");
    expect(live.error.value).toBeInstanceOf(Event);
    await wait(10);
    expect(FakeEventSource.instances).toHaveLength(1);
    fake.open();
    expect(live.status.value).toBe("OPEN");
    expect(live.error.value).toBeNull();
  });

  it("stays closed after a refusal, and open() tries again", async () => {
    const live = useEventSource("/live", { EventSource: Source });
    FakeEventSource.last().refuse();
    expect(live.status.value).toBe("CLOSED");
    expect(live.source.value).toBeNull();
    await wait(5);
    expect(FakeEventSource.instances).toHaveLength(1);
    live.open();
    expect(live.status.value).toBe("CONNECTING");
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it("connects again after a refusal with autoReconnect, up to its retries", async () => {
    let failed = 0;
    const live = useEventSource("/live", {
      EventSource: Source,
      autoReconnect: { retries: 2, delay: () => 1, onFailed: () => (failed += 1) },
    });
    FakeEventSource.last().refuse();
    expect(live.retries.value).toBe(1);
    await wait(5);
    FakeEventSource.last().refuse();
    await wait(5);
    expect(FakeEventSource.instances).toHaveLength(3);
    FakeEventSource.last().refuse();
    await wait(5);
    expect([FakeEventSource.instances.length, failed]).toEqual([3, 1]);
    live.open();
    FakeEventSource.last().open();
    expect(live.retries.value).toBe(0);
  });

  it("does not connect twice when a listener opens it again itself", async () => {
    const live = useEventSource("/live", { EventSource: Source, autoReconnect: { delay: 1 } });
    live.onError(() => live.open());
    FakeEventSource.last().refuse();
    await wait(10);
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it("does not connect again after close(), also when that comes while it waits", async () => {
    const live = useEventSource("/live", { EventSource: Source, autoReconnect: { delay: 5 } });
    const fake = FakeEventSource.last();
    fake.refuse();
    live.close();
    await wait(15);
    expect(FakeEventSource.instances).toHaveLength(1);
    live.open();
    const next = FakeEventSource.last();
    next.open();
    live.close();
    expect([next.readyState, live.status.value, live.source.value]).toEqual([2, "CLOSED", null]);
  });

  it("parses messages, and skips one that parse rejects", () => {
    const live = useEventSource<{ n: number }>("/live", {
      EventSource: Source,
      parse: (text) => JSON.parse(text),
    });
    const fake = FakeEventSource.last();
    fake.open();
    fake.receive('{"n":1}');
    fake.receive("not JSON", "message", "3");
    expect(live.data.value).toEqual({ n: 1 });
    expect(live.error.value).toBeInstanceOf(SyntaxError);
    expect(live.lastEventId.value).toBe("3");
  });

  it("connects to a new address, and hears nothing of the old connection any more", async () => {
    const room = signal("a");
    const live = useEventSource(() => `/live/${room.value}`, { EventSource: Source });
    const old = FakeEventSource.last();
    old.open();
    room.value = "b";
    await settle();
    const now = FakeEventSource.last();
    expect([old.readyState, now.url]).toEqual([2, "/live/b"]);
    now.open();
    old.receive("late");
    old.open();
    old.lose();
    expect([live.data.value, live.status.value]).toEqual([null, "OPEN"]);
    live.close();
    room.value = "c";
    await settle();
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it("waits for open() with immediate: false, and then connects once", async () => {
    const room = signal("a");
    const live = useEventSource(() => `/live/${room.value}`, { EventSource: Source, immediate: false });
    room.value = "b";
    await settle();
    expect(FakeEventSource.instances).toHaveLength(0);
    room.value = "c";
    live.open();
    await settle();
    expect(FakeEventSource.instances.map(({ url }) => url)).toEqual(["/live/c"]);
  });

  it("closes when its component unmounts, unless autoClose is off", () => {
    const window = new Window();
    Object.assign(globalThis, { window, document: window.document });
    const component = (autoClose: boolean) =>
      cc(() => {
        useEventSource("/live", { EventSource: Source, autoClose });
        return null;
      });
    for (const autoClose of [true, false]) {
      const app = mount(component(autoClose), document.createElement("div"));
      const fake = FakeEventSource.last();
      fake.open();
      app.unmount();
      expect(fake.readyState).toBe(autoClose ? 2 : 1);
    }
    Reflect.deleteProperty(globalThis, "document");
  });

  it("does nothing on a server, or where there is no EventSource", () => {
    const Own = Reflect.get(globalThis, "EventSource");
    Reflect.deleteProperty(globalThis, "EventSource");
    expect(useEventSource("/live").status.value).toBe("CLOSED");
    Object.assign(globalThis, { EventSource: Source });
    useEventSource("/live");
    expect(FakeEventSource.instances).toHaveLength(1);
    Reflect.deleteProperty(globalThis, "window");
    const live = useEventSource("/live");
    live.open();
    expect([live.status.value, FakeEventSource.instances.length]).toEqual(["CLOSED", 1]);
    Reflect.deleteProperty(globalThis, "EventSource");
    if (Own) Object.assign(globalThis, { EventSource: Own });
  });
});
