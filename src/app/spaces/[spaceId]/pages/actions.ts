"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { dismissAccessRequest, requestAccess } from "@/modules/pages/access-requests";
import { parseContentText } from "@/modules/pages/content";
import {
  copyPage,
  createPage,
  MoveNeedsConfirmationError,
  movePage,
  pagePath,
  publishPage,
  saveDraft,
} from "@/modules/pages/pages";
import { removeRestriction, setRestriction } from "@/modules/pages/restrictions";
import { titleInput } from "@/modules/pages/titles";
import { purgePage, restorePage, trashPage } from "@/modules/pages/trash";

const id = (form: FormData, name: string) => z.uuid().parse(text(form, name));
const optionalId = (form: FormData, name: string) => (text(form, name) ? id(form, name) : null);
const versionInput = z.coerce.number().int().positive();
const keyInput = z.string().min(16).max(100);
/** Plain text, with line breaks allowed. */
const noteInput = z
  .string()
  .trim()
  .max(500)
  .regex(/^[\P{C}\r\n\t]*$/u);

const titleTaken = {
  conflict: "This title can't be used. Choose another.",
  validation_failed: "Use a title of up to 200 characters, with at least one letter or digit.",
};
const changed = { conflict: "This was changed elsewhere. Reload and try again." };

function refresh(): void {
  revalidatePath("/spaces", "layout");
}

export async function createPageAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const spaceId = id(form, "spaceId");
    const { slug } = await createPage(getDatabase(), actor, {
      spaceId,
      parentId: optionalId(form, "parentId"),
      title: titleInput.parse(text(form, "title")),
    });
    refresh();
    return { message: "Page created.", path: `${pagePath({ spaceId, slug })}/edit` };
  }, titleTaken);
}

const draftInput = z.object({
  pageId: z.uuid(),
  title: titleInput,
  // Characters, so text too long to fit is refused before it is read.
  content: z.string().max(1024 * 1024),
  expectedVersion: z.number().int().positive(),
});

export async function saveDraftAction(input: unknown) {
  return runAction(async (actor) => {
    const { content, ...draft } = draftInput.parse(input);
    const { version } = await saveDraft(getDatabase(), actor, {
      ...draft,
      content: parseContentText(content),
    });
    return { message: "Saved.", version };
  }, { validation_failed: "Not saved. Check the title, and that the page isn't too long." });
}

const publishInput = z.object({
  pageId: z.uuid(),
  spaceId: z.uuid(),
  expectedVersion: z.number().int().positive(),
  note: noteInput,
  key: keyInput,
});

export async function publishPageAction(input: unknown) {
  return runAction(
    async (actor) => {
      const { spaceId, note, ...publish } = publishInput.parse(input);
      const { slug } = await publishPage(getDatabase(), actor, { ...publish, note: note || null });
      refresh();
      return { message: "Published.", path: pagePath({ spaceId, slug }) };
    },
    {
      conflict:
        "Not published. The title can't be used, there is nothing to publish, or the page was changed elsewhere.",
    },
  );
}

const moveInput = z.object({
  pageId: z.uuid(),
  parentId: z.uuid().nullable(),
  beforePageId: z.uuid().nullable(),
  confirmed: z.boolean(),
  key: keyInput,
});

const moveMessages = {
  not_found: "That place can't be used.",
  forbidden: "You can't move this page there.",
  validation_failed: "A page can't go below itself.",
};

/** Used by drag and drop. */
export async function movePageAction(input: unknown): Promise<ActionState> {
  return runAction(async (actor) => {
    try {
      await movePage(getDatabase(), actor, moveInput.parse(input));
    } catch (error) {
      if (!(error instanceof MoveNeedsConfirmationError)) throw error;
      return {
        message: "This takes the page out from under a restriction, so more people may see it.",
        needsConfirmation: true,
      };
    }
    refresh();
    return { message: "Moved." };
  }, moveMessages);
}

export async function movePageFormAction(_previous: ActionState, form: FormData) {
  return movePageAction({
    pageId: text(form, "pageId"),
    parentId: text(form, "parentId") || null,
    beforePageId: text(form, "beforePageId") || null,
    confirmed: text(form, "confirmed") === "on",
    key: text(form, "key"),
  });
}

export async function copyPageAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const { path } = await copyPage(getDatabase(), actor, {
      pageId: id(form, "pageId"),
      parentId: optionalId(form, "parentId"),
      withChildren: text(form, "withChildren") === "on",
      key: keyInput.parse(text(form, "key")),
    });
    refresh();
    return { message: "Copied.", path };
  }, { validation_failed: "There are too many pages to copy at once." });
}

export async function trashPageAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await trashPage(getDatabase(), actor, {
      pageId: id(form, "pageId"),
      expectedVersion: versionInput.parse(text(form, "version")),
    });
    // Not refreshed here: this page no longer exists.
    return { message: "Moved to the trash.", path: `/spaces/${id(form, "spaceId")}` };
  }, changed);
}

export async function restorePageAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const title = text(form, "title").trim();
      await restorePage(getDatabase(), actor, {
        spaceId: id(form, "spaceId"),
        pageId: id(form, "pageId"),
        newTitle: title ? titleInput.parse(title) : undefined,
      });
      refresh();
      return { message: "Restored." };
    },
    { ...titleTaken, conflict: "Its title can't be used now. Enter a new one." },
  );
}

export async function purgePageAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await purgePage(getDatabase(), actor, {
      spaceId: id(form, "spaceId"),
      pageId: id(form, "pageId"),
    });
    refresh();
    return { message: "Deleted." };
  });
}

export async function setRestrictionAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const members = z
        .array(z.string())
        .max(200)
        .parse(form.getAll("member"))
        .map((value) => value.split(":"));
      const ids = (type: string) =>
        z.array(z.uuid()).parse(members.filter(([kind]) => kind === type).map(([, value]) => value));
      await setRestriction(getDatabase(), actor, {
        pageId: id(form, "pageId"),
        kind: z.enum(["view", "edit"]).parse(text(form, "kind")),
        members: { userIds: ids("user"), groupIds: ids("group") },
        expectedVersion: versionInput.parse(text(form, "version")),
      });
      refresh();
      return { message: "Restriction saved." };
    },
    {
      ...changed,
      validation_failed: "Choose at least one person or group, and keep yourself able to edit.",
    },
  );
}

export async function removeRestrictionAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await removeRestriction(getDatabase(), actor, id(form, "restrictionId"));
    refresh();
    return { message: "Restriction removed." };
  });
}

/** Answers the same whatever is at the address. */
export async function requestAccessAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const spaceId = z.uuid().safeParse(text(form, "spaceId"));
    const note = noteInput.parse(text(form, "note"));
    if (spaceId.success) {
      await requestAccess(getDatabase(), actor, {
        spaceId: spaceId.data,
        slug: z.string().max(500).parse(text(form, "slug")),
        note,
      });
    }
    return { message: "If there is a page here, your request was sent." };
  });
}

export async function dismissRequestAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await dismissAccessRequest(getDatabase(), actor, id(form, "requestId"));
    refresh();
    return { message: "Dismissed." };
  });
}
