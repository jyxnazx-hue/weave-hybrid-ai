import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedPdfData {
  fullText: string;
  pageCount: number;
  pagePreviews: { pageNum: number; dataUrl: string; textSnippet: string }[];
}

export async function extractPdfContentAndVisuals(
  file: File,
  onPageProgress?: (pageNum: number, total: number) => void
): Promise<ExtractedPdfData> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const pageCount = pdf.numPages;
  const pageTexts: string[] = [];
  const pagePreviews: { pageNum: number; dataUrl: string; textSnippet: string }[] = [];

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    onPageProgress?.(pageNum, pageCount);
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const strings = textContent.items
      .map((item) => ('str' in item ? item.str : ''))
      .filter(Boolean);
    const joined = strings.join(' ').replace(/\s+/g, ' ').trim();
    pageTexts.push(`[Page ${pageNum}]\n${joined}`);

    // Render crisp thumbnail preview of the page (captures diagrams/figures)
    if (pageNum <= 4) {
      const viewport = page.getViewport({ scale: 0.75 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        pagePreviews.push({
          pageNum,
          dataUrl: canvas.toDataURL('image/png'),
          textSnippet: joined.slice(0, 140),
        });
      }
    }

    // Small pause so the user sees live page-by-page progress
    await new Promise((r) => setTimeout(r, 260));
  }

  return {
    fullText: pageTexts.join('\n\n'),
    pageCount,
    pagePreviews,
  };
}