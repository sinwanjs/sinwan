import type { ReactNode } from "./_types/core.ts";
import type { SinwanElement } from "../types.ts";
import {
  ViewTransition as createViewTransitionElement,
  type ViewTransitionProps as CoreViewTransitionProps,
} from "../control-flow/components/view-transition/client.ts";
import { isServer } from "./_internal/is-server.ts";
import { REACT_VIEW_TRANSITION_TYPE } from "./_internal/symbols.ts";

// ─── Types ─────────────────────────────────────────────────────────────────

// React's types for view transition classes and events. Sinwan's
// <ViewTransition> takes neither (see ViewTransitionProps); the types stay
// exported for code that names them.

/** Pseudo-element reference used in View Transition Events. */
export interface PseudoElement {
  animate(
    keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions,
  ): Animation;
}

/** Instance passed to View Transition Event callbacks. */
export interface ViewTransitionInstance {
  old: PseudoElement | null;
  new: PseudoElement | null;
  name: string;
  group: PseudoElement | null;
  imagePair: PseudoElement | null;
}

/** View Transition Event callback signature. */
export type ViewTransitionEventCallback = (
  instance: ViewTransitionInstance,
  types: string[],
) => (() => void) | void;

/** View Transition class value: `auto`, `none`, a class name, or a typed map. */
export type ViewTransitionClassValue =
  | "auto"
  | "none"
  | string
  | Record<string, string>;

/**
 * Props of `<ViewTransition>`. React's class props (`enter`, `exit`,
 * `update`, `share`, `default`) and event props (`onEnter`, `onExit`,
 * `onUpdate`, `onShare`) are not supported: style the transition with CSS on
 * `::view-transition-*(<name>)`, and run code around
 * `unstable_startViewTransition`.
 */
export interface ViewTransitionProps {
  /** The `view-transition-name`. Without it, the children render with no wrapper. */
  name?: string;
  /** Wrapper element tag (defaults to "div" when a name is present). */
  as?: string;
  children?: ReactNode;
}

// ─── Component ─────────────────────────────────────────────────────────────
/**
 * React-compatible `<ViewTransition>` — `[CLIENT]`.
 *
 * With a `name`, wraps its children in an element (`as`, default `div`)
 * styled `view-transition-name: <name>`; without one, the children render
 * with no wrapper. React's class and event props are not supported (see
 * `ViewTransitionProps`). On unsupported browsers or SSR the children still
 * render normally.
 *
 * The `unstable_startViewTransition` helper delegates to the browser's
 * `document.startViewTransition` when available, otherwise runs the callback
 * synchronously.
 *
 * SSR: safe — children are still emitted; `name` produces the wrapper div.
 * Reactivity: pass-through.
 *
 * @example
 * ```tsx
 * import { ViewTransition, startTransition } from "sinwan/react";
 *
 * <ViewTransition name="page">
 *   <Page key={route} />
 * </ViewTransition>
 *
 * startTransition(() => navigate("/about"));
 * ```
 */
export function ViewTransition(props: ViewTransitionProps): SinwanElement {
  return createViewTransitionElement(props as CoreViewTransitionProps);
}
(ViewTransition as unknown as { $$typeof: symbol }).$$typeof =
  REACT_VIEW_TRANSITION_TYPE;
(ViewTransition as unknown as { _SinwanComponent?: true })._SinwanComponent =
  true;

/** @deprecated Use `ViewTransition` instead. */
export const unstable_ViewTransition = ViewTransition;

// ─── startViewTransition helper ────────────────────────────────────────────

export function unstable_startViewTransition(
  callback: () => void | Promise<void>,
): { finished: Promise<void> } {
  if (isServer()) {
    return {
      finished: Promise.resolve(callback() as void | Promise<void>).then(
        () => undefined,
      ),
    };
  }
  const start = (
    document as unknown as {
      startViewTransition?: (cb: () => void | Promise<void>) => {
        finished: Promise<void>;
      };
    }
  ).startViewTransition;
  if (typeof start === "function") {
    const t = start.call(document, callback);
    return { finished: t.finished };
  }
  return {
    finished: Promise.resolve(callback() as void | Promise<void>).then(
      () => undefined,
    ),
  };
}
