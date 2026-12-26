"use client";

/** A canvas as PNG, or as JPEG when it is large and opaque; scaled down to about 220 DPI at its size on the page. */
export async function encodeCanvas(canvas: HTMLCanvasElement, widthPt: number): Promise<{ bytes: Uint8Array; ext: "png" | "jpg" } | null> {
  let src = canvas;
  const scale = Math.min(1, ((widthPt / 72) * 220) / canvas.width);
  if (scale < 0.9) {
    src = document.createElement("canvas");
    src.width = Math.max(1, Math.round(canvas.width * scale));
    src.height = Math.max(1, Math.round(canvas.height * scale));
    src.getContext("2d")?.drawImage(canvas, 0, 0, src.width, src.height);
  }
  let opaque = true;
  const big = src.width * src.height > 250_000;
  if (big) {
    const data = src.getContext("2d")?.getImageData(0, 0, src.width, src.height).data;
    for (let i = 3; data && i < data.length; i += 4 * 13) {
      if (data[i]! < 250) {
        opaque = false;
        break;
      }
    }
  }
  const type = big && opaque ? "image/jpeg" : "image/png";
  const blob = await new Promise<Blob | null>((resolve) => src.toBlob(resolve, type, 0.88));
  if (src !== canvas) {
    src.width = 0;
    src.height = 0;
  }
  if (!blob) return null;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: type === "image/jpeg" ? "jpg" : "png" };
}
