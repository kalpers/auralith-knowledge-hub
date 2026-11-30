import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { parseContent, visitContent } from "@/modules/pages/content";
import { editorExtensions } from "@/modules/pages/editor-extensions";

import { STARTER_KEYS } from "./starter-keys";
import { STARTERS } from "./starters";
import {
  asTemplateContent,
  assertTemplateContent,
  templateDescriptionInput,
  templateNameInput,
} from "./template-rules";
import { parseTemplateChoice } from "./templates";

const ID = "7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1";
const doc = (...content: unknown[]) => parseContent({ type: "doc", content });
const p = (text: string, marks?: unknown[]) => ({
  type: "paragraph",
  content: [{ type: "text", text, ...(marks && { marks }) }],
});
const media = {
  type: "media",
  attrs: { fileId: ID, number: 1, shown: "image" },
};

describe("starter templates (11.2)", () => {
  it("has the ten, each valid content the editor can open", () => {
    expect(STARTER_KEYS).toEqual([
      "meeting-notes",
      "how-to",
      "policy",
      "project-plan",
      "decision",
      "troubleshooting",
      "retrospective",
      "requirements",
      "runbook",
      "status-report",
    ]);
    const schema = getSchema(editorExtensions);
    for (const key of STARTER_KEYS) {
      const { name, description, content } = STARTERS[key];
      expect(name.length).toBeGreaterThan(0);
      expect(description.length).toBeLessThanOrEqual(300);
      const parsed = parseContent(content);
      expect(parsed).toEqual(content);
      expect(() => assertTemplateContent(parsed)).not.toThrow();
      schema.nodeFromJSON(parsed).check();
    }
  });

  it("uses no branding from elsewhere", () => {
    const text = JSON.stringify(STARTERS).toLowerCase();
    for (const word of ["confluence", "atlassian", "jira"])
      expect(text).not.toContain(word);
  });
});

describe("template rules", () => {
  it("cleans names and descriptions", () => {
    expect(templateNameInput.parse("  Weekly\u0007 sync  ")).toBe(
      "Weekly  sync",
    );
    expect(() => templateNameInput.parse("   ")).toThrow();
    expect(() => templateNameInput.parse("x".repeat(101))).toThrow();
    expect(templateDescriptionInput.parse("")).toBe("");
    expect(() => templateDescriptionInput.parse("x".repeat(301))).toThrow();
  });

  it("refuses files and comment threads in a template (D16)", () => {
    expect(() => assertTemplateContent(doc(media))).toThrow("not valid");
    expect(() =>
      assertTemplateContent(
        doc(p("a", [{ type: "comment", attrs: { threadId: ID } }])),
      ),
    ).toThrow("not valid");
    expect(() =>
      assertTemplateContent(doc(p("a"), { type: "fileList" })),
    ).not.toThrow();
  });

  it("leaves files and threads out of a page saved as a template (D17)", () => {
    const page = doc(
      p("keep", [{ type: "comment", attrs: { threadId: ID } }]),
      media,
      { type: "expand", attrs: { title: "" }, content: [media] },
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [{ type: "tableCell", content: [media] }],
          },
        ],
      },
    );
    const { content, leftOut } = asTemplateContent(page);
    expect(leftOut).toBe(3);
    expect(() => assertTemplateContent(parseContent(content))).not.toThrow();
    let text = "";
    visitContent(content, (node) => {
      if (node.type === "text") text += node.text;
    });
    expect(text).toBe("keep");
    // The page itself is unchanged.
    expect(JSON.stringify(page)).toContain('"media"');
  });

  it("reads a template choice, refusing anything else", () => {
    expect(parseTemplateChoice("")).toBeUndefined();
    expect(parseTemplateChoice("starter:policy")).toEqual({
      kind: "starter",
      key: "policy",
    });
    expect(parseTemplateChoice(`template:${ID}`)).toEqual({
      kind: "template",
      id: ID,
    });
    for (const bad of [
      "starter:other",
      "template:../x",
      "page:1",
      "template",
    ]) {
      expect(() => parseTemplateChoice(bad)).toThrow();
    }
  });
});
