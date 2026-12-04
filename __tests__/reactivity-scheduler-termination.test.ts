/**
 * The scheduler always terminates, even when an effect writes a signal it
 * reads (a user bug). Before 2.6.1 a `flushSync()` or `batch()` while such an
 * effect was queued chained a new microtask flush on every pass, so timers
 * and events never ran again (the page froze).
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { join } from "node:path";
import { resetDevWarnings } from "../src/dev/warn.ts";
import {
  batch,
  effect,
  flushSync,
  nextTick,
  signal,
} from "../src/reactivity/index.ts";

const REACTIVITY = join(import.meta.dir, "../src/reactivity/index.ts");

function nextMacrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function setDev(value: boolean | undefined): void {
  if (value === undefined) Reflect.deleteProperty(globalThis, "__DEV__");
  else Reflect.set(globalThis, "__DEV__", value);
}

let warn: ReturnType<typeof spyOn<Console, "warn">>;

beforeEach(() => {
  resetDevWarnings();
  warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  setDev(undefined);
});

describe("scheduler termination with a self-writing effect", () => {
  // A separate process, so a regression fails with a timeout instead of
  // freezing the test runner.
  for (const trigger of ["flushSync()", "batch(() => {})"]) {
    it(`lets timers run after ${trigger}`, () => {
      const script = [
        `import { signal, effect, flushSync, batch } from ${JSON.stringify(REACTIVITY)};`,
        "const n = signal(0);",
        "effect(() => { n.value = n.value + 1; });",
        `${trigger};`,
        'setTimeout(() => console.log("timer", n.peek()), 0);',
      ].join("\n");
      const result = Bun.spawnSync(["bun", "--eval", script], { timeout: 10_000 });
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toString().trim()).toBe("timer 23");
    });
  }

  it("bounds the runs of each flush and stops", async () => {
    const n = signal(0);
    const stop = effect(() => {
      n.value = n.value + 1;
    });
    expect(n.peek()).toBe(1);

    flushSync(); // 11 passes
    expect(n.peek()).toBe(12);

    await nextMacrotask(); // the microtask queued by the first write: 11 more
    expect(n.peek()).toBe(23);

    await nextMacrotask(); // nothing else was queued
    expect(n.peek()).toBe(23);

    stop();
  });

  it("stops after a batch too", async () => {
    const n = signal(0);
    const stop = effect(() => {
      n.value = n.value + 1;
    });
    batch(() => {});
    await nextMacrotask();
    await nextMacrotask();
    expect(n.peek()).toBe(23);
    stop();
  });

  it("warns once in development (SW208)", async () => {
    setDev(true);
    const n = signal(0);
    const stop = effect(() => {
      n.value = n.value + 1;
    });
    flushSync();
    await nextMacrotask();
    const messages = warn.mock.calls.map((call) => String(call[0]));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("[Sinwan] SW208: 1 effect(s) were still queued after 11 passes");
    stop();
  });

  it("does not warn outside development", async () => {
    const n = signal(0);
    const stop = effect(() => {
      n.value = n.value + 1;
    });
    flushSync();
    await nextMacrotask();
    expect(warn).not.toHaveBeenCalled();
    stop();
  });
});

describe("scheduler behaviour kept by the fix", () => {
  it("runs effects queued during a flushSync in the same flush", () => {
    const a = signal(0);
    const b = signal(0);
    const seen: number[] = [];
    const stopA = effect(() => {
      b.value = a.value * 10;
    });
    const stopB = effect(() => {
      seen.push(b.value);
    });
    a.value = 1;
    flushSync();
    expect(seen).toEqual([0, 10]);
    stopA();
    stopB();
  });

  it("runs nextTick callbacks after the flush, then flushes later writes in a new microtask", async () => {
    const n = signal(0);
    const order: string[] = [];
    const stop = effect(() => {
      order.push(`effect ${n.value}`);
    });
    n.value = 1;
    const tick = nextTick(() => order.push("tick"));
    flushSync();
    await tick;
    expect(order).toEqual(["effect 0", "effect 1", "tick"]);

    n.value = 2;
    await nextTick();
    expect(order).toEqual(["effect 0", "effect 1", "tick", "effect 2"]);
    stop();
  });

  it("schedules a flush for a write made after a flushSync", async () => {
    const n = signal(0);
    const seen: number[] = [];
    const stop = effect(() => {
      seen.push(n.value);
    });
    n.value = 1;
    flushSync();
    await nextMacrotask(); // let the stale microtask run
    n.value = 2;
    await nextMacrotask();
    expect(seen).toEqual([0, 1, 2]);
    stop();
  });
});
