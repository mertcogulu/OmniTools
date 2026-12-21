/// <reference lib="webworker" />
/**
 * Bundled entry for PDF.js's parser worker. Importing the module is enough:
 * it detects the worker scope and starts listening for the main thread.
 */
import "pdfjs-dist/build/pdf.worker.min.mjs";
