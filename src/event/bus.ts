/**
 * SinwanJS Event Bus — Core Implementation
 *
 * A synchronous EventEmitter with namespace support, optionally typed by an
 * event map (`new SinwanEventBus<{ "user:login": [user: User] }>()`).
 * Designed for component communication with automatic cleanup.
 */

/** Event name → the arguments `emit` passes for it. */
export type EventMap = Record<string, unknown[]>;

/**
 * A listener for events carrying `Args`. Declared through a method, so a
 * listener with typed parameters (`(user: User) => …`) is accepted on an
 * untyped bus as well (method parameters are checked bivariantly).
 */
export type Listener<Args extends unknown[] = unknown[]> = {
  bivarianceHack(...args: Args): void;
}["bivarianceHack"];

/** A namespace listener: the event name first, then the event's arguments. */
export type NamespaceListener = Listener<[event: string, ...args: unknown[]]>;

type AnyListener = Listener<unknown[]>;

/**
 * Core event bus implementation with namespace support.
 */
export class SinwanEventBus<Events extends EventMap = EventMap> {
  private events = new Map<string, Set<AnyListener>>();
  private wildcardListeners = new Map<string, Set<AnyListener>>();

  /**
   * Subscribe to an event.
   * Returns an unsubscribe function.
   */
  on<K extends keyof Events & string>(event: K, listener: Listener<Events[K]>): () => void {
    const typed: AnyListener = listener;
    let listeners = this.events.get(event);
    if (!listeners) {
      listeners = new Set();
      this.events.set(event, listeners);
    }
    listeners.add(typed);
    return () => this.off(event, listener);
  }

  /**
   * Subscribe to events matching a namespace pattern.
   * Example: onNamespace("user:*", handler) matches "user:login", "user:logout", etc.
   * The listener receives the event name first, then the arguments.
   */
  onNamespace(pattern: string, listener: NamespaceListener): () => void {
    const typed: AnyListener = listener;
    let listeners = this.wildcardListeners.get(pattern);
    if (!listeners) {
      listeners = new Set();
      this.wildcardListeners.set(pattern, listeners);
    }
    listeners.add(typed);
    return () => this.offNamespace(pattern, listener);
  }

  /**
   * Unsubscribe from an event.
   */
  off<K extends keyof Events & string>(event: K, listener: Listener<Events[K]>): void {
    const typed: AnyListener = listener;
    this.events.get(event)?.delete(typed);
  }

  /**
   * Unsubscribe from a namespace pattern.
   */
  offNamespace(pattern: string, listener: NamespaceListener): void {
    const typed: AnyListener = listener;
    this.wildcardListeners.get(pattern)?.delete(typed);
  }

  /**
   * Emit an event with optional data. Calls the listeners subscribed when
   * the emit starts (one subscribed meanwhile waits for the next emit), all
   * of them even if one throws; then throws that error (an
   * `AggregateError` when several threw).
   */
  emit<K extends keyof Events & string>(event: K, ...args: Events[K]): void {
    const errors: unknown[] = [];
    const call = (listener: AnyListener, callArgs: unknown[]) => {
      try {
        listener(...callArgs);
      } catch (error) {
        errors.push(error);
      }
    };

    const direct = this.events.get(event);
    if (direct) {
      for (const listener of [...direct]) call(listener, args);
    }

    const matching: AnyListener[] = [];
    for (const [pattern, listeners] of this.wildcardListeners) {
      if (this.matchPattern(pattern, event)) matching.push(...listeners);
    }
    for (const listener of matching) call(listener, [event, ...args]);

    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(errors, `${errors.length} listeners of "${event}" threw`);
    }
  }

  /**
   * Subscribe to an event that fires only once.
   */
  once<K extends keyof Events & string>(event: K, listener: Listener<Events[K]>): () => void {
    const wrapper: Listener<Events[K]> = (...args) => {
      this.off(event, wrapper);
      listener(...args);
    };
    return this.on(event, wrapper);
  }

  /**
   * Remove the listeners of one event (namespace subscriptions stay), or
   * every listener and namespace subscription.
   */
  clear(event?: keyof Events & string): void {
    if (event) {
      this.events.delete(event);
    } else {
      this.events.clear();
      this.wildcardListeners.clear();
    }
  }

  /**
   * Get the number of listeners an emit of `event` would call: its own and
   * the namespace listeners whose pattern matches it.
   */
  listenerCount(event: keyof Events & string): number {
    let count = this.events.get(event)?.size ?? 0;
    for (const [pattern, listeners] of this.wildcardListeners) {
      if (this.matchPattern(pattern, event)) count += listeners.size;
    }
    return count;
  }

  /**
   * Check if an emit of `event` would call any listener.
   */
  hasListeners(event: keyof Events & string): boolean {
    return this.listenerCount(event) > 0;
  }

  /**
   * Match a namespace pattern against an event name.
   * Supports * wildcard: "user:*" matches "user:login", "user:logout"
   */
  private matchPattern(pattern: string, event: string): boolean {
    if (pattern === "*") return true;
    if (pattern.endsWith("*")) {
      const prefix = pattern.slice(0, -1);
      return event.startsWith(prefix);
    }
    return pattern === event;
  }
}

/**
 * Global event bus instance for app-wide events.
 */
export const globalEventBus = new SinwanEventBus();
