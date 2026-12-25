"use client";

import type { ToolUiProps } from "@/tools/types";
import { PdfPageTool } from "./PdfPageTool";

export const SplitPdfTool = (props: ToolUiProps) => <PdfPageTool mode="split" {...props} />;
export const ExtractPdfPagesTool = (props: ToolUiProps) => <PdfPageTool mode="extract" {...props} />;
export const DeletePdfPagesTool = (props: ToolUiProps) => <PdfPageTool mode="delete" {...props} />;
export const ReorderPdfPagesTool = (props: ToolUiProps) => <PdfPageTool mode="reorder" {...props} />;
export const RotatePdfPagesTool = (props: ToolUiProps) => <PdfPageTool mode="rotate" {...props} />;
export const PdfToPngTool = (props: ToolUiProps) => <PdfPageTool mode="to-png" {...props} />;
export const PdfToJpgTool = (props: ToolUiProps) => <PdfPageTool mode="to-jpg" {...props} />;
export const PdfToTextTool = (props: ToolUiProps) => <PdfPageTool mode="to-text" {...props} />;
