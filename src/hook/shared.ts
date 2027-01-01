/**
 * SinwanJS Hooks — shared helpers for the `sinwan/hook` entry.
 */

import { getCurrentInstance } from "../component/instance.ts";
import { onUnmounted } from "../component/lifecycle.ts";
import { signal, type Signal } from "../reactivity/index.ts";

export type Fn = () => void;
export type EventHookOn<T = unknown> = (fn: (param: T) => void) => Fn;

export interface EventHook<T> {
  on: EventHookOn<T>;
  trigger(param: T): void;
}

/** A small listener set: `on` subscribes and returns the unsubscribe function. */
export function createEventHook<T = unknown>(): EventHook<T> {
  const fns = new Set<(param: T) => void>();
  return {
    on(fn) {
      fns.add(fn);
      return () => fns.delete(fn);
    },
    trigger(param) {
      for (const fn of fns) fn(param);
    },
  };
}

/**
 * Runs `fn` when the calling component unmounts. Outside component setup
 * (module scope, tests, stores) it does nothing: the caller cleans up itself.
 */
export function tryOnUnmounted(fn: Fn): void {
  if (getCurrentInstance()) onUnmounted(fn);
}

/** True in a browser-like environment (not during server rendering). */
export function isClient(): boolean {
  return typeof window !== "undefined";
}

export interface ReconnectOptions {
  /** Attempts before giving up, or a predicate on the attempt number (1-based). Default: unlimited. */
  retries?: number | ((attempt: number) => boolean);
  /** Wait before attempt `attempt` (1-based), in ms. Default: 1 s doubling up to 30 s. */
  delay?: number | ((attempt: number) => number);
  /** Called once retries are exhausted. */
  onFailed?: Fn;
}

/** 1 s, 2 s, 4 s… up to 30 s. */
export function defaultReconnectDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1));
}

export interface Reconnect {
  /** Attempts since it was last set to 0. */
  readonly retries: Signal<number>;
  /** Connects after the next delay, while the options allow another attempt. */
  schedule(): void;
  cancel(): void;
}

/** Counts the attempts to connect again, and waits between them. Without options it does nothing. */
export function createReconnect(options: boolean | ReconnectOptions | undefined, connect: Fn): Reconnect {
  const { retries: limit = Infinity, delay = defaultReconnectDelay, onFailed } = typeof options === "object" ? options : {};
  const retries = signal(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    retries,
    schedule() {
      if (!options) return;
      const attempt = retries.value + 1;
      if (typeof limit === "function" ? !limit(attempt) : attempt > limit) {
        onFailed?.();
        return;
      }
      retries.value = attempt;
      timer = setTimeout(connect, typeof delay === "function" ? delay(attempt) : delay);
    },
    cancel: () => clearTimeout(timer),
  };
}
