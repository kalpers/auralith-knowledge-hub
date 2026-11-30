"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { isEmailEnabled } from "@/config/runtime";
import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { storeOpenDraft } from "@/modules/collaboration/store-open-draft";
import { fileNameInput } from "@/modules/files/file-rules";
import { purgeFile, restoreFile } from "@/modules/files/file-trash";
import { copyFileToPage, getFileViews, renameFile, trashFile } from "@/modules/files/files";
import { dismissAccessRequest, requestAccess } from "@/modules/pages/access-requests";
import { discardDraft, previewDiscard, recoverDraft } from "@/modules/pages/discarded-drafts";
import {
  copyPage,
  createPage,
  getPageTitles,
  MoveNeedsConfirmationError,
  movePage,
  publishPage,
} from "@/modules/pages/pages";
import { pagePath } from "@/modules/pages/page-path";
import { findPeopleForPage, getPeopleNames } from "@/modules/pages/page-people";
import { removeRestriction, setRestriction } from "@/modules/pages/restrictions";
import { titleInput } from "@/modules/pages/titles";
import { purgePage, restorePage, trashPage } from "@/modules/pages/trash";
import { clearVerification, markPageOutdated, verifyPage } from "@/modules/pages/verification";
import { outdatedReasonInput } from "@/modules/pages/verification-rules";
import { parseTemplateChoice } from "@/modules/templates/templates";
import { MoveBlockedError, movePageToSpace, TitleClashError } from "@/workflows/move-page";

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
  not_found: "Not found or no access. The template may have been deleted.",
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
      template: parseTemplateChoice(text(form, "template")),
    });
    refresh();
    return { message: "Page created.", path: `${pagePath({ spaceId, slug })}/edit` };
  }, titleTaken);
}

const publishInput = z.object({
  pageId: z.uuid(),
  spaceId: z.uuid(),
  note: noteInput,
  key: keyInput,
});

export async function publishPageAction(input: unknown) {
  return runAction(
    async (actor) => {
      const { spaceId, note, ...publish } = publishInput.parse(input);
      await storeOpenDraft(getDatabase(), actor, publish.pageId);
      const { slug } = await publishPage(getDatabase(), actor, { ...publish, note: note || null });
      refresh();
      return { message: "Published.", path: pagePath({ spaceId, slug }) };
    },
    {
      conflict: "Not published. The title can't be used, or there is nothing to publish.",
      validation_failed: 
        "Not published. Check the title, that the page isn't too long, that embeds are from allowed sites, and that files belong to this page.",
    },
  );
}

const peopleInput = z.object({
  pageId: z.uuid(),
  query: z.string().max(100),
  for: z.enum(["editing", "commenting"]).optional(),
});

/** For the include page macro's settings. Pages the actor can't view aren't named. */
export async function pageTitlesAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    pages: await getPageTitles(getDatabase(), actor, z.array(z.uuid()).max(20).parse(input)),
  }));
}

/** For mentions and tasks. */
export async function findPeopleAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    people: await findPeopleForPage(getDatabase(), actor, peopleInput.parse(input)),
  }));
}

const namesInput = z.object({ pageId: z.uuid(), userIds: z.array(z.uuid()).max(500) });

export async function peopleNamesAction(input: unknown) {
  return runAction(async (actor) => {
    const names = await getPeopleNames(getDatabase(), actor, namesInput.parse(input));
    return { message: "", people: Object.entries(names).map(([id, name]) => ({ id, name })) };
  });
}

const referenceInput = z.object({
  fileId: z.uuid(),
  number: z.int().min(1).max(1_000_000),
});
const viewsInput = z.object({ pageId: z.uuid(), references: z.array(referenceInput).max(500) });

/** For files in the text being edited. */
export async function fileViewsAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    files: await getFileViews(getDatabase(), actor, viewsInput.parse(input)),
  }));
}

const copyFileInput = referenceInput.extend({ pageId: z.uuid() });

/** For a file pasted from another page. */
export async function copyFileToPageAction(input: unknown) {
  return runAction(async (actor) => ({
    message: "",
    files: [await copyFileToPage(getDatabase(), actor, copyFileInput.parse(input))],
  }));
}

const badName = "Use a name of up to 200 characters, without slashes.";

export async function renameFileAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      await renameFile(getDatabase(), actor, {
        fileId: id(form, "fileId"),
        name: fileNameInput.parse(text(form, "name")),
        expectedVersion: versionInput.parse(text(form, "version")),
      });
      refresh();
      return { message: "Renamed." };
    },
    {
      conflict: "The name is in use on this page, or the file was changed. Reload and try again.",
      validation_failed: badName,
    },
  );
}

export async function trashFileAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await trashFile(getDatabase(), actor, {
      fileId: id(form, "fileId"),
      expectedVersion: versionInput.parse(text(form, "version")),
    });
    refresh();
    return { message: "Moved to the trash." };
  }, changed);
}

