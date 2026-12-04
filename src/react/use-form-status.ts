import { signal, type Signal } from "../reactivity/signal.ts";
import { computed } from "../reactivity/computed.ts";
import { useSlot, createStateGetter } from "./_internal/bridge.ts";
import { isServer } from "./_internal/is-server.ts";
import { onMounted } from "../component/lifecycle.ts";
import { getCurrentInstance, type ComponentInstance } from "../component/instance.ts";
import { getMountedDomNodes } from "../renderer/unmount.ts";
import type { FormStatus, FormStatusGetters } from "./_types/hooks.ts";

const NOT_PENDING: FormStatus = {
  pending: false,
  data: null,
  method: null,
  action: null,
};

interface FormState {
  status: Signal<FormStatus>;
  /** Submissions of this form still running. */
  running: number;
}

/** Status per `<form>` element. */
const forms = new WeakMap<Element, FormState>();

function stateOf(form: Element): FormState {
  let state = forms.get(form);
  if (!state) {
    state = { status: signal<FormStatus>(NOT_PENDING), running: 0 };
    forms.set(form, state);
  }
  return state;
}

/**
 * Internal — used by the `<form action={fn}>` enhancer: a submission of
 * `form` starts (`next.pending`) or ends. The form stays pending until all
 * its running submissions have ended; the latest one's data is shown.
 */
export function _setFormStatus(form: Element, next: FormStatus): void {
  const state = stateOf(form);
  if (next.pending) {
    state.running++;
    state.status.value = next;
    return;
  }
  state.running = Math.max(0, state.running - 1);
  if (state.running === 0) state.status.value = NOT_PENDING;
}

/**
 * The `<form>` element around the component's DOM, if any. The search starts
 * at the parent of the component's nodes: a form the component renders
 * itself is not its form (as in React).
 */
function enclosingForm(instance: ComponentInstance | null): Element | null {
  if (!instance?.element) return null;
  for (const node of getMountedDomNodes(instance.element)) {
    // Walked by hand: `closest()` returns another object in some DOMs.
    for (let element = node.parentElement; element; element = element.parentElement) {
      if (element.localName === "form") return element;
    }
  }
  return null;
}

/**
 * React-compatible `useFormStatus()` — `[CLIENT]`.
 *
 * The status of the `<form>` around the component (a form whose `action`
 * is a function): `pending`, the submitted `data`, `method` and `action`.
 * Each field is a state getter: pass it whole to JSX
 * (`disabled={pending}`) or call it (`pending() ? "Sending…" : "Send"`).
 * Outside a form, or before mount, it is not pending. Other forms on the
 * page do not affect it.
 *
 * SSR: the not-pending status.
 *
 * @example
 * ```tsx
 * import { useFormStatus } from "sinwan/react";
 *
 * const SubmitButton = () => {
 *   const { pending } = useFormStatus();
 *   return <button type="submit" disabled={pending}>{pending() ? "Sending…" : "Send"}</button>;
 * };
 * ```
 */
export function useFormStatus(): FormStatusGetters {
  const slot = useSlot(() => {
    const form = signal<Element | null>(null);
    const status = computed(() => {
      const current = form.value;
      return current ? stateOf(current).status.value : NOT_PENDING;
    });
    const getters: FormStatusGetters = {
      pending: createStateGetter(computed(() => status.value.pending)),
      data: createStateGetter(computed(() => status.value.data)),
      method: createStateGetter(computed(() => status.value.method)),
      action: createStateGetter(computed(() => status.value.action)),
    };
    return { form, getters };
  });

  if (!isServer()) {
    const instance = getCurrentInstance();
    onMounted(() => {
      slot.form.value = enclosingForm(instance);
    });
  }
  return slot.getters;
}
