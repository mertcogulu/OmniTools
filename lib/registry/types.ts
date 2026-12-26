/**
 * Tool registry types.
 *
 * The registry is the single source of truth for what Tulyra actually offers.
 * The 500-entry backlog in catalog/tool-catalog.json is *planned* work only and
 * is never routed, searched or indexed as if it worked (docs/DECISIONS.md, D-003).
 */
import type { CategoryId } from "./categories";
import type { IconName } from "@/components/ui/icon-names";

/**
 * planned      – backlog only, no route.
 * experimental – route exists for testing but is noindex and hidden from lists.
 * released     – passed tests and review; routed, listed, searchable, indexable.
 * disabled     – temporarily withdrawn; no route.
 */
export type ToolStatus = "planned" | "experimental" | "released" | "disabled";

/**
 * local  – processed entirely in the visitor's browser (verified by network test).
 * hybrid – local first, optional remote step requiring explicit consent.
 * remote – requires a server (not used in the MVP).
 */
export type ProcessingMode = "local" | "hybrid" | "remote";

/** File kinds we can identify by content signature (magic bytes). */
export type FileKind = "pdf" | "png" | "jpeg" | "gif" | "webp" | "bmp" | "avif" | "heic" | "ico" | "svg" | "zip" | "tar" | "gzip" | "mp3" | "wav" | "ogg" | "flac" | "mp4" | "mov" | "webm" | "mkv" | "avi";

export interface FileInputSpec {
  type: "files";
  /**
   * Kinds verified by signature; extension/MIME are only a first hint.
   * "any" accepts every file (e.g. Create ZIP).
   */
  kinds: (FileKind | "any")[];
  extensions: string[];
  mimeTypes: string[];
  minFiles: number;
  maxFiles: number;
  /** Per-file safety limit in bytes (technical limit, disclosed in the UI). */
  maxFileBytes: number;
  /** Aggregate safety limit in bytes. */
  maxTotalBytes: number;
}

/** Tools that work on typed or pasted text (no file input). */
export interface TextInputSpec {
  type: "text";
  /** Largest input, in characters (a safety limit disclosed in the UI). */
  maxChars: number;
}

/** Generators: no input, only settings. */
export interface NoInputSpec {
  type: "none";
  /** Most items produced at once. */
  maxCount: number;
}

/** Calculators and converters: numbers typed on the page, nothing else. */
export interface ValuesInputSpec {
  type: "values";
  /**
   * "double": ordinary numbers (about 15 significant digits); "exact": whole-number arithmetic
   * without rounding; "calendar": dates from year 1 to 9999; "clock": times from the device's
   * clock and the browser's time zone data.
   */
  precision: "double" | "exact" | "calendar" | "clock";
}

export type InputSpec = FileInputSpec | TextInputSpec | NoInputSpec | ValuesInputSpec;

/** Results shown on the page (e.g. counts) rather than a file to download. */
export interface ReportOutputSpec {
  type: "report";
}

export interface FileOutputSpec {
  type: "file";
  mimeType: string;
  extension: string;
}

export interface EngineInfo {
  /** Library that performs the real work, with its license. */
  library: string;
  license: string;
  /** Whether processing runs in a dedicated Web Worker. */
  worker: boolean;
}

export interface ToolDefinition {
  /** Stable catalog ID, e.g. "T001". */
  id: string;
  slug: string;
  category: CategoryId;
  status: ToolStatus;
  processing: ProcessingMode;
  /**
   * True only once an automated network-interception test proves the tool sends
   * no file data off the device. The "Processed locally" badge depends on it.
   */
  privacyVerified: boolean;
  icon: IconName;
  input: InputSpec;
  output: FileOutputSpec | ReportOutputSpec;
  engine: EngineInfo;
  /** Slugs of related tools. Only released ones are ever rendered. */
  related: string[];
  /** Test files that cover this tool (checked to exist by the registry test). */
  tests: string[];
}
