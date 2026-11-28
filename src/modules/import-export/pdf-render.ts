import { readFileSync } from "node:fs";
import path from "node:path";

import pdfmake from "pdfmake";

// Noto Sans and Noto Sans Mono, under the SIL Open Font License (assets/fonts/OFL.txt). They cover
// Latin, Greek and Cyrillic. Other scripts show as empty boxes (C2).
const FONT_DIRECTORY = path.join(process.cwd(), "assets", "fonts");

let ready = false;

function prepare(): void {
  if (ready) return;
  const font = (name: string) => readFileSync(path.join(FONT_DIRECTORY, `${name}.ttf`));
  const mono = font("NotoSansMono-Regular");
  pdfmake.setFonts({
    NotoSans: {
      normal: font("NotoSans-Regular"),
      bold: font("NotoSans-Bold"),
      italics: font("NotoSans-Italic"),
      bolditalics: font("NotoSans-BoldItalic"),
    },
    NotoSansMono: { normal: mono, bold: mono, italics: mono, bolditalics: mono },
  });
  // Fonts and pictures are given as bytes. Nothing in a document may make pdfmake read a file or
  // fetch an address.
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy(() => false);
  ready = true;
}

export async function renderPdf(definition: Record<string, unknown>): Promise<Buffer> {
  prepare();
  return pdfmake.createPdf(definition).getBuffer();
}
