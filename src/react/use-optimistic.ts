import {
  useSignalSlot,
  useSlot,
  createStateGetter,
  applyUpdate,
} from "./_internal/bridge.ts";
import { isActionPending, whenActionsSettle } from "./_internal/scheduler.ts";
import { computed, type Computed } from "../reactivity/computed.ts";
import { effect, untrack } from "../reactivity/effect.ts";
import { onDispose } from "../component/lifecycle.ts";
import type { OptimisticReducer, StateGetter } from "./_types/hooks.ts";

interface OptimisticSlot<S, A> {
  /** Reads the confirmed state (the latest `passthrough` given). */
  read: () => S;
  /** The confirmed state when the hook was last called. */
  last: S;
  /** Optimistic actions not yet confirmed, applied in order on the confirmed state. */
  actions: A[];
  /** Cancels the wait for running actions to settle. */
  cancelSettle: (() => void) | null;
  state: Computed<S> | null;
}

/**
 * React-compatible `useOptimistic` — `[CLIENT]`.
 *
 * Returns `[optimisticState, addOptimistic]`. `addOptimistic(action)` shows
 * `reducer(state, action)` at once. The optimistic state is the confirmed
 * state (`passthrough`) with the pending optimistic actions applied on top:
 *
 * - inside an action (a transition, a `useActionState` action, a form
 *   action), the optimistic actions are dropped when every running action
 *   has finished, so the UI shows the confirmed state again;
 * - outside an action, they are dropped when the confirmed state changes.
 *
 * Pass the confirmed state as a getter (`useOptimistic(todos, …)` with
 * `todos` from `useState`, or a signal) so changes are seen: a plain value
 * is read once.
 *
 * SSR: safe — the state is `passthrough`.
 *
 * @example
 * ```tsx
 * import { useOptimistic, useState, startTransition } from "sinwan/react";
 *
 * const Todos = () => {
 *   const [todos, setTodos] = useState<string[]>([]);
 *   const [shown, addOptimistic] = useOptimistic(todos, (list: string[], todo: string) => [...list, todo]);
 *   const add = (todo: string) => startTransition(async () => {
 *     addOptimistic(todo);
 *     setTodos(await save(todo));
 *   });
 *   return <ul>{shown().map((t) => <li>{t}</li>)}</ul>;
 * };
 * ```
 */
export function useOptimistic<S, A = S>(
  passthrough: S | (() => S),
  reducer?: OptimisticReducer<S, A>,
): [StateGetter<S>, (action: A) => void] {
  const reduce =
    reducer ??
    (((state, action) =>
      applyUpdate(
        state,
        action as unknown as S | ((prev: S) => S),
      )) as OptimisticReducer<S, A>);
  const read = (): S =>
    typeof passthrough === "function" ? (passthrough as () => S)() : passthrough;

  const version = useSignalSlot<number>(() => 0);
  const slot = useSlot<OptimisticSlot<S, A>>(() => ({
    read,
    last: untrack(read),
    actions: [],
    cancelSettle: null,
    state: null,
  }));

  const clear = () => {
    if (slot.actions.length === 0) return;
    slot.actions = [];
    version.value++;
  };

  // The body ran again (Fast Refresh, tests): take the new `passthrough`;
  // a different confirmed state replaces the optimistic one.
  if (slot.state) {
    slot.read = read;
    const value = untrack(read);
    if (!Object.is(value, slot.last)) {
      slot.last = value;
      if (!isActionPending()) slot.actions = [];
      version.value++;
    }
  }

  if (!slot.state) {
    slot.state = computed(() => {
      void version.value;
      let state = slot.read();
      for (const action of slot.actions) state = reduce(state, action);
      return state;
    });
    // A new confirmed state replaces the optimistic one, unless an action
    // that may still confirm it is running.
    let first = true;
    const stop = effect(() => {
      slot.last = slot.read();
      if (first) {
        first = false;
        return;
      }
      if (!isActionPending()) clear();
    });
    onDispose(() => {
      stop();
      slot.cancelSettle?.();
    });
  }

  const addOptimistic = (action: A) => {
    slot.actions = [...slot.actions, action];
    version.value++;
    if (isActionPending() && !slot.cancelSettle) {
      slot.cancelSettle = whenActionsSettle(() => {
        slot.cancelSettle = null;
        clear();
      });
    }
  };

  return [createStateGetter(slot.state), addOptimistic];
}
