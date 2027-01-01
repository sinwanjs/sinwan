/**
 * SinwanJS Hooks — useEventSource
 *
 * Reactive client for server-sent events (SSE): connection status, last
 * message, named events, reconnecting after answers that a browser gives up
 * on, a reactive URL, and cleanup when the calling component unmounts.
 */

import { computed, effect, resolve, signal, untrack, type Computed, type Signal } from "../reactivity/index.ts";
import {
  createEventHook,
  createReconnect,
  isClient,
  tryOnUnmounted,
  type EventHookOn,
  type ReconnectOptions,
} from "./shared.ts";
import type { MaybeReactive } from "./use-fetch.ts";

/** `"CONNECTING"` also while the browser tries again by itself. `"CLOSED"`: nobody does, apart from `autoReconnect`. */
export type EventSourceStatus = "CONNECTING" | "OPEN" | "CLOSED";

export interface EventSourceMessage<T> {
  /** Name of the event; `"message"` when the server gave none. */
  event: string;
  /** The last id the server sent, `""` before the first. */
  id: string;
  data: T;
}

export interface UseEventSourceOptions<T> {
  /** Named events to listen to, besides those without a name. */
  events?: readonly string[];
  /** Send cookies to another origin. Default `false`. */
  withCredentials?: boolean;
  /** Connect at once (in the browser). Default `true`. */
  immediate?: boolean;
  /** Close when the calling component unmounts. Default `true`. */
  autoClose?: boolean;
  /**
   * Connect again when the browser has given up, which it does after any
   * answer other than 200. A lost connection it takes up again by itself.
   * Default `false`.
   */
  autoReconnect?: boolean | ReconnectOptions;
  /** Turns the text of an event into `data` (validate untrusted input here). Default: the text. */
  parse?: (text: string, event: string) => T;
  /** A different `EventSource` constructor (tests, polyfills). */
  EventSource?: typeof EventSource;
}

export interface UseEventSourceReturn<T> {
  status: Signal<EventSourceStatus>;
  isOpen: Computed<boolean>;
  /** The data of the last message (after `parse`). */
  data: Signal<T | null>;
  /** The last id the server sent. A new connection does not send it: put it in the URL if the server needs it. */
  lastEventId: Signal<string>;
  /** The last error event, or what `parse` threw (cleared on a successful open). */
  error: Signal<unknown>;
  /** The underlying connection while one exists. */
  source: Signal<EventSource | null>;
  /** Reconnect attempts of `autoReconnect` since the last successful open. */
  retries: Signal<number>;
  /** Connects (or reconnects) and re-enables `autoReconnect`. */
  open(): void;
  /** Closes and stays closed until `open()`. */
  close(): void;
  onOpen: EventHookOn<Event>;
  onMessage: EventHookOn<EventSourceMessage<T>>;
  /** The connection was lost or refused. `status` tells whether the browser tries again. */
  onError: EventHookOn<Event>;
}

const CLOSED = 2;

export function useEventSource<T = string>(
  url: MaybeReactive<string | URL>,
  options: UseEventSourceOptions<T> = {},
): UseEventSourceReturn<T> {
  const Source = options.EventSource ?? (typeof EventSource === "undefined" ? undefined : EventSource);
  const parse = options.parse ?? ((text: string) => text as T);
  const names = new Set(["message", ...(options.events ?? [])]);

  const status = signal<EventSourceStatus>("CLOSED");
  const isOpen = computed(() => status.value === "OPEN");
  const data = signal<T | null>(null);
  const lastEventId = signal("");
  const error = signal<unknown>(null);
  const source = signal<EventSource | null>(null);
  const openEvent = createEventHook<Event>();
  const messageEvent = createEventHook<EventSourceMessage<T>>();
  const errorEvent = createEventHook<Event>();
  const reconnect = createReconnect(options.autoReconnect, connect);
  let wanted = false;
  let address = "";

  const teardown = () => {
    reconnect.cancel();
    source.value?.close();
    source.value = null;
  };

  const receive = (event: string, message: MessageEvent<string>) => {
    lastEventId.value = message.lastEventId;
    let value: T;
    try {
      value = parse(message.data, event);
    } catch (reason) {
      error.value = reason;
      return;
    }
    data.value = value;
    messageEvent.trigger({ event, id: message.lastEventId, data: value });
  };

  function connect(): void {
    if (!Source || !isClient()) return;
    teardown();
    address = String(resolve(url));
    const current = new Source(address, { withCredentials: options.withCredentials ?? false });
    source.value = current;
    status.value = "CONNECTING";

    current.onopen = (event) => {
      if (source.value !== current) return;
      status.value = "OPEN";
      error.value = null;
      reconnect.retries.value = 0;
      openEvent.trigger(event);
    };
    current.onerror = (event) => {
      if (source.value !== current) return;
      const isOver = current.readyState === CLOSED;
      if (isOver) source.value = null;
      status.value = isOver ? "CLOSED" : "CONNECTING";
      error.value = event;
      errorEvent.trigger(event);
      if (isOver && source.value === null && wanted) reconnect.schedule();
    };
    for (const name of names) {
      current.addEventListener(name, (message: MessageEvent<string>) => {
        if (source.value === current) receive(name, message);
      });
    }
  }

  const open = () => {
    wanted = true;
    reconnect.retries.value = 0;
    connect();
  };

  const close = () => {
    wanted = false;
    teardown();
    status.value = "CLOSED";
  };

  effect(() => {
    const next = String(resolve(url));
    untrack(() => {
      if (wanted && next !== address) connect();
    });
  });

  if (options.immediate ?? true) open();
  if (options.autoClose ?? true) tryOnUnmounted(close);

  return {
    status,
    isOpen,
    data,
    lastEventId,
    error,
    source,
    retries: reconnect.retries,
    open,
    close,
    onOpen: openEvent.on,
    onMessage: messageEvent.on,
    onError: errorEvent.on,
  };
}
