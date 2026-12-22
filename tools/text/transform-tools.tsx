"use client";

import { makeTextTransformTool } from "./TextTransformTool";

export const UppercaseTool = makeTextTransformTool("upper");
export const LowercaseTool = makeTextTransformTool("lower");
export const TitleCaseTool = makeTextTransformTool("title");
export const SentenceCaseTool = makeTextTransformTool("sentence");
export const RemoveDuplicateLinesTool = makeTextTransformTool("dedupe");
export const SortLinesTool = makeTextTransformTool("sort");
export const ReverseLinesTool = makeTextTransformTool("reverse");
export const ShuffleLinesTool = makeTextTransformTool("shuffle");
export const RemoveEmptyLinesTool = makeTextTransformTool("remove-empty");
export const NormalizeWhitespaceTool = makeTextTransformTool("normalize");
export const FindReplaceTool = makeTextTransformTool("find-replace");
export const RemoveHtmlTagsTool = makeTextTransformTool("strip-html");
export const StripAccentsTool = makeTextTransformTool("strip-accents");
export const UnicodeNormalizerTool = makeTextTransformTool("unicode-normalize");
export const LineNumberingTool = makeTextTransformTool("number-lines");
