import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// The PDF library is a quarter of the screens' code and only the document screen draws a PDF, so it is loaded the
// first time a PDF is opened rather than when the app starts. Every later caller gets the same copy.

type PdfJs = typeof import('pdfjs-dist');

let loading: Promise<PdfJs> | null = null;

export function loadPdfjs(): Promise<PdfJs> {
  loading ??= import('pdfjs-dist').then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    return pdfjs;
  });
  // A failed load (a missing file in a broken install) is tried again the next time, not remembered.
  loading.catch(() => (loading = null));
  return loading;
}
