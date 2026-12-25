/** Paper sizes for printable sheets (D-102). */
export type Paper = "a4" | "letter";
/** Paper size in millimetres, portrait. */
export const PAPER: Record<Paper, { w: number; h: number }> = { a4: { w: 210, h: 297 }, letter: { w: 215.9, h: 279.4 } };
/** Letter for US/Canada-style English, A4 elsewhere. */
export const defaultPaper = (locale: string): Paper => (/^en(-US|-CA)?$/i.test(locale) ? "letter" : "a4");
