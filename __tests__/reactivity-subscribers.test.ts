import { describe, expect, it } from "bun:test";
import { type Dep, effect, track, trigger } from "../src/reactivity/effect.ts";
import { nextTick } from "../src/reactivity/scheduler.ts";
import { createSelector } from "../src/reactivity/selector.ts";
import { signal } from "../src/reactivity/signal.ts";

function makeDep(onEmpty?: () => void): Dep {
  return { subscribers: [], version: 0, onEmpty };
}

describe("dep subscribers", () => {
  it("never duplicates a subscription across re-runs", async () => {
    const dep = makeDep();
    const tick = signal(0);
    const reads = signal(true);
    effect(() => {
      tick.value;
      if (reads.value) track(dep);
    });
    expect(dep.subscribers.length).toBe(1);

    tick.value++;
    await nextTick();
    tick.value++;
    await nextTick();
    expect(dep.subscribers.length).toBe(1);

    reads.value = false;
    await nextTick();
    expect(dep.subscribers.length).toBe(0);

    reads.value = true;
    await nextTick();
    expect(dep.subscribers.length).toBe(1);
  });

  it("releases disposed effects with bounded leftovers and empties exactly once", () => {
    let emptied = 0;
    const dep = makeDep(() => {
      emptied++;
    });
    const disposers = Array.from({ length: 100 }, () =>
      effect(() => {
        track(dep);
      }),
    );
    expect(dep.subscribers.length).toBe(100);

    for (const dispose of disposers.slice(0, 60)) dispose();
    const live = dep.subscribers.filter((sub) => sub.active).length;
    expect(live).toBe(40);
    expect(dep.subscribers.length).toBeLessThanOrEqual(live * 2);
    expect(emptied).toBe(0);

    for (const dispose of disposers.slice(60)) dispose();
    expect(dep.subscribers.length).toBe(0);
    expect(emptied).toBe(1);
  });

  it("notifies only live effects after partial disposal", async () => {
    const dep = makeDep();
    const runs = [0, 0, 0, 0];
    const disposers = runs.map((_, i) =>
      effect(() => {
        track(dep);
        runs[i]!++;
      }),
    );
    disposers[0]!();
    disposers[2]!();

    trigger(dep);
    await nextTick();
    expect(runs).toEqual([1, 2, 1, 2]);
  });

  it("subscribes a new effect after the dep was compacted", async () => {
    const dep = makeDep();
    const disposers = Array.from({ length: 4 }, () =>
      effect(() => {
        track(dep);
      }),
    );
    for (const dispose of disposers.slice(0, 3)) dispose();

    let runs = 0;
    effect(() => {
      track(dep);
      runs++;
    });
    trigger(dep);
    await nextTick();
    expect(runs).toBe(2);
  });

  it("drops a selector key's dep once its last reader is disposed", async () => {
    const selected = signal(1);
    const isSelected = createSelector(() => selected.value);
    const disposers = Array.from({ length: 6 }, () =>
      effect(() => {
        isSelected(2);
      }),
    );
    for (const dispose of disposers) dispose();

    let runs = 0;
    effect(() => {
      isSelected(2);
      runs++;
    });
    selected.value = 2;
    await nextTick();
    expect(runs).toBe(2);
  });
});
