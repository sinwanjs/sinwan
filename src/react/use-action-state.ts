import {
  useSignalSlot,
  useSlot,
  createStateGetter,
} from "./_internal/bridge.ts";
import { beginAction, inTransition, runAction, runInBatch } from "./_internal/scheduler.ts";
import { isServer } from "./_internal/is-server.ts";
import type { ActionStateAction, StateGetter } from "./_types/hooks.ts";

interface QueuedAction<P, S> {
  payload: P;
  resolve: (value: S) => void;
  reject: (reason: unknown) => void;
  /** Dispatched outside a transition or form action (development warning). */
  outside: boolean;
  /** Ends this queued action (it counts as running from dispatch). */
  end: () => void;
}

/**
 * React-compatible `useActionState` — `[CLIENT]`.
 *
 * Returns `[state, dispatchAction, isPending]`:
 *   - `state` — a state getter of the current action state.
 *   - `dispatchAction(payload)` — queues the payload and resolves to the new state.
 *   - `isPending` — a state getter, `true` while the queue runs.
 *
 * Actions run one after another, each once, with the state left by the
 * previous one, as tracked actions (batched, marked as a transition). When
 * one throws or rejects, its promise rejects and every queued payload is
 * rejected with "Action cancelled due to previous error".
 *
 * SSR: safe — `state()` is `initialState`, `isPending()` is `false`.
 *
 * @param reducerAction - Called with the previous state and the payload.
 * @param initialState - The state before the first action.
 * @param permalink - Accepted for API compatibility and ignored.
 *
 * @example
 * ```tsx
 * import { useActionState } from "sinwan/react";
 *
 * async function submit(prev: { ok: boolean }, fd: FormData) {
 *   await fetch("/api", { method: "POST", body: fd });
 *   return { ok: true };
 * }
 *
 * const Form = () => {
 *   const [state, dispatchAction, isPending] = useActionState(submit, { ok: false });
 *   return <form action={dispatchAction}><button disabled={isPending}>{state().ok ? "Sent" : "Send"}</button></form>;
 * };
 * ```
 */
export function useActionState<S, P>(
  reducerAction: ActionStateAction<S, P>,
  initialState: Awaited<S>,
  permalink?: string,
): [StateGetter<Awaited<S>>, (payload: P) => Promise<Awaited<S>>, StateGetter<boolean>] {
  // `permalink` is for progressive enhancement in a framework's form router;
  // Sinwan has none, so it is accepted for API compatibility.
  void permalink;

  const state = useSignalSlot<Awaited<S>>(() => initialState);
  const pending = useSignalSlot<boolean>(() => false);
  const queue = useSlot<QueuedAction<P, Awaited<S>>[]>(() => []);
  const running = useSlot<{ value: boolean }>(() => ({ value: false }));

  const dispatchAction = (payload: P): Promise<Awaited<S>> => {
    const promise = new Promise<Awaited<S>>((resolve, reject) => {
      queue.push({
        payload,
        resolve,
        reject,
        outside: !inTransition() && !isServer(),
        end: beginAction(),
      });
    });
    pending.value = true;

    if (!running.value) {
      running.value = true;
      // Deferred to the next microtask so that several synchronous
      // dispatches in the same tick are queued together.
      queueMicrotask(() => void processQueue());
    }

    return promise;
  };

  const processQueue = async (): Promise<void> => {
    try {
      while (queue.length > 0) {
        const item = queue[0];
        const currentState = state.peek() as Awaited<S>;

        try {
          const result = runAction(() => reducerAction(currentState, item.payload));

          let nextState: Awaited<S>;
          if (result && typeof (result as PromiseLike<S>).then === "function") {
            if (item.outside && typeof __DEV__ !== "undefined" && __DEV__) {
              console.error(
                "An async function with useActionState was called outside of a transition. " +
                  "This is likely not what you intended (for example, isPending will not update correctly). " +
                  "Either call the returned function inside startTransition, " +
                  "or pass it to an `action` or `formAction` prop.",
              );
            }
            nextState = (await (result as Promise<S>)) as Awaited<S>;
          } else {
            nextState = result as Awaited<S>;
          }

          runInBatch(() => {
            state.value = nextState;
          });

          queue.shift();
          item.resolve(nextState);
          item.end();
        } catch (e) {
          queue.shift();
          item.reject(e);
          item.end();

          // React cancels every queued action when one throws.
          while (queue.length > 0) {
            const remaining = queue.shift()!;
            remaining.reject(
              new Error("Action cancelled due to previous error"),
            );
            remaining.end();
          }
          // The error is reported through the dispatch promise (catch it
          // where `dispatchAction` is awaited).
          return;
        }
      }
    } finally {
      running.value = false;
      pending.value = false;
    }
  };

  return [createStateGetter(state), dispatchAction, createStateGetter(pending)];
}
