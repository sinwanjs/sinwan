/**
 * SinwanJS JSX Type Definitions
 *
 * Uses native DOM element types for props — no React compat (no className,
 * no camelCase event handlers). Enhanced element props (formAction as function,
 * defaultValue, precedence, etc.) are layered on top via intersection types.
 */

import type { Properties as CSSProperties } from "csstype";
import type { Reactive, SinwanNode, SinwanSlots } from "../types.ts";

// ─── Children Type ──────────────────────────────────────────

export type JSXChildren = SinwanNode | SinwanSlots;

// ─── Native Props Helper ────────────────────────────────────

/**
 * Widen native DOM property types to also accept plain strings and numbers.
 * HTML and SVG attributes are strings (or numbers) at the markup level, but
 * the DOM interfaces expose many of them as specialized objects (e.g.
 * SVGAnimatedString, SVGAnimatedLength, boolean). This keeps the native type
 * valid while also allowing string/number attribute values, and leaves
 * function-typed properties (event handlers, element methods) unchanged.
 */
type AllowString<T> = [T] extends [(...args: any[]) => any]
  ? T
  : [T] extends [string]
    ? T
    : T | string | number;

/**
 * Non-function DOM/JSX attributes accept a plain value, a Signal, a Computed,
 * or a zero-arity getter — matching `resolve` / `isReactive` at runtime.
 * Function-typed properties (methods, callbacks) are left unchanged so they
 * are not confused with reactive getters.
 */
type ReactiveDomProp<T> = [T] extends [(...args: any[]) => any]
  ? T
  : Reactive<AllowString<T>>;

/**
 * Wrap a curated attribute interface so every non-function field accepts
 * `Reactive<T>`. Tuple-wraps the function check so a union that includes a
 * callback (e.g. `string | ((formData) => void)`) is still made reactive
 * rather than treated as an event handler.
 */
type MakeReactive<T> = {
  [K in keyof T]: [NonNullable<T[K]>] extends [(...args: any[]) => any]
    ? T[K]
    : Reactive<T[K]>;
};

/**
 * Used to represent DOM API's where users can either pass
 * true or false as a boolean or as its equivalent strings.
 */
type Booleanish = boolean | "true" | "false";

// All the WAI-ARIA 1.1 role attribute values from https://www.w3.org/TR/wai-aria-1.1/#role_definitions
type AriaRole =
  | "alert"
  | "alertdialog"
  | "application"
  | "article"
  | "banner"
  | "button"
  | "cell"
  | "checkbox"
  | "columnheader"
  | "combobox"
  | "complementary"
  | "contentinfo"
  | "definition"
  | "dialog"
  | "directory"
  | "document"
  | "feed"
  | "figure"
  | "form"
  | "grid"
  | "gridcell"
  | "group"
  | "heading"
  | "img"
  | "link"
  | "list"
  | "listbox"
  | "listitem"
  | "log"
  | "main"
  | "marquee"
  | "math"
  | "menu"
  | "menubar"
  | "menuitem"
  | "menuitemcheckbox"
  | "menuitemradio"
  | "navigation"
  | "none"
  | "note"
  | "option"
  | "presentation"
  | "progressbar"
  | "radio"
  | "radiogroup"
  | "region"
  | "row"
  | "rowgroup"
  | "rowheader"
  | "scrollbar"
  | "search"
  | "searchbox"
  | "separator"
  | "slider"
  | "spinbutton"
  | "status"
  | "switch"
  | "tab"
  | "table"
  | "tablist"
  | "tabpanel"
  | "term"
  | "textbox"
  | "timer"
  | "toolbar"
  | "tooltip"
  | "tree"
  | "treegrid"
  | "treeitem"
  | (string & {});

type HTMLAttributeReferrerPolicy =
  | ""
  | "no-referrer"
  | "no-referrer-when-downgrade"
  | "origin"
  | "origin-when-cross-origin"
  | "same-origin"
  | "strict-origin"
  | "strict-origin-when-cross-origin"
  | "unsafe-url";

type HTMLAttributeAnchorTarget =
  | "_self"
  | "_blank"
  | "_parent"
  | "_top"
  | (string & {});

type HTMLInputTypeAttribute =
  | "button"
  | "checkbox"
  | "color"
  | "date"
  | "datetime-local"
  | "email"
  | "file"
  | "hidden"
  | "image"
  | "month"
  | "number"
  | "password"
  | "radio"
  | "range"
  | "reset"
  | "search"
  | "submit"
  | "tel"
  | "text"
  | "time"
  | "url"
  | "week"
  | (string & {});

type AutoFillAddressKind = "billing" | "shipping";
type AutoFillBase = "" | "off" | "on";
type AutoFillContactField =
  | "email"
  | "tel"
  | "tel-area-code"
  | "tel-country-code"
  | "tel-extension"
  | "tel-local"
  | "tel-local-prefix"
  | "tel-local-suffix"
  | "tel-national";
type AutoFillContactKind = "home" | "mobile" | "work";
type AutoFillCredentialField = "webauthn";
type AutoFillNormalField =
  | "additional-name"
  | "address-level1"
  | "address-level2"
  | "address-level3"
  | "address-level4"
  | "address-line1"
  | "address-line2"
  | "address-line3"
  | "bday-day"
  | "bday-month"
  | "bday-year"
  | "cc-csc"
  | "cc-exp"
  | "cc-exp-month"
  | "cc-exp-year"
  | "cc-family-name"
  | "cc-given-name"
  | "cc-name"
  | "cc-number"
  | "cc-type"
  | "country"
  | "country-name"
  | "current-password"
  | "family-name"
  | "given-name"
  | "honorific-prefix"
  | "honorific-suffix"
  | "name"
  | "new-password"
  | "one-time-code"
  | "organization"
  | "postal-code"
  | "street-address"
  | "transaction-amount"
  | "transaction-currency"
  | "username";
type OptionalPrefixToken<T extends string> = `${T} ` | "";
type OptionalPostfixToken<T extends string> = ` ${T}` | "";
type AutoFillField =
  | AutoFillNormalField
  | `${OptionalPrefixToken<AutoFillContactKind>}${AutoFillContactField}`;
type AutoFillSection = `section-${string}`;
type AutoFill =
  | AutoFillBase
  | `${OptionalPrefixToken<AutoFillSection>}${OptionalPrefixToken<AutoFillAddressKind>}${AutoFillField}${OptionalPostfixToken<AutoFillCredentialField>}`;
type HTMLInputAutoCompleteAttribute = AutoFill | (string & {});

/**
 * @see {@link https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes/crossorigin MDN}
 */
type CrossOrigin = "anonymous" | "use-credentials" | "" | undefined;

// ─── Typed Event Handlers ───────────────────────────────────
//
// Sinwan binds `on*` props via document capture delegation (`$$click` etc.).
// The delegated walker sets `event.currentTarget` to the element that owns the
// handler, so typed handlers still see that element as `currentTarget`. The DOM
// lib already maps each `on*` property to its correct event class (onclick →
// PointerEvent, oninput → InputEvent, onkeydown → KeyboardEvent, onsubmit →
// SubmitEvent, …). We only need to (a) pull that event class out and (b) narrow
// `currentTarget`/`target` to the element type — so `event.currentTarget.value`
// works with no manual cast.

/**
 * Remove string/number index signatures from a type, keeping only its
 * explicitly-declared keys. Some DOM interfaces (notably `HTMLFormElement`,
 * which supports legacy `form["fieldName"]` access) carry a `[name: string]: …`
 * index signature. If left in place, that signature leaks into `NativeProps` as
 * a `[key: string]: any` member and silently widens every prop — including
 * event handlers — back to `any`, defeating the typed-event narrowing below.
 */
type StripIndex<T> = {
  [K in keyof T as string extends K
    ? never
    : number extends K
      ? never
      : K]: T[K];
};

/**
 * Extract the native DOM event class from an `on*` handler property.
 * Strips `null`/`undefined` first, then infers the event parameter. Falls back
 * to `Event` when the property isn't a function or carries a non-Event payload
 * (e.g. `onerror`, whose signature also accepts a `string`).
 */
type EventOf<H> =
  NonNullable<H> extends (this: any, ev: infer E) => any
    ? E extends Event
      ? E
      : Event
    : Event;

/**
 * A Sinwan JSX event handler: keeps the native DOM event class (MouseEvent,
 * KeyboardEvent, InputEvent, …) but narrows `currentTarget` to the element the
 * handler is bound to and `target` to the same element type — eliminating the
 * `event.target as HTMLInputElement` boilerplate.
 *
 * `currentTarget` is always the bound element (guaranteed by direct binding).
 * `target` is narrowed to the element too, matching the React/Solid convention
 * for ergonomics; for bubbled events it may actually be a descendant, so prefer
 * `currentTarget` when in doubt.
 */
