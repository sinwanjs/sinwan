import { getCurrentInstance } from "../component/instance.ts";

const USE_ID_COUNTER = Symbol.for("sinwan.react.useIdCounter");

function generateId(prefix: string, instance: { uid: number; idPath?: string }, counter: number): string {
  // Server renders and hydrated trees: the component's position in the tree,
  // identical on both sides. mount() roots: the process-unique uid.
  if (instance.idPath !== undefined) return `${prefix}:t${instance.idPath}-${counter}:`;
  return `${prefix}:s${instance.uid.toString(36)}-${counter}:`;
}

/**
 * React-compatible `useId` — `[CLIENT]`.
 *
 * Generates a unique, stable ID string for each `useId()` call within a
 * component instance. Multiple calls in the same component return distinct
 * IDs. Under server renders and `hydrate()` an id is the component's
 * position in the tree (`:t0.1-0:`), the same on the server and in the
 * browser; under `mount()` it is unique in the page (`:s4-0:`).
 *
 * @example
 * ```tsx
 * import { useId } from "sinwan/react";
 *
 * const Field = () => {
 *   const id = useId();
 *   return <><label htmlFor={id}>Name</label><input id={id} /></>;
 * };
 * ```
 */
export function useId(): string {
  const instance = getCurrentInstance();
  if (!instance) {
    throw new Error(
      "[sinwan/react] useId called outside of a component setup function.",
    );
  }

  const counter = ((instance as any)[USE_ID_COUNTER] as number) ?? 0;
  (instance as any)[USE_ID_COUNTER] = counter + 1;

  return generateId(instance.identifierPrefix, instance, counter);
}
