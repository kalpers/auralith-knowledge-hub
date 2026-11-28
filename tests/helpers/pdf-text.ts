/** The text of each sheet of a PDF, as a reader would select it. */
export async function pdfText(bytes: Uint8Array): Promise<string[]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  const document = await task.promise;
  const sheets: string[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const { items } = await page.getTextContent();
    sheets.push(items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  await task.destroy();
  return sheets;
}

/** Link targets in a PDF: addresses, and named places inside it. */
export async function pdfLinks(bytes: Uint8Array): Promise<{ urls: string[]; inside: number }> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes) });
  const document = await task.promise;
  const urls: string[] = [];
  let inside = 0;
  for (let number = 1; number <= document.numPages; number += 1) {
    for (const annotation of await (await document.getPage(number)).getAnnotations()) {
      if (annotation.url) urls.push(annotation.url);
      else if (annotation.dest) inside += 1;
    }
  }
  await task.destroy();
  return { urls, inside };
}