type SinwanEventHandler<T extends Element, H> = (
  event: EventOf<H> & {
    currentTarget: T;
    target: T;
  },
) => void;

/**
 * Extract native DOM attributes from element type T, override children/style/class,
 * and add JSX-specific props (ref, key).
 * @template T - The DOM element type to extract props from
 * @property children - Child elements to render inside this element
 * @property style - Inline styles as a CSSStyleDeclaration object or CSS string
 * @property class - CSS class name(s) for the element
 * @property ref - Callback ref or ref object for accessing the DOM element
 * @property key - Unique identifier for list reconciliation
 * @property data-* - Custom data attributes
 */
type NativeProps<T extends Element> = {
  // Event handlers: narrow currentTarget/target to T (key-remapped subset).
  [K in keyof Omit<
    StripIndex<T>,
    "children" | "attributes" | "style" | "classList" | "dataset" | "className"
  > as K extends `on${string}` ? K : never]?: SinwanEventHandler<T, T[K]>;
} & {
  // React-style camelCase handlers (`onClick`, `onPointerDown`): the runtime
  // lowercases the name, so each is typed like its DOM handler.
  [K in CamelEventName as Lowercase<K> extends keyof StripIndex<T>
    ? K
    : never]?: SinwanEventHandler<T, StripIndex<T>[Lowercase<K> & keyof StripIndex<T>]>;
} & {
  // Non-event native DOM properties (plain value, Signal, Computed, or getter).
  [K in keyof Omit<
    StripIndex<T>,
    "children" | "attributes" | "style" | "classList" | "dataset" | "className"
  > as K extends `on${string}` ? never : K]?: ReactiveDomProp<T[K]>;
} & {
  /** Child elements to render inside this element */
  children?: JSXChildren;
  /** Inline styles: a CSS string, or an object (numbers get `px` unless unitless; `--custom` properties allowed) */
  style?: Reactive<StyleObject | string>;
  /** CSS class name(s): a string, or an array / object of names (clsx-style) */
  class?: Reactive<ClassValue>;
  /** Alias of `class` */
  className?: Reactive<ClassValue>;
  /** Trusted HTML as the element's content (also `innerHTML={html}`) */
  dangerouslySetInnerHTML?: Reactive<{ __html: string }>;
  /** Callback ref or ref object for accessing the DOM element */
  ref?: ((el: T | null) => void) | { current: T | null } | null;
  /** Accepted for compatibility; Sinwan does not reconcile by key (use `<For by>`) */
  key?: string | number;
  /** Custom data attributes */
  [key: `data-${string}`]: Reactive<string | number | boolean | undefined>;
};

/**
 * A `class` value, as the runtime accepts it: a string, falsy values
 * (ignored), arrays of values (nested), and objects whose truthy keys are
 * the class names (`{ active: isActive }`).
 */
type ClassValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | ClassValue[]
  | { [name: string]: unknown };

/** A `style` object: CSS properties (numbers allowed) and `--custom` properties. */
type StyleObject = CSSProperties<string | number> & {
  [property: `--${string}`]: string | number | undefined;
};

/** React's camelCase event prop names; those whose lowercase is a DOM handler are accepted. */
type CamelEventName =
  | "onAbort" | "onAnimationCancel" | "onAnimationEnd" | "onAnimationIteration" | "onAnimationStart"
  | "onAuxClick" | "onBeforeInput" | "onBeforeToggle" | "onBlur" | "onCancel" | "onCanPlay"
  | "onCanPlayThrough" | "onChange" | "onClick" | "onClose" | "onCompositionEnd" | "onCompositionStart"
  | "onCompositionUpdate" | "onContextMenu" | "onCopy" | "onCueChange" | "onCut" | "onDrag" | "onDragEnd"
  | "onDragEnter" | "onDragLeave" | "onDragOver" | "onDragStart" | "onDrop" | "onDurationChange"
  | "onEmptied" | "onEnded" | "onError" | "onFocus" | "onFocusIn" | "onFocusOut" | "onFormData"
  | "onGotPointerCapture" | "onInput" | "onInvalid" | "onKeyDown" | "onKeyPress" | "onKeyUp" | "onLoad"
  | "onLoadedData" | "onLoadedMetadata" | "onLoadStart" | "onLostPointerCapture" | "onMouseDown"
  | "onMouseEnter" | "onMouseLeave" | "onMouseMove" | "onMouseOut" | "onMouseOver" | "onMouseUp"
  | "onPaste" | "onPause" | "onPlay" | "onPlaying" | "onPointerCancel" | "onPointerDown"
  | "onPointerEnter" | "onPointerLeave" | "onPointerMove" | "onPointerOut" | "onPointerOver"
  | "onPointerUp" | "onProgress" | "onRateChange" | "onReset" | "onResize" | "onScroll" | "onScrollEnd"
  | "onSecurityPolicyViolation" | "onSeeked" | "onSeeking" | "onSelect" | "onSelectionChange"
  | "onSelectStart" | "onSlotChange" | "onStalled" | "onSubmit" | "onSuspend" | "onTimeUpdate"
  | "onToggle" | "onTouchCancel" | "onTouchEnd" | "onTouchMove" | "onTouchStart"
  | "onTransitionCancel" | "onTransitionEnd" | "onTransitionRun" | "onTransitionStart"
  | "onVolumeChange" | "onWaiting" | "onWheel";

/**
 * Merge a Sinwan props type with a native HTML/SVG attribute interface.
 *
 * Keys declared on `Attrs` override the DOM-derived types from `Props`, so
 * the curated literal unions (e.g. `target`, `crossOrigin`, `autocomplete`,
 * `type`, `role`, `aria-*`, `popover`) win over the looser DOM `string` /
 * `boolean` types that `NativeProps` pulls in via `keyof T`. Everything else
 * on `Props` — `children`, `style`, `class`, `ref`, `key`, `data-*`, and all
 * remaining native DOM properties — is preserved unchanged. Curated fields
 * are wrapped with `MakeReactive` so `role`, `aria-*`, `type`, etc. accept
 * Signals and getters the same way native DOM properties do.
 *
 * This is what gives Sinwan JSX a native, IDE-friendly feel: every element
 * keeps its real DOM typings while gaining the polished attribute unions
 * developers expect from a pro framework.
 */
type MergeAttrs<P extends object, Attrs extends object> = Omit<P, keyof Attrs> &
  MakeReactive<Attrs>;

// ─── Enhanced Element Props ─────────────────────────────────
//
// These extend NativeProps for tags intercepted by enhanced-elements.ts.
// Each enhanced tag gets the extra props its transformer accepts.

/**
 * Enhanced form element props.
 * @property action - Form action URL or async function handler for form submission
 */
type FormProps = Omit<NativeProps<HTMLFormElement>, "action"> & {
  /** Form action URL or async function handler for form submission */
  action?: Reactive<string> | ((formData: FormData) => void | Promise<void>);
};

/**
 * Enhanced input element props.
 * @property defaultValue - Initial value for uncontrolled inputs
 * @property defaultChecked - Initial checked state for uncontrolled checkboxes/radios
 * @property formAction - Override form action for this submitter
 */
type InputProps = Omit<NativeProps<HTMLInputElement>, "formAction"> & {
  /** Initial value for uncontrolled inputs */
  defaultValue?: string;
  /** Initial checked state for uncontrolled checkboxes/radios */
  defaultChecked?: boolean;
  /** Override form action for this submitter */
  formAction?: Reactive<string> | ((formData: FormData) => void | Promise<void>);
};

/**
 * Enhanced button element props.
 * @property formAction - Override form action for this submitter
 */
type ButtonProps = Omit<NativeProps<HTMLButtonElement>, "formAction" | "type"> & {
  /** Override form action for this submitter */
  formAction?: Reactive<string> | ((formData: FormData) => void | Promise<void>);
  type?: Reactive<"submit" | "reset" | "button"> | undefined;
};

/**
 * Enhanced select element props.
 * @property defaultValue - Initial selected value(s) for uncontrolled selects
 */
type SelectProps = Omit<NativeProps<HTMLSelectElement>, "defaultValue"> & {
  /** Initial selected value(s) for uncontrolled selects */
  defaultValue?: string | string[];
};

/**
 * Enhanced textarea element props.
 * @property defaultValue - Initial value for uncontrolled textareas
 */
type TextareaProps = NativeProps<HTMLTextAreaElement> & {
  /** Initial value for uncontrolled textareas */
  defaultValue?: string;
};

