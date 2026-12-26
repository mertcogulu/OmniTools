"use client";

/** Pictures for the code readers: decoded on this device to grey pixels, and pasted images taken from the clipboard. */
import { useEffect } from "react";
import { MAX_INPUT_PIXELS } from "@/tools/image/shared/geometry";
import { toLuma, type Luma } from "./qr-decode";

export type Pixels = { luma: Luma } | { error: "not_image" | "too_large" };

/** The picture as luminance (EXIF orientation applied, transparency on white). */
export async function readPicture(file: Blob): Promise<Pixels> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return { error: "not_image" };
  }
  const { width, height } = bitmap;
  if (width * height > MAX_INPUT_PIXELS) {
    bitmap.close();
    return { error: "too_large" };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { luma: toLuma(ctx.getImageData(0, 0, width, height).data, width, height) };
}

/** Calls `onImage` with an image pasted anywhere on the page, except into a text field. */
export function usePastedImage(onImage: (file: File) => void) {
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      const file = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith("image/"));
      if (!file) return;
      e.preventDefault();
      onImage(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [onImage]);
}

/** Saves text as a download. */
export function saveText(text: string, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
