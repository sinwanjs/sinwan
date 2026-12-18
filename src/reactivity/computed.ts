/**
 * SinwanJS Reactivity — Computed
 *
 * A computed is a derived reactive value that lazily re-evaluates
 * when its dependencies change. It caches the result and only
 * recomputes when actually read after a dependency has changed.
 *
 * Design: The computed does NOT use the scheduler for its own
 * re-evaluation. When a dependency changes, it marks itself dirty
 * and triggers downstream subscribers (which ARE scheduled).
 * The actual re-evaluation happens lazily on `.value` access.
 *
 * Inspired by Vue 3 computed(), Solid createMemo().
 */

import { type Dep, track, notifySubscribers, ReactiveEffect, getActiveEffectScope } from "./effect.ts";

// ─── Computed interface ────────────────────────────────────

export interface Computed<T> {
  /** Read the computed value (lazy evaluation, cached). */
  readonly value: T;

  /** Read without tracking. */
  peek(): T;
}

// Brand for type-checking — Symbol.for ensures recognition across bundle boundaries
const COMPUTED_BRAND = Symbol.for("Sinwan:computed");

// ─── Implementation ────────────────────────────────────────

class ComputedImpl<T> implements Computed<T>, Dep {
  [COMPUTED_BRAND] = true;

  subscribers: ReactiveEffect[] = [];
  version = 0;

  _value!: T;
  _dirty = true;
  _effect: ReactiveEffect;
  /** Set while the last evaluation threw, so the next read evaluates again. */
  _failed = false;
  /** A failure from a {@link refresh} that no read has received yet. */
  _pendingError: { error: unknown } | null = null;

  constructor(getter: () => T) {
    const self = this;

    // Internal effect solely for dependency tracking.
    // The fn wraps the getter — it writes to self._value as a side effect.
    this._effect = new ReactiveEffect(() => {
      self._value = getter();
    });

    // Override notify: don't schedule this effect via the scheduler.
    // Instead mark dirty and propagate to our own subscribers.
    this._effect.notify = function () {
      self._pendingError = null;
      if (!self._dirty || self._failed) {
        self._dirty = true;
        notifySubscribers(self);
      }
    };

    // Run once synchronously to establish deps and cache initial value
    this._effect.run();
    this._dirty = false;

    const effect = this._effect;
    getActiveEffectScope()?.effects.push(() => effect.dispose());
  }

  get value(): T {
    try {
      return this.current();
    } finally {
      track(this);
    }
  }

  peek(): T {
    return this.current();
  }

  /**
   * `Dep.refresh`, called by readers comparing versions before a re-run.
   * Never throws: a failure is kept for the next read, which throws it
   * instead of evaluating again.
   */
  refresh(): void {
    try {
      this.recompute();
    } catch (error: unknown) {
      this._pendingError = { error };
    }
  }

  /** The up-to-date value, or the failure a {@link refresh} kept for this read. */
  private current(): T {
    const pending = this._pendingError;
    if (pending) {
      this._pendingError = null;
      throw pending.error;
    }
    this.recompute();
    return this._value;
  }

  /**
   * Recomputes a dirty value only when a source it read actually changed (or
   * the last evaluation threw), and bumps `version` only when the result
   * differs (`Object.is`), the evaluation throws, or it recovers from a throw.
   */
  private recompute(): void {
    if (!this._dirty) return;
    if (this._failed || this._effect.needsRun()) {
      const previous = this._value;
      const recovering = this._failed;
      try {
        this._effect.run();
      } catch (error: unknown) {
        this._failed = true;
        this.version++;
        throw error;
      }
      this._failed = false;
      if (recovering || !Object.is(previous, this._value)) this.version++;
    }
    this._dirty = false;
  }

  /**
   * toString() for template interpolation.
   */
  toString(): string {
    return String(this.value);
  }

  /**
   * valueOf() for numeric operations.
   */
  valueOf(): T {
    return this.value;
  }
}

// ─── Public API ────────────────────────────────────────────

/**
 * Create a computed reactive value.
 *
 * The getter function is tracked — when any signal it reads changes,
 * the computed is marked dirty and will re-evaluate on next `.value` read.
 *
 * @example
 * const count = signal(2);
 * const doubled = computed(() => count.value * 2);
 *
 * console.log(doubled.value); // 4
 *
 * count.value = 5;
 * console.log(doubled.value); // 10
 */
export function computed<T>(getter: () => T): Computed<T> {
  return new ComputedImpl(getter);
}

/**
 * Type guard: check if a value is a Computed.
 */
export function isComputed(value: unknown): value is Computed<unknown> {
  return (
    value != null &&
    typeof value === "object" &&
    COMPUTED_BRAND in (value as any)
  );
}
