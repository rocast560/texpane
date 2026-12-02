import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type PdfDoc = pdfjs.PDFDocumentProxy;

export interface Loading {
  promise: Promise<PdfDoc>;
  cancel(): void;
}

/** Opens a PDF from a copy of the bytes (pdf.js detaches the buffer it is given). */
export function loadPdf(bytes: Uint8Array): Loading {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  return {
    promise: task.promise,
    cancel: () => void task.destroy().catch(() => undefined),
  };
}

export type ZoomSpec = { fit: true } | { fit: false; scale: number };

export interface RenderResult {
  /** Detached element holding one wrapper per page; the caller swaps it in. */
  pages: HTMLElement[];
  scale: number;
}

/**
 * Renders every page to a canvas. Returns null when `isStale()` turns true so a
 * newer render can take over without the caller touching the DOM.
 */
export async function renderPages(
  doc: PdfDoc,
  availableWidth: number,
  zoom: ZoomSpec,
  isStale: () => boolean,
): Promise<RenderResult | null> {
  const dpr = window.devicePixelRatio || 1;
  const pages: HTMLElement[] = [];
  let scale = zoom.fit ? 1 : zoom.scale;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    if (isStale()) return null;
    if (n === 1 && zoom.fit) {
      const base = page.getViewport({ scale: 1 });
      scale = Math.max(0.2, availableWidth / base.width);
    }
    const viewport = page.getViewport({ scale: scale * dpr });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available');
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    if (isStale()) return null;
    const wrap = document.createElement('div');
    wrap.className = 'pdf-page';
    wrap.appendChild(canvas);
    pages.push(wrap);
  }
  return { pages, scale };
}
