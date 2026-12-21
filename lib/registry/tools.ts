import type { ToolDefinition } from "./types";

const MB = 1024 * 1024;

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
];
