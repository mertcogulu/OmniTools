import type { ToolMessages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";

/** Props every tool UI receives from the shared tool page. */
export interface ToolUiProps {
  slug: string;
  input: FileInputSpec;
  messages: ToolMessages;
}