/**
 * Enhanced option element props.
 * @property selected - Disabled; use parent select's value/defaultValue instead
 */
type OptionProps = Omit<NativeProps<HTMLOptionElement>, "selected"> & {
  /** Disabled; use parent select's value/defaultValue instead */
  selected?: never;
};

/**
 * Enhanced progress element props.
 * @property value - Current progress value (null for indeterminate)
 */
type ProgressProps = Omit<NativeProps<HTMLProgressElement>, "value"> & {
  /** Current progress value (null for indeterminate) */
  value?: Reactive<number | null>;
};

/**
 * Enhanced link element props for stylesheet loading.
 * @property precedence - Stylesheet loading priority for head ordering
 * @property disabled - Whether the stylesheet is disabled
 */
type LinkProps = Omit<NativeProps<HTMLLinkElement>, "disabled"> & {
  /** Stylesheet loading priority for head ordering */
  precedence?: Reactive<string>;
  /** Whether the stylesheet is disabled */
  disabled?: Reactive<boolean>;
};

/**
 * Enhanced style element props for inline stylesheets.
 * @property precedence - Stylesheet loading priority for head ordering
 * @property href - Unique identifier for deduplication
 */
type StyleProps = Omit<NativeProps<HTMLStyleElement>, "href"> & {
  /** Stylesheet loading priority for head ordering */
  precedence?: Reactive<string>;
  /** Unique identifier for deduplication */
  href?: Reactive<string>;
};

/**
 * Enhanced title element props.
 * @property children - Document title text (must be a string)
 */
type TitleProps = Omit<NativeProps<HTMLTitleElement>, "children"> & {
  /** Document title text: strings, numbers and reactive values (joined into one text), no elements */
  children?: TitleText | TitleText[];
};

/** A part of a `<title>`'s text. */
type TitleText = Reactive<string | number> | null | undefined | boolean;

// ─── HTML Intrinsic Elements ────────────────────────────────

// All the WAI-ARIA 1.1 attributes from https://www.w3.org/TR/wai-aria-1.1/
interface AriaAttributes {
  /** Identifies the currently active element when DOM focus is on a composite widget, textbox, group, or application. */
  "aria-activedescendant"?: string | undefined;
  /** Indicates whether assistive technologies will present all, or only parts of, the changed region based on the change notifications defined by the aria-relevant attribute. */
  "aria-atomic"?: Booleanish | undefined;
  /**
   * Indicates whether inputting text could trigger display of one or more predictions of the user's intended value for an input and specifies how predictions would be
   * presented if they are made.
   */
  "aria-autocomplete"?: "none" | "inline" | "list" | "both" | undefined;
  /** Indicates an element is being modified and that assistive technologies MAY want to wait until the modifications are complete before exposing them to the user. */
  /**
   * Defines a string value that labels the current element, which is intended to be converted into Braille.
   * @see aria-label.
   */
  "aria-braillelabel"?: string | undefined;
  /**
   * Defines a human-readable, author-localized abbreviated description for the role of an element, which is intended to be converted into Braille.
   * @see aria-roledescription.
   */
  "aria-brailleroledescription"?: string | undefined;
  "aria-busy"?: Booleanish | undefined;
  /**
   * Indicates the current "checked" state of checkboxes, radio buttons, and other widgets.
   * @see aria-pressed @see aria-selected.
   */
  "aria-checked"?: boolean | "false" | "mixed" | "true" | undefined;
  /**
   * Defines the total number of columns in a table, grid, or treegrid.
   * @see aria-colindex.
   */
  "aria-colcount"?: number | undefined;
  /**
   * Defines an element's column index or position with respect to the total number of columns within a table, grid, or treegrid.
   * @see aria-colcount @see aria-colspan.
   */
  "aria-colindex"?: number | undefined;
  /**
   * Defines a human readable text alternative of aria-colindex.
   * @see aria-rowindextext.
   */
  "aria-colindextext"?: string | undefined;
  /**
   * Defines the number of columns spanned by a cell or gridcell within a table, grid, or treegrid.
   * @see aria-colindex @see aria-rowspan.
   */
  "aria-colspan"?: number | undefined;
  /**
   * Identifies the element (or elements) whose contents or presence are controlled by the current element.
   * @see aria-owns.
   */
  "aria-controls"?: string | undefined;
  /** Indicates the element that represents the current item within a container or set of related elements. */
  "aria-current"?:
    | boolean
    | "false"
    | "true"
    | "page"
    | "step"
    | "location"
    | "date"
    | "time"
    | undefined;
  /**
   * Identifies the element (or elements) that describes the object.
   * @see aria-labelledby
   */
  "aria-describedby"?: string | undefined;
  /**
   * Defines a string value that describes or annotates the current element.
   * @see related aria-describedby.
   */
  "aria-description"?: string | undefined;
  /**
   * Identifies the element that provides a detailed, extended description for the object.
   * @see aria-describedby.
   */
  "aria-details"?: string | undefined;
  /**
   * Indicates that the element is perceivable but disabled, so it is not editable or otherwise operable.
   * @see aria-hidden @see aria-readonly.
   */
  "aria-disabled"?: Booleanish | undefined;
  /**
   * Indicates what functions can be performed when a dragged object is released on the drop target.
   * @deprecated in ARIA 1.1
   */
  "aria-dropeffect"?:
    | "none"
    | "copy"
    | "execute"
    | "link"
    | "move"
    | "popup"
    | undefined;
  /**
   * Identifies the element that provides an error message for the object.
   * @see aria-invalid @see aria-describedby.
   */
  "aria-errormessage"?: string | undefined;
  /** Indicates whether the element, or another grouping element it controls, is currently expanded or collapsed. */
  "aria-expanded"?: Booleanish | undefined;
  /**
   * Identifies the next element (or elements) in an alternate reading order of content which, at the user's discretion,
   * allows assistive technology to override the general default of reading in document source order.
   */
  "aria-flowto"?: string | undefined;
  /**
   * Indicates an element's "grabbed" state in a drag-and-drop operation.
   * @deprecated in ARIA 1.1
   */
  "aria-grabbed"?: Booleanish | undefined;
  /** Indicates the availability and type of interactive popup element, such as menu or dialog, that can be triggered by an element. */
  "aria-haspopup"?:
    | boolean
    | "false"
    | "true"
    | "menu"
    | "listbox"
    | "tree"
    | "grid"
    | "dialog"
    | undefined;
  /**
   * Indicates whether the element is exposed to an accessibility API.
   * @see aria-disabled.
   */
  "aria-hidden"?: Booleanish | undefined;
  /**
   * Indicates the entered value does not conform to the format expected by the application.
   * @see aria-errormessage.
   */
  "aria-invalid"?:
    | boolean
    | "false"
    | "true"
    | "grammar"
    | "spelling"
    | undefined;
  /** Indicates keyboard shortcuts that an author has implemented to activate or give focus to an element. */
  "aria-keyshortcuts"?: string | undefined;
  /**
   * Defines a string value that labels the current element.
   * @see aria-labelledby.
   */
  "aria-label"?: string | undefined;
  /**
   * Identifies the element (or elements) that labels the current element.
   * @see aria-describedby.
   */
  "aria-labelledby"?: string | undefined;
  /** Defines the hierarchical level of an element within a structure. */
  "aria-level"?: number | undefined;
  /** Indicates that an element will be updated, and describes the types of updates the user agents, assistive technologies, and user can expect from the live region. */
  "aria-live"?: "off" | "assertive" | "polite" | undefined;
  /** Indicates whether an element is modal when displayed. */
  "aria-modal"?: Booleanish | undefined;
  /** Indicates whether a text box accepts multiple lines of input or only a single line. */
  "aria-multiline"?: Booleanish | undefined;
  /** Indicates that the user may select more than one item from the current selectable descendants. */
  "aria-multiselectable"?: Booleanish | undefined;
  /** Indicates whether the element's orientation is horizontal, vertical, or unknown/ambiguous. */
  "aria-orientation"?: "horizontal" | "vertical" | undefined;
  /**
   * Identifies an element (or elements) in order to define a visual, functional, or contextual parent/child relationship
   * between DOM elements where the DOM hierarchy cannot be used to represent the relationship.
   * @see aria-controls.
   */
  "aria-owns"?: string | undefined;
  /**
   * Defines a short hint (a word or short phrase) intended to aid the user with data entry when the control has no value.
   * A hint could be a sample value or a brief description of the expected format.
   */
  "aria-placeholder"?: string | undefined;
  /**
   * Defines an element's number or position in the current set of listitems or treeitems. Not required if all elements in the set are present in the DOM.
   * @see aria-setsize.
   */
  "aria-posinset"?: number | undefined;
  /**
   * Indicates the current "pressed" state of toggle buttons.
   * @see aria-checked @see aria-selected.
   */
  "aria-pressed"?: boolean | "false" | "mixed" | "true" | undefined;
  /**
   * Indicates that the element is not editable, but is otherwise operable.
   * @see aria-disabled.
   */
  "aria-readonly"?: Booleanish | undefined;
  /**
   * Indicates what notifications the user agent will trigger when the accessibility tree within a live region is modified.
   * @see aria-atomic.
   */
  "aria-relevant"?:
    | "additions"
    | "additions removals"
    | "additions text"
    | "all"
    | "removals"
    | "removals additions"
    | "removals text"
    | "text"
    | "text additions"
    | "text removals"
    | undefined;
  /** Indicates that user input is required on the element before a form may be submitted. */
  "aria-required"?: Booleanish | undefined;
  /** Defines a human-readable, author-localized description for the role of an element. */
  "aria-roledescription"?: string | undefined;
  /**
   * Defines the total number of rows in a table, grid, or treegrid.
   * @see aria-rowindex.
   */
  "aria-rowcount"?: number | undefined;
  /**
   * Defines an element's row index or position with respect to the total number of rows within a table, grid, or treegrid.
   * @see aria-rowcount @see aria-rowspan.
   */
  "aria-rowindex"?: number | undefined;
  /**
   * Defines a human readable text alternative of aria-rowindex.
   * @see aria-colindextext.
   */
  "aria-rowindextext"?: string | undefined;
  /**
   * Defines the number of rows spanned by a cell or gridcell within a table, grid, or treegrid.
   * @see aria-rowindex @see aria-colspan.
   */
  "aria-rowspan"?: number | undefined;
  /**
   * Indicates the current "selected" state of various widgets.
   * @see aria-checked @see aria-pressed.
   */
  "aria-selected"?: Booleanish | undefined;
  /**
   * Defines the number of items in the current set of listitems or treeitems. Not required if all elements in the set are present in the DOM.
   * @see aria-posinset.
   */
  "aria-setsize"?: number | undefined;
  /** Indicates if items in a table or grid are sorted in ascending or descending order. */
  "aria-sort"?: "none" | "ascending" | "descending" | "other" | undefined;
  /** Defines the maximum allowed value for a range widget. */
  "aria-valuemax"?: number | undefined;
  /** Defines the minimum allowed value for a range widget. */
  "aria-valuemin"?: number | undefined;
  /**
   * Defines the current value for a range widget.
   * @see aria-valuetext.
   */
  "aria-valuenow"?: number | undefined;
  /** Defines the human readable text alternative of aria-valuenow for a range widget. */
  "aria-valuetext"?: string | undefined;
}

