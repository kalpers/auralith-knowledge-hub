import type { PageContent } from "@/modules/pages/content";

import type { StarterKey } from "./starter-keys";

// The ten starter templates (11.2, D18), written for Auralith Knowledge Hub. Checked against the content schema
// by a test. A page made from one is a copy (11.3).

type Json = Record<string, unknown>;

const text = (value: string, ...marks: Json[]): Json =>
  marks.length > 0
    ? { type: "text", text: value, marks }
    : { type: "text", text: value };
const bold = { type: "bold" };
const p = (...content: (string | Json)[]): Json =>
  content.length === 0
    ? { type: "paragraph" }
    : {
        type: "paragraph",
        content: content.map((part) =>
          typeof part === "string" ? text(part) : part,
        ),
      };
const h = (level: 1 | 2 | 3, value: string): Json => ({
  type: "heading",
  attrs: { level },
  content: [text(value)],
});
const bullets = (...items: string[]): Json => ({
  type: "bulletList",
  content: items.map((item) => ({ type: "listItem", content: [p(item)] })),
});
const numbered = (...items: string[]): Json => ({
  type: "orderedList",
  attrs: { start: 1 },
  content: items.map((item) => ({ type: "listItem", content: [p(item)] })),
});
const tasks = (...items: string[]): Json => ({
  type: "taskList",
  content: items.map((item) => ({
    type: "taskItem",
    attrs: { checked: false },
    content: [p(item)],
  })),
});
const panel = (
  kind: "info" | "success" | "warning" | "error",
  ...content: Json[]
): Json => ({
  type: "panel",
  attrs: { kind },
  content,
});
const status = (
  label: string,
  color: "gray" | "red" | "yellow" | "green" | "blue" | "purple",
): Json => ({
  type: "status",
  attrs: { label, color },
});
const cell = (value: string | Json, header = false): Json => ({
  type: header ? "tableHeader" : "tableCell",
  // Text, or a paragraph already made.
  content: [
    typeof value === "string" ? (value === "" ? p() : p(value)) : value,
  ],
});
const table = (headers: string[], ...rows: (string | Json)[][]): Json => ({
  type: "table",
  content: [
    { type: "tableRow", content: headers.map((value) => cell(value, true)) },
    ...rows.map((values) => ({
      type: "tableRow",
      content: values.map((value) => cell(value)),
    })),
  ],
});
const doc = (...content: Json[]) =>
  ({ type: "doc", content }) as unknown as PageContent;
const toc = { type: "tableOfContents", attrs: { maxLevel: 2 } };

export type Starter = {
  name: string;
  description: string;
  content: PageContent;
};

