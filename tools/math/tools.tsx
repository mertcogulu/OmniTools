"use client";

import { makeGcdLcmTool } from "./GcdLcmTool";
import { makePrimeTool } from "./PrimeTool";

export { PercentageTool } from "./PercentageTool";
export { PercentageChangeTool } from "./PercentageChangeTool";
export const GcdTool = makeGcdLcmTool("gcd");
export const LcmTool = makeGcdLcmTool("lcm");
export const PrimeCheckerTool = makePrimeTool("check");
export const PrimeFactorizationTool = makePrimeTool("factor");
