import type { PanelKind } from "@/modules/pages/content-options";

import { nearestColor } from "./nearest-color";

const CONFLUENCE_PANELS: Record<string, PanelKind> = {
  information: "info",
  info: "info",
  note: "warning",
  warning: "error",
  error: "error",
  tip: "success",
  success: "success",
};

const HEX = /^#[0-9a-f]{6}$/i;

const MAX_EMBEDDED = 50;

/** An image written into the text itself. */
function embeddedImage(address: string): File | undefined {
  const match = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(address);
  if (!match) return undefined;
  try {
    const text = atob(match[2].replace(/\s/g, ""));
    const bytes = Uint8Array.from(text, (character) => character.charCodeAt(0));
    return new File([bytes], "image.png", { type: match[1].toLowerCase() });
  } catch {
    return undefined;
  }
}

/** Whether HTML holds images and no text, as when one image is copied from a site. */
export function isOnlyImages(html: string): boolean {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return body.textContent?.trim() === "" && body.querySelector("img") !== null;
}

/** Any way of writing a color as #rrggbb. Undefined if it isn't one, or is see-through. */
function readColors(): (value: string) => string | undefined {
  const context = window.document.createElement("canvas").getContext("2d");
  return (value) => {
    if (!context || !value) return undefined;
    // An unreadable color leaves the one before, so two different ones tell them apart.
    const results = ["#000000", "#ffffff"].map((start) => {
      context.fillStyle = start;
      context.fillStyle = value;
      return String(context.fillStyle);
    });
    return results[0] === results[1] && HEX.test(results[0]) ? results[0] : undefined;
  };
}

/** Colors become the nearest the editor has. */
function convertColors(body: HTMLElement): void {
  const read = readColors();
  for (const element of [...body.querySelectorAll<HTMLElement>("span, font")]) {
    const style = element.getAttribute("style") ?? "";
    const marker = /mso-highlight:\s*([a-z]+)/i.exec(style)?.[1];
    const text = read(element.style.color || element.getAttribute("color") || "");
    const back = read(marker ?? "") ?? read(element.style.backgroundColor);
    const wanted = {
      // Links have a color of their own.
      "data-text-color": text && !element.closest("a") ? nearestColor(text, "text") : undefined,
      "data-highlight": back ? nearestColor(back, "background") : undefined,
    };
    for (const [name, color] of Object.entries(wanted)) {
      if (!color) continue;
      // Inside, so the element's own bold or italic is still read.
      const inner = body.ownerDocument.createElement("span");
      inner.setAttribute(name, color);
      inner.append(...element.childNodes);
      element.append(inner);
    }
  }
  for (const cell of body.querySelectorAll<HTMLElement>("td, th")) {
    const back = read(cell.style.backgroundColor || cell.getAttribute("bgcolor") || "");
    const color = back && nearestColor(back, "background");
    if (color) cell.setAttribute("data-cell-color", color);
  }
}

/** Headings that Word writes as paragraphs. */
function convertWordHeadings(body: HTMLElement): void {
  for (const paragraph of [...body.querySelectorAll("p")]) {
    const level = paragraph.classList.contains("MsoTitle")
      ? 1
      : paragraph.classList.contains("MsoSubtitle")
        ? 2
        : paragraph.getAttribute("role") === "heading"
          ? Math.min(Math.max(Number(paragraph.getAttribute("aria-level")) || 1, 1), 4)
          : undefined;
    if (level) rename(paragraph, `h${level}`);
  }
}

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
export function convertPastedHtml(html: string): { html: string; images: number; files: File[] } {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // Copied inside an editor of ours, so it is already right.
  if (body.querySelector("[data-pm-slice]")) return { html, images: 0, files: [] };

  body.querySelectorAll("script, style, meta, link, title, template, object, iframe, svg").forEach((item) => item.remove());
  // Only images inside the text itself. Nothing is fetched from anywhere.
  const files: File[] = [];
  let images = 0;
  for (const image of body.querySelectorAll("img")) {
    const file = embeddedImage(image.getAttribute("src") ?? "");
    if (file && files.length < MAX_EMBEDDED) files.push(file);
    else images += 1;
    image.remove();
  }

  // Google Docs wraps everything in bold that isn't.
  // Read as a style, because Word's real bold has "mso-bidi-font-weight:normal".
  for (const wrapper of [...body.querySelectorAll<HTMLElement>("b")]) {
    if (["normal", "400"].includes(wrapper.style.fontWeight)) {
      wrapper.replaceWith(...wrapper.childNodes);
    }
  }
  convertWordLists(body);
  convertWordHeadings(body);
  convertColors(body);
  convertPanels(body);
  convertCode(body);
  convertStatuses(body);
  convertTasks(body);
  body.querySelectorAll("h5, h6").forEach((heading) => rename(heading, "h4"));
  // Lists placed straight inside lists belong to the item before.
  for (const list of [...body.querySelectorAll("ul > ul, ul > ol, ol > ul, ol > ol")]) {
    if (list.previousElementSibling?.tagName === "LI") list.previousElementSibling.append(list);
  }
  return { html: body.innerHTML, images, files };
}
