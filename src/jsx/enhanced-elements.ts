/**
 * Enhanced intrinsic element prop transformers.
 *
 * Every lowercase HTML tag listed here is intercepted by the JSX factory
 * (`buildElement`) so enhanced props are handled automatically without imports.
 *
 *   <form action={fn}>       → function action with useFormStatus
 *   <input value={signal}>   → controlled input
 *   <button formAction={fn}> → submitter action override
 *   <link href={css} precedence="default"> → head dedup + ordering
 *
 * Each enhancer receives the full props object (including `children`) and
 * returns either:
 *   • `Record<string, unknown>` — modified props for the same tag
 *   • `SinwanElement` — a complete replacement element (e.g. empty fragment)
 *
 * SSR-safe: all DOM-touching logic lives inside ref callbacks that are gated
 * with `isServer()`.
 */

import type { SinwanElement } from "../types.ts";
import { normalizeChildren, registerEnhancedElements } from "./jsx-runtime.ts";
import { effect } from "../reactivity/index.ts";
import { isComputed, isReactive, isSignal, resolve } from "../reactivity/index.ts";
import { devWarn } from "../dev/warn.ts";
import { isBindingDescriptor } from "../renderer/template-identity.ts";
import { STATE_GETTER_MARKER } from "../react/_types/hooks.ts";
import { isServer } from "../react/_internal/is-server.ts";
import { _setFormStatus } from "../react/use-form-status.ts";
import { runAction } from "../react/_internal/scheduler.ts";
import { getSSRContext } from "../event/ssr-context.ts";
import { getCurrentInstance, latePartOf } from "../component/instance.ts";
import { HEAD_ELEMENT_PROP, SELECT_VALUE_PROP } from "../common/element-markers.ts";

// ─── Shared helpers ────────────────────────────────────────

/** Call the element's own `ref` (a callback or a `{ current }` object). */
function callRef(userRef: unknown, el: Element | null): void {
  if (typeof userRef === "function") userRef(el);
  else if (userRef && typeof userRef === "object" && "current" in userRef) {
    Reflect.set(userRef, "current", el);
  }
}

function composeRef(
  userRef: unknown,
  refs: Array<(el: Element | null) => void>,
): (el: Element | null) => void {
  return (el) => {
    callRef(userRef, el);
    for (const fn of refs) fn(el);
  };
}


/**
 * The "already inserted" set for stylesheets/scripts: one per page in the
 * browser, one per request on the server (`null` outside a server render:
 * no de-duplication), so every server response gets its stylesheets.
 */
function insertedSet(pageSet: Set<string>, key: string): Set<string> | null {
  if (!isServer()) return pageSet;
  const context = getSSRContext();
  if (!context) return null;
  const existing = context.state.get(key);
  if (existing instanceof Set) return existing;
  const created = new Set<string>();
  context.state.set(key, created);
  return created;
}

type FormAction = (formData: FormData) => void | Promise<void>;

function isFormAction(value: unknown): value is FormAction {
  return typeof value === "function";
}

function isStateGetter(value: unknown): value is () => unknown {
  return typeof value === "function" && STATE_GETTER_MARKER in value;
}

/**
 * True for a value that is read and followed: a compiled read (`_$bindAttr`),
 * a signal, a computed or a hook getter. A plain function is not: it is the
 * function to run on submit, and nothing tells it apart from a getter.
 */
function isLiveValue(value: unknown): boolean {
  return (
    isBindingDescriptor(value) || isSignal(value) || isComputed(value) || isStateGetter(value)
  );
}

/** The current value behind a live value. A plain function is returned, never called. */
function readLiveValue(value: unknown): unknown {
  if (isBindingDescriptor(value)) return readLiveValue(value.getter());
  if (isSignal(value) || isComputed(value)) return readLiveValue(value.value);
  if (isStateGetter(value)) return readLiveValue(value());
  return value;
}

/** The URL a live action holds now; `undefined` while it holds a function. */
function readActionUrl(action: unknown): unknown {
  const current = readLiveValue(action);
  return isFormAction(current) ? undefined : current;
}

// ─── formAction registry (used by <input> and <button>) ───

/** Submitters to their `formAction`: a function, or a live value that may hold one. */
const FORM_ACTION_REGISTRY = new WeakMap<Element, unknown>();
const FORM_ACTION_MARKER = "data-sinwan-formaction";