/** The HTML `for` attribute (alias of the DOM's `htmlFor`). */
interface ForAttribute {
  for?: string | undefined;
}

interface HTMLAttributes extends AriaAttributes {
  autocapitalize?:
    | "off"
    | "none"
    | "on"
    | "sentences"
    | "words"
    | "characters"
    | undefined
    | (string & {});
  contentEditable?: Booleanish | "inherit" | "plaintext-only" | undefined;
  enterKeyHint?:
    | "enter"
    | "done"
    | "go"
    | "next"
    | "previous"
    | "search"
    | "send"
    | undefined;
  translate?: "yes" | "no" | undefined;
  // WAI-ARIA
  role?: AriaRole | undefined;
  // Non-standard Attributes
  unselectable?: "on" | "off" | undefined;
  // Popover API
  popover?: "" | "auto" | "manual" | "hint" | undefined;
  popoverTargetAction?: "toggle" | "show" | "hide" | undefined;
  /**
   * Hints at the type of data that might be entered by the user while editing the element or its contents
   * @see {@link https://html.spec.whatwg.org/multipage/interaction.html#input-modalities:-the-inputmode-attribute}
   */
  inputMode?:
    | "none"
    | "text"
    | "tel"
    | "url"
    | "email"
    | "numeric"
    | "decimal"
    | "search"
    | undefined;
}

interface AnchorHTMLAttributes extends HTMLAttributes {
  target?: HTMLAttributeAnchorTarget | undefined;
  referrerPolicy?: HTMLAttributeReferrerPolicy | undefined;
}

interface AudioHTMLAttributes extends MediaHTMLAttributes {}

interface AreaHTMLAttributes extends HTMLAttributes {
  referrerPolicy?: HTMLAttributeReferrerPolicy | undefined;
}

interface DialogHTMLAttributes extends HTMLAttributes {
  closedby?: "any" | "closerequest" | "none" | undefined;
}

interface IframeHTMLAttributes extends HTMLAttributes {
  referrerPolicy?: HTMLAttributeReferrerPolicy | undefined;
}

interface ImgHTMLAttributes extends HTMLAttributes {
  crossOrigin?: CrossOrigin;
  decoding?: "async" | "auto" | "sync" | undefined;
  fetchPriority?: "high" | "low" | "auto" | undefined;
  loading?: "eager" | "lazy" | undefined;
  referrerPolicy?: HTMLAttributeReferrerPolicy | undefined;
}

interface InputHTMLAttributes extends HTMLAttributes {
  autocomplete?: HTMLInputAutoCompleteAttribute | undefined;
  capture?: boolean | "user" | "environment" | undefined; // https://www.w3.org/TR/html-media-capture/#the-capture-attribute
  type?: HTMLInputTypeAttribute | undefined;
}

interface LinkHTMLAttributes extends HTMLAttributes {
  blocking?: "render" | (string & {}) | undefined;
  crossOrigin?: CrossOrigin;
  fetchPriority?: "high" | "low" | "auto" | undefined;
  referrerPolicy?: HTMLAttributeReferrerPolicy | undefined;
}

interface MediaHTMLAttributes extends HTMLAttributes {
  crossOrigin?: CrossOrigin;
}

interface OlHTMLAttributes extends HTMLAttributes {
  type?: "1" | "a" | "A" | "i" | "I" | undefined;
}

interface ScriptHTMLAttributes extends HTMLAttributes {
  blocking?: "render" | (string & {}) | undefined;
  crossOrigin?: CrossOrigin;
  fetchPriority?: "high" | "low" | "auto" | undefined;
  referrerPolicy?: HTMLAttributeReferrerPolicy | undefined;
}

interface StyleHTMLAttributes extends HTMLAttributes {
  blocking?: "render" | (string & {}) | undefined;
}

interface TableHTMLAttributes extends HTMLAttributes {
  align?: "left" | "center" | "right" | undefined;
  rules?: "none" | "groups" | "rows" | "columns" | "all" | undefined;
}

interface TdHTMLAttributes extends HTMLAttributes {
  align?: "left" | "center" | "right" | "justify" | "char" | undefined;
  valign?: "top" | "middle" | "bottom" | "baseline" | undefined;
}

interface ThHTMLAttributes extends HTMLAttributes {
  align?: "left" | "center" | "right" | "justify" | "char" | undefined;
}

type SVGLength = number | string;

/**
 * SVG attributes that are not DOM properties, so `NativeProps` cannot derive
 * them. Keys are the attribute names the renderer writes with
 * `setAttribute` (`stroke-width`, not `strokeWidth`).
 */
