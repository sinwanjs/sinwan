/**
 * Context-shaped types (React compatible).
 */

import type { REACT_CONTEXT_TYPE } from "../_internal/symbols.ts";
import type { ReactNode } from "./core.ts";
import type { SinwanNode } from "../../types.ts";

/** `<Ctx.Provider value>`: provides `value` to the components below. */
export interface Provider<T> {
  (props: { value: T; children?: ReactNode }): SinwanNode;
  displayName?: string;
}

/** `<Ctx.Consumer>{(value) => …}</Ctx.Consumer>`: one function child. */
export interface Consumer<T> {
  (props: { children: (value: T) => ReactNode }): SinwanNode;
  displayName?: string;
}

export interface Context<T> {
  $$typeof: typeof REACT_CONTEXT_TYPE;
  Provider: Provider<T>;
  Consumer: Consumer<T>;
  /** React 19 — `<MyContext value={x}>` shorthand (without `value`, provides nothing). */
  (props: { value?: T; children?: ReactNode }): SinwanNode;
  displayName?: string;
  _defaultValue: T;
  _key: symbol;
}

export type ContextType<C extends Context<unknown>> =
  C extends Context<infer T> ? T : never;
