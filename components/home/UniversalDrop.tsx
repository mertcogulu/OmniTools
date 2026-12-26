"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { handOffFiles } from "@/lib/artifacts/handoff";
import { format, plural } from "@/lib/i18n/format";
import type { FileKind } from "@/lib/registry/types";
import { sniffBlob } from "@/lib/validation/signatures";

export interface DropTarget {
  slug: string;
  name: string;
  short: string;
  href: string;
  kinds: (FileKind | "any")[];
}

interface Props {
  targets: DropTarget[];
  title: string;
  hint: string;
  detectedLabel: string;
  unknownLabel: string;
  suggestionsLabel: string;
}

const KIND_LABEL: Record<FileKind, string> = { pdf: "PDF", png: "PNG", jpeg: "JPEG", gif: "GIF", webp: "WebP", bmp: "BMP", avif: "AVIF", heic: "HEIC", ico: "ICO", svg: "SVG", zip: "ZIP", tar: "TAR", gzip: "GZIP", mp3: "MP3", wav: "WAV", ogg: "OGG", flac: "FLAC", mp4: "MP4", mov: "MOV", webm: "WebM", mkv: "MKV", avi: "AVI" };

/**
 * Drop any files; we identify them by content signature (locally, reading only
 * the first 1 KB) and offer only released tools that genuinely accept them.
 */
export function UniversalDrop({ targets, title, hint, detectedLabel, unknownLabel, suggestionsLabel }: Props) {
  const { locale, common } = useI18n();
  const router = useRouter();
  const [state, setState] = useState<{ files: { file: File; kind: FileKind | null }[] } | null>(null);

  async function onFiles(files: File[]) {
    const detected = await Promise.all(files.map(async (file) => ({ file, kind: await sniffBlob(file).catch(() => null) })));
    setState({ files: detected });
  }

  const kinds = state ? Array.from(new Set(state.files.map((f) => f.kind).filter((k): k is FileKind => k !== null))) : [];
  const accepts = (t: DropTarget, kind: FileKind | null) => t.kinds.includes("any") || (kind !== null && t.kinds.includes(kind));
  // Tools for the detected kinds first; tools that take any file after them.
  const matches = state?.files.length
    ? [
        ...targets.filter((t) => !t.kinds.includes("any") && t.kinds.some((k) => kinds.includes(k as FileKind))),
        ...targets.filter((t) => t.kinds.includes("any")),
      ]
    : [];

  function open(target: DropTarget) {
    const files = (state?.files ?? []).filter((f) => accepts(target, f.kind)).map((f) => f.file);
    handOffFiles(target.slug, files);
    router.push(target.href);
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={title} hint={hint} onFiles={onFiles} compact />
      <div aria-live="polite">
        {state && (
          <div className="card p-4">
            <p className="text-sm">
              {plural(locale, state.files.length, common.counts.files)}
              {kinds.length > 0 && <> · {format(detectedLabel, { kinds: kinds.map((k) => KIND_LABEL[k]).join(", ") })}</>}
            </p>
            {matches.length > 0 ? (
              <>
                <h3 className="mt-3 text-sm font-semibold">{suggestionsLabel}</h3>
                <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                  {matches.map((t) => (
                    <li key={t.slug}>
                      <button type="button" onClick={() => open(t)} className="btn btn-secondary h-auto w-full justify-between py-3 text-left">
                        <span>
                          <span className="block">{t.name}</span>
                          <span className="text-muted block text-xs font-normal whitespace-normal">{t.short}</span>
                        </span>
                        <ArrowRight size={18} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-muted mt-2 text-sm">{unknownLabel}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
