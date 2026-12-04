import type { SinwanElement, SinwanNode } from "../../../types.ts";
import type { ComponentInstance } from "../../../component/instance.ts";
import type {
  MountedNode,
  MountedReactiveBlock,
} from "../../../renderer/types.ts";
import { effect } from "../../../reactivity/effect.ts";
import { resolve, signal } from "../../../reactivity/index.ts";
import { queueUpdatedHooks } from "../../../component/instance.ts";
import { domOps } from "../../../renderer/dom-ops.ts";
import { devWarn } from "../../../dev/warn.ts";
import { renderNodeToDOM } from "../../../renderer/render-children.ts";
import {
  getMountedDomNodes,
  removeMountedNode,
} from "../../../renderer/unmount.ts";
import { VIRTUAL_TYPE } from "../../const.ts";
import { Virtual as VirtualFactory } from "../../identity.ts";
import { registerControlFlowBlock } from "../../registry.ts";
import { fireMountedAndQueueUpdated } from "../../shared/fireMountedAndQueueUpdated.ts";
import { insertNode } from "../../shared/insertNode.ts";
import { renderBlockContent } from "../../shared/renderBlockContent.ts";
import { withOptionalInstance } from "../../shared/withOptionalInstance.ts";
import { type ForRecord } from "../for/client.ts";
import { computeVirtualWindow } from "./window.ts";

export { isVirtualElement, type VirtualProps } from "../../identity.ts";

/** Same function as the identity factory; importing it keeps this registration. */
export const Virtual: typeof VirtualFactory = VirtualFactory;

/**
 * Client render path for `<Virtual>`.
 */
