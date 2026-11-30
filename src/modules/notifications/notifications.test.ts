import { describe, expect, it } from "vitest";

import type { PageContent } from "@/modules/pages/content";

import { notificationEmail, notificationText } from "./notification-text";
import { newlyNamed } from "./version-changes";

const ANN = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const T1 = "33333333-3333-4333-8333-333333333333";
const T2 = "44444444-4444-4444-8444-444444444444";

type Block = PageContent["content"][number];
const doc = (...content: Block[]): PageContent => ({ type: "doc", content });
const at = (...ids: string[]): Block => ({
  type: "paragraph",
  content: ids.map((userId) => ({ type: "mention" as const, attrs: { userId } })),
});
const task = (id: string, assigneeId?: string, checked = false, ...below: Block[]) => ({
  type: "taskItem" as const,
  attrs: { id, checked, ...(assigneeId && { assigneeId }) },
  content: [at(), ...below],
});
const tasks = (...content: ReturnType<typeof task>[]) =>
  ({ type: "taskList", content }) as unknown as Block;
const quote = (...content: Block[]) => ({ type: "blockquote", content }) as unknown as Block;

const named = (before: PageContent | undefined, after: PageContent) => {
  const { mentioned, assigned } = newlyNamed(before, after);
  return { mentioned: [...mentioned].sort(), assigned: [...assigned].sort() };
};
const none = { mentioned: [], assigned: [] };

describe("people newly named in a version", () => {
  it("are everyone in a first version", () => {
    expect(named(undefined, doc(at(ANN), tasks(task(T1, BOB))))).toEqual({ mentioned: [ANN], assigned: [BOB] });
    expect(named(undefined, doc(at()))).toEqual(none);
  });

  it("are not those whose mention moved, stayed or went", () => {
    expect(named(doc(at(ANN), at(BOB)), doc(at(BOB), quote(at(ANN))))).toEqual(none);
    expect(named(doc(at(ANN, ANN)), doc(at(ANN)))).toEqual(none);
  });

  it("are those mentioned again, wherever it is", () => {
    expect(named(doc(at(ANN)), doc(at(ANN), quote(at(ANN))))).toEqual({ mentioned: [ANN], assigned: [] });
    expect(named(doc(tasks(task(T1))), doc(tasks(task(T1, undefined, false, at(BOB)))))).toEqual({ mentioned: [BOB], assigned: [] });
  });

  it("are those given a task, new, changed or nested", () => {
    expect(named(doc(tasks(task(T1))), doc(tasks(task(T1, ANN)))).assigned).toEqual([ANN]);
    expect(named(doc(tasks(task(T1, ANN))), doc(tasks(task(T1, BOB)))).assigned).toEqual([BOB]);
    expect(named(doc(tasks(task(T1, ANN))), doc(tasks(task(T1, ANN, false, tasks(task(T2, BOB)))))).assigned).toEqual([BOB]);
    expect(named(doc(tasks(task(T1, ANN))), doc(tasks(task(T1, ANN), task(T2, ANN)))).assigned).toEqual([ANN]);
  });

  it("are not those whose task is done, reopened, moved or taken away", () => {
    expect(named(undefined, doc(tasks(task(T1, ANN, true)))).assigned).toEqual([]);
    expect(named(doc(tasks(task(T1, ANN, true))), doc(tasks(task(T1, ANN)))).assigned).toEqual([]);
    expect(named(doc(tasks(task(T1, ANN), task(T2, BOB))), doc(tasks(task(T2, BOB), task(T1, ANN)))).assigned).toEqual([]);
    expect(named(doc(tasks(task(T1, ANN))), doc(tasks(task(T1)))).assigned).toEqual([]);
  });
});

const notice = { kind: "mention" as const, actor: "Ann", requester: null, title: "Plan", spaceName: "Team" };

describe("the text of a notice", () => {
  it("says what happened for each kind", () => {
    const text = (change: object) => notificationText({ ...notice, ...change });
    expect(text({})).toBe("Ann mentioned you on Plan");
    expect(text({ kind: "task" })).toBe("Ann gave you a task on Plan");
    expect(text({ kind: "share" })).toBe("Ann shared Plan with you");
    expect(text({ kind: "published" })).toBe("Ann published changes to Plan");
    expect(text({ kind: "restriction_removed" })).toContain("Ann removed a restriction from Plan");
    expect(text({ kind: "access_requested", requester: "Ann" })).toBe("Ann asked for access to Plan in Team");
    expect(text({ kind: "access_requested", requester: "Bob" })).toBe("Ann asked for access for Bob to Plan in Team");
    expect(text({ kind: "access_requested", requester: "Bob", title: null })).toBe(
      "Ann asked for access for Bob to a restricted page in Team",
    );
  });

  it("keeps hostile names and titles on one line", () => {
    const hostile = `x${String.fromCharCode(13, 10)}Bcc: all@example.com${String.fromCharCode(0, 0x2028, 0x202e)}<b>`;
    for (const kind of ["mention", "task", "share", "published", "access_requested", "restriction_removed"] as const) {
      const { subject } = notificationEmail(
        { ...notice, kind, actor: hostile, requester: hostile, title: hostile, spaceName: hostile, note: null },
        { page: "https://x/", choices: "https://x/c" },
      );
      expect(subject).not.toMatch(/[^ -~]/);
    }
  });

  it("makes an email with links and the note, and nothing else", () => {
    const links = { page: "https://docs.example/p", choices: "https://docs.example/c" };
    expect(notificationEmail({ ...notice, kind: "share", note: "Please read\n<b>this</b>" }, links)).toEqual({
      subject: "Ann shared Plan with you",
      text: "Ann shared Plan with you.\n\nhttps://docs.example/p\n\nNote from Ann:\nPlease read\n<b>this</b>\n\nChoose which emails Auralith Knowledge Hub sends you:\nhttps://docs.example/c\n\n",
    });
    expect(notificationEmail({ ...notice, note: null }, links).text).not.toContain("Note");
  });
});
