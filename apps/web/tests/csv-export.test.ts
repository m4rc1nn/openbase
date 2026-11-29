import { describe, expect, it } from "vitest";
import { escapeCsvCell, serializeCsv, type CsvColumn } from "@/lib/csv-export";

interface SampleRow {
  readonly sku: string;
  readonly name: string;
  readonly stock: number | null;
}

describe("csv-export", () => {
  it("neutralizes spreadsheet formula-injection prefixes", () => {
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell('=HYPERLINK("http://evil", "click")')).toBe(
      '"\'=HYPERLINK(""http://evil"", ""click"")"',
    );
    expect(escapeCsvCell("+1234")).toBe("'+1234");
    expect(escapeCsvCell("-2+3")).toBe("'-2+3");
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell("  =HYPERLINK()")).toBe("'  =HYPERLINK()");
  });

  it("applies RFC 4180 quoting for commas, quotes, and newlines", () => {
    expect(escapeCsvCell('Widget "Pro", XL')).toBe('"Widget ""Pro"", XL"');
    expect(escapeCsvCell("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
    expect(escapeCsvCell(42)).toBe("42");
  });

  it("serializes rows with UTF-8 BOM by default and supports Polish characters", () => {
    const columns: readonly CsvColumn<SampleRow>[] = [
      { header: "SKU", accessor: (row) => row.sku },
      { header: "Nazwa", accessor: (row) => row.name },
      { header: "Stan", accessor: (row) => row.stock },
    ];
    const rows: readonly SampleRow[] = [
      { sku: "SKU-001", name: "Książka, żółta", stock: 12 },
      { sku: "SKU-002", name: "=evil()", stock: null },
    ];

    const csv = serializeCsv(rows, columns);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.slice(1)).toBe(
      [
        "SKU,Nazwa,Stan",
        'SKU-001,"Książka, żółta",12',
        "SKU-002,'=evil(),",
      ].join("\r\n"),
    );

    const noBom = serializeCsv(rows, columns, { includeBom: false });
    expect(noBom.startsWith("\uFEFF")).toBe(false);
  });
});
