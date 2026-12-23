import type { SinwanNode } from "../../types.ts";
import type { ComponentInstance } from "../../component/instance.ts";
import type { MountedNode } from "../../renderer/types.ts";
import { renderNodeToDOM } from "../../renderer/render-children.ts";
import { hostOf } from "./hostOf.ts";
import { withOptionalInstance } from "./withOptionalInstance.ts";

/**
 * Mount block content (single node or array) under optional owner instance,
 * in the parent the anchor has now: a list row moves out of the fragment it
 * was first rendered in.
 */
export function renderBlockContent(
  content: SinwanNode,
  parent: Node,
  anchor: Node | null,
  namespace: string | null,
  owner: ComponentInstance | null,
): MountedNode[] {
  if (content == null || typeof content === "boolean") return [];

  const host = hostOf(parent, anchor);
  return withOptionalInstance(owner, () => {
    if (Array.isArray(content)) {
      // replace map with for loop to avoid creating an intermediate array (critical for content rendering)
      const children: MountedNode[] = [];
      for (let i = 0; i < content.length; i++) {
        children.push(renderNodeToDOM(content[i], host, anchor, namespace));
      }
      return children;
    }

    return [renderNodeToDOM(content, host, anchor, namespace)];
  });
}
