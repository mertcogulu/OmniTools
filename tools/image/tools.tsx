"use client";

import type { ToolUiProps } from "@/tools/types";
import { ImageTool } from "./shared/ImageTool";

export const JpgToPngTool = (props: ToolUiProps) => <ImageTool mode="to-png" {...props} />;
export const PngToJpgTool = (props: ToolUiProps) => <ImageTool mode="to-jpg" {...props} />;
export const ConvertImageTool = (props: ToolUiProps) => <ImageTool mode="convert" {...props} />;
export const ToWebpTool = (props: ToolUiProps) => <ImageTool mode="to-webp" {...props} />;
export const ToAvifTool = (props: ToolUiProps) => <ImageTool mode="to-avif" {...props} />;
export const RotateImageTool = (props: ToolUiProps) => <ImageTool mode="rotate" {...props} />;
export const FlipImageTool = (props: ToolUiProps) => <ImageTool mode="flip" {...props} />;
export const GrayscaleImageTool = (props: ToolUiProps) => <ImageTool mode="grayscale" {...props} />;
export const InvertImageTool = (props: ToolUiProps) => <ImageTool mode="invert" {...props} />;
export const BlurImageTool = (props: ToolUiProps) => <ImageTool mode="blur" {...props} />;
export const PixelateImageTool = (props: ToolUiProps) => <ImageTool mode="pixelate" {...props} />;
export const BrightnessTool = (props: ToolUiProps) => <ImageTool mode="brightness" {...props} />;
export const ContrastTool = (props: ToolUiProps) => <ImageTool mode="contrast" {...props} />;
export const SaturationTool = (props: ToolUiProps) => <ImageTool mode="saturation" {...props} />;
export const CompressWebpTool = (props: ToolUiProps) => <ImageTool mode="compress-webp" {...props} />;
export const GrayscalePngTool = (props: ToolUiProps) => <ImageTool mode="grayscale-png" {...props} />;
export const RoundCornersTool = (props: ToolUiProps) => <ImageTool mode="corners" {...props} />;
export const BorderTool = (props: ToolUiProps) => <ImageTool mode="border" {...props} />;
export const ResizeImageTool = (props: ToolUiProps) => <ImageTool mode="resize" {...props} />;
export const CropImageTool = (props: ToolUiProps) => <ImageTool mode="crop" {...props} />;
export const CompressJpgTool = (props: ToolUiProps) => <ImageTool mode="compress" {...props} />;