interface SVGAttributes extends AriaAttributes {
  role?: AriaRole | undefined;
  crossOrigin?: CrossOrigin;
  // SVG Specific attributes
  accumulate?: "none" | "sum" | undefined;
  additive?: "replace" | "sum" | undefined;
  allowReorder?: "no" | "yes" | undefined;
  d?: string | undefined;
  externalResourcesRequired?: Booleanish | undefined;
  focusable?: Booleanish | "auto" | undefined;
  preserveAlpha?: Booleanish | undefined;
  xmlns?: string | undefined;
  "xmlns:xlink"?: string | undefined;
  orient?: SVGLength | undefined;
  attributeName?: string | undefined;
  attributeType?: "CSS" | "XML" | "auto" | undefined;
  begin?: string | undefined;
  end?: string | undefined;
  dur?: string | undefined;
  from?: SVGLength | undefined;
  to?: SVGLength | undefined;
  by?: SVGLength | undefined;
  values?: string | undefined;
  keyTimes?: string | undefined;
  keySplines?: string | undefined;
  keyPoints?: string | undefined;
  calcMode?: "discrete" | "linear" | "paced" | "spline" | undefined;
  repeatCount?: SVGLength | undefined;
  repeatDur?: string | undefined;
  restart?: "always" | "whenNotActive" | "never" | undefined;
  type?: string | undefined;
  path?: string | undefined;
  rotate?: SVGLength | undefined;
  in?: string | undefined;
  in2?: string | undefined;
  stdDeviation?: SVGLength | undefined;
  // Presentation attributes
  "alignment-baseline"?:
    | "auto"
    | "baseline"
    | "before-edge"
    | "text-before-edge"
    | "middle"
    | "central"
    | "after-edge"
    | "text-after-edge"
    | "ideographic"
    | "alphabetic"
    | "hanging"
    | "mathematical"
    | "inherit"
    | undefined;
  "clip-path"?: string | undefined;
  "clip-rule"?: "nonzero" | "evenodd" | "inherit" | undefined;
  color?: string | undefined;
  "color-interpolation-filters"?:
    | "auto"
    | "sRGB"
    | "linearRGB"
    | "inherit"
    | undefined;
  cursor?: string | undefined;
  display?: string | undefined;
  "dominant-baseline"?:
    | "auto"
    | "use-script"
    | "no-change"
    | "reset-size"
    | "ideographic"
    | "alphabetic"
    | "hanging"
    | "mathematical"
    | "central"
    | "middle"
    | "text-after-edge"
    | "text-before-edge"
    | "inherit"
    | undefined;
  fill?: string | undefined;
  "fill-opacity"?: SVGLength | undefined;
  "fill-rule"?: "nonzero" | "evenodd" | "inherit" | undefined;
  filter?: string | undefined;
  "flood-color"?: string | undefined;
  "flood-opacity"?: SVGLength | undefined;
  "font-family"?: string | undefined;
  "font-size"?: SVGLength | undefined;
  "font-style"?: string | undefined;
  "font-weight"?: SVGLength | undefined;
  "lighting-color"?: string | undefined;
  "marker-end"?: string | undefined;
  "marker-mid"?: string | undefined;
  "marker-start"?: string | undefined;
  mask?: string | undefined;
  opacity?: SVGLength | undefined;
  overflow?: string | undefined;
  "paint-order"?: string | undefined;
  "pointer-events"?: string | undefined;
  "shape-rendering"?:
    | "auto"
    | "optimizeSpeed"
    | "crispEdges"
    | "geometricPrecision"
    | "inherit"
    | undefined;
  "stop-color"?: string | undefined;
  "stop-opacity"?: SVGLength | undefined;
  stroke?: string | undefined;
  "stroke-dasharray"?: SVGLength | undefined;
  "stroke-dashoffset"?: SVGLength | undefined;
  "stroke-linecap"?: "butt" | "round" | "square" | "inherit" | undefined;
  "stroke-linejoin"?:
    | "miter"
    | "miter-clip"
    | "round"
    | "bevel"
    | "arcs"
    | "inherit"
    | undefined;
  "stroke-miterlimit"?: SVGLength | undefined;
  "stroke-opacity"?: SVGLength | undefined;
  "stroke-width"?: SVGLength | undefined;
  "text-anchor"?: "start" | "middle" | "end" | "inherit" | undefined;
  "text-rendering"?: string | undefined;
  transform?: string | undefined;
  "transform-origin"?: string | undefined;
  "vector-effect"?: string | undefined;
  visibility?: "visible" | "hidden" | "collapse" | "inherit" | undefined;
}

/**
 * Props of a custom element (`<my-widget>`): the common HTML props, plus any
 * attribute (custom elements define their own).
 */
export type SinwanCustomElementProps = MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> & {
  [attribute: string]: unknown;
};

export interface SinwanIntrinsicElements {
  // Document structure
  /** HTML document root element */
  html: JSXHtmlProps;
  /** Document metadata container */
  head: JSXHeadProps;
  /** Document body content container */
  body: JSXBodyProps;
  /** Base URL for relative URLs in the document */
  base: JSXBaseProps;
  /** External resource link (stylesheets, icons, etc.) */
  link: JSXLinkProps;
  /** Document metadata (charset, viewport, description, etc.) */
  meta: JSXMetaProps;
  /** Inline CSS stylesheet */
  style: JSXStyleProps;
  /** Document title shown in browser tab */
  title: JSXTitleProps;

  // Sectioning
  /** Contact information for the author/owner */
  address: JSXAddressProps;
  /** Self-contained composition (blog post, news article, etc.) */
  article: JSXArticleProps;
  /** Content tangentially related to surrounding content */
  aside: JSXAsideProps;
  /** Footer for a section or page */
  footer: JSXFooterProps;
  /** Header for a section or page */
  header: JSXHeaderProps;
  /** Level 1 heading (most important) */
  h1: JSXH1Props;
  /** Level 2 heading */
  h2: JSXH2Props;
  /** Level 3 heading */
  h3: JSXH3Props;
  /** Level 4 heading */
  h4: JSXH4Props;
  /** Level 5 heading */
  h5: JSXH5Props;
  /** Level 6 heading (least important) */
  h6: JSXH6Props;
  /** Main content of the document */
  main: JSXMainProps;
  /** Navigation links section */
  nav: JSXNavProps;
  /** Generic standalone section of a document */
  section: JSXSectionProps;
  /** Search functionality container */
  search: JSXSearchProps;
  /** Heading group with subheadings */
  hgroup: JSXHgroupProps;

  // Text content
  /** Extended quotation from another source */
  blockquote: JSXBlockquoteProps;
  /** Description/value in a description list */
  dd: JSXDdProps;
  /** Generic container for flow content */
  div: JSXDivProps;
  /** Description list */
  dl: JSXDlProps;
  /** Term/name in a description list */
  dt: JSXDtProps;
  /** Caption for a figure element */
  figcaption: JSXFigcaptionProps;
  /** Self-contained content with optional caption */
  figure: JSXFigureProps;
  /** Horizontal rule (thematic break) */
  hr: JSXHrProps;
  /** List item */
  li: JSXLiProps;
  /** Ordered list */
  ol: JSXOlProps;
  /** Paragraph */
  p: JSXPProps;
  /** Preformatted text (preserves whitespace) */
  pre: JSXPreProps;
  /** Unordered list */
  ul: JSXUlProps;

  // Inline text
  /** Hyperlink to another page or resource */
  a: JSXAProps;
  /** Abbreviation or acronym */
  abbr: JSXAbbrProps;
  /** Bring attention to (bold) */
  b: JSXBProps;
  /** Bidirectional isolate */
  bdi: JSXBdiProps;
  /** Bidirectional override */
  bdo: JSXBdoProps;
  /** Line break */
  br: JSXBrProps;
  /** Citation or reference to a work */
  cite: JSXCiteProps;
  /** Inline code fragment */
  code: JSXCodeProps;
  /** Machine-readable equivalent of content */
  data: JSXDataProps;
  /** Definition of a term */
  dfn: JSXDfnProps;
  /** Emphasized text */
  em: JSXEmProps;
  /** Idiomatic text (italic) */
  i: JSXIProps;
  /** Keyboard input */
  kbd: JSXKbdProps;
  /** Highlighted/marked text */
  mark: JSXMarkProps;
  /** Inline quotation */
  q: JSXQProps;
  /** Ruby fallback parenthesis */
  rp: JSXRpProps;
  /** Ruby text component */
  rt: JSXRtProps;
  /** Ruby annotation (for East Asian typography) */
  ruby: JSXRubyProps;
  /** Strikethrough text (no longer accurate) */
  s: JSXSProps;
  /** Sample output from a program */
  samp: JSXSampProps;
  /** Side comment (small print) */
  small: JSXSmallProps;
  /** Generic inline container */
  span: JSXSpanProps;
  /** Strong importance (bold) */
  strong: JSXStrongProps;
  /** Subscript text */
  sub: JSXSubProps;
  /** Superscript text */
  sup: JSXSupProps;
  /** Machine-readable date/time */
  time: JSXTimeProps;
  /** Unarticulated annotation (underline) */
  u: JSXUProps;
  /** Variable in a mathematical expression or code */
  var: JSXVarProps;
  /** Word break opportunity */
  wbr: JSXWbrProps;

  // Edits
  /** Deleted text (strikethrough) */
  del: JSXDelProps;
  /** Inserted text (underline) */
  ins: JSXInsProps;

  // Forms (enhanced)
  /** Form for user input submission */
  form: JSXFormProps;
  /** Input control (text, checkbox, radio, etc.) */
  input: JSXInputProps;
  /** Clickable button */
  button: JSXButtonProps;
  /** Dropdown selection control */
  select: JSXSelectProps;
  /** Multi-line text input */
  textarea: JSXTextareaProps;
  /** Option in a select or datalist */
  option: JSXOptionProps;
  /** Group of options in a select */
  optgroup: JSXOptgroupProps;
  /** Label for a form control */
  label: JSXLabelProps;
  /** Group of related form controls */
  fieldset: JSXFieldsetProps;
  /** Caption for a fieldset */
  legend: JSXLegendProps;
  /** Predefined options for input controls */
  datalist: JSXDatalistProps;
  /** Result of a calculation */
  output: JSXOutputProps;
  /** Progress indicator */
  progress: JSXProgressProps;
  /** Scalar measurement within a known range */
  meter: JSXMeterProps;

