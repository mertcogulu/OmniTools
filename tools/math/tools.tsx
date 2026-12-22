"use client";

import { makeGcdLcmTool } from "./GcdLcmTool";
import { makePrimeTool } from "./PrimeTool";
import { makeStatsTool } from "./StatsTool";

export { PercentageTool } from "./PercentageTool";
export { PercentageChangeTool } from "./PercentageChangeTool";
export const GcdTool = makeGcdLcmTool("gcd");
export const LcmTool = makeGcdLcmTool("lcm");
export const PrimeCheckerTool = makePrimeTool("check");
export const PrimeFactorizationTool = makePrimeTool("factor");
export { CombinationsTool } from "./CombinationsTool";
export const StatisticsTool = makeStatsTool("stats");
export const StandardDeviationTool = makeStatsTool("sd");
export { FractionTool, QuadraticTool, RatioTool } from "./AlgebraTools";
