import type { ToolMessages } from "@/lib/i18n/messages";
import type { FileInputSpec, InputSpec } from "@/lib/registry/types";

/** Props every tool UI receives from the shared tool page. File tools get a FileInputSpec. */
export interface ToolUiProps<I extends InputSpec = FileInputSpec> {
  slug: string;
  input: I;
  messages: ToolMessages;
}