  // Interactive
  /** Disclosure widget (expandable/collapsible) */
  details: JSXDetailsProps;
  /** Modal or non-modal dialog box */
  dialog: JSXDialogProps;
  /** Menu of commands */
  menu: JSXMenuProps;
  /** Summary/caption for a details element */
  summary: JSXSummaryProps;

  // Scripting
  /** 2D drawing surface for graphics */
  canvas: JSXCanvasProps;
  /** Nested browsing context (embedded page) */
  iframe: JSXIframeProps;
  /** Fallback for browsers without frame support (deprecated) */
  noframes: JSXNoframesProps;
  /** Fallback content when JavaScript is disabled */
  noscript: JSXNoscriptProps;
  /** Executable script or data block */
  script: JSXScriptProps;
  /** HTML template for cloning */
  template: JSXTemplateProps;

  // Tables
  /** Table caption */
  caption: JSXCaptionProps;
  /** Table column properties */
  col: JSXColProps;
  /** Group of table columns */
  colgroup: JSXColgroupProps;
  /** Data table */
  table: JSXTableProps;
  /** Table body section */
  tbody: JSXTbodyProps;
  /** Table data cell */
  td: JSXTdProps;
  /** Table footer section */
  tfoot: JSXTfootProps;
  /** Table header cell */
  th: JSXThProps;
  /** Table header section */
  thead: JSXTheadProps;
  /** Table row */
  tr: JSXTrProps;

  // Media
  /** Clickable area within an image map */
  area: JSXAreaProps;
  /** Audio content with playback controls */
  audio: JSXAudioProps;
  /** Image element */
  img: JSXImgProps;
  /** Image map with clickable areas */
  map: JSXMapProps;
  /** Text track for media elements (subtitles, captions) */
  track: JSXTrackProps;
  /** Video content with playback controls */
  video: JSXVideoProps;
  /** Container for responsive image sources */
  picture: JSXPictureProps;
  /** Media source for picture, audio, or video */
  source: JSXSourceProps;

  // Embedded
  /** External content plugin (deprecated) */
  embed: JSXEmbedProps;
  /** External resource container (deprecated) */
  object: JSXObjectProps;
  /** Parameter for object element (deprecated) */
  param: JSXParamProps;

  // Misc
  /** Placeholder for distributed content in shadow DOM */
  slot: JSXSlotProps;
}

/**
 * Each tag's props are a named interface, not an inline `MergeAttrs<…>`:
 * TypeScript resolves an interface's members lazily, so checking
 * `JSX.IntrinsicElements` (whose custom-element index signature makes the
 * checker read every member's type) does not expand every tag's mapped
 * types in one statement. See agents/jsx/llms.jsx-types.txt.
 */
interface JSXHtmlProps extends MergeAttrs<NativeProps<HTMLHtmlElement>, HTMLAttributes> {}
interface JSXHeadProps extends MergeAttrs<NativeProps<HTMLHeadElement>, HTMLAttributes> {}
interface JSXBodyProps extends MergeAttrs<NativeProps<HTMLBodyElement>, HTMLAttributes> {}
interface JSXBaseProps extends MergeAttrs<NativeProps<HTMLBaseElement>, HTMLAttributes> {}
interface JSXLinkProps extends MergeAttrs<LinkProps, LinkHTMLAttributes> {}
interface JSXMetaProps extends MergeAttrs<NativeProps<HTMLMetaElement>, HTMLAttributes> {}
interface JSXStyleProps extends MergeAttrs<StyleProps, StyleHTMLAttributes> {}
interface JSXTitleProps extends MergeAttrs<TitleProps, HTMLAttributes> {}
interface JSXAddressProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXArticleProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXAsideProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXFooterProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXHeaderProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXH1Props extends MergeAttrs<NativeProps<HTMLHeadingElement>, HTMLAttributes> {}
interface JSXH2Props extends MergeAttrs<NativeProps<HTMLHeadingElement>, HTMLAttributes> {}
interface JSXH3Props extends MergeAttrs<NativeProps<HTMLHeadingElement>, HTMLAttributes> {}
interface JSXH4Props extends MergeAttrs<NativeProps<HTMLHeadingElement>, HTMLAttributes> {}
interface JSXH5Props extends MergeAttrs<NativeProps<HTMLHeadingElement>, HTMLAttributes> {}
interface JSXH6Props extends MergeAttrs<NativeProps<HTMLHeadingElement>, HTMLAttributes> {}
interface JSXMainProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXNavProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSectionProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSearchProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXHgroupProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXBlockquoteProps extends MergeAttrs<NativeProps<HTMLQuoteElement>, HTMLAttributes> {}
interface JSXDdProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXDivProps extends MergeAttrs<NativeProps<HTMLDivElement>, HTMLAttributes> {}
interface JSXDlProps extends MergeAttrs<NativeProps<HTMLDListElement>, HTMLAttributes> {}
interface JSXDtProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXFigcaptionProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXFigureProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXHrProps extends MergeAttrs<NativeProps<HTMLHRElement>, HTMLAttributes> {}
interface JSXLiProps extends MergeAttrs<NativeProps<HTMLLIElement>, HTMLAttributes> {}
interface JSXOlProps extends MergeAttrs<NativeProps<HTMLOListElement>, OlHTMLAttributes> {}
interface JSXPProps extends MergeAttrs<NativeProps<HTMLParagraphElement>, HTMLAttributes> {}
interface JSXPreProps extends MergeAttrs<NativeProps<HTMLPreElement>, HTMLAttributes> {}
interface JSXUlProps extends MergeAttrs<NativeProps<HTMLUListElement>, HTMLAttributes> {}
interface JSXAProps extends MergeAttrs<NativeProps<HTMLAnchorElement>, AnchorHTMLAttributes> {}
interface JSXAbbrProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXBProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXBdiProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXBdoProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXBrProps extends MergeAttrs<NativeProps<HTMLBRElement>, HTMLAttributes> {}
interface JSXCiteProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXCodeProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXDataProps extends MergeAttrs<NativeProps<HTMLDataElement>, HTMLAttributes> {}
interface JSXDfnProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXEmProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXIProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXKbdProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXMarkProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXQProps extends MergeAttrs<NativeProps<HTMLQuoteElement>, HTMLAttributes> {}
interface JSXRpProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXRtProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXRubyProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSampProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSmallProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSpanProps extends MergeAttrs<NativeProps<HTMLSpanElement>, HTMLAttributes> {}
interface JSXStrongProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSubProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSupProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXTimeProps extends MergeAttrs<NativeProps<HTMLTimeElement>, HTMLAttributes> {}
interface JSXUProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXVarProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXWbrProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXDelProps extends MergeAttrs<NativeProps<HTMLModElement>, HTMLAttributes> {}
interface JSXInsProps extends MergeAttrs<NativeProps<HTMLModElement>, HTMLAttributes> {}
interface JSXFormProps extends MergeAttrs<FormProps, HTMLAttributes> {}
interface JSXInputProps extends MergeAttrs<InputProps, InputHTMLAttributes> {}
interface JSXButtonProps extends MergeAttrs<ButtonProps, HTMLAttributes> {}
interface JSXSelectProps extends MergeAttrs<SelectProps, HTMLAttributes> {}
interface JSXTextareaProps extends MergeAttrs<TextareaProps, HTMLAttributes> {}
interface JSXOptionProps extends MergeAttrs<OptionProps, HTMLAttributes> {}
interface JSXOptgroupProps extends MergeAttrs<NativeProps<HTMLOptGroupElement>, HTMLAttributes> {}
interface JSXLabelProps extends MergeAttrs<NativeProps<HTMLLabelElement>, HTMLAttributes & ForAttribute> {}
interface JSXFieldsetProps extends MergeAttrs<NativeProps<HTMLFieldSetElement>, HTMLAttributes> {}
interface JSXLegendProps extends MergeAttrs<NativeProps<HTMLLegendElement>, HTMLAttributes> {}
interface JSXDatalistProps extends MergeAttrs<NativeProps<HTMLDataListElement>, HTMLAttributes> {}
interface JSXOutputProps extends MergeAttrs<NativeProps<HTMLOutputElement>, HTMLAttributes & ForAttribute> {}
interface JSXProgressProps extends MergeAttrs<ProgressProps, HTMLAttributes> {}
interface JSXMeterProps extends MergeAttrs<NativeProps<HTMLMeterElement>, HTMLAttributes> {}
interface JSXDetailsProps extends MergeAttrs<NativeProps<HTMLDetailsElement>, HTMLAttributes> {}
interface JSXDialogProps extends MergeAttrs<NativeProps<HTMLDialogElement>, DialogHTMLAttributes> {}
interface JSXMenuProps extends MergeAttrs<NativeProps<HTMLMenuElement>, HTMLAttributes> {}
interface JSXSummaryProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXCanvasProps extends MergeAttrs<NativeProps<HTMLCanvasElement>, HTMLAttributes> {}
interface JSXIframeProps extends MergeAttrs<NativeProps<HTMLIFrameElement>, IframeHTMLAttributes> {}
interface JSXNoframesProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXNoscriptProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXScriptProps extends MergeAttrs<NativeProps<HTMLScriptElement>, ScriptHTMLAttributes> {}
interface JSXTemplateProps extends MergeAttrs<NativeProps<HTMLTemplateElement>, HTMLAttributes> {}
interface JSXCaptionProps extends MergeAttrs<NativeProps<HTMLTableCaptionElement>, HTMLAttributes> {}
interface JSXColProps extends MergeAttrs<NativeProps<HTMLTableColElement>, HTMLAttributes> {}
interface JSXColgroupProps extends MergeAttrs<NativeProps<HTMLTableColElement>, HTMLAttributes> {}
interface JSXTableProps extends MergeAttrs<NativeProps<HTMLTableElement>, TableHTMLAttributes> {}
interface JSXTbodyProps extends MergeAttrs<NativeProps<HTMLTableSectionElement>, HTMLAttributes> {}
interface JSXTdProps extends MergeAttrs<NativeProps<HTMLTableCellElement>, TdHTMLAttributes> {}
interface JSXTfootProps extends MergeAttrs<NativeProps<HTMLTableSectionElement>, HTMLAttributes> {}
interface JSXThProps extends MergeAttrs<NativeProps<HTMLTableCellElement>, ThHTMLAttributes> {}
interface JSXTheadProps extends MergeAttrs<NativeProps<HTMLTableSectionElement>, HTMLAttributes> {}
interface JSXTrProps extends MergeAttrs<NativeProps<HTMLTableRowElement>, HTMLAttributes> {}
interface JSXAreaProps extends MergeAttrs<NativeProps<HTMLAreaElement>, AreaHTMLAttributes> {}
interface JSXAudioProps extends MergeAttrs<NativeProps<HTMLAudioElement>, AudioHTMLAttributes> {}
interface JSXImgProps extends MergeAttrs<NativeProps<HTMLImageElement>, ImgHTMLAttributes> {}
interface JSXMapProps extends MergeAttrs<NativeProps<HTMLMapElement>, HTMLAttributes> {}
interface JSXTrackProps extends MergeAttrs<NativeProps<HTMLTrackElement>, HTMLAttributes> {}
interface JSXVideoProps extends MergeAttrs<NativeProps<HTMLVideoElement>, MediaHTMLAttributes> {}
interface JSXPictureProps extends MergeAttrs<NativeProps<HTMLElement>, HTMLAttributes> {}
interface JSXSourceProps extends MergeAttrs<NativeProps<HTMLSourceElement>, HTMLAttributes> {}
interface JSXEmbedProps extends MergeAttrs<NativeProps<HTMLEmbedElement>, HTMLAttributes> {}
interface JSXObjectProps extends MergeAttrs<NativeProps<HTMLObjectElement>, HTMLAttributes> {}
interface JSXParamProps extends MergeAttrs<NativeProps<HTMLParamElement>, HTMLAttributes> {}
interface JSXSlotProps extends MergeAttrs<NativeProps<HTMLSlotElement>, HTMLAttributes> {}


