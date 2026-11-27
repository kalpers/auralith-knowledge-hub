"use client";

import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion, type SuggestionOptions } from "@tiptap/suggestion";
import { useSyncExternalStore } from "react";

import { findPeopleAction } from "@/app/spaces/[spaceId]/pages/actions";

import { loadEmoji, searchEmoji } from "./emoji";
import { insertItemsFor } from "./insert-items";
import type { PeopleNames } from "./people-names";

type Choice = { label: string; hint?: string; choose: (editor: Editor, range: Range) => void };
type Open = { title: string; choices: Choice[]; index: number; left: number; top: number };

/** What the menu shows. Kept outside React, because the editor's plugins change it. */
export class SuggestMenuState {
  private open: Open | undefined;
  private listeners = new Set<() => void>();
  choose: (choice: Choice) => void = () => {};

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  get = () => this.open;
  set(open: Open | undefined): void {
    this.open = open;
    for (const listener of this.listeners) listener();
  }
}

type Trigger = {
  name: string;
  char: string;
  title: string;
  debounce?: number;
  items: (editor: Editor, query: string) => Choice[] | Promise<Choice[]>;
};

function plugin(editor: Editor, menu: SuggestMenuState, trigger: Trigger) {
  const options: SuggestionOptions<Choice, Choice> = {
    editor,
    pluginKey: new PluginKey(`suggest-${trigger.name}`),
    char: trigger.char,
    debounce: trigger.debounce ?? 0,
    allow: ({ state, range }) => {
      const { parent } = state.doc.resolve(range.from);
      return !parent.type.spec.code && !editor.isActive("code") && editor.isEditable;
    },
    items: ({ query }) => trigger.items(editor, query),
    command: ({ editor: target, range, props }) => props.choose(target, range),
    render: () => {
      const show = (
        choices: Choice[],
        command: (choice: Choice) => void,
        rect: DOMRect | null | undefined,
        index = 0,
      ) => {
        menu.choose = command;
        menu.set(
          choices.length === 0
            ? undefined
            : {
                title: trigger.title,
                choices,
                index: Math.min(index, choices.length - 1),
                left: Math.max(8, Math.min(rect?.left ?? 8, window.innerWidth - 300)),
                top: Math.min((rect?.bottom ?? 0) + 4, window.innerHeight - 100),
              },
        );
      };
      return {
        onStart: ({ items, command, clientRect }) => show(items, command, clientRect?.()),
        onUpdate: ({ items, command, clientRect }) => show(items, command, clientRect?.()),
        onExit: () => menu.set(undefined),
        onKeyDown: ({ event }) => {
          const open = menu.get();
          if (!open) return false;
          const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (move) {
            const { length } = open.choices;
            menu.set({ ...open, index: (open.index + move + length) % length });
            return true;
          }
          if (event.key === "Enter" || event.key === "Tab") {
            menu.choose(open.choices[open.index]);
            return true;
          }
          return false;
        },
      };
    },
  };
  return Suggestion(options);
}

/**
 * The slash menu, mentions and emoji. Comments have no slash menu, and find people who can comment.
 * A template has no page, so no people to mention.
 */
export const Suggest = Extension.create<{
  menu: SuggestMenuState;
  names?: PeopleNames;
  pageId?: string;
  for?: "editing" | "commenting";
}>({
  name: "suggest",
  addProseMirrorPlugins() {
    const { menu, names, pageId } = this.options;
    const purpose = this.options.for ?? "editing";
    const triggers: Trigger[] = [
      {
        name: "insert",
        char: "/",
        title: "Insert",
        items: (editor, query) =>
          insertItemsFor(editor, query).map((item) => ({
            label: item.label,
            choose: (target, range) => {
              target.chain().focus().deleteRange(range).run();
              item.run(target);
            },
          })),
      },
      {
        name: "mention",
        char: "@",
        title: "People",
        debounce: 200,
        items: async (_, query) => {
          if (query.trim() === "") return [];
          if (!pageId) return [];
          const result = await findPeopleAction({ pageId, query, for: purpose }).catch(
            () => undefined,
          );
          const people = result?.status === "done" ? (result.people ?? []) : [];
          return people.map(({ id, name }) => ({
            label: name,
            choose: (target, range) => {
              names?.add(id, name);
              target
                .chain()
                .focus()
                .insertContentAt(range, [
                  { type: "mention", attrs: { userId: id } },
                  { type: "text", text: " " },
                ])
                .run();
            },
          }));
        },
      },
      {
        name: "emoji",
        char: ":",
        title: "Emoji",
        items: async (_, query) =>
          query.length < 2
            ? []
            : searchEmoji(await loadEmoji(), query, 10).map(({ character, label }) => ({
                label: `${character} ${label}`,
                choose: (target, range) =>
                  target.chain().focus().insertContentAt(range, character).run(),
              })),
      },
    ];
    return triggers
      .filter((trigger) => purpose === "editing" || trigger.name !== "insert")
      .filter((trigger) => (pageId && names) || trigger.name !== "mention")
      .map((trigger) => plugin(this.editor, menu, trigger));
  },
});

export function SuggestMenu({ menu }: { menu: SuggestMenuState }) {
  const open = useSyncExternalStore(menu.subscribe, menu.get, () => undefined);
  return (
    <>
      <p role="status" className="sr-only">
        {open &&
          `${open.title}: ${open.choices[open.index].label}, ${open.index + 1} of ${open.choices.length}`}
      </p>
      {open && (
        <ul
          role="listbox"
          aria-label={open.title}
          className="suggest-menu"
          style={{ left: open.left, top: open.top }}
        >
          {open.choices.map((choice, index) => (
            <li
              key={index}
              role="option"
              aria-selected={index === open.index}
              ref={(element) => {
                if (index === open.index) element?.scrollIntoView({ block: "nearest" });
              }}
              // Keeps the cursor in the text.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => menu.choose(choice)}
            >
              {choice.label}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
