/** PDF to Excel output: found tables written as an XLSX workbook with our own writer. */
import { sheetName, writeXlsx, type Sheet } from "@/tools/office/xlsx";
import type { FoundTable } from "./tables";

export interface XlsxLayout {
  /** "page": one sheet per page with tables; "one": every table on one sheet. Tables are separated by an empty row. */
  sheets: "page" | "one";
  /** Sheet name for a page, with {n} for its number. */
  pageLabel: string;
}

export function tablesToXlsx(tables: FoundTable[], o: XlsxLayout): Uint8Array {
  const groups = new Map<string, string[][]>();
  const used = new Set<string>();
  for (const t of tables) {
    const key = o.sheets === "one" ? "" : String(t.page);
    const rows = groups.get(key);
    if (rows) rows.push([], ...t.rows);
    else groups.set(key, [...t.rows]);
  }
  const sheets: Sheet[] = [...groups.entries()].map(([key, rows]) => ({ name: sheetName(o.pageLabel.replace("{n}", key ? String(Number(key) + 1) : "1"), used), rows }));
  return writeXlsx(sheets.length ? sheets : [{ name: sheetName(o.pageLabel.replace("{n}", "1"), used), rows: [] }], { numbers: true, header: false });
}
