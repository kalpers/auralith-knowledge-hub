import type { TreeNode } from "@/modules/pages/tree";

/** A tree as a flat list, with deeper pages set in. */
export function flattenTree(nodes: TreeNode[], depth = 0): { id: string; label: string }[] {
  return nodes.flatMap((node) => [
    { id: node.id, label: `${"  ".repeat(depth)}${node.title}` },
    ...flattenTree(node.children, depth + 1),
  ]);
}
