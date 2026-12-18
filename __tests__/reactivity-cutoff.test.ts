import { describe, expect, it } from "bun:test";
import { computed } from "../src/reactivity/computed.ts";
import { effect, setActiveEffectScope } from "../src/reactivity/effect.ts";
import { nextTick } from "../src/reactivity/scheduler.ts";
import { signal } from "../src/reactivity/signal.ts";

describe("computed cutoff", () => {
  it("does not re-run an effect when the computed value is unchanged", async () => {
    const n = signal(1);
    const positive = computed(() => n.value > 0);
    let runs = 0;
    effect(() => {
      positive.value;
      runs++;
    });

    n.value = 2;
    await nextTick();
    n.value = 3;
    await nextTick();
    expect(runs).toBe(1);

    n.value = -1;
    await nextTick();
    expect(runs).toBe(2);
    expect(positive.value).toBe(false);
  });

  it("stops a chain at the first computed whose value did not change", async () => {
    const n = signal(1);
    const positive = computed(() => n.value > 0);
    let labelRuns = 0;
    const label = computed(() => {
      labelRuns++;
      return positive.value ? "yes" : "no";
    });
    let effectRuns = 0;
    effect(() => {
      label.value;
      effectRuns++;
    });

    n.value = 2;
    await nextTick();
    expect(labelRuns).toBe(1);
    expect(effectRuns).toBe(1);

    n.value = -5;
    await nextTick();
    expect(labelRuns).toBe(2);
    expect(effectRuns).toBe(2);
    expect(label.value).toBe("no");
  });

  it("runs a diamond effect once per change", async () => {
    const n = signal(1);
    const doubled = computed(() => n.value * 2);
    const plusOne = computed(() => n.value + 1);
    const seen: string[] = [];
    effect(() => {
      seen.push(`${doubled.value}:${plusOne.value}`);
    });

    n.value = 5;
    await nextTick();
    expect(seen).toEqual(["2:2", "10:6"]);
  });

  it("still runs when a signal read next to an unchanged computed changes", async () => {
    const n = signal(1);
    const other = signal("a");
    const positive = computed(() => n.value > 0);
    const seen: string[] = [];
    effect(() => {
      seen.push(`${positive.value}:${other.value}`);
    });

    n.value = 2;
    other.value = "b";
    await nextTick();
    expect(seen).toEqual(["true:a", "true:b"]);
  });

  it("stays lazy until read", async () => {
    const n = signal(1);
    let runs = 0;
    const doubled = computed(() => {
      runs++;
      return n.value * 2;
    });
    expect(runs).toBe(1);

    n.value = 2;
    n.value = 3;
    await nextTick();
    expect(runs).toBe(1);
    expect(doubled.value).toBe(6);
    expect(runs).toBe(2);
  });

  it("refreshes on peek without subscribing the reader", async () => {
    const n = signal(1);
    const doubled = computed(() => n.value * 2);
    let runs = 0;
    effect(() => {
      doubled.peek();
      runs++;
    });

    n.value = 4;
    await nextTick();
    expect(runs).toBe(1);
    expect(doubled.peek()).toBe(8);
  });

  it("keeps the last value after its scope is disposed", async () => {
    const n = signal(1);
    const scope = { effects: [] as (() => void)[] };
    const previous = setActiveEffectScope(scope);
    const doubled = computed(() => n.value * 2);
    setActiveEffectScope(previous);
    for (const dispose of scope.effects) dispose();

    n.value = 10;
    await nextTick();
    expect(doubled.value).toBe(2);
  });
});

describe("computed cutoff with failures", () => {
  it("re-runs a reader when the computed recovers to its pre-failure value", async () => {
    const source = signal(1);
    let shouldThrow = false;
    const status = computed(() => {
      source.value;
      if (shouldThrow) throw new Error("down");
      return "ok";
    });
    const seen: string[] = [];
    effect(() => {
      try {
        seen.push(status.value);
      } catch {
        seen.push("error");
      }
    });

    shouldThrow = true;
    source.value = 2;
    await nextTick();
    shouldThrow = false;
    source.value = 3;
    await nextTick();
    expect(seen).toEqual(["ok", "error", "ok"]);
  });

  it("drops a kept failure when a source changes before anyone reads it", async () => {
    const source = signal(1);
    const tick = signal(0);
    let shouldThrow = false;
    let skip = false;
    const doubled = computed(() => {
      const value = source.value;
      if (shouldThrow) throw new Error("stale");
      return value * 2;
    });
    effect(() => {
      if (!skip) {
        try {
          doubled.value;
        } catch {}
      }
      tick.value;
    });

    shouldThrow = true;
    skip = true;
    source.value = 2;
    await nextTick();

    shouldThrow = false;
    source.value = 3;
    expect(doubled.value).toBe(6);
  });
});
