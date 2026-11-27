import { z } from "zod";

import { AppError } from "@/infrastructure/errors/app-error";
import { withoutCommentMarks } from "@/modules/comments/anchors";
import { visitContent, type PageContent } from "@/modules/pages/content";

// Rules for templates that need no database.

export const MAX_TEMPLATE_NAME = 100;
export const MAX_TEMPLATE_DESCRIPTION = 300;
/** In each scope (D21). */
export const MAX_TEMPLATES = 200;

const cleaned = (value: string) => value.normalize("NFC").replace(/[\p{C}]+/gu, " ").trim();

export const templateNameInput = z
  .string()
  .max(1000)
  .transform(cleaned)
  .pipe(z.string().min(1).max(MAX_TEMPLATE_NAME));

export const templateDescriptionInput = z
  .string()
  .max(3000)
  .transform(cleaned)
  .pipe(z.string().max(MAX_TEMPLATE_DESCRIPTION));

/** Files belong to pages, so templates hold none, and no inline comment threads (D16). */
export function assertTemplateContent(content: PageContent): PageContent {
  visitContent(content, (node) => {
    if (node.type === "media") throw new AppError("validation_failed");
    if (node.type === "text" && node.marks?.some((mark) => mark.type === "comment")) {
      throw new AppError("validation_failed");
    }
  });
  return content;
}

/**
 * A page's content as a template: each file becomes an empty paragraph, which fits wherever a
 * file can be, and comment highlights are left out (D17). Says how many files were left out.
 */
export function asTemplateContent(content: PageContent): { content: PageContent; leftOut: number } {
  let leftOut = 0;
  const copy = withoutCommentMarks(structuredClone(content));
  const step = (node: { content?: unknown[] }) => {
    node.content = node.content?.map((child) => {
      const block = child as { type: string; content?: unknown[] };
      if (block.type === "media") {
        leftOut += 1;
        return { type: "paragraph" };
      }
      if (Array.isArray(block.content)) step(block);
      return block;
    });
  };
  step(copy);
  return { content: copy, leftOut };
}
