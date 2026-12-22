"use client";

import { FolderUp, Upload } from "lucide-react";
import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { filesFromDataTransfer } from "@/lib/validation/relative-path";

interface Props {
  /** Value for the file input's accept attribute (a hint only; content is verified later). */
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  title: string;
  buttonLabel?: string;
  hint?: ReactNode;
  compact?: boolean;
  /** When set, also offers picking a whole folder and accepts dropped folders (paths kept). */
  folderButtonLabel?: string;
  onFiles: (files: File[]) => void;
}

/**
 * Accessible file input: a real <button> opens the native picker (keyboard and
 * screen-reader friendly), and the whole zone also accepts drag-and-drop.
 * Files are only read locally by the consuming tool.
 */
export function FileDropzone({
  accept,
  multiple = true,
  disabled,
  title,
  buttonLabel,
  hint,
  compact,
  folderButtonLabel,
  onFiles,
}: Props) {
  const { common } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const hintId = useId();

  const hasFiles = (e: DragEvent) =>
    Array.from(e.dataTransfer.types).includes("Files");

  function onDragEnter(e: DragEvent) {
    if (disabled || !hasFiles(e)) return;
    e.preventDefault();
    depth.current++;
    setDragging(true);
  }
  function onDragLeave(e: DragEvent) {
    if (disabled || !hasFiles(e)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setDragging(false);
  }
  function onDragOver(e: DragEvent) {
    if (disabled || !hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }
  function onDrop(e: DragEvent) {
    if (disabled) return;
    e.preventDefault();
    depth.current = 0;
    setDragging(false);
    if (
      folderButtonLabel &&
      e.dataTransfer.items?.length &&
      "webkitGetAsEntry" in DataTransferItem.prototype
    ) {
      void filesFromDataTransfer(e.dataTransfer.items).then(
        (files) => files.length && onFiles(files),
      );
      return;
    }
    const files = Array.from(e.dataTransfer.files);
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  }

  return (
    <div
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
      data-dragging={dragging || undefined}
      className={`relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed text-center transition-colors ${
        dragging
          ? "border-accent bg-accent-soft"
          : "border-border-strong bg-surface"
      } ${compact ? "gap-2 px-4 py-5" : "gap-3 px-6 py-10 sm:py-14"} ${disabled ? "opacity-60" : ""}`}
    >
      {!compact && (
        <span className="bg-accent-soft text-accent-text inline-flex size-14 items-center justify-center rounded-2xl">
          <Upload size={26} aria-hidden="true" />
        </span>
      )}
      <p
        className={`font-semibold ${compact ? "text-base" : "text-lg"}`}
        aria-hidden={dragging ? undefined : "true"}
      >
        {dragging ? common.dropzone.dragActive : title}
      </p>
      {!compact && (
        <p className="text-muted text-sm" aria-hidden="true">
          {common.dropzone.or}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabled}
          aria-describedby={hint ? hintId : undefined}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={18} aria-hidden="true" />
          {buttonLabel ?? common.dropzone.browse}
        </button>
        {folderButtonLabel && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={disabled}
            onClick={() => folderRef.current?.click()}
          >
            <FolderUp size={18} aria-hidden="true" />
            {folderButtonLabel}
          </button>
        )}
      </div>
      {hint && (
        <p id={hintId} className="text-muted text-xs">
          {hint}
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        data-testid="file-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = ""; // allow re-selecting the same file
          if (files.length) onFiles(files);
        }}
      />
      {folderButtonLabel && (
        <input
          ref={folderRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          multiple
          disabled={disabled}
          data-testid="folder-input"
          {...{ webkitdirectory: "" }}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) onFiles(files);
          }}
        />
      )}
    </div>
  );
}
