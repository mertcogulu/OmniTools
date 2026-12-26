/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { convertTiff, type TiffConversion } from "./tiff-convert";

export type TiffMethods = {
  convert: { payload: { bytes: ArrayBuffer }; result: TiffConversion };
};

serveWorker({
  convert: async (p: TiffMethods["convert"]["payload"], { progress }) => {
    const result = await convertTiff(new Uint8Array(p.bytes), progress);
    return { result, transfer: result.pages.flatMap((x) => (x.png ? [x.png] : [])) };
  },
});
