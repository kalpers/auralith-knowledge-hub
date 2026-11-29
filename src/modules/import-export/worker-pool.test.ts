import { monitorEventLoopDelay } from "node:perf_hooks";

import { describe, expect, it } from "vitest";

import { ImportRefusedError, readUploads } from "./import-plan";
import { drawPdfInWorker, readUploadsInWorker, WorkTooLongError } from "./worker-pool";
import { ZipRefusedError } from "./zip";

// The worker threads of D25. Each test starts from the same pool, as the web process does.

const encode = (text: string) => new TextEncoder().encode(text);
const line = "A paragraph with *emphasis*, **bold** and a [link](other.md), plus `code`.\n\n";
const markdownOf = (kilobytes: number) => encode(line.repeat(Math.ceil((kilobytes * 1024) / line.length)));

describe("worker threads (D25)", () => {
  it("reads uploads as reading them here would", async () => {
    const uploads = [
      { name: "Guide.md", bytes: encode("# The guide\n\nSee [step](Guide/Step.md).") },
      { name: "Other.md", bytes: encode("Text with ![a picture](p.png)") },
      { name: "p.png", bytes: new Uint8Array([1, 2, 3]) },
    ];
    expect(await readUploadsInWorker(uploads, 1_000_000)).toEqual(readUploads(uploads, 1_000_000));
  }, 30_000);

  it("refuses with the same errors as reading here", async () => {
    await expect(readUploadsInWorker([{ name: "a.png", bytes: encode("x") }], 1_000)).rejects.toBeInstanceOf(ImportRefusedError);
    await expect(readUploadsInWorker([{ name: "a.zip", bytes: encode("PK\u0003\u0004 broken") }], 1_000)).rejects.toBeInstanceOf(ZipRefusedError);
  }, 30_000);

  it("keeps this thread free while reading", async () => {
    const delay = monitorEventLoopDelay({ resolution: 10 });
    delay.enable();
    const started = performance.now();
    await readUploadsInWorker([{ name: "big.md", bytes: markdownOf(800) }], 10_000_000);
    const took = performance.now() - started;
    delay.disable();
    // Read here, the thread would be held for the whole read.
    expect(took).toBeGreaterThan(1_000);
    expect(delay.max / 1e6).toBeLessThan(400);
  }, 60_000);

  it("stops work that runs too long, and goes on working after", async () => {
    await expect(readUploadsInWorker([{ name: "big.md", bytes: markdownOf(400) }], 10_000_000, 0.05)).rejects.toBeInstanceOf(
      WorkTooLongError,
    );
    const plan = await readUploadsInWorker([{ name: "small.md", bytes: encode("# Small") }], 1_000);
    expect(plan.pages[0].title).toBe("Small");
  }, 60_000);

  it("runs more tasks than threads, each in turn", async () => {
    const plans = await Promise.all(
      Array.from({ length: 5 }, (_, index) => readUploadsInWorker([{ name: `${index}.md`, bytes: encode(`# Page ${index}`) }], 1_000)),
    );
    expect(plans.map((plan) => plan.pages[0].title)).toEqual(["Page 0", "Page 1", "Page 2", "Page 3", "Page 4"]);
  }, 60_000);

  it("draws a PDF, showing a damaged picture by its name", async () => {
    const bytes = await drawPdfInWorker({
      plan: { pages: [], exportedAt: new Date("2026-11-28T00:00:00Z"), exportedBy: "Someone" },
      paper: "A4",
      tree: false,
      baseUrl: "http://127.0.0.1:3100",
      pictures: [{ key: "file:1", bytes: new Uint8Array([1, 2, 3]) }],
    });
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe("%PDF-");
  }, 30_000);
});
