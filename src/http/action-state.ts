import type { CommentListing } from "@/modules/comments/listing";
import type { FoundIcon, PalettePack } from "@/modules/drawing-icons/drawing-icons";
import type { IconView } from "@/modules/drawing-icons/icon-tree";
import type { FileView } from "@/modules/files/file-views";
import type { quickFind } from "@/modules/search/search";

type QuickFound = Awaited<ReturnType<typeof quickFind>>;

export type ActionState =
  | { status: "idle" }
  | { status: "failed"; message: string; code?: string }
  | {
      status: "done";
      message: string;
      /** People to name before confirming. */
      people?: { id: string; name: string }[];
      /** What restoring a version can't bring back as it was. */
      lost?: { embeds: number; files: number };
      /** People and groups found, or who a share didn't reach. */
      groups?: { id: string; name: string }[];
      shared?: { withoutAccess: { id: string; name: string }[]; partlyWithoutAccess: string[] };
      /** What the editor shows of files. */
      files?: FileView[];
      /** A page's comments, as the editor shows them. */
      comments?: CommentListing;
      /** A page's labels, or labels to suggest. */
      labels?: string[];
      /** The version just saved, for saving again. */
      version?: number;
      /** Pages named, such as an included page. */
      pages?: { id: string; title: string; path: string }[];
      /** What quick find found. */
      quick?: QuickFound;
      /** The thread just started. */
      threadId?: string;
      /** Where to go next. */
      path?: string;
      /** The same request may be sent again, confirmed. */
      needsConfirmation?: boolean;
      /** Shown once. */
      link?: string;
      /** Shown once. */
      codes?: string[];
      /** Shown once. */
      setup?: { image: string; secret: string };
      /** Drawing icon packs for the palette, icons found in them, and icons to draw (Phase 22). */
      iconPacks?: PalettePack[];
      found?: FoundIcon[];
      more?: boolean;
      icons?: IconView[];
    };

export type FormAction = (previous: ActionState, form: FormData) => Promise<ActionState>;