// ─── SVG Intrinsic Elements ─────────────────────────────────

/**
 * SVG intrinsic elements for JSX.
 * Maps SVG element names to their native DOM types with JSX-specific props.
 */
export interface SinwanSVGElements {
  /** Root SVG container element */
  svg: JSXSvgProps;
  /** Animate element values over time */
  animate: JSXAnimateProps;
  /** Animate element along a motion path */
  animateMotion: JSXAnimateMotionProps;
  /** Animate transformation attributes */
  animateTransform: JSXAnimateTransformProps;
  /** Circle shape */
  circle: JSXCircleProps;
  /** Clipping path for masking content */
  clipPath: JSXClipPathProps;
  /** Container for reusable elements */
  defs: JSXDefsProps;
  /** Accessible description for SVG content */
  desc: JSXDescProps;
  /** Ellipse shape */
  ellipse: JSXEllipseProps;
  /** Filter primitive for blending images */
  feBlend: JSXFeBlendProps;
  /** Filter primitive for color matrix transformations */
  feColorMatrix: JSXFeColorMatrixProps;
  /** Filter primitive for component-wise remapping */
  feComponentTransfer: JSXFeComponentTransferProps;
  /** Filter primitive for combining images */
  feComposite: JSXFeCompositeProps;
  /** Filter primitive for matrix convolution */
  feConvolveMatrix: JSXFeConvolveMatrixProps;
  /** Filter primitive for diffuse lighting effect */
  feDiffuseLighting: JSXFeDiffuseLightingProps;
  /** Filter primitive for displacement mapping */
  feDisplacementMap: JSXFeDisplacementMapProps;
  /** Filter light source from distant direction */
  feDistantLight: JSXFeDistantLightProps;
  /** Filter primitive for drop shadow effect */
  feDropShadow: JSXFeDropShadowProps;
  /** Filter primitive for flood fill */
  feFlood: JSXFeFloodProps;
  /** Transfer function for alpha channel */
  feFuncA: JSXFeFuncAProps;
  /** Transfer function for blue channel */
  feFuncB: JSXFeFuncBProps;
  /** Transfer function for green channel */
  feFuncG: JSXFeFuncGProps;
  /** Transfer function for red channel */
  feFuncR: JSXFeFuncRProps;
  /** Filter primitive for Gaussian blur */
  feGaussianBlur: JSXFeGaussianBlurProps;
  /** Filter primitive for fetching external image */
  feImage: JSXFeImageProps;
  /** Filter primitive for compositing layers */
  feMerge: JSXFeMergeProps;
  /** Layer within feMerge composition */
  feMergeNode: JSXFeMergeNodeProps;
  /** Filter primitive for morphological operations */
  feMorphology: JSXFeMorphologyProps;
  /** Filter primitive for offset positioning */
  feOffset: JSXFeOffsetProps;
  /** Filter light source from a point */
  fePointLight: JSXFePointLightProps;
  /** Filter primitive for specular lighting effect */
  feSpecularLighting: JSXFeSpecularLightingProps;
  /** Filter light source as a spotlight */
  feSpotLight: JSXFeSpotLightProps;
  /** Filter primitive for tiling patterns */
  feTile: JSXFeTileProps;
  /** Filter primitive for turbulence/noise generation */
  feTurbulence: JSXFeTurbulenceProps;
  /** Container for filter primitives */
  filter: JSXFilterProps;
  /** Container for non-SVG content (HTML) */
  foreignObject: JSXForeignObjectProps;
  /** Group container for other SVG elements */
  g: JSXGProps;
  /** Embedded raster image */
  image: JSXImageProps;
  /** Line shape between two points */
  line: JSXLineProps;
  /** Linear gradient fill definition */
  linearGradient: JSXLinearGradientProps;
  /** Marker symbol for line endpoints or vertices */
  marker: JSXMarkerProps;
  /** Alpha mask for compositing */
  mask: JSXMaskProps;
  /** Metadata container for SVG content */
  metadata: JSXMetadataProps;
  /** Motion path reference for animateMotion */
  mpath: JSXMpathProps;
  /** Arbitrary path shape */
  path: JSXPathProps;
  /** Repeating pattern fill definition */
  pattern: JSXPatternProps;
  /** Closed polygon shape */
  polygon: JSXPolygonProps;
  /** Open polyline shape */
  polyline: JSXPolylineProps;
  /** Radial gradient fill definition */
  radialGradient: JSXRadialGradientProps;
  /** Rectangle shape */
  rect: JSXRectProps;
  /** Script element within SVG namespace */
  svgScript: JSXSvgScriptProps;
  /** Set attribute value at specific time */
  set: JSXSetProps;
  /** Gradient color stop */
  stop: JSXStopProps;
  /** Style element within SVG namespace */
  svgStyle: JSXSvgStyleProps;
  /** Conditional processing container */
  switch: JSXSwitchProps;
  /** Reusable graphic symbol definition */
  symbol: JSXSymbolProps;
  /** Text content element */
  text: JSXTextProps;
  /** Text along a path */
  textPath: JSXTextPathProps;
  /** Text span for styling substrings */
  tspan: JSXTspanProps;
  /** Accessible title for SVG content */
  svgTitle: JSXSvgTitleProps;
  /** Reference to a reusable element */
  use: JSXUseProps;
  /** Named view of the SVG document */
  view: JSXViewProps;
}

