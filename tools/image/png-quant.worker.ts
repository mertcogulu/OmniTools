/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { compressPng } from "./png-quant";

export type PngQuantMethods = {
  compress: {
    payload: { rgba: ArrayBuffer; width: number; height: number; colours: number; dither: boolean };
    result: { png: ArrayBuffer; colours: number; exact: boolean };
  };
};

serveWorker({
  compress: async (p: PngQuantMethods["compress"]["payload"]) => {
    const r = compressPng(new Uint8Array(p.rgba), p.width, p.height, p.colours, p.dither);
    const png = r.png.buffer.slice(r.png.byteOffset, r.png.byteOffset + r.png.byteLength) as ArrayBuffer;
    return { result: { png, colours: r.colours, exact: r.exact }, transfer: [png] };
  },
});
