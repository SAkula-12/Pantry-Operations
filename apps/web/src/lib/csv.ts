/**
 * Safe CSV export utilities (PRD §4.2, T13 REP-01).
 * - Escapes spreadsheet formula-leading characters (=, +, -, @, \t, \r).
 * - Rejects forbidden beneficiary PII column names.
 */

const FORMULA_PREFIXES = new Set(["=", "+", "-", "@", "\t", "\r"]);
const FORBIDDEN_PII_COLUMNS = new Set([
  "recipient_id",
  "recipient_name",
  "client_name",
  "client_address",
  "address",
  "phone",
  "ssn",
  "email",
]);

export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  let str = String(value);
  if (str.length > 0 && FORMULA_PREFIXES.has(str[0])) {
    str = "'" + str;
  }
  if (str.includes('"') || str.includes(",") || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSafeCsv(
  headers: string[],
  rows: Array<Record<string, unknown>>
): string {
  for (const h of headers) {
    if (FORBIDDEN_PII_COLUMNS.has(h.toLowerCase())) {
      throw new Error(`Forbidden PII column in CSV export: ${h}`);
    }
  }
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(",");
  const dataLines = rows.map((row) =>
    headers.map((h) => sanitizeCsvCell(row[h])).join(",")
  );
  return [headerLine, ...dataLines].join("\r\n") + "\r\n";
}