/** @internal — used by `<Form>` to look up a submitter's function formAction. */
export function _resolveFormAction(
  submitter: Element | null,
): FormAction | undefined {
  if (!submitter || !(FORM_ACTION_MARKER in submitter)) return undefined;
  const action = readLiveValue(FORM_ACTION_REGISTRY.get(submitter));
  return isFormAction(action) ? action : undefined;
}

function registerFormAction(element: Element, action: unknown): void {
  FORM_ACTION_REGISTRY.set(element, action);
  Reflect.set(element, FORM_ACTION_MARKER, true);
}

/** Props of a submitter (`<input>`, `<button>`) with its `formAction` applied; its own `ref` still runs. */
function withFormAction(
  props: Record<string, unknown>,
  formAction: unknown,
): Record<string, unknown> {
  const live = isLiveValue(formAction);
  if (!live && !isFormAction(formAction)) return { ...props, formAction };

  const ref = composeRef(props.ref, [(el) => {
    if (el) registerFormAction(el, formAction);
  }]);
  if (!live) return { ...props, [FORM_ACTION_MARKER]: "", ref };
  return {
    ...props,
    formAction: () => readActionUrl(formAction),
    [FORM_ACTION_MARKER]: () => (isFormAction(readLiveValue(formAction)) ? "" : undefined),
    ref,
  };
}

// ─── Textarea ──────────────────────────────────────────────

export interface TextareaProps extends Record<string, unknown> {
  value?: string | (() => string);
  defaultValue?: string;
  children?: any;
}

function enhanceTextarea(
  props: Record<string, unknown>,
): Record<string, unknown> {
  const { value, defaultValue, children, ...rest } = props;

  if (value != null && defaultValue != null) {
    throw new Error(
      "[sinwan] Textarea elements must be either controlled or uncontrolled. " +
        "Specify either the `value` prop or the `defaultValue` prop, but not both.",
    );
  }
  const hasChildren =
    children != null && (!Array.isArray(children) || children.length > 0);
  if (hasChildren) {
    throw new Error(
      "[sinwan] <textarea> does not accept children. " +
        "Use the `defaultValue` prop to set the initial value.",
    );
  }

  const textareaProps: Record<string, unknown> = { ...rest };
  const refs: Array<(el: Element | null) => void> = [];

  if (value != null) {
    let effectCleanup: (() => void) | undefined;
    refs.push((el) => {
      if (!el) {
        effectCleanup?.();
        return;
      }
      const textareaEl = el as HTMLTextAreaElement;
      const setValue = () => {
        textareaEl.value = String(resolve(value) ?? "");
      };
      setValue();
      if (isReactive(value)) {
        effectCleanup = effect(setValue);
      }
    });
    if (isServer()) {
      textareaProps.children = String(resolve(value) ?? "");
    }
  } else if (defaultValue != null) {
    // The initial value, as text (a dynamic defaultValue is read once).
    textareaProps.children = String(resolve(defaultValue) ?? "");
  }

  if (refs.length > 0) {
    const userRef: unknown = textareaProps.ref;
    textareaProps.ref = composeRef(userRef, refs);
  }

  return textareaProps;
}

// ─── Link ──────────────────────────────────────────────────

const INSERTED_STYLESHEET_HREFS = new Set<string>();
const PRECEDENCE_ORDER: string[] = [];

/** @internal — resets the link de-duplication and precedence registry (tests only). */
export function _resetLinkRegistry(): void {
  INSERTED_STYLESHEET_HREFS.clear();
  PRECEDENCE_ORDER.length = 0;
}