export const STARTERS: Record<StarterKey, Starter> = {
  "meeting-notes": {
    name: "Meeting notes",
    description:
      "Who came, what was talked about, what was decided and who does what next.",
    content: doc(
      table(["Date", "Organizer", "Attending"], ["", "", ""]),
      h(2, "Goals"),
      bullets("What this meeting should settle"),
      h(2, "Discussion"),
      table(["Topic", "Who", "Notes"], ["", "", ""], ["", "", ""]),
      h(2, "Decisions"),
      bullets("What was agreed, and why"),
      h(2, "Next steps"),
      tasks("Action, with a person and a due date"),
    ),
  },
  "how-to": {
    name: "How-to guide",
    description:
      "Steps someone can follow to get one task done, with what they need first.",
    content: doc(
      p("A sentence on what this guide helps you do, and who it is for."),
      h(2, "Before you start"),
      bullets("Access or tools you need", "Anything to check first"),
      h(2, "Steps"),
      numbered("First step", "Second step", "Third step"),
      panel(
        "info",
        p(
          text("Tip: ", bold),
          "Add a screenshot or an example where a step could be misread.",
        ),
      ),
      h(2, "If something goes wrong"),
      p("Where to look, or whom to ask."),
      h(2, "Related pages"),
      {
        type: "labelPages",
        attrs: { labels: ["how-to"], scope: "space", limit: 10 },
      },
    ),
  },
  policy: {
    name: "Policy",
    description:
      "A rule people must follow, who it covers, who owns it and when it is reviewed.",
    content: doc(
      table(
        ["Status", "Owner", "Takes effect", "Next review"],
        [
          { type: "paragraph", content: [status("Draft", "yellow")] } as Json,
          "",
          "",
          "",
        ],
      ),
      toc,
      h(2, "Purpose"),
      p("Why this policy exists and what it protects."),
      h(2, "Who it applies to"),
      p("The people, teams or systems covered, and any exceptions."),
      h(2, "The policy"),
      numbered("Each requirement, stated plainly"),
      h(2, "Responsibilities"),
      table(["Role", "Responsible for"], ["", ""]),
      h(2, "Exceptions"),
      p("How to ask for one, and who decides."),
      panel("warning", p("Say what happens if the policy isn't followed.")),
      h(2, "Change history"),
      p("The page history lists every published change."),
    ),
  },
  "project-plan": {
    name: "Project plan",
    description:
      "Goals, scope, people, milestones and risks for a piece of work.",
    content: doc(
      table(
        ["Status", "Lead", "Target date"],
        [
          { type: "paragraph", content: [status("Planning", "blue")] } as Json,
          "",
          "",
        ],
      ),
      h(2, "Why we're doing this"),
      p("The problem, and what changes for people when it's solved."),
      h(2, "Goals"),
      bullets("A goal you can tell is met"),
      h(2, "Not in scope"),
      bullets("What this project won't do"),
      h(2, "Milestones"),
      table(
        ["Milestone", "Owner", "Due", "Status"],
        ["", "", "", ""],
        ["", "", "", ""],
      ),
      h(2, "Risks"),
      table(
        ["Risk", "Likelihood", "Impact", "What we'll do"],
        ["", "", "", ""],
      ),
      h(2, "Tasks"),
      tasks("First task"),
      h(2, "Pages in this project"),
      { type: "childPages", attrs: { depth: 2 } },
    ),
  },
  decision: {
    name: "Decision record",
    description: "One decision, the options considered and why one was chosen.",
    content: doc(
      table(
        ["Status", "Decided by", "Date"],
        [
          { type: "paragraph", content: [status("Open", "gray")] } as Json,
          "",
          "",
        ],
      ),
      h(2, "What needs deciding"),
      p("The question, and why it needs an answer now."),
      h(2, "Options"),
      table(["Option", "For", "Against"], ["", "", ""], ["", "", ""]),
      h(2, "Decision"),
      panel("success", p("The option chosen, and the main reason.")),
      h(2, "What follows"),
      bullets("What changes because of this decision"),
    ),
  },
  troubleshooting: {
    name: "Troubleshooting",
    description:
      "A problem people run into, how to recognize it and how to fix it.",
    content: doc(
      h(2, "Problem"),
      p("What people see: messages, symptoms, when it happens."),
      h(2, "Cause"),
      p("Why it happens, if known."),
      h(2, "Solution"),
      numbered("First thing to try", "Next thing to try"),
      panel(
        "error",
        p(
          text("Still not working? ", bold),
          "Say whom to contact and what to send them.",
        ),
      ),
      h(2, "Similar problems"),
      {
        type: "labelPages",
        attrs: { labels: ["troubleshooting"], scope: "space", limit: 10 },
      },
    ),
  },
  retrospective: {
    name: "Retrospective",
    description:
      "A look back at a stretch of work: what helped, what got in the way and what to try next.",
    content: doc(
      table(["Period", "Facilitator", "Taking part"], ["", "", ""]),
      h(2, "What went well"),
      bullets("Something worth keeping"),
      h(2, "What got in the way"),
      bullets("Something that slowed the team down"),
      h(2, "What to try next"),
      tasks("One change, with a person who will see it through"),
    ),
  },
  requirements: {
    name: "Requirements",
    description:
      "What a piece of work must do, for whom, and how everyone will know it is done.",
    content: doc(
      table(
        ["Owner", "Status", "Target date"],
        ["", p(status("Draft", "gray")), ""],
      ),
      toc,
      h(2, "Background"),
      p("The problem, who has it and why it matters now."),
      h(2, "Goals"),
      bullets("An outcome the work must reach"),
      h(2, "Out of scope"),
      bullets("Something this work will not cover"),
      h(2, "Requirements"),
      table(["Requirement", "Why", "Priority"], ["", "", ""], ["", "", ""]),
      h(2, "Open questions"),
      tasks("A question, with a person who will answer it"),
    ),
  },
  runbook: {
    name: "Runbook",
    description:
      "How to operate a service: checks, routine tasks and what to do when something breaks.",
    content: doc(
      table(["Service", "Owner", "Escalation contact"], ["", "", ""]),
      panel(
        "warning",
        p(
          text("Before you start: ", bold),
          "Say what access is needed and what must not be touched.",
        ),
      ),
      h(2, "Health checks"),
      bullets("How to tell the service is working"),
      h(2, "Routine tasks"),
      numbered("First step", "Next step"),
      h(2, "When something goes wrong"),
      table(["Symptom", "Likely cause", "What to do"], ["", "", ""]),
      h(2, "Related pages"),
      {
        type: "labelPages",
        attrs: { labels: ["runbook"], scope: "space", limit: 10 },
      },
    ),
  },
  "status-report": {
    name: "Status report",
    description:
      "Where a piece of work stands, what changed since last time and what needs attention.",
    content: doc(
      table(
        ["Reporting period", "Overall status"],
        ["", p(status("On track", "green"))],
      ),
      h(2, "Summary"),
      p("Two or three sentences a busy reader can stop after."),
      h(2, "Done since last report"),
      bullets("Something finished"),
      h(2, "Coming next"),
      bullets("Something planned for the next period"),
      h(2, "Risks and help needed"),
      table(["Risk or request", "Impact", "Who can help"], ["", "", ""]),
    ),
  },
};
