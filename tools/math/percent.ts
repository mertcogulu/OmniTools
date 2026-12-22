/** Percentage formulas. Every function returns NaN for impossible input (e.g. dividing by zero). */
export const percentOf = (p: number, y: number) => (p / 100) * y;
export const whatPercent = (x: number, y: number) => (y === 0 ? NaN : (x / y) * 100);
export const applyPercent = (y: number, p: number) => y * (1 + p / 100);
/** Relative change from a to b, in percent of |a|. */
export const percentChange = (a: number, b: number) => (a === 0 ? NaN : ((b - a) / Math.abs(a)) * 100);
/** Symmetric percentage difference: |a − b| over their mean. */
export const percentDifference = (a: number, b: number) => (a + b === 0 ? NaN : (Math.abs(a - b) / Math.abs((a + b) / 2)) * 100);
/** Value before a change of p percent produced y. */
export const reversePercent = (y: number, p: number) => (p === -100 ? NaN : y / (1 + p / 100));
