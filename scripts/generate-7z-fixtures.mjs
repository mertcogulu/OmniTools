#!/usr/bin/env node
/**
 * 7z fixtures for Extract 7Z (tests/fixtures/7z/), written by 7-Zip (`7zz`, an independent
 * implementation) from synthetic files made here. Needs 7-Zip 23 or later on the PATH (for
 * example `brew install sevenzip`). The same files are described in tests/helpers/sevenzip-files.ts.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { arm64Code, filterSample, randomBytes, reportText, x86Code } from "../tests/helpers/sevenzip-files.ts";

const OUT = new URL("../tests/fixtures/7z/", import.meta.url).pathname;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const SRC = mkdtempSync(join(tmpdir(), "tulyra-7z-"));
const MTIME = new Date("2024-03-01T12:00:00Z");

const put = (path, data) => {
  const full = join(SRC, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, data);
  utimesSync(full, MTIME, MTIME);
};
put("docs/report.txt", reportText());
put("docs/notes/Türkçe ğüşıöç.txt", "Merhaba dünya — çalışıyor.\n");
put("data/random.bin", randomBytes(3000, 7));
put("empty.txt", "");
mkdirSync(join(SRC, "empty-folder"));
put("code/x86.bin", x86Code());
put("code/arm64.bin", arm64Code());
put("code/sample.bin", filterSample());
utimesSync(join(SRC, "empty-folder"), MTIME, MTIME);

const TREE = ["docs", "data", "empty.txt", "empty-folder"];
const seven = (name, args, files = TREE) => execFileSync("7zz", ["a", "-t7z", "-mmt=1", "-bd", "-bso0", ...args, join(OUT, name), ...files], { cwd: SRC });

seven("lzma2-solid.7z", ["-mx=5"]);
seven("lzma-files.7z", ["-m0=LZMA", "-ms=off"]);
seven("store.7z", ["-mx=0"]);
seven("deflate.7z", ["-m0=Deflate"]);
seven("bzip2.7z", ["-m0=BZip2"]);
seven("ppmd.7z", ["-m0=PPMd"]);
seven("bcj.7z", ["-mf=BCJ"], ["code/x86.bin"]);
seven("bcj2.7z", ["-mf=BCJ2"], ["code/x86.bin"]);
seven("arm64.7z", ["-mf=ARM64"], ["code/arm64.bin"]);
for (const f of ["ARM", "ARMT", "PPC", "SPARC"]) seven(`${f.toLowerCase()}.7z`, [`-mf=${f}`], ["code/sample.bin"]);
seven("delta.7z", ["-mf=Delta:4"], ["data/random.bin"]);
seven("aes.7z", ["-pSecret123"]);
seven("aes-header.7z", ["-pSecret123", "-mhe=on"]);

rmSync(SRC, { recursive: true, force: true });
console.log("7z fixtures written to", OUT);