function enhanceLink(
  props: Record<string, unknown>,
): Record<string, unknown> | SinwanElement {
  const {
    rel,
    href,
    precedence,
    disabled,
    onError,
    onLoad,
    itemProp,
    ...rest
  } = props;

  const resolvedRel = rel !== undefined ? resolve(rel) : undefined;
  const resolvedHref = href !== undefined ? resolve(href) : undefined;
  const resolvedPrecedence =
    precedence !== undefined ? resolve(precedence) : undefined;

  const hasManualManagement =
    onError !== undefined || onLoad !== undefined || disabled !== undefined;
  const isStylesheet = resolvedRel === "stylesheet";

  const noSpecialBehavior =
    itemProp !== undefined ||
    hasManualManagement ||
    (isStylesheet && resolvedPrecedence === undefined) ||
    (isStylesheet && (resolvedHref == null || resolvedHref === ""));

  if (noSpecialBehavior) {
    return {
      rel,
      href,
      precedence,
      disabled,
      onError,
      onLoad,
      itemProp,
      ...rest,
    };
  }

  const linkProps: Record<string, unknown> = { ...rest, rel, href };
  if (precedence !== undefined) linkProps.precedence = precedence;

  const userRef: unknown = linkProps.ref;

  if (isStylesheet) {
    const hrefKey = String(resolvedHref);
    const inserted = insertedSet(INSERTED_STYLESHEET_HREFS, "sinwan:stylesheets");
    if (inserted?.has(hrefKey)) {
      return { tag: "", props: {}, children: [] };
    }
    inserted?.add(hrefKey);
    linkProps[HEAD_ELEMENT_PROP] = true;

    const precStr = resolvedPrecedence as string | undefined;
    if (precStr !== undefined && !PRECEDENCE_ORDER.includes(precStr)) {
      PRECEDENCE_ORDER.push(precStr);
    }
    const precedenceIndex =
      precStr !== undefined ? PRECEDENCE_ORDER.indexOf(precStr) : -1;

    linkProps.ref = ((userRefValue: unknown) => {
      return (el: Element | null) => {
        callRef(userRefValue, el);
        if (isServer() || !el) return;
        (el as HTMLElement).setAttribute("data-sinwan-precedence", precStr!);
        const existingLinks = Array.from(
          document.head.querySelectorAll('link[rel="stylesheet"]'),
        );
        let insertBefore: Element | null = null;
        for (const existing of existingLinks) {
          if (existing === el) continue;
          const existingPrec = existing.getAttribute("data-sinwan-precedence");
          if (existingPrec !== null) {
            const existingIndex = PRECEDENCE_ORDER.indexOf(existingPrec);
            if (existingIndex === -1) continue;
            if (existingIndex > precedenceIndex) {
              insertBefore = existing;
              break;
            }
          }
        }
        if (insertBefore) {
          document.head.insertBefore(el, insertBefore);
        } else {
          document.head.appendChild(el);
        }
      };
    })(userRef);

    return linkProps;
  }

  linkProps[HEAD_ELEMENT_PROP] = true;
  linkProps.ref = (() => {
    let currentEl: Element | null = null;
    return (el: Element | null) => {
      callRef(userRef, el);
      if (isServer()) return;
      if (el) {
        currentEl = el;
        moveToHead(el);
      } else {
        if (currentEl && currentEl.parentNode) {
          currentEl.parentNode.removeChild(currentEl);
        }
        currentEl = null;
      }
    };
  })();

  return linkProps;
}

/** Put a head element into the head. One the server wrote there stays where it is. */
function moveToHead(el: Element, front = false): void {
  if (el.parentNode === document.head) return;
  if (front) document.head.prepend(el);
  else document.head.append(el);
}

// ─── Meta ──────────────────────────────────────────────────

function enhanceMeta(props: Record<string, unknown>): Record<string, unknown> {
  const { itemProp, ...rest } = props;

  if (itemProp !== undefined) {
    return { itemProp, ...rest };
  }

  const metaProps: Record<string, unknown> = { ...rest, [HEAD_ELEMENT_PROP]: true };
  const userRef: unknown = metaProps.ref;

  metaProps.ref = (() => {
    let currentEl: Element | null = null;
    return (el: Element | null) => {
      callRef(userRef, el);
      if (isServer()) return;
      if (el) {
        currentEl = el;
        moveToHead(el);
      } else {
        if (currentEl && currentEl.parentNode) {
          currentEl.parentNode.removeChild(currentEl);
        }
        currentEl = null;
      }
    };
  })();

  return metaProps;
}

// ─── Script ────────────────────────────────────────────────

const INSERTED_SRCS = new Set<string>();

/** @internal — resets the script de-duplication registry (tests only). */
export function _resetScriptRegistry(): void {
  INSERTED_SRCS.clear();
}

