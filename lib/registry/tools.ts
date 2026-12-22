import type { ToolDefinition } from "./types";

const MB = 1024 * 1024;
const GB = 1024 * MB;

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
const PDFJS_ENGINE: ToolDefinition["engine"] = { library: "PDF.js 6.5", license: "Apache-2.0", worker: true };
const IMAGE_ENGINE: ToolDefinition["engine"] = { library: "pdf-lib 1.17.1", license: "MIT", worker: true };
const imageInput = (kind: "jpeg" | "png"): ToolDefinition["input"] => ({
  type: "files",
  kinds: [kind],
  extensions: kind === "jpeg" ? [".jpg", ".jpeg", ".jfif"] : [".png"],
  mimeTypes: kind === "jpeg" ? ["image/jpeg"] : ["image/png"],
  minFiles: 1,
  maxFiles: 200,
  maxFileBytes: 50 * MB,
  maxTotalBytes: 500 * MB,
});
const imagesToPdfTests = (slug: string) => [
  "tests/unit/images-to-pdf.engine.test.ts",
  "tests/integration/images-to-pdf.fixtures.test.ts",
  `tests/e2e/${slug}.spec.ts`,
];
const IMAGE_CODEC_ENGINE: ToolDefinition["engine"] = { library: "Canvas API · fflate 0.8.4", license: "Web standard · MIT", worker: true };
const ANY_IMAGE = ["jpeg", "png", "webp"] as const;
const imageFiles = (kinds: readonly ("jpeg" | "png" | "webp")[], maxFiles = 100): ToolDefinition["input"] => ({
  type: "files",
  kinds: [...kinds],
  extensions: kinds.flatMap((k) => (k === "jpeg" ? [".jpg", ".jpeg", ".jfif"] : k === "png" ? [".png"] : [".webp"])),
  mimeTypes: kinds.map((k) => `image/${k}`),
  minFiles: 1,
  maxFiles,
  maxFileBytes: 50 * MB,
  maxTotalBytes: maxFiles === 1 ? 50 * MB : 500 * MB,
});
const imageToolTests = (slug: string) => ["tests/unit/image-geometry.test.ts", `tests/e2e/${slug}.spec.ts`];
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
  {
    id: "T026",
    slug: "pdf-to-png",
    category: "pdf-conversion",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/pdf-to-png.spec.ts
    icon: "ImageDown",
    input: SINGLE_PDF,
    output: { type: "file", mimeType: "image/png", extension: ".png" },
    engine: { ...PDFJS_ENGINE, library: "PDF.js 6.5 · pdf-lib 1.17.1 (checks) · fflate 0.8.4", license: "Apache-2.0 · MIT · MIT" },
    related: ["pdf-to-text", "png-to-pdf", "extract-pdf-pages", "split-pdf"],
    tests: ["tests/unit/pdf-convert.test.ts", "tests/e2e/pdf-to-png.spec.ts"],
  },
  {
    id: "T028",
    slug: "pdf-to-text",
    category: "pdf-conversion",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/pdf-to-text.spec.ts
    icon: "FileType",
    input: SINGLE_PDF,
    output: { type: "file", mimeType: "text/plain", extension: ".txt" },
    engine: { ...PDFJS_ENGINE, library: "PDF.js 6.5 · pdf-lib 1.17.1 (checks)", license: "Apache-2.0 · MIT" },
    related: ["pdf-to-png", "extract-pdf-pages", "split-pdf", "merge-pdf"],
    tests: ["tests/unit/pdf-convert.test.ts", "tests/integration/pdf-to-text.fixtures.test.ts", "tests/e2e/pdf-to-text.spec.ts"],
  },
  {
    id: "T034",
    slug: "jpg-to-pdf",
    category: "pdf-conversion",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/jpg-to-pdf.spec.ts
    icon: "FileImage",
    input: imageInput("jpeg"),
    output: PDF_OUT,
    engine: IMAGE_ENGINE,
    related: ["png-to-pdf", "merge-pdf", "pdf-to-png", "rotate-pdf-pages"],
    tests: imagesToPdfTests("jpg-to-pdf"),
  },
  {
    id: "T035",
    slug: "png-to-pdf",
    category: "pdf-conversion",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/png-to-pdf.spec.ts
    icon: "FileImage",
    input: imageInput("png"),
    output: PDF_OUT,
    engine: IMAGE_ENGINE,
    related: ["jpg-to-pdf", "merge-pdf", "pdf-to-png", "reorder-pdf-pages"],
    tests: imagesToPdfTests("png-to-pdf"),
  },
  {
    id: "T051",
    slug: "jpg-to-png",
    category: "image-conversion",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/jpg-to-png.spec.ts
    icon: "Repeat2",
    input: imageFiles(["jpeg"]),
    output: { type: "file", mimeType: "image/png", extension: ".png" },
    engine: IMAGE_CODEC_ENGINE,
    related: ["png-to-jpg", "resize-image", "jpg-to-pdf", "compress-jpg"],
    tests: imageToolTests("jpg-to-png"),
  },
  {
    id: "T052",
    slug: "png-to-jpg",
    category: "image-conversion",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/png-to-jpg.spec.ts
    icon: "Repeat2",
    input: imageFiles(["png"]),
    output: { type: "file", mimeType: "image/jpeg", extension: ".jpg" },
    engine: IMAGE_CODEC_ENGINE,
    related: ["jpg-to-png", "compress-jpg", "resize-image", "png-to-pdf"],
    tests: imageToolTests("png-to-jpg"),
  },
  {
    id: "T076",
    slug: "resize-image",
    category: "image-editing",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/resize-image.spec.ts
    icon: "Scaling",
    input: imageFiles(ANY_IMAGE),
    output: { type: "file", mimeType: "image/*", extension: ".jpg/.png/.webp" },
    engine: IMAGE_CODEC_ENGINE,
    related: ["crop-image", "compress-jpg", "jpg-to-png", "png-to-jpg"],
    tests: imageToolTests("resize-image"),
  },
  {
    id: "T077",
    slug: "crop-image",
    category: "image-editing",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/crop-image.spec.ts
    icon: "Crop",
    input: imageFiles(ANY_IMAGE, 1),
    output: { type: "file", mimeType: "image/*", extension: ".jpg/.png/.webp" },
    engine: { ...IMAGE_CODEC_ENGINE, library: "Canvas API", license: "Web standard" },
    related: ["resize-image", "compress-jpg", "jpg-to-png", "png-to-jpg"],
    tests: imageToolTests("crop-image"),
  },
  {
    id: "T080",
    slug: "compress-jpg",
    category: "image-editing",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/compress-jpg.spec.ts
    icon: "Shrink",
    input: imageFiles(["jpeg"]),
    output: { type: "file", mimeType: "image/jpeg", extension: ".jpg" },
    engine: IMAGE_CODEC_ENGINE,
    related: ["resize-image", "png-to-jpg", "crop-image", "jpg-to-pdf"],
    tests: imageToolTests("compress-jpg"),
  },
  {
    id: "T101",
    slug: "create-zip",
    category: "archive-files",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/create-zip.spec.ts
    icon: "FileArchive",
    // fflate writes no ZIP64: stay well under 4 GB and 65 535 entries.
    input: { type: "files", kinds: ["any"], extensions: [], mimeTypes: [], minFiles: 1, maxFiles: 10_000, maxFileBytes: 2 * GB, maxTotalBytes: 2 * GB },
    output: { type: "file", mimeType: "application/zip", extension: ".zip" },
    engine: { library: "fflate 0.8.4", license: "MIT", worker: true },
    related: ["extract-zip", "compress-jpg", "merge-pdf", "resize-image"],
    tests: ["tests/unit/zip.test.ts", "tests/e2e/create-zip.spec.ts"],
  },
  {
    id: "T102",
    slug: "extract-zip",
    category: "archive-files",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/extract-zip.spec.ts
    icon: "PackageOpen",
    input: { type: "files", kinds: ["zip"], extensions: [".zip"], mimeTypes: ["application/zip", "application/x-zip-compressed"], minFiles: 1, maxFiles: 1, maxFileBytes: 1 * GB, maxTotalBytes: 1 * GB },
    output: { type: "file", mimeType: "application/octet-stream", extension: "*" },
    engine: { library: "fflate 0.8.4 (inflate)", license: "MIT", worker: true },
    related: ["create-zip", "jpg-to-png", "merge-pdf", "pdf-to-png"],
    tests: ["tests/unit/zip.test.ts", "tests/e2e/extract-zip.spec.ts"],
  },
  {
    id: "T201",
    slug: "word-counter",
    category: "text",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/word-counter.spec.ts
    icon: "Type",
    input: { type: "text", maxChars: 1_000_000 },
    output: { type: "report" },
    engine: { library: "Intl.Segmenter", license: "Web standard", worker: false },
    related: ["json-formatter", "pdf-to-text", "qr-code-generator"],
    tests: ["tests/unit/text-tools.test.ts", "tests/e2e/word-counter.spec.ts"],
  },
  {
    id: "T226",
    slug: "json-formatter",
    category: "developer",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/json-formatter.spec.ts
    icon: "Braces",
    input: { type: "text", maxChars: 5_000_000 },
    output: { type: "file", mimeType: "application/json", extension: ".json" },
    engine: { library: "Tulyra JSON parser", license: "Own code (project license)", worker: false },
    related: ["word-counter", "qr-code-generator", "create-zip"],
    tests: ["tests/unit/text-tools.test.ts", "tests/e2e/json-formatter.spec.ts"],
  },
  {
    id: "T326",
    slug: "qr-code-generator",
    category: "qr-generators",
    status: "released",
    processing: "local",
    privacyVerified: true, // tests/e2e/qr-code-generator.spec.ts
    icon: "QrCode",
    // The largest QR code (version 40, level L) holds 2 953 bytes.
    input: { type: "text", maxChars: 2953 },
    output: { type: "file", mimeType: "image/png", extension: ".png/.svg" },
    engine: { library: "qrcode-generator 2.0.4", license: "MIT", worker: false },
    related: ["word-counter", "json-formatter", "png-to-jpg"],
    tests: ["tests/unit/text-tools.test.ts", "tests/e2e/qr-code-generator.spec.ts"],
  },
];