export function renderVirtualBlock<T>(
  element: SinwanElement,
  block: MountedReactiveBlock,
  parent: Node,
  namespace: string | null,
  owner: ComponentInstance | null,
): () => void {
  const props = element.props as {
    each?: unknown;
    by?: {
      (item: T, index: number): string | number | symbol;
    };
    itemHeight: number;
    containerHeight: number;
    overscan?: number;
    minRendered?: number;
    fallback?: SinwanNode;
    children?: {
      (item: T, index: { (): number }): SinwanNode;
    };
  };

  const itemHeight = resolve(props.itemHeight) as number;
  const containerHeight = resolve(props.containerHeight) as number;
  const overscan = (resolve(props.overscan) as number | undefined) ?? 3;
  const minRendered = (resolve(props.minRendered) as number | undefined) ?? 0;
  if (typeof __DEV__ !== "undefined" && __DEV__) {
    for (const [name, value] of [
      ["itemHeight", itemHeight],
      ["containerHeight", containerHeight],
    ] as const) {
      if (!(typeof value === "number" && Number.isFinite(value) && value > 0)) {
        devWarn(
          "SW206",
          `<Virtual ${name}={${String(value)}}> must be a positive number of pixels (read once, when the list mounts); rows cannot be laid out.`,
        );
      }
    }
  }

  const container = domOps.createElement("div") as HTMLElement;
  container.style.overflow = "auto";
  container.style.height = `${containerHeight}px`;

  const content = domOps.createElement("div") as HTMLElement;
  content.style.position = "relative";
  domOps.appendChild(container, content);

  insertNode(parent, container, block.endAnchor);

  const scrollSignal = signal(0);
  const scrollHandler = () => {
    scrollSignal.value = (container as HTMLElement).scrollTop;
  };
  domOps.addEventListener(container, "scroll", scrollHandler);

  let initialized = false;
  let records: ForRecord<T>[] = [];
  // Compiled JSX fallbacks drain their template fragment on first mount and
  // cannot be remounted. Park/restore the mounted fallback DOM instead.
  let fallbackMounted: MountedNode[] = [];
  let fallbackParked = false;

  const parkFallback = (): void => {
    if (fallbackMounted.length === 0 || fallbackParked) return;
    for (const child of fallbackMounted) {
      const nodes = getMountedDomNodes(child);
      for (const node of nodes) {
        if (node.parentNode) domOps.remove(node);
      }
    }
    fallbackParked = true;
  };

  const restoreFallback = (): void => {
    if (fallbackMounted.length === 0 || !fallbackParked) return;
    for (const child of fallbackMounted) {
      const nodes = getMountedDomNodes(child);
      for (const node of nodes) {
        domOps.appendChild(content, node);
      }
    }
    fallbackParked = false;
  };

  const disposeEffect = effect(() => {
    const items = resolve(props.each) as readonly T[] | null | undefined;
    const list = Array.isArray(items) ? items : [];
    const renderChild = props.children;

    if (typeof renderChild !== "function") {
      for (const record of records) {
        removeMountedNode(record.mounted);
      }
      records = [];
      for (const child of fallbackMounted) {
        removeMountedNode(child);
      }
      fallbackMounted = [];
      fallbackParked = false;
      block.children = [];
      if (initialized) queueUpdatedHooks(owner);
      initialized = true;
      return;
    }

    if (list.length === 0) {
      if (records.length > 0) {
        for (const record of records) {
          removeMountedNode(record.mounted);
        }
        records = [];
        content.style.height = "";
      }
      if (fallbackMounted.length === 0) {
        content.style.height = "";
        if (props.fallback != null) {
          fallbackMounted = renderBlockContent(
            props.fallback,
            content,
            null,
            namespace,
            owner,
          );
        }
        fallbackParked = false;
      } else {
        restoreFallback();
      }
      block.children = fallbackMounted;
      if (initialized) fireMountedAndQueueUpdated(owner);
      initialized = true;
      return;
    }

    // Leaving empty: detach fallback without unmounting (keeps template alive).
    parkFallback();
    block.children = [];

    const scrollTop = scrollSignal.value;
    const totalHeight = list.length * itemHeight;
    content.style.height = `${totalHeight}px`;

    const { startIndex, endIndex } = computeVirtualWindow({
      listLength: list.length,
      itemHeight,
      containerHeight,
      overscan,
      minRendered,
      scrollTop,
    });

    const visibleCount = Math.max(0, endIndex - startIndex);

    const nextRecords: ForRecord<T>[] = new Array(visibleCount);
    const reusedKeys = new Set<unknown>();

    for (let i = 0; i < visibleCount; i++) {
      const listIndex = startIndex + i;
      const item = list[listIndex]!;
      const key = props.by ? props.by(item, listIndex) : item;

      let reused: ForRecord<T> | undefined;
      for (const record of records) {
        if (
          record.key === key &&
          record.item === item &&
          !reusedKeys.has(key)
        ) {
          reused = record;
          break;
        }
      }

      if (reused) {
        reused.index = listIndex;
        if (reused.indexSignal) reused.indexSignal.value = listIndex;
        const nodes = getMountedDomNodes(reused.mounted);
        for (const node of nodes) {
          const el = node as HTMLElement & { style?: CSSStyleDeclaration };
          if (el.style && typeof el.style === "object") {
            el.style.top = `${listIndex * itemHeight}px`;
          }
        }
        nextRecords[i] = reused;
        reusedKeys.add(key);
        continue;
      }

      const record: ForRecord<T> = {
        key,
        item,
        index: listIndex,
        mounted: undefined as unknown as MountedNode,
        indexSignal: signal(listIndex),
      };
      const indexSignal = record.indexSignal!;

      record.mounted = withOptionalInstance(owner, () =>
        renderNodeToDOM(
          renderChild(item, () => indexSignal.value),
          content,
          null,
          namespace,
        ),
      );

      const nodes = getMountedDomNodes(record.mounted);
      for (const node of nodes) {
        const el = node as HTMLElement & { style?: CSSStyleDeclaration };
        if (el.style && typeof el.style === "object") {
          el.style.position = "absolute";
          el.style.top = `${listIndex * itemHeight}px`;
          el.style.height = `${itemHeight}px`;
          el.style.left = "0";
          el.style.right = "0";
          el.style.boxSizing = "border-box";
        }
      }

      nextRecords[i] = record;
      reusedKeys.add(key);
    }

    for (const record of records) {
      if (!reusedKeys.has(record.key)) {
        removeMountedNode(record.mounted);
      }
    }

    // Reorder DOM nodes to match nextRecords order
    const fragment = domOps.createDocumentFragment();
    for (let i = 0; i < nextRecords.length; i++) {
      const nodes = getMountedDomNodes(nextRecords[i]!.mounted);
      for (let j = 0; j < nodes.length; j++) {
        fragment.appendChild(nodes[j]!);
      }
    }
    domOps.appendChild(content, fragment);

    records = nextRecords;
    const mountedChildren: MountedNode[] = new Array(nextRecords.length);
    for (let i = 0; i < nextRecords.length; i++) {
      mountedChildren[i] = nextRecords[i]!.mounted;
    }
    block.children = mountedChildren;

    if (initialized) {
      fireMountedAndQueueUpdated(owner);
    }
    initialized = true;
  });

  return () => {
    domOps.removeEventListener(container, "scroll", scrollHandler);
    disposeEffect();
  };
}

registerControlFlowBlock(
  VIRTUAL_TYPE,
  renderVirtualBlock,
  Virtual,
);
