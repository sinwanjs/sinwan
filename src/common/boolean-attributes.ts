// HTML enumerated attributes that accept "true" / "false" rather than being
// boolean presence/absence attributes. For these, value === true must render as
// the string "true" (e.g. draggable="true"), not a bare attribute name.
const ENUMERATED_BOOLEAN_ATTRIBUTES = new Set([
  "draggable",
  "contentEditable",
  "contenteditable",
  "spellcheck",
  "autocorrect",
  "writingsuggestions",
]);

/**
 * Serialized attribute value for a boolean JSX prop, or `null` when the
 * attribute must be absent. WAI-ARIA states and the enumerated attributes
 * above take the strings "true" / "false" (for them a missing attribute is
 * not "false": an image stays draggable, spellcheck stays on), so both
 * values are written. Other attributes are present (`""`) or absent.
 */
export function booleanAttributeValue(
  key: string,
  value: boolean,
): string | null {
  if (key.startsWith("aria-") || ENUMERATED_BOOLEAN_ATTRIBUTES.has(key)) {
    return value ? "true" : "false";
  }
  return value ? "" : null;
}
