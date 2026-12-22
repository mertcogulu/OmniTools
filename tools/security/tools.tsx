"use client";

import { makeHashTool } from "./HashTool";

export const Sha256Tool = makeHashTool("SHA-256");
export const Sha512Tool = makeHashTool("SHA-512");
export const Sha1Tool = makeHashTool("SHA-1");
export const Md5Tool = makeHashTool("MD5");

export { HmacGeneratorTool, HmacVerifierTool, JwtInspectorTool, JwtVerifierTool } from "./HmacJwtTools";
