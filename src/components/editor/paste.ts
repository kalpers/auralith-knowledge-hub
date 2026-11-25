import type { PanelKind } from "@/modules/pages/content-options";

const CONFLUENCE_PANELS: Record<string, PanelKind> = {
  information: "info",
  info: "info",
  note: "warning",
  warning: "error",
  error: "error",
  tip: "success",
  success: "success",
};

function rename(element: Element, name: string): Element {
  const made = element.ownerDocument.createElement(name);
  for (const { name: key, value } of element.attributes) {
    if (/^(style|class|href|colspan|rowspan)$/.test(key)) made.setAttribute(key, value);
  }
  made.append(...element.childNodes);
  element.replaceWith(made);
  return made;
}

/** Word writes lists as paragraphs, with the marker and level in its own style rules. */
function convertWordLists(body: HTMLElement): void {
  const levelOf = (element: Element | null) => {
    const match = /mso-list:[^;]*\blevel(\d+)/i.exec(element?.getAttribute("style") ?? "");
    return match ? Math.min(Number(match[1]), 9) : 0;
  };
  for (const first of [...body.querySelectorAll("p")]) {
    if (!first.isConnected || levelOf(first) === 0) continue;
    const items: Element[] = [];
    for (let next: Element | null = first; levelOf(next) > 0; next = next!.nextElementSibling) {
      items.push(next!);
    }
    const marker = body.ownerDocument.createComment("");
    first.before(marker);
    const open: { level: number; list: Element }[] = [];
    let top: Element | undefined;
    for (const item of items) {
      const level = levelOf(item);
      const sign = [...item.querySelectorAll("span")].find((span) =>
        /mso-list:\s*ignore/i.test(span.getAttribute("style") ?? ""),
      );
      const numbered = /^\s*[\divxa-z]{1,4}[.)]/i.test(sign?.textContent ?? "");
      sign?.remove();
      while (open.length > 0 && open[open.length - 1].level > level) open.pop();
      if (open.length === 0 || open[open.length - 1].level < level) {
        const list = body.ownerDocument.createElement(numbered ? "ol" : "ul");
        const parent = open[open.length - 1]?.list.lastElementChild;
        if (parent) parent.append(list);
        else if (top) top.after(list);
        else marker.after(list);
        if (!parent) top = list;
        open.push({ level, list });
      }
      const entry = body.ownerDocument.createElement("li");
      const text = body.ownerDocument.createElement("p");
      text.append(...item.childNodes);
      entry.append(text);
      open[open.length - 1].list.append(entry);
      item.remove();
    }
    marker.remove();
  }
}

function convertPanels(body: HTMLElement): void {
  for (const panel of [...body.querySelectorAll(".confluence-information-macro, [data-panel-type]")]) {
    const kind =
      panel.getAttribute("data-panel-type") ??
      /confluence-information-macro-(information|note|warning|tip)/.exec(panel.className)?.[1] ??
      "info";
    panel.querySelectorAll(".confluence-information-macro-icon, [data-panel-icon]").forEach((icon) => icon.remove());
    const made = body.ownerDocument.createElement("div");
    made.setAttribute("data-panel", CONFLUENCE_PANELS[kind] ?? "info");
    made.append(...panel.childNodes);
    panel.replaceWith(made);
  }
}

function convertCode(body: HTMLElement): void {
  // Older code macros lay lines out as a table or as lines of elements.
  for (const block of [...body.querySelectorAll(".syntaxhighlighter, .code.panel, [data-code-block]")]) {
    if (!block.isConnected || block.querySelector("pre")) continue;
    const lines = [...block.querySelectorAll(".line")];
    const made = body.ownerDocument.createElement("pre");
    made.textContent = (lines.length > 0 ? lines.map((line) => line.textContent) : [block.textContent]).join("\n");
    block.replaceWith(made);
  }
}

function convertTasks(body: HTMLElement): void {
  for (const list of [...body.querySelectorAll("ul")]) {
    const items = [...list.children].filter((item) => item.tagName === "LI");
    const boxes = items.map((item) =>
      item.querySelector(":scope > input[type=checkbox], :scope > label > input[type=checkbox], :scope > p > input[type=checkbox]"),
    );
    const inline = list.classList.contains("inline-task-list");
    if (list.getAttribute("data-type") === "taskList") continue;
    if (items.length === 0 || (!inline && boxes.some((box) => !box))) continue;
    list.setAttribute("data-type", "taskList");
    items.forEach((item, index) => {
      const checked = boxes[index]?.hasAttribute("checked") || item.classList.contains("checked");
      boxes[index]?.remove();
      item.setAttribute("data-type", "taskItem");
      item.setAttribute("data-checked", String(checked));
    });
  }
}

function convertStatuses(body: HTMLElement): void {
  const colors: Record<string, string> = { neutral: "gray", success: "green", current: "blue", complete: "blue", moved: "yellow", error: "red", removed: "red" };
  for (const label of [...body.querySelectorAll("span.status-macro, span[data-node-type=status]")]) {
    const color =
      label.getAttribute("data-color") ??
      /aui-lozenge-(success|error|current|complete|moved)/.exec(label.className)?.[1] ??
      "gray";
    const made = body.ownerDocument.createElement("span");
    made.setAttribute("data-status", (label.textContent ?? "").trim().slice(0, 40) || "Status");
    made.setAttribute("data-color", colors[color] ?? color);
    label.replaceWith(made);
  }
}

/**
 * Makes pasted HTML from Word, Google Docs and Confluence into what the editor knows. The browser
 * reads it without running it or loading anything, and the editor drops whatever is left over.
 */
export function convertPastedHtml(html: string): { html: string; images: number } {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // Copied inside an editor of ours, so it is already right.
  if (body.querySelector("[data-pm-slice]")) return { html, images: 0 };

  body.querySelectorAll("script, style, meta, link, title, template, object, iframe, svg").forEach((item) => item.remove());
  const images = body.querySelectorAll("img").length;
  body.querySelectorAll("img").forEach((image) => image.remove());

  // Google Docs wraps everything in bold that isn't.
  for (const wrapper of [...body.querySelectorAll("b")]) {
    if (/font-weight:\s*(normal|400)/i.test(wrapper.getAttribute("style") ?? "")) {
      wrapper.replaceWith(...wrapper.childNodes);
    }
  }
  convertWordLists(body);
  convertPanels(body);
  convertCode(body);
  convertStatuses(body);
  convertTasks(body);
  body.querySelectorAll("h5, h6").forEach((heading) => rename(heading, "h4"));
  // Lists placed straight inside lists belong to the item before.
  for (const list of [...body.querySelectorAll("ul > ul, ul > ol, ol > ul, ol > ol")]) {
    if (list.previousElementSibling?.tagName === "LI") list.previousElementSibling.append(list);
  }
  return { html: body.innerHTML, images };
}