function enhanceScript(
  props: Record<string, unknown>,
): Record<string, unknown> | SinwanElement {
  const { src, async, children, onError, onLoad, ...rest } = props;

  const hasChildren =
    children != null && (!Array.isArray(children) || children.length > 0);
  if (hasChildren) {
    return { ...rest, src, async, children, onError, onLoad };
  }

  const resolvedSrc = src !== undefined ? resolve(src) : undefined;
  const resolvedAsync = async !== undefined ? resolve(async) : undefined;

  const qualifiesForSpecial =
    resolvedSrc != null &&
    resolvedSrc !== "" &&
    resolvedAsync === true &&
    onError === undefined &&
    onLoad === undefined;

  if (!qualifiesForSpecial) {
    return { ...rest, src, async, onError, onLoad };
  }

  const srcKey = String(resolvedSrc);
  const inserted = insertedSet(INSERTED_SRCS, "sinwan:scripts");
  if (inserted?.has(srcKey)) {
    return { tag: "", props: {}, children: [] };
  }
  inserted?.add(srcKey);

  const scriptProps: Record<string, unknown> = {
    ...rest,
    src: resolvedSrc,
    async: true,
    [HEAD_ELEMENT_PROP]: true,
  };
  const userRef: unknown = scriptProps.ref;

  scriptProps.ref = (() => {
    return (el: Element | null) => {
      callRef(userRef, el);
      if (isServer()) return;
      if (el) moveToHead(el);
    };
  })();

  return scriptProps;
}

// ─── Style ─────────────────────────────────────────────────

const INSERTED_STYLE_HREFS = new Set<string>();

/** @internal — resets the style de-duplication registry (tests only). */
export function _resetStyleRegistry(): void {
  INSERTED_STYLE_HREFS.clear();
}

function enhanceStyle(
  props: Record<string, unknown>,
): Record<string, unknown> | SinwanElement {
  const { children, precedence, href, media, nonce, title, ...rest } = props;

  const resolvedHref = href !== undefined ? resolve(href) : undefined;
  const resolvedPrecedence =
    precedence !== undefined ? resolve(precedence) : undefined;

  const qualifiesForSpecial =
    resolvedHref != null &&
    resolvedHref !== "" &&
    resolvedPrecedence !== undefined &&
    resolvedPrecedence !== "";

  if (!qualifiesForSpecial) {
    return { ...rest, children, precedence, href, media, nonce, title };
  }

  const hrefKey = String(resolvedHref);
  const inserted = insertedSet(INSERTED_STYLE_HREFS, "sinwan:styles");
  if (inserted?.has(hrefKey)) {
    return { tag: "", props: {}, children: [] };
  }
  inserted?.add(hrefKey);

  const precStr = resolvedPrecedence as string | undefined;
  if (precStr !== undefined && !PRECEDENCE_ORDER.includes(precStr)) {
    PRECEDENCE_ORDER.push(precStr);
  }
  const precedenceIndex =
    precStr !== undefined ? PRECEDENCE_ORDER.indexOf(precStr) : -1;

  const styleProps: Record<string, unknown> = {
    children,
    "data-sinwan-href": resolvedHref,
    [HEAD_ELEMENT_PROP]: true,
  };
  if (media !== undefined) styleProps.media = media;
  if (nonce !== undefined) styleProps.nonce = nonce;
  if (title !== undefined) styleProps.title = title;

  const userRef: unknown = Reflect.get(rest, "ref");

  styleProps.ref = ((userRefValue: unknown) => {
    return (el: Element | null) => {
      callRef(userRefValue, el);
      if (isServer() || !el) return;
      (el as HTMLElement).setAttribute("data-sinwan-precedence", precStr!);
      const existingStyles = Array.from(
        document.head.querySelectorAll("style[data-sinwan-precedence]"),
      );
      let insertBefore: Element | null = null;
      for (const existing of existingStyles) {
        if (existing === el) continue;
        const existingPrec = existing.getAttribute("data-sinwan-precedence");
        if (existingPrec !== null) {
          const existingIndex = PRECEDENCE_ORDER.indexOf(existingPrec);
          if (existingIndex === -1) continue;
          if (existingIndex > precedenceIndex) {
            insertBefore = existing;
            break;
          }
        }
      }
      if (insertBefore) {
        document.head.insertBefore(el, insertBefore);
      } else {
        document.head.appendChild(el);
      }
    };
  })(userRef);

  return styleProps;
}

// ─── Title ─────────────────────────────────────────────────

/** A `<title>` child is text (a string, number, reactive value, …), not an element. */
function isTitleText(child: unknown): boolean {
  return !(child && typeof child === "object" && "tag" in child);
}

function titleTextOf(child: unknown): string {
  const value = resolve(child);
  return value == null || typeof value === "boolean" ? "" : String(value);
}

