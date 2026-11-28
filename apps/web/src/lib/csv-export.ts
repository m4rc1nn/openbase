export type CsvPrimitive = string | number | boolean | null | undefined;

export interface CsvColumn<T> {
  readonly header: string;
  readonly accessor: (row: T) => CsvPrimitive;
}

const FORMULA_TRIGGER_PATTERN = /^[\s]*[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CSV Injection / DDE) by prefixing
 * values that start with formula-triggering characters with a leading apostrophe,
 * then applies RFC 4180 quoting when necessary.
 */
export function escapeCsvCell(value: CsvPrimitive): string {
  if (value === null || value === undefined) {
    return "";
  }

  const raw = String(value);
  const safe = FORMULA_TRIGGER_PATTERN.test(raw) ? `'${raw}` : raw;

  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }

  return safe;
}

export interface SerializeCsvOptions {
  readonly includeBom?: boolean;
}

/**
 * Serializes typed rows to RFC 4180 CSV with UTF-8 BOM (for Polish diacritics in Excel)
 * and formula-injection sanitization.
 */
export function serializeCsv<T>(
  rows: readonly T[],
  columns: readonly CsvColumn<T>[],
  options: SerializeCsvOptions = {},
): string {
  const { includeBom = true } = options;
  const headerLine = columns.map((col) => escapeCsvCell(col.header)).join(",");
  const dataLines = rows.map((row) =>
    columns.map((col) => escapeCsvCell(col.accessor(row))).join(","),
  );
  const body = [headerLine, ...dataLines].join("\r\n");
  return includeBom ? `\uFEFF${body}` : body;
}

/**
 * Triggers a browser CSV file download for client-side selected-row exports.
 */
export function downloadCsv(filename: string, csvContent: string): void {
  const safeName = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
