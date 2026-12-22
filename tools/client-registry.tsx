"use client";

/**
 * Maps a tool slug to its lazily loaded client UI. Each tool's code (and its
 * engine/worker) is downloaded only on that tool's page, never on the home page.
 */
import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { ToolLoading } from "@/components/tool-ui/ToolLoading";
import type { ToolUiProps } from "./types";

const loaders: Record<string, ComponentType<ToolUiProps>> = {
  "merge-pdf": dynamic(() => import("./pdf/merge-pdf/MergePdfTool"), { ssr: false, loading: () => <ToolLoading /> }),
  "split-pdf": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.SplitPdfTool), { ssr: false, loading: () => <ToolLoading /> }),
  "extract-pdf-pages": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.ExtractPdfPagesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "delete-pdf-pages": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.DeletePdfPagesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "reorder-pdf-pages": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.ReorderPdfPagesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "rotate-pdf-pages": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.RotatePdfPagesTool), { ssr: false, loading: () => <ToolLoading /> }),
  "pdf-to-png": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.PdfToPngTool), { ssr: false, loading: () => <ToolLoading /> }),
  "pdf-to-text": dynamic(() => import("./pdf/page-ops/tools").then((m) => m.PdfToTextTool), { ssr: false, loading: () => <ToolLoading /> }),
  "jpg-to-pdf": dynamic(() => import("./pdf/images-to-pdf/ImagesToPdfTool").then((m) => m.ImagesToPdfTool), { ssr: false, loading: () => <ToolLoading /> }),
  "png-to-pdf": dynamic(() => import("./pdf/images-to-pdf/ImagesToPdfTool").then((m) => m.ImagesToPdfTool), { ssr: false, loading: () => <ToolLoading /> }),
  "jpg-to-png": dynamic(() => import("./image/tools").then((m) => m.JpgToPngTool), { ssr: false, loading: () => <ToolLoading /> }),
  "png-to-jpg": dynamic(() => import("./image/tools").then((m) => m.PngToJpgTool), { ssr: false, loading: () => <ToolLoading /> }),
  "resize-image": dynamic(() => import("./image/tools").then((m) => m.ResizeImageTool), { ssr: false, loading: () => <ToolLoading /> }),
  "crop-image": dynamic(() => import("./image/tools").then((m) => m.CropImageTool), { ssr: false, loading: () => <ToolLoading /> }),
  "compress-jpg": dynamic(() => import("./image/tools").then((m) => m.CompressJpgTool), { ssr: false, loading: () => <ToolLoading /> }),
  "create-zip": dynamic(() => import("./archive/CreateZipTool").then((m) => m.CreateZipTool), { ssr: false, loading: () => <ToolLoading /> }),
  "extract-zip": dynamic(() => import("./archive/ExtractZipTool").then((m) => m.ExtractZipTool), { ssr: false, loading: () => <ToolLoading /> }),
};

export function ToolRenderer(props: ToolUiProps) {
  const Cmp = loaders[props.slug];
  if (!Cmp) return null;
  return <Cmp {...props} />;
}