/** The browser shows the first title. That of a late part goes in front, so it counts while the part is there. */
function enhanceTitle(props: Record<string, unknown>): Record<string, unknown> {
  const { itemProp, children, ...rest } = props;

  if (itemProp !== undefined) {
    return { itemProp, children, ...rest };
  }

  // Enhancers receive `normalizeChildren` output already; normalizing again
  // keeps direct calls (with raw children) consistent.
  const normalized = normalizeChildren(children);
  if (!normalized.every(isTitleText)) {
    throw new Error(
      "[sinwan] <title> must only contain text (strings, numbers, reactive values), not elements.",
    );
  }

  // Several parts (`<title>{page.value} · Shop</title>`) become one text,
  // kept up to date when a reactive part changes.
  const titleChildren =
    normalized.length <= 1 ? normalized : () => normalized.map(titleTextOf).join("");

  const titleProps: Record<string, unknown> = {
    ...rest,
    children: titleChildren,
    [HEAD_ELEMENT_PROP]: true,
  };
  const userRef: unknown = titleProps.ref;

  titleProps.ref = (() => {
    let currentEl: Element | null = null;
    return (el: Element | null) => {
      callRef(userRef, el);
      if (isServer()) return;
      if (el) {
        currentEl = el;
        moveToHead(el, latePartOf(getCurrentInstance()) !== "");
      } else {
        if (currentEl && currentEl.parentNode) {
          currentEl.parentNode.removeChild(currentEl);
        }
        currentEl = null;
      }
    };
  })();

  return titleProps;
}

// ─── Progress ──────────────────────────────────────────────

function enhanceProgress(
  props: Record<string, unknown>,
): Record<string, unknown> {
  const { value, ...rest } = props;
  const progressProps: Record<string, unknown> = { ...rest };

  // The server HTML carries the current value (the ref only runs in the browser).
  if (value !== undefined && isServer()) {
    const current = resolve(value);
    if (current != null) progressProps.value = current;
    return progressProps;
  }

  if (value !== undefined) {
    let effectCleanup: (() => void) | undefined;
    const userRef: unknown = progressProps.ref;

    progressProps.ref = (el: Element | null) => {
      callRef(userRef, el);
      if (!el) {
        effectCleanup?.();
        return;
      }
      const progressEl = el as HTMLProgressElement;
      const update = () => {
        const v = resolve(value);
        if (v === null || v === undefined) {
          progressEl.removeAttribute("value");
        } else {
          progressEl.setAttribute("value", String(v));
          progressEl.value = Number(v);
        }
      };
      update();
      if (isReactive(value)) {
        effectCleanup = effect(update);
      }
    };
  }

  return progressProps;
}

// ─── Option ────────────────────────────────────────────────

function enhanceOption(
  props: Record<string, unknown>,
): Record<string, unknown> {
  const { selected, ...rest } = props;
  if (selected !== undefined) {
    throw new Error(
      "[sinwan] <option> does not support the `selected` prop. " +
        "Pass the option's `value` to the parent <select defaultValue> " +
        "for an uncontrolled select box, or <select value> for a controlled one.",
    );
  }
  return rest;
}

// ─── Select ────────────────────────────────────────────────

function enhanceSelect(
  props: Record<string, unknown>,
): Record<string, unknown> {
  const { defaultValue, value, ...rest } = props;

  if (value !== undefined && defaultValue !== undefined) {
    throw new Error(
      "[sinwan] Select elements must be either controlled or uncontrolled. " +
        "Specify either the `value` prop or the `defaultValue` prop, but not both.",
    );
  }

  const selectProps: Record<string, unknown> = { ...rest };
  const refs: Array<(el: Element | null) => void> = [];

  // The server renderers mark the matching options `selected` (the refs
  // below only run in the browser).
  if (isServer()) {
    const current = value !== undefined ? resolve(value) : defaultValue;
    if (current != null) {
      selectProps[SELECT_VALUE_PROP] = (Array.isArray(current) ? current : [current]).map(String);
    }
    return selectProps;
  }

  if (defaultValue !== undefined) {
    refs.push((el) => {
      if (!el) return;
      const selectEl = el as HTMLSelectElement;
      if (Array.isArray(defaultValue)) {
        for (const opt of selectEl.options) {
          opt.selected = (defaultValue as string[]).includes(opt.value);
        }
      } else {
        selectEl.value = String(defaultValue);
      }
    });
  }

  if (value !== undefined) {
    let effectCleanup: (() => void) | undefined;
    refs.push((el) => {
      if (!el) {
        effectCleanup?.();
        return;
      }
      const selectEl = el as HTMLSelectElement;
      const setValue = () => {
        const v = resolve(value);
        if (Array.isArray(v)) {
          for (const opt of selectEl.options) {
            opt.selected = v.includes(opt.value);
          }
        } else {
          selectEl.value = String(v);
        }
      };
      setValue();
      if (isReactive(value)) {
        effectCleanup = effect(setValue);
      }
    });
  }

  if (refs.length > 0) {
    const userRef: unknown = selectProps.ref;
    selectProps.ref = composeRef(userRef, refs);
  }

  return selectProps;
}

