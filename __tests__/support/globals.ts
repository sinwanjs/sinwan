/**
 * Sets `values` on `globalThis` and returns a function that puts the previous
 * globals back (a global that did not exist is deleted again). Tests that
 * install a happy-dom window call it from `beforeEach` and the returned
 * function from `afterEach`, so later test files see the original globals.
 */
export function setGlobals(values: Record<string, unknown>): () => void {
  const previous = Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.assign(globalThis, values);
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}
