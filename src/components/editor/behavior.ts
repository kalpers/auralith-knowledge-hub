import { Extension } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Fragment, Slice, type Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import type { PeopleNames } from "./people-names";

const namesKey = new PluginKey<DecorationSet>("peopleNames");

function decorate(document: Node, names: PeopleNames): DecorationSet {
  const found: Decoration[] = [];
  document.descendants((node, position) => {
    if (node.type.name === "mention") {
      const name = names.get(String(node.attrs.userId));
      found.push(
        Decoration.node(position, position + node.nodeSize, { class: "mention", "data-name": name }),
      );
    }
    if (node.type.name === "taskItem" && (node.attrs.assigneeId || node.attrs.due)) {
      const details = [
        node.attrs.assigneeId && `@${names.get(String(node.attrs.assigneeId))}`,
        node.attrs.due && `Due ${String(node.attrs.due)}`,
      ];
      const text = details.filter(Boolean).join(" · ");
      const end = position + 1 + (node.firstChild?.nodeSize ?? 1) - 1;
      found.push(
        Decoration.widget(
          end,
          () => {
            const label = window.document.createElement("span");
            label.className = "task-details";
            label.textContent = text;
            return label;
          },
          { side: 1, key: text },
        ),
      );
    }
  });
  return DecorationSet.create(document, found);
}

/** Shows current names. The document holds IDs only. */
export const PeopleLabels = Extension.create<{ names: PeopleNames }>({
  name: "peopleLabels",
  addProseMirrorPlugins() {
    const { names } = this.options;
    const { editor } = this;
    return [
      new Plugin({
        key: namesKey,
        state: {
          init: (_, state) => decorate(state.doc, names),
          apply: (transaction, before) =>
            transaction.docChanged || transaction.getMeta(namesKey)
              ? decorate(transaction.doc, names)
              : before,
        },
        props: { decorations: (state) => namesKey.getState(state) },
        view: () => {
          names.onChange = () => {
            if (!editor.isDestroyed) {
              editor.view.dispatch(editor.state.tr.setMeta(namesKey, true));
            }
          };
          return { destroy: () => (names.onChange = () => {}) };
        },
      }),
    ];
  },
});

function withoutTaskIds(fragment: Fragment): Fragment {
  const nodes: Node[] = [];
  fragment.forEach((node) => {
    const content = withoutTaskIds(node.content);
    nodes.push(
      node.type.name === "taskItem"
        ? node.type.create({ ...node.attrs, id: null }, content, node.marks)
        : node.copy(content),
    );
  });
  return Fragment.fromArray(nodes.length === 0 ? [] : nodes);
}

/** Every task has an ID of its own. A pasted task is a new one. */
export const TaskIds = Extension.create({
  name: "taskIds",
  addProseMirrorPlugins: () => [
    new Plugin({
      key: new PluginKey("taskIds"),
      appendTransaction: (transactions, _, state) => {
        // Only for changes made here, or every open editor would give the same task an ID.
        if (!transactions.some((item) => item.docChanged && !isChangeOrigin(item))) return null;
        const seen = new Set<string>();
        const transaction = state.tr;
        state.doc.descendants((node, position) => {
          if (node.type.name !== "taskItem") return;
          const id = node.attrs.id as string | null;
          if (id && !seen.has(id)) {
            seen.add(id);
            return;
          }
          transaction.setNodeAttribute(position, "id", crypto.randomUUID());
        });
        return transaction.docChanged ? transaction : null;
      },
      props: {
        transformPasted: (slice) => {
          let hasTasks = false;
          slice.content.descendants((node) => {
            hasTasks ||= node.type.name === "taskItem";
          });
          return hasTasks
            ? new Slice(withoutTaskIds(slice.content), slice.openStart, slice.openEnd)
            : slice;
        },
      },
    }),
  ],
});
