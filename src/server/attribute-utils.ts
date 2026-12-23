import { HTML_CONTENT_PROPS } from "../common/html-content.ts";
import { HEAD_ELEMENT_PROP, SELECT_VALUE_PROP } from "../common/element-markers.ts";
import { styleValueToString } from "../common/style-value.ts";
import { escapeHtml } from "../common/escaper.ts";
import { booleanAttributeValue } from "../common/boolean-attributes.ts";

// Attributes that accept URLs and should have dangerous protocols blocked.
const URL_ATTRIBUTES = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "cite",
  "poster",
]);

// Protocols that can execute JavaScript or inject HTML.
const DANGEROUS_PROTOCOLS = new Set([
  "javascript:",
  "data:text/html",
  "data:image/svg+xml",
  "vbscript:",
]);

function hasDangerousProtocol(value: string): boolean {
  const lower = value.trimStart().toLowerCase();
  for (const protocol of DANGEROUS_PROTOCOLS) {
    if (lower.startsWith(protocol)) {
      return true;
    }
  }
  return false;
}

export function renderServerAttribute(key: string, value: unknown): string {
  // JSX writes the label association attribute as htmlFor; render the
  // standard HTML attribute name.
  if (key === "htmlFor") key = "for";
  // `className` (the DOM property name) is an alias of `class`.
  if (key === "className") key = "class";
  // `innerHTML` / `dangerouslySetInnerHTML` are content, not attributes: the
  // element renderers write them inside the element.
  if (HTML_CONTENT_PROPS.has(key)) return "";
  // Markers of the enhanced tags (head element, select value): read by the
  // element renderers, never attributes.
  if (key === HEAD_ELEMENT_PROP || key === SELECT_VALUE_PROP) return "";
  // Uncontrolled form defaults are JSX props; HTML uses value/checked.
  if (key === "defaultValue") key = "value";
  if (key === "defaultChecked") key = "checked";

  if (value == null) {
    return "";
  }

  if (typeof value === "boolean") {
    const attrValue = booleanAttributeValue(key, value);
    if (attrValue === null) return "";
    return attrValue === "" ? ` ${key}` : ` ${key}="${attrValue}"`;
  }

  // Skip non-renderable values
  if (typeof value === "function" || typeof value === "symbol") {
    return "";
  }
  if (typeof value === "bigint") {
    return "";
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    return "";
  }
  if (typeof value === "object" && key !== "class" && key !== "style") {
    return "";
  }

  const attrValue =
    key === "class" && typeof value === "object"
      ? stringifyClass(value)
      : key === "style" && typeof value === "object"
        ? stringifyStyle(value)
        : String(value);

  // Block dangerous URLs in sensitive attributes (XSS prevention)
  if (
    URL_ATTRIBUTES.has(key.toLowerCase()) &&
    typeof attrValue === "string" &&
    hasDangerousProtocol(attrValue)
  ) {
    console.warn(`[Sinwan] Blocked dangerous URL in ${key}:`, attrValue);
    return "";
  }

  return ` ${key}="${escapeHtml(attrValue)}"`;
}

function stringifyClass(value: object): string {
  if (Array.isArray(value)) {
    // replace filter with for loop to avoid creating an intermediate array
    const parts: string[] = [];
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      if (item) {
        parts.push(String(item));
      }
    }
    return parts.join(" ");
  }

  // replace Object.entries/filter/map with for loop to avoid creating intermediate arrays
  const parts: string[] = [];
  const obj = value as Record<string, unknown>;
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      const enabled = obj[key];
      if (Boolean(enabled)) {
        parts.push(key);
      }
    }
  }
  return parts.join(" ");
}

function stringifyStyle(value: object): string {
  // replace Object.entries/filter/map with for loop to avoid creating intermediate arrays
  const parts: string[] = [];
  const obj = value as Record<string, unknown>;
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      const val = obj[key];
      if (val != null && val !== false) {
        parts.push(`${toKebabCase(key)}:${styleValueToString(key, val)}`);
      }
    }
  }
  return parts.join(";");
}

function toKebabCase(value: string): string {
  return value.includes("-")
    ? value
    : value.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
}

// ─── Element helpers shared by the server renderers ─────────

/**
 * Mark the `<option>`s of a server-rendered `<select>` whose value (its
 * `value` attribute, else its text) is one of `values` as `selected`, so the
 * server HTML shows the select's value before hydration.
 */
export function markSelectedOptions(html: string, values: unknown): string {
  if (!Array.isArray(values) || values.length === 0) return html;
  const wanted = new Set(values.map((value) => escapeHtml(String(value))));
  return html.replace(
    /<option\b([^>]*)>([\s\S]*?)<\/option>/g,
    (match: string, attrs: string, inner: string) => {
      if (/\sselected(?=[\s=>]|$)/.test(attrs)) return match;
      const valueAttr = /\svalue="([^"]*)"/.exec(attrs)?.[1];
      const text = inner.replace(/<!--[\s\S]*?-->|<[^>]+>/g, "").trim();
      const value = valueAttr ?? text;
      return wanted.has(value) ? `<option${attrs} selected>${inner}</option>` : match;
    },
  );
}
