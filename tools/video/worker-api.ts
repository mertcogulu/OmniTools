/** Typed RPC surface of the video GIF worker. */
export type GifWorkerMethods = {
  encode: {
    payload: { frames: ArrayBuffer[]; delays: number[]; width: number; height: number; colours: number; dither: boolean; loop: number };
    result: { buffer: ArrayBuffer };
  };
};
