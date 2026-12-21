import type { ToolDefinition } from "./types";

const MB = 1024 * 1024;

/** Shared spec of the single-file PDF page tools (Split, Extract, Delete, Reorder, Rotate). */
const SINGLE_PDF: ToolDefinition["input"] = {
  type: "files",
  kinds: ["pdf"],
  extensions: [".pdf"],
  mimeTypes: ["application/pdf"],
  minFiles: 1,
  maxFiles: 1,
  maxFileBytes: 200 * MB,
  maxTotalBytes: 200 * MB,
};
const PDF_OUT: ToolDefinition["output"] = { type: "file", mimeType: "application/pdf", extension: ".pdf" };
const PAGE_ENGINE: ToolDefinition["engine"] = { library: "pdf-lib 1.17.1 · PDF.js 6.5 (previews)", license: "MIT · Apache-2.0", worker: true };
const pageToolTests = (slug: string) => [
  "tests/unit/page-ops.engine.test.ts",
  "tests/unit/page-ranges.test.ts",
  "tests/integration/page-ops.fixtures.test.ts",
  `tests/e2e/${slug}.spec.ts`,
];

/**
 * Every tool that has real code behind it. A tool may only be `released` after
 * its fixture tests, browser smoke test and review pass (see AGENTS.md
 * "Definition of done"). The registry unit test enforces the structural rules.
 */
export const TOOLS: readonly ToolDefinition[] = [
  {
    id: "T001",
    slug: "merge-pdf",
    category: "pdf",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/merge-pdf.spec.ts asserts no off-origin or upload requests
    icon: "Combine",
    input: {
      type: "files",
      kinds: ["pdf"],
      extensions: [".pdf"],
      mimeTypes: ["application/pdf"],
      minFiles: 2,
      maxFiles: 100,
      maxFileBytes: 200 * MB,
      maxTotalBytes: 500 * MB,
    },
    output: { type: "file", mimeType: "application/pdf", extension: ".pdf" },
    engine: { library: "pdf-lib 1.17.1", license: "MIT", worker: true },
    related: ["split-pdf", "extract-pdf-pages", "reorder-pdf-pages", "rotate-pdf-pages", "jpg-to-pdf"],
    tests: [
      "tests/unit/merge-pdf.engine.test.ts",
      "tests/integration/merge-pdf.fixtures.test.ts",
      "tests/e2e/merge-pdf.spec.ts",
    ],
  },
  {
    id: "T002",
    slug: "split-pdf",
    category: "pdf",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/split-pdf.spec.ts asserts no off-origin or upload requests
    icon: "Scissors",
    input: SINGLE_PDF,
    output: { type: "file", mimeType: "application/zip", extension: ".zip" },
    engine: { ...PAGE_ENGINE, library: `${PAGE_ENGINE.library} · fflate 0.8.4`, license: `${PAGE_ENGINE.license} · MIT` },
    related: ["extract-pdf-pages", "merge-pdf", "delete-pdf-pages", "reorder-pdf-pages"],
    tests: pageToolTests("split-pdf"),
  },
  {
    id: "T003",
    slug: "extract-pdf-pages",
    category: "pdf",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/extract-pdf-pages.spec.ts
    icon: "FileOutput",
    input: SINGLE_PDF,
    output: PDF_OUT,
    engine: PAGE_ENGINE,
    related: ["split-pdf", "delete-pdf-pages", "merge-pdf", "reorder-pdf-pages"],
    tests: pageToolTests("extract-pdf-pages"),
  },
  {
    id: "T004",
    slug: "delete-pdf-pages",
    category: "pdf",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/delete-pdf-pages.spec.ts
    icon: "FileMinus",
    input: SINGLE_PDF,
    output: PDF_OUT,
    engine: PAGE_ENGINE,
    related: ["extract-pdf-pages", "reorder-pdf-pages", "split-pdf", "rotate-pdf-pages"],
    tests: pageToolTests("delete-pdf-pages"),
  },
  {
    id: "T005",
    slug: "reorder-pdf-pages",
    category: "pdf",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/reorder-pdf-pages.spec.ts
    icon: "ArrowDownUp",
    input: SINGLE_PDF,
    output: PDF_OUT,
    engine: PAGE_ENGINE,
    related: ["rotate-pdf-pages", "delete-pdf-pages", "merge-pdf", "extract-pdf-pages"],
    tests: pageToolTests("reorder-pdf-pages"),
  },
  {
    id: "T006",
    slug: "rotate-pdf-pages",
    category: "pdf",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/rotate-pdf-pages.spec.ts
    icon: "RotateCw",
    input: SINGLE_PDF,
    output: PDF_OUT,
    engine: PAGE_ENGINE,
    related: ["reorder-pdf-pages", "delete-pdf-pages", "merge-pdf", "split-pdf"],
    tests: pageToolTests("rotate-pdf-pages"),
  },
];
