/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { convert, mute, plan, rotate, trim } from "./run";
import type { RemuxMethods } from "./worker-api";

type M = RemuxMethods;
serveWorker({
  plan: async (p: M["plan"]["payload"], ctx) => ({ result: await plan(p, ctx.progress) }),
  mute: async (p: M["mute"]["payload"], ctx) => ({ result: await mute(p, ctx.progress) }),
  trim: async (p: M["trim"]["payload"], ctx) => ({ result: await trim(p, ctx.progress) }),
  convert: async (p: M["convert"]["payload"], ctx) => ({ result: await convert(p, ctx.progress) }),
  rotate: async (p: M["rotate"]["payload"], ctx) => ({ result: await rotate(p, ctx.progress) }),
});
