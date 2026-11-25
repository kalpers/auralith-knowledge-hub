import type { Editor, JSONContent } from "@tiptap/core";
import { Fragment, type Node } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";

import { COLUMN_LAYOUTS, type ColumnLayout } from "@/modules/pages/content-options";

import { compareCells } from "../compare-cells";

export type Found = { node: Node; position: number };

/** The selected node, or the nearest one of this type around the selection. */
export function findNode(editor: Editor, name: string): Found | undefined {
  const { selection } = editor.state;
  if (selection instanceof NodeSelection && selection.node.type.name === name) {
    return { node: selection.node, position: selection.from };
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === name) return { node, position: $from.before(depth) };
  }
  return undefined;
}

export function setAttributes(editor: Editor, position: number, values: Record<string, unknown>) {
  const { tr } = editor.state;
  for (const [name, value] of Object.entries(values)) tr.setNodeAttribute(position, name, value);
  editor.view.dispatch(tr);
}

export function removeNode(editor: Editor, { node, position }: Found): void {
  editor.view.dispatch(editor.state.tr.delete(position, position + node.nodeSize));
  editor.commands.focus();
}

/** Whether a block may be put where the selection is, without leaving a cell, column or expand. */
export function mayInsert(editor: Editor, name: string): boolean {
  const type = editor.schema.nodes[name];
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    const parent = $from.node(depth);
    if (parent.canReplaceWith($from.index(depth), $from.index(depth), type)) return true;
    if (parent.type.spec.isolating) return false;
  }
  return false;
}

/** Inserts a block and puts the selection in it, or selects it if it holds no text. */
export function insertBlock(editor: Editor, content: JSONContent): void {
  const node = editor.schema.nodeFromJSON(content);
  if (!mayInsert(editor, node.type.name)) return;
  const { tr, selection } = editor.state;
  const { $from } = selection;
  const emptyAround =
    $from.parent.type.name === "paragraph" && $from.parent.content.size === 0 && $from.depth > 0;
  const holder = emptyAround ? $from.node($from.depth - 1) : undefined;
  const index = emptyAround ? $from.index($from.depth - 1) : 0;
  if (holder?.canReplaceWith(index, index + 1, node.type)) {
    tr.replaceWith($from.before(), $from.after(), node);
  } else {
    tr.replaceRangeWith(selection.from, selection.to, node);
  }

  let at: number | undefined;
  const near = tr.mapping.map(selection.from, -1);
  tr.doc.nodesBetween(0, tr.doc.content.size, (item, position) => {
    if (item.type !== node.type || !item.eq(node)) return;
    if (at === undefined || Math.abs(position - near) < Math.abs(at - near)) at = position;
  });
  if (at !== undefined) {
    // A block at the very end leaves nowhere to type after it.
    const after = at + node.nodeSize;
    const $after = tr.doc.resolve(after);
    if ($after.parent.type.name === "doc" && after === tr.doc.content.size) {
      tr.insert(after, editor.schema.nodes.paragraph.create());
    }
    tr.setSelection(
      node.isAtom ? NodeSelection.create(tr.doc, at) : TextSelection.near(tr.doc.resolve(at + 1)),
    );
  }
  editor.view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
}

const paragraph = { type: "paragraph" };

export const columnsContent = (layout: ColumnLayout): JSONContent => ({
  type: "columns",
  attrs: { layout },
  content: layout.split("-").map(() => ({ type: "column", content: [paragraph] })),
});

/** Columns no longer wanted have their content moved into the last one kept. */
export function setColumnLayout(editor: Editor, found: Found, layout: ColumnLayout): void {
  if (!COLUMN_LAYOUTS.includes(layout)) return;
  const wanted = layout.split("-").length;
  const columns = found.node.children.map((column) => column);
  while (columns.length > wanted) {
    const last = columns.pop()!;
    const target = columns[columns.length - 1];
    columns[columns.length - 1] = target.copy(target.content.append(last.content));
  }
  while (columns.length < wanted) {
    columns.push(editor.schema.nodes.column.create(null, editor.schema.nodes.paragraph.create()));
  }
  const next = found.node.type.create({ layout }, columns);
  const { tr } = editor.state;
  tr.replaceWith(found.position, found.position + found.node.nodeSize, next);
  tr.setSelection(TextSelection.near(tr.doc.resolve(found.position + 2)));
  editor.view.dispatch(tr);
  editor.commands.focus();
}

/** The column the cursor is in, if the table's rows can be sorted: no merged or missing cells. */
export function sortableColumn(editor: Editor): number | undefined {
  const table = findNode(editor, "table")?.node;
  const { selection } = editor.state;
  if (!table || selection instanceof CellSelection) return undefined;
  const width = table.firstChild?.childCount;
  const plain = table.children.every(
    (row) =>
      row.childCount === width &&
      row.children.every((cell) => cell.attrs.colspan === 1 && cell.attrs.rowspan === 1),
  );
  if (!plain) return undefined;
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "tableRow") return $from.index(depth);
  }
  return undefined;
}

/** Sorts the rows for everyone. A header row stays first. */
export function sortTable(editor: Editor, down: boolean): void {
  const column = sortableColumn(editor);
  const found = findNode(editor, "table");
  if (column === undefined || !found) return;
  const rows = found.node.children.map((row) => row);
  const header = rows[0].children.every((cell) => cell.type.name === "tableHeader")
    ? rows.splice(0, 1)
    : [];
  const key = (row: Node) => row.child(column).textContent.trim();
  rows.sort((a, b) => (down ? -1 : 1) * compareCells(key(a), key(b)));
  const next = found.node.copy(Fragment.fromArray([...header, ...rows]));
  const { tr } = editor.state;
  tr.replaceWith(found.position, found.position + found.node.nodeSize, next);
  tr.setSelection(TextSelection.near(tr.doc.resolve(found.position + 3)));
  editor.view.dispatch(tr);
  editor.commands.focus();
}
