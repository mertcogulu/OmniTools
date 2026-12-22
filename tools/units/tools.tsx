"use client";

import { makeUnitConverter } from "./UnitConverterTool";

export const LengthConverterTool = makeUnitConverter("length", { from: "km", to: "mi", value: "1" });
export const AreaConverterTool = makeUnitConverter("area", { from: "m2", to: "ft2", value: "1" });
export const VolumeConverterTool = makeUnitConverter("volume", { from: "l", to: "usgal", value: "1" });
export const MassConverterTool = makeUnitConverter("mass", { from: "kg", to: "lb", value: "1" });
export const TemperatureConverterTool = makeUnitConverter("temperature", { from: "c", to: "f", value: "20" });
export const SpeedConverterTool = makeUnitConverter("speed", { from: "kmh", to: "mph", value: "100" });
export const PressureConverterTool = makeUnitConverter("pressure", { from: "bar", to: "psi", value: "1" });
export const EnergyConverterTool = makeUnitConverter("energy", { from: "kcal", to: "kj", value: "1" });
export const PowerConverterTool = makeUnitConverter("power", { from: "kw", to: "hp", value: "1" });
export const AngleConverterTool = makeUnitConverter("angle", { from: "deg", to: "rad", value: "90" });
export const DigitalStorageConverterTool = makeUnitConverter("data", { from: "gb", to: "gib", value: "1" });
