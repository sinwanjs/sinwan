import type { ComponentInstance } from "../../component/instance.ts";
import { describeOwner, devWarn, shallowEqual } from "../../dev/warn.ts";

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/** A truthy `when` that is a number, string or bigint (compared by value). */
function isTruthyScalar(value: unknown): value is number | string | bigint {
  return (
    Boolean(value) &&
    (typeof value === "number" || typeof value === "string" || typeof value === "bigint")
  );
}

/**
 * SW201: a `when` changed from one truthy value to another, and the rebuild
 * it caused was avoidable. For objects: the children do not receive the
 * value, or the new value equals the old one. For numbers and strings
 * (`when={items.value.length}`): the children do not receive the value, so a
 * boolean `when` would have kept them. Development bundle only.
 */
export function warnObjectWhenRebuild(
  tag: string,
  previous: unknown,
  next: unknown,
  childrenUseValue: boolean,
  owner: ComponentInstance | null,
): void {
  if (typeof __DEV__ === "undefined" || !__DEV__) return;
  if (isTruthyScalar(previous) && isTruthyScalar(next)) {
    if (childrenUseValue) return;
    devWarn(
      "SW201",
      `<${tag}> in ${describeOwner(owner)} rebuilt its content because \`when\` changed from one ${typeof previous} to another (for example a length or a count), and its children do not receive the value; focus and local state inside were lost. Pass a boolean (when={count > 0}), or a render prop that receives the value if the content depends on it.`,
    );
    return;
  }
  if (!isObject(previous) || !isObject(next)) return;
  const equal = shallowEqual(previous, next);
  if (childrenUseValue && !equal) return;
  const reason = equal
    ? "an equal copy of the previous value"
    : "a new object that its children do not receive";
  devWarn(
    "SW201",
    `<${tag}> in ${describeOwner(owner)} rebuilt its content because \`when\` changed to ${reason}; focus and local state inside were lost. Pass a boolean (when={!!x}) and read the value in the children, or keep the object stable (computed, or update it in place).`,
  );
}
