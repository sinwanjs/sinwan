/**
 * SinwanJS Event Bus — Component Hooks
 *
 * Subscribe to bus events from a component body; the subscription ends when
 * the component is torn down (unmounted, or disposed without ever mounting,
 * or at the end of a server render).
 */

import type { EventMap, Listener, NamespaceListener, SinwanEventBus } from "./bus.ts";
import { globalEventBus } from "./bus.ts";
import { getCurrentInstance } from "../component/instance.ts";
import { onDispose } from "../component/lifecycle.ts";
import { getCurrentEventBus } from "./ssr-context.ts";

/** The bus a hook uses: the one given, else the request's bus on the server, else `globalEventBus`. */
function hookBus<Events extends EventMap>(
  name: string,
  bus: SinwanEventBus<Events> | undefined,
): SinwanEventBus<EventMap> {
  if (!getCurrentInstance()) {
    throw new Error(`${name}() called outside of component setup.`);
  }
  return bus ?? getCurrentEventBus(globalEventBus);
}

/**
 * Subscribe to an event within a component.
 * Automatically unsubscribes when the component is torn down.
 *
 * @example
 * ```tsx
 * const UserProfile = cc(() => {
 *   useEvent("user:login", (user) => {
 *     console.log("User logged in:", user);
 *   });
 *
 *   return <div>User Profile</div>;
 * });
 * ```
 */
export function useEvent<Events extends EventMap = EventMap, K extends keyof Events & string = keyof Events & string>(
  event: K,
  handler: Listener<Events[K]>,
  bus?: SinwanEventBus<Events>,
): void {
  const target = hookBus("useEvent", bus);
  onDispose(target.on(event, handler));
}

/**
 * Subscribe to a namespace pattern within a component.
 * Automatically unsubscribes when the component is torn down.
 *
 * @example
 * ```tsx
 * const ChatListener = cc(() => {
 *   useEventNamespace("chat:*", (event, data) => {
 *     console.log("Chat event:", event, data);
 *   });
 *
 *   return <div>Chat</div>;
 * });
 * ```
 */
export function useEventNamespace<Events extends EventMap = EventMap>(
  pattern: string,
  handler: NamespaceListener,
  bus?: SinwanEventBus<Events>,
): void {
  const target = hookBus("useEventNamespace", bus);
  onDispose(target.onNamespace(pattern, handler));
}

/**
 * Subscribe to an event that fires only once within a component.
 * Automatically unsubscribes when the component is torn down.
 *
 * @example
 * ```tsx
 * const InitializeOnce = cc(() => {
 *   useEventOnce("app:init", () => {
 *     console.log("App initialized");
 *   });
 *
 *   return <div>App</div>;
 * });
 * ```
 */
export function useEventOnce<Events extends EventMap = EventMap, K extends keyof Events & string = keyof Events & string>(
  event: K,
  handler: Listener<Events[K]>,
  bus?: SinwanEventBus<Events>,
): void {
  const target = hookBus("useEventOnce", bus);
  onDispose(target.once(event, handler));
}