interface JSXSvgProps extends MergeAttrs<NativeProps<SVGSVGElement>, SVGAttributes> {}
interface JSXAnimateProps extends MergeAttrs<NativeProps<SVGAnimateElement>, SVGAttributes> {}
interface JSXAnimateMotionProps extends MergeAttrs< NativeProps<SVGAnimateMotionElement>, SVGAttributes > {}
interface JSXAnimateTransformProps extends MergeAttrs< NativeProps<SVGAnimateTransformElement>, SVGAttributes > {}
interface JSXCircleProps extends MergeAttrs<NativeProps<SVGCircleElement>, SVGAttributes> {}
interface JSXClipPathProps extends MergeAttrs<NativeProps<SVGClipPathElement>, SVGAttributes> {}
interface JSXDefsProps extends MergeAttrs<NativeProps<SVGDefsElement>, SVGAttributes> {}
interface JSXDescProps extends MergeAttrs<NativeProps<SVGDescElement>, SVGAttributes> {}
interface JSXEllipseProps extends MergeAttrs<NativeProps<SVGEllipseElement>, SVGAttributes> {}
interface JSXFeBlendProps extends MergeAttrs<NativeProps<SVGFEBlendElement>, SVGAttributes> {}
interface JSXFeColorMatrixProps extends MergeAttrs< NativeProps<SVGFEColorMatrixElement>, SVGAttributes > {}
interface JSXFeComponentTransferProps extends MergeAttrs< NativeProps<SVGFEComponentTransferElement>, SVGAttributes > {}
interface JSXFeCompositeProps extends MergeAttrs<NativeProps<SVGFECompositeElement>, SVGAttributes> {}
interface JSXFeConvolveMatrixProps extends MergeAttrs< NativeProps<SVGFEConvolveMatrixElement>, SVGAttributes > {}
interface JSXFeDiffuseLightingProps extends MergeAttrs< NativeProps<SVGFEDiffuseLightingElement>, SVGAttributes > {}
interface JSXFeDisplacementMapProps extends MergeAttrs< NativeProps<SVGFEDisplacementMapElement>, SVGAttributes > {}
interface JSXFeDistantLightProps extends MergeAttrs< NativeProps<SVGFEDistantLightElement>, SVGAttributes > {}
interface JSXFeDropShadowProps extends MergeAttrs<NativeProps<SVGFEDropShadowElement>, SVGAttributes> {}
interface JSXFeFloodProps extends MergeAttrs<NativeProps<SVGFEFloodElement>, SVGAttributes> {}
interface JSXFeFuncAProps extends MergeAttrs<NativeProps<SVGFEFuncAElement>, SVGAttributes> {}
interface JSXFeFuncBProps extends MergeAttrs<NativeProps<SVGFEFuncBElement>, SVGAttributes> {}
interface JSXFeFuncGProps extends MergeAttrs<NativeProps<SVGFEFuncGElement>, SVGAttributes> {}
interface JSXFeFuncRProps extends MergeAttrs<NativeProps<SVGFEFuncRElement>, SVGAttributes> {}
interface JSXFeGaussianBlurProps extends MergeAttrs< NativeProps<SVGFEGaussianBlurElement>, SVGAttributes > {}
interface JSXFeImageProps extends MergeAttrs<NativeProps<SVGFEImageElement>, SVGAttributes> {}
interface JSXFeMergeProps extends MergeAttrs<NativeProps<SVGFEMergeElement>, SVGAttributes> {}
interface JSXFeMergeNodeProps extends MergeAttrs<NativeProps<SVGFEMergeNodeElement>, SVGAttributes> {}
interface JSXFeMorphologyProps extends MergeAttrs<NativeProps<SVGFEMorphologyElement>, SVGAttributes> {}
interface JSXFeOffsetProps extends MergeAttrs<NativeProps<SVGFEOffsetElement>, SVGAttributes> {}
interface JSXFePointLightProps extends MergeAttrs<NativeProps<SVGFEPointLightElement>, SVGAttributes> {}
interface JSXFeSpecularLightingProps extends MergeAttrs< NativeProps<SVGFESpecularLightingElement>, SVGAttributes > {}
interface JSXFeSpotLightProps extends MergeAttrs<NativeProps<SVGFESpotLightElement>, SVGAttributes> {}
interface JSXFeTileProps extends MergeAttrs<NativeProps<SVGFETileElement>, SVGAttributes> {}
interface JSXFeTurbulenceProps extends MergeAttrs<NativeProps<SVGFETurbulenceElement>, SVGAttributes> {}
interface JSXFilterProps extends MergeAttrs<NativeProps<SVGFilterElement>, SVGAttributes> {}
interface JSXForeignObjectProps extends MergeAttrs< NativeProps<SVGForeignObjectElement>, SVGAttributes > {}
interface JSXGProps extends MergeAttrs<NativeProps<SVGGElement>, SVGAttributes> {}
interface JSXImageProps extends MergeAttrs<NativeProps<SVGImageElement>, SVGAttributes> {}
interface JSXLineProps extends MergeAttrs<NativeProps<SVGLineElement>, SVGAttributes> {}
interface JSXLinearGradientProps extends MergeAttrs< NativeProps<SVGLinearGradientElement>, SVGAttributes > {}
interface JSXMarkerProps extends MergeAttrs<NativeProps<SVGMarkerElement>, SVGAttributes> {}
interface JSXMaskProps extends MergeAttrs<NativeProps<SVGMaskElement>, SVGAttributes> {}
interface JSXMetadataProps extends MergeAttrs<NativeProps<SVGMetadataElement>, SVGAttributes> {}
interface JSXMpathProps extends MergeAttrs<NativeProps<SVGMPathElement>, SVGAttributes> {}
interface JSXPathProps extends MergeAttrs<NativeProps<SVGPathElement>, SVGAttributes> {}
interface JSXPatternProps extends MergeAttrs<NativeProps<SVGPatternElement>, SVGAttributes> {}
interface JSXPolygonProps extends MergeAttrs<NativeProps<SVGPolygonElement>, SVGAttributes> {}
interface JSXPolylineProps extends MergeAttrs<NativeProps<SVGPolylineElement>, SVGAttributes> {}
interface JSXRadialGradientProps extends MergeAttrs< NativeProps<SVGRadialGradientElement>, SVGAttributes > {}
interface JSXRectProps extends MergeAttrs<NativeProps<SVGRectElement>, SVGAttributes> {}
interface JSXSvgScriptProps extends MergeAttrs<NativeProps<SVGScriptElement>, SVGAttributes> {}
interface JSXSetProps extends MergeAttrs<NativeProps<SVGSetElement>, SVGAttributes> {}
interface JSXStopProps extends MergeAttrs<NativeProps<SVGStopElement>, SVGAttributes> {}
interface JSXSvgStyleProps extends MergeAttrs<NativeProps<SVGStyleElement>, SVGAttributes> {}
interface JSXSwitchProps extends MergeAttrs<NativeProps<SVGSwitchElement>, SVGAttributes> {}
interface JSXSymbolProps extends MergeAttrs<NativeProps<SVGSymbolElement>, SVGAttributes> {}
interface JSXTextProps extends MergeAttrs<NativeProps<SVGTextElement>, SVGAttributes> {}
interface JSXTextPathProps extends MergeAttrs<NativeProps<SVGTextPathElement>, SVGAttributes> {}
interface JSXTspanProps extends MergeAttrs<NativeProps<SVGTSpanElement>, SVGAttributes> {}
interface JSXSvgTitleProps extends MergeAttrs<NativeProps<SVGTitleElement>, SVGAttributes> {}
interface JSXUseProps extends MergeAttrs<NativeProps<SVGUseElement>, SVGAttributes> {}
interface JSXViewProps extends MergeAttrs<NativeProps<SVGViewElement>, SVGAttributes> {}


// ─── JSX Namespace ──────────────────────────────────────────

declare global {
  namespace JSX {
    type Element = SinwanNode;
    interface IntrinsicAttributes {
      key?: string | number;
      ref?: unknown;
    }
    interface ElementChildrenAttribute {
      children: {};
    }
    interface IntrinsicElements
      extends SinwanIntrinsicElements, SinwanSVGElements {}
  }
}
