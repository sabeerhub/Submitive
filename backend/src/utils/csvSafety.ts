/**
 * Spreadsheet formula-injection guard for CSV exports (Phase 3E-0).
 *
 * A cell whose text begins with `=`, `+`, `-`, `@`, a tab, or a carriage
 * return can be interpreted as a formula when the CSV is opened in Excel,
 * Google Sheets, or LibreOffice. Submitter-controlled values (names, field
 * answers) flow into exports, so every cell is neutralized by prefixing a
 * single quote, which forces spreadsheet apps to treat the cell as text.
 * This preserves the visible content (the quote is not displayed as part of
 * the value in spreadsheet apps) while removing the formula interpretation.
 */
const FORMULA_LEAD_CHARS = ["=", "+", "-", "@", "\t", "\r"];

export function neutralizeCsvCell(value: string): string {
  if (value.length > 0 && FORMULA_LEAD_CHARS.includes(value[0])) {
    return `'${value}`;
  }
  return value;
}

/** Applies neutralizeCsvCell to every string cell in a row set. */
export function neutralizeCsvRows<T extends unknown[]>(rows: T[]): T[] {
  return rows.map(
    (row) => row.map((cell) => (typeof cell === "string" ? neutralizeCsvCell(cell) : cell)) as T
  );
}