// ─── Input ─────────────────────────────────────────────────

function enhanceInput(props: Record<string, unknown>): Record<string, unknown> {
  const {
    formAction,
    value,
    defaultValue,
    checked,
    defaultChecked,
    onChange,
    readOnly,
    ...rest
  } = props;

  const hasValue = value != null;
  const hasChecked = checked != null;
  const hasDefaultValue = defaultValue != null;
  const hasDefaultChecked = defaultChecked != null;

  if (hasValue && hasDefaultValue) {
    throw new Error(
      "[sinwan] Input elements must be either controlled or uncontrolled. " +
        "Specify either the `value` prop or the `defaultValue` prop, but not both.",
    );
  }
  if (hasChecked && hasDefaultChecked) {
    throw new Error(
      "[sinwan] Input elements must be either controlled or uncontrolled. " +
        "Specify either the `checked` prop or the `defaultChecked` prop, but not both.",
    );
  }

  const inputProps: Record<string, unknown> = { ...rest };
  if (hasValue) inputProps.value = value;
  else if (hasDefaultValue) inputProps.value = defaultValue;
  if (hasChecked) inputProps.checked = checked;
  else if (hasDefaultChecked) inputProps.checked = defaultChecked;
  if (onChange != null) inputProps.onChange = onChange;
  if (readOnly != null) inputProps.readOnly = readOnly;

  return withFormAction(inputProps, formAction);
}

// ─── Button ────────────────────────────────────────────────

function enhanceButton(
  props: Record<string, unknown>,
): Record<string, unknown> {
  const { formAction, ...rest } = props;
  return withFormAction(rest, formAction);
}

// ─── Form ──────────────────────────────────────────────────

function enhanceForm(props: Record<string, unknown>): Record<string, unknown> {
  const { action, onSubmit, ...rest } = props;

  const live = isLiveValue(action);
  if (!live && !isFormAction(action)) {
    return { ...rest, action, onSubmit };
  }
  const userSubmit = onSubmit ?? rest.onsubmit;

  const handleSubmit = (event: SubmitEvent) => {
    const currentAction = readLiveValue(action);
    if (isFormAction(currentAction)) event.preventDefault();
    if (typeof userSubmit === "function") userSubmit(event);
    if (!isFormAction(currentAction)) return;
    if (isServer()) return;

    const formEl = event.target as HTMLFormElement;
    const formData = new FormData(formEl);

    const activeAction = _resolveFormAction(event.submitter) ?? currentAction;

    _setFormStatus(formEl, {
      pending: true,
      data: formData,
      method: "post",
      action: activeAction,
    });
    const finish = () =>
      _setFormStatus(formEl, {
        pending: false,
        data: null,
        method: null,
        action: null,
      });
    // Run as an action (batched, a transition, tracked until its promise
    // settles), as React does for form actions.
    let result: unknown;
    try {
      result = runAction(() => activeAction(formData));
    } catch (error) {
      finish();
      throw error;
    }
    if (typeof __DEV__ !== "undefined" && __DEV__ && typeof result === "string") {
      devWarn(
        "SW213",
        `a form action returned "${result}": a plain function given as action or formAction runs on submit, so a URL it returns is not used. Pass the signal, computed or string itself; compiled JSX (sinwan-compiler 2.2.1 or later) also accepts a live read (action={url.value}).`,
      );
    }
    Promise.resolve(result)
      .then(() => formEl.reset())
      .finally(finish);
  };

  if (!live) return { ...rest, method: "post", onSubmit: handleSubmit };
  return {
    ...rest,
    method: () =>
      isFormAction(readLiveValue(action)) ? "post" : resolve(readLiveValue(rest.method)),
    action: () => readActionUrl(action),
    onSubmit: handleSubmit,
  };
}

// ─── Registration ──────────────────────────────────────────

registerEnhancedElements({
  form: enhanceForm,
  input: enhanceInput,
  button: enhanceButton,
  select: enhanceSelect,
  textarea: enhanceTextarea,
  option: enhanceOption,
  progress: enhanceProgress,
  link: enhanceLink,
  meta: enhanceMeta,
  script: enhanceScript,
  style: enhanceStyle,
  title: enhanceTitle,
});
