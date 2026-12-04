/**
 * Props the enhanced tags (src/jsx/enhanced-elements.ts) set for the
 * renderers. They are never written as attributes.
 *
 *   __sinwanHead         — the element belongs in `<head>` (`<title>`, `<meta>`,
 *                          stylesheets, async scripts): the server can collect it
 *                          into the document head, hydration finds it there.
 *   __sinwanSelectValue  — a `<select>`'s value(s) on the server: its options are
 *                          marked `selected` in the server HTML.
 */
export const HEAD_ELEMENT_PROP = "__sinwanHead";
export const SELECT_VALUE_PROP = "__sinwanSelectValue";

/** Attribute on a head element the server moved into `<head>`. */
export const HEAD_ELEMENT_ATTR = "data-sinwan-head";
