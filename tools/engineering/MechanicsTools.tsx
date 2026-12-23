"use client";

/** Circle, triangle, gear, torque, density and scale-model calculators, on the shared form calculator. */
import { makeCalculator, type CalcResult } from "@/tools/finance/Calculator";
import { circle, density, gearPair, scaleModel, torque, triangle, type CircleGiven, type DensitySolve } from "./mechanics";

const n = (v: number | string | boolean) => v as number;
const none: CalcResult = { outputs: [] };

export const CircleTool = makeCalculator(
  [
    { id: "given", kind: "choice", options: ["radius", "diameter", "circumference", "area"], default: "radius" },
    { id: "value", kind: "number", default: "5", min: 0 },
  ],
  (v) => {
    const r = circle(v.given as CircleGiven, n(v.value));
    if (!r) return { ...none, note: { key: "positive" } };
    return {
      outputs: (["area", "circumference", "diameter", "radius"] as const).filter((k) => k !== v.given).map((k, i) => ({ id: k, value: r[k], kind: "number" as const, main: i < 2 })),
    };
  },
);

export const TriangleTool = makeCalculator(
  [
    { id: "a", kind: "number", default: "3", min: 0 },
    { id: "b", kind: "number", default: "4", min: 0 },
    { id: "c", kind: "number", default: "5", min: 0 },
  ],
  (v) => {
    const r = triangle(n(v.a), n(v.b), n(v.c));
    if (!r) return { ...none, note: { key: "positive" } };
    if ("error" in r) return { ...none, note: { key: "notTriangle" } };
    return {
      outputs: [
        { id: "area", value: r.area, kind: "number", main: true },
        { id: "perimeter", value: r.perimeter, kind: "number", main: true },
        { id: "A", value: r.A, kind: "number" },
        { id: "B", value: r.B, kind: "number" },
        { id: "C", value: r.C, kind: "number" },
        { id: "height", value: r.height, kind: "number" },
      ],
      note: { key: "type", vars: { sides: r.sides, angles: r.angles } },
    };
  },
);

export const GearRatioTool = makeCalculator(
  [
    { id: "driver", kind: "count", default: "12", min: 1, max: 100_000, integer: true },
    { id: "driven", kind: "count", default: "36", min: 1, max: 100_000, integer: true },
    { id: "rpm", kind: "number", default: "1500", min: 0 },
    { id: "torque", kind: "number", default: "10", min: 0 },
    { id: "efficiency", kind: "percent", default: "100", min: 1, max: 100 },
  ],
  (v) => {
    const r = gearPair(n(v.driver), n(v.driven), n(v.rpm), n(v.torque), n(v.efficiency));
    if (!r) return none;
    return {
      outputs: [
        { id: "ratio", value: r.ratio, kind: "number", main: true },
        { id: "outputRpm", value: r.outputRpm, kind: "number", main: true },
        { id: "outputTorque", value: r.outputTorque, kind: "number" },
      ],
      note: { key: r.ratio > 1 ? "reduction" : r.ratio < 1 ? "overdrive" : "direct" },
    };
  },
);

export const TorqueTool = makeCalculator(
  [
    { id: "force", kind: "number", default: "100", min: 0 },
    { id: "arm", kind: "number", default: "0.5", min: 0 },
    { id: "angle", kind: "number", default: "90", min: 0, max: 180 },
  ],
  (v) => {
    const r = torque(n(v.force), n(v.arm), n(v.angle));
    if (!r) return none;
    return {
      outputs: [
        { id: "nm", value: r.nm, kind: "number", main: true },
        { id: "lbfFt", value: r.lbfFt, kind: "number" },
      ],
    };
  },
);

const solving = (s: DensitySolve) => (raw: Record<string, string | boolean>) => raw.solve !== s;

export const DensityTool = makeCalculator(
  [
    { id: "solve", kind: "choice", options: ["density", "mass", "volume"], default: "density" },
    { id: "density", kind: "number", default: "1000", min: 0, showIf: solving("density") },
    { id: "mass", kind: "number", default: "2", min: 0, showIf: solving("mass") },
    { id: "volume", kind: "number", default: "0.002", min: 0, showIf: solving("volume") },
  ],
  (v) => {
    const s = v.solve as DensitySolve;
    const [a, b] = s === "density" ? [v.mass, v.volume] : s === "mass" ? [v.density, v.volume] : [v.density, v.mass];
    const r = density(s, n(a!), n(b!));
    if (!r) return { ...none, note: { key: "positive" } };
    const out = { density: r.density, mass: r.mass, volume: r.volume }[s];
    return { outputs: [{ id: s, value: out, kind: "number", main: true }], ...(s === "density" ? { note: { key: "gcm3", vars: { value: Number((r.density / 1000).toPrecision(6)) } } } : {}) };
  },
);

export const ScaleModelTool = makeCalculator(
  [
    { id: "direction", kind: "choice", options: ["toModel", "toReal"], default: "toModel" },
    { id: "size", kind: "number", default: "4500", min: 0 },
    { id: "scale", kind: "number", default: "87", min: 0 },
  ],
  (v) => {
    const r = scaleModel(v.direction as "toModel" | "toReal", n(v.size), n(v.scale));
    if (!r) return { ...none, note: { key: "positive" } };
    return { outputs: [{ id: v.direction === "toModel" ? "model" : "real", value: r.result, kind: "number", main: true }], note: { key: "scale", vars: { n: n(v.scale) } } };
  },
);
