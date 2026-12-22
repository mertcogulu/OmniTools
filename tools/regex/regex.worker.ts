/// <reference lib="webworker" />
import { serveWorker } from "@/lib/workers/serve";
import { runRegex } from "./regex";
import type { RegexWorkerMethods } from "./worker-api";

type P<M extends keyof RegexWorkerMethods> = RegexWorkerMethods[M]["payload"];

// Patterns are compiled (and syntax errors reported) on the page before they get here.
serveWorker({
  run: async (p: P<"run">) => ({ result: runRegex(p.pattern, p.flags, p.text, p.replacement) }),
});
