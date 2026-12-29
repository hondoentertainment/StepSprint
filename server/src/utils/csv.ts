/** One CSV cell, quoted when needed. */
function csvCell(value: string | number): string {
  const text = String(value);
  // Spreadsheets run cells that start like a formula, and people choose their own names.
  const safe = typeof value === "string" && /^[=+\-@\t\r]/u.test(text) ? `'${text}` : text;
  return /[",\r\n]/u.test(safe) ? `"${safe.replace(/"/gu, '""')}"` : safe;
}

export const toCsv = (rows: (string | number)[][]): string =>
  rows.map((row) => row.map(csvCell).join(",")).join("\n");
