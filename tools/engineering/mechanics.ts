/**
 * Geometry and mechanics calculators (unit-tested): circles, triangles from
 * three sides, gear trains, torque, density and scale models. Plain arithmetic
 * on JavaScript numbers; lengths are in whatever unit the user picks.
 */

export type CircleGiven = "radius" | "diameter" | "circumference" | "area";

export function circle(given: CircleGiven, value: number) {
  if (!(value > 0) || !Number.isFinite(value)) return null;
  const r = given === "radius" ? value : given === "diameter" ? value / 2 : given === "circumference" ? value / (2 * Math.PI) : Math.sqrt(value / Math.PI);
  return { radius: r, diameter: 2 * r, circumference: 2 * Math.PI * r, area: Math.PI * r * r };
}

const DEG = 180 / Math.PI;

/** A triangle from its three sides (SSS): angles in degrees, perimeter, area (Heron) and type. */
export function triangle(a: number, b: number, c: number) {
  if (![a, b, c].every((x) => x > 0 && Number.isFinite(x))) return null;
  const [x, y, z] = [a, b, c].sort((p, q) => p - q) as [number, number, number];
  if (x + y <= z * (1 + 1e-12)) return { error: "not_a_triangle" as const };
  const angle = (opp: number, s1: number, s2: number) => Math.acos(Math.min(1, Math.max(-1, (s1 * s1 + s2 * s2 - opp * opp) / (2 * s1 * s2)))) * DEG;
  const A = angle(a, b, c);
  const B = angle(b, a, c);
  const C = 180 - A - B;
  const s = (a + b + c) / 2;
  const area = Math.sqrt(Math.max(0, s * (s - a) * (s - b) * (s - c)));
  const near = (p: number, q: number) => Math.abs(p - q) <= 1e-9 * Math.max(p, q);
  const largest = Math.max(A, B, C);
  const sides = near(a, b) && near(b, c) ? "equilateral" : near(a, b) || near(b, c) || near(a, c) ? "isosceles" : "scalene";
  const angles = Math.abs(largest - 90) < 1e-7 ? "right" : largest > 90 ? "obtuse" : "acute";
  return { A, B, C, perimeter: a + b + c, area, height: (2 * area) / c, sides, angles } as const;
}

/** A gear pair: ratio driven/driver, output speed and torque (losses ignored, or an efficiency in %). */
export function gearPair(driverTeeth: number, drivenTeeth: number, inputRpm: number, inputTorque: number, efficiency = 100) {
  if (!(driverTeeth > 0 && drivenTeeth > 0 && inputRpm >= 0 && inputTorque >= 0 && efficiency > 0 && efficiency <= 100)) return null;
  const ratio = drivenTeeth / driverTeeth;
  return { ratio, outputRpm: inputRpm / ratio, outputTorque: inputTorque * ratio * (efficiency / 100) };
}

/** Torque from a force on a lever arm at an angle to it (90° is square on). */
export function torque(force: number, arm: number, angleDeg = 90) {
  if (!(force >= 0 && arm >= 0 && angleDeg >= 0 && angleDeg <= 180)) return null;
  const nm = force * arm * Math.sin(angleDeg / DEG);
  return { nm: Math.abs(nm) < 1e-12 ? 0 : nm, lbfFt: (Math.abs(nm) < 1e-12 ? 0 : nm) / 1.3558179483314004 };
}

export type DensitySolve = "density" | "mass" | "volume";

/** ρ = m / V in kg and m³, solving for whichever is asked. */
export function density(solve: DensitySolve, a: number, b: number) {
  if (!(a > 0 && b > 0)) return null;
  if (solve === "density") return { density: a / b, mass: a, volume: b }; // a = mass, b = volume
  if (solve === "mass") return { density: a, volume: b, mass: a * b }; // a = density, b = volume
  return { density: a, mass: b, volume: b / a }; // a = density, b = mass
}

/** Scale model sizes for a 1:N scale. */
export function scaleModel(direction: "toModel" | "toReal", size: number, scaleN: number) {
  if (!(size > 0 && scaleN > 0)) return null;
  return direction === "toModel" ? { result: size / scaleN } : { result: size * scaleN };
}
