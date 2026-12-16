import { buildPdfJsDocumentOptions, loadPdfJsForNode } from "../pdf/pdfjs_node.js";
import type { Span } from "./schedule.js";

type TextPosition = { str?: string; transform: number[]; width: number };
type Viewport = { convertToViewportPoint: (x: number, y: number) => number[] };
export function positionedText(viewport: Viewport, items: TextPosition[]) {
  const spans: Span[] = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    spans.push([item.str.trim(), Math.round(x), Math.round(y), Math.round(item.width)]);
  }
  return spans;
}

/** The caller selects the document and one-based pages. Only their text is
 * decoded. PDF.js may take ownership of the supplied byte array. */
export async function schedulePages(data: Uint8Array, requested: number[]) {
  const pages = new Map<number, Span[]>();
  const numbers = new Set(requested);
  if (!numbers.size || numbers.size > 32 || requested.some(n => !Number.isSafeInteger(n) || n < 1))
    throw Error("Select 1 to 32 schedule pages per batch");
  const pdfjs = await loadPdfJsForNode();
  const doc = await pdfjs.getDocument({ ...buildPdfJsDocumentOptions(data), isEvalSupported: false }).promise;
  try {
    for (const n of numbers) {
      if (n > doc.numPages) throw Error("Page outside document: " + n);
      const page = await doc.getPage(n);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const spans = positionedText(viewport, (await page.getTextContent()).items);
        if (!spans.length) throw Error("No selectable text on page " + n);
        pages.set(n, spans);
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}