export async function restoreFileAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const name = text(form, "name").trim();
      await restoreFile(getDatabase(), actor, {
        spaceId: id(form, "spaceId"),
        fileId: id(form, "fileId"),
        newName: name ? fileNameInput.parse(name) : undefined,
      });
      refresh();
      return { message: "Restored." };
    },
    { conflict: "Its name is in use on the page now. Enter a new one.", validation_failed: badName },
  );
}

export async function purgeFileAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await purgeFile(getDatabase(), actor, {
      spaceId: id(form, "spaceId"),
      fileId: id(form, "fileId"),
    });
    refresh();
    return { message: "Deleted." };
  });
}

const changedByOthers = {
  conflict: "Someone else changed this draft, or there is nothing to discard. Try again.",
};

export async function previewDiscardAction(pageId: unknown) {
  return runAction(async (actor) => {
    const id = z.uuid().parse(pageId);
    await storeOpenDraft(getDatabase(), actor, id);
    return { message: "", people: await previewDiscard(getDatabase(), actor, id) };
  });
}

const discardInput = z.object({
  pageId: z.uuid(),
  confirmedUserIds: z.array(z.uuid()).max(1000),
});

export async function discardDraftAction(input: unknown) {
  return runAction(async (actor) => {
    const discard = discardInput.parse(input);
    await storeOpenDraft(getDatabase(), actor, discard.pageId);
    await discardDraft(getDatabase(), actor, discard);
    refresh();
    return { message: "Discarded." };
  }, changedByOthers);
}

export async function recoverDraftAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const pageId = id(form, "pageId");
    await storeOpenDraft(getDatabase(), actor, pageId);
    await recoverDraft(getDatabase(), actor, { pageId, discardedId: id(form, "discardedId") });
    refresh();
    return { message: "Recovered. It is the draft again." };
  }, { validation_failed: "This draft can't be recovered." });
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

/** Moves a page and the pages below it to another space (2.4, 2.10). */
export async function movePageToSpaceAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  // Said in full, as they name only pages the mover can view (D10, C4).
  let refusal: string | undefined;
  const state = await runAction(
    async (actor) => {
      // New titles arrive as title:<page ID>. Empty ones keep the title.
      const titles: Record<string, string> = {};
      for (const [name, value] of form.entries()) {
        if (!name.startsWith("title:") || typeof value !== "string" || !value.trim()) continue;
        titles[z.uuid().parse(name.slice("title:".length))] = titleInput.parse(value);
      }
      try {
        const { path } = await movePageToSpace(getDatabase(), actor, {
          pageId: id(form, "pageId"),
          spaceId: id(form, "spaceId"),
          parentId: optionalId(form, "parentId"),
          titles,
          key: keyInput.parse(text(form, "key")),
        });
        refresh();
        return { message: "Moved.", path };
      } catch (error) {
        if (error instanceof TitleClashError) {
          refusal = `These titles are used there. Give them new ones: ${error.clashes.map(({ title }) => title).join(", ")}`;
        }
        if (error instanceof MoveBlockedError) refusal = "Some pages below this one can't be moved by you.";
        throw error;
      }
    },
    {
      not_found: "That place can't be used.",
      forbidden: "You can't move this page there.",
      validation_failed: "Use titles of up to 200 characters, with at least one letter or digit.",
    },
  );
  return state.status === "failed" && refusal ? { status: "failed", message: refusal } : state;
}

export async function copyPageAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const { path } = await copyPage(getDatabase(), actor, {
      pageId: id(form, "pageId"),
      spaceId: text(form, "spaceId") ? id(form, "spaceId") : undefined,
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
    await removeRestriction(getDatabase(), actor, {
      restrictionId: id(form, "restrictionId"),
      emailEnabled: isEmailEnabled(),
    });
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
        emailEnabled: isEmailEnabled(),
      });
    }
    return { message: "If there is a page here, your request was sent." };
  }, {}, { person: "share" });
}

export async function dismissRequestAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await dismissAccessRequest(getDatabase(), actor, id(form, "requestId"));
    refresh();
    return { message: "Dismissed." };
  });
}

const verifyMessages = {
  validation_failed: "Choose a date from tomorrow to 3 years ahead, and an owner who can edit the page.",
  conflict: "Publish the page before verifying it.",
};

export async function verifyPageAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    const owner = text(form, "ownerUserId");
    await verifyPage(getDatabase(), actor, {
      pageId: id(form, "pageId"),
      validUntil: z.iso.date().parse(text(form, "validUntil")),
      ownerUserId: owner ? z.uuid().parse(owner) : undefined,
    });
    refresh();
    return { message: "Verified." };
  }, verifyMessages);
}

export async function markOutdatedAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      await markPageOutdated(getDatabase(), actor, {
        pageId: id(form, "pageId"),
        reason: outdatedReasonInput.parse(text(form, "reason")),
      });
      refresh();
      return { message: "Marked Outdated." };
    },
    { ...verifyMessages, validation_failed: "Use a reason of up to 300 characters." },
  );
}

export async function clearVerificationAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await clearVerification(getDatabase(), actor, { pageId: id(form, "pageId") });
    refresh();
    return { message: "The tag was removed." };
  });
}
