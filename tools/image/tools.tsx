"use client";

import type { ToolUiProps } from "@/tools/types";
import { ImageTool } from "./shared/ImageTool";

export const JpgToPngTool = (props: ToolUiProps) => <ImageTool mode="to-png" {...props} />;
export const PngToJpgTool = (props: ToolUiProps) => <ImageTool mode="to-jpg" {...props} />;
export const ToWebpTool = (props: ToolUiProps) => <ImageTool mode="to-webp" {...props} />;
export const RotateImageTool = (props: ToolUiProps) => <ImageTool mode="rotate" {...props} />;
export const FlipImageTool = (props: ToolUiProps) => <ImageTool mode="flip" {...props} />;
export const GrayscaleImageTool = (props: ToolUiProps) => <ImageTool mode="grayscale" {...props} />;
export const InvertImageTool = (props: ToolUiProps) => <ImageTool mode="invert" {...props} />;
export const ResizeImageTool = (props: ToolUiProps) => <ImageTool mode="resize" {...props} />;
export const CropImageTool = (props: ToolUiProps) => <ImageTool mode="crop" {...props} />;
export const CompressJpgTool = (props: ToolUiProps) => <ImageTool mode="compress" {...props} />;
