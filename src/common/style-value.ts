/**
 * CSS values for `style` objects: a number gets `px`, like React, except for
 * unitless properties (`opacity`, `zIndex`, `flex`, `lineHeight`, …), `0`
 * and custom properties (`--gap`). `style={{ fontSize: 12 }}` is
 * `font-size: 12px`; a bare `12` would be ignored by the browser.
 *
 * sinwan-compiler serializes static style objects with the same rule (its own
 * copy of this list, `src/style-units.ts`): keep both in sync.
 */

/** Unitless CSS properties, camelCase (React's list). */
const UNITLESS_PROPERTIES = new Set([
  "animationIterationCount",
  "aspectRatio",
  "borderImageOutset",
  "borderImageSlice",
  "borderImageWidth",
  "boxFlex",
  "boxFlexGroup",
  "boxOrdinalGroup",
  "columnCount",
  "columns",
  "flex",
  "flexGrow",
  "flexPositive",
  "flexShrink",
  "flexNegative",
  "flexOrder",
  "fontWeight",
  "gridArea",
  "gridColumn",
  "gridColumnEnd",
  "gridColumnSpan",
  "gridColumnStart",
  "gridRow",
  "gridRowEnd",
  "gridRowSpan",
  "gridRowStart",
  "lineClamp",
  "lineHeight",
  "opacity",
  "order",
  "orphans",
  "scale",
  "tabSize",
  "widows",
  "zIndex",
  "zoom",
  "fillOpacity",
  "floodOpacity",
  "stopOpacity",
  "strokeDasharray",
  "strokeDashoffset",
  "strokeMiterlimit",
  "strokeOpacity",
  "strokeWidth",
]);

function toCamel(property: string): string {
  return property.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase());
}

/** Whether a number for `property` (camelCase or kebab-case) is written without a unit. */
export function isUnitlessStyleProperty(property: string): boolean {
  if (property.startsWith("--")) return true;
  // `-webkit-line-clamp` / `WebkitLineClamp` → `lineClamp`.
  const camel = toCamel(property.replace(/^-(webkit|moz|ms)-/, ""));
  const unprefixed = camel.replace(/^(Webkit|Moz|ms)([A-Z])/, (_, _prefix: string, first: string) =>
    first.toLowerCase(),
  );
  return UNITLESS_PROPERTIES.has(unprefixed);
}

/** The CSS text for one style property's value (numbers get `px` where needed). */
export function styleValueToString(property: string, value: unknown): string {
  if (typeof value === "number" && value !== 0 && Number.isFinite(value) && !isUnitlessStyleProperty(property)) {
    return `${value}px`;
  }
  return String(value);
}
