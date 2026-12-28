function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface PrintablePickingSheetColumn {
  readonly header: string;
  readonly align?: "left" | "right";
  readonly bold?: boolean;
}

export interface PrintablePickingSheetOptions {
  readonly title: string;
  readonly subtitle?: string;
  readonly columns: readonly PrintablePickingSheetColumn[];
  readonly rows: readonly (readonly string[])[];
}

export function openPrintablePickingSheet(
  options: PrintablePickingSheetOptions,
): void {
  if (typeof window === "undefined" || options.rows.length === 0) {
    return;
  }

  const headHtml = options.columns
    .map(
      (col) =>
        `<th style="text-align:${col.align ?? "left"}">${escapeHtml(col.header)}</th>`,
    )
    .join("");

  const bodyHtml = options.rows
    .map(
      (cells) =>
        `<tr>${cells
          .map((cell, idx) => {
            const col = options.columns[idx];
            const styles = [
              `text-align:${col?.align ?? "left"}`,
              ...(col?.bold ? ["font-weight:700"] : []),
            ].join(";");
            return `<td style="${styles}">${escapeHtml(cell)}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("");

  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    return;
  }
  printWindow.opener = null;
  printWindow.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(options.title)}</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 24px; color: #111; }
    h1 { font-size: 18px; margin: 0 0 6px; }
    p { font-size: 13px; color: #555; margin: 0 0 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #ccc; padding: 8px; }
    th { background: #f4f4f5; }
  </style>
</head>
<body>
  <h1>${escapeHtml(options.title)}</h1>
  ${options.subtitle ? `<p>${escapeHtml(options.subtitle)}</p>` : ""}
  <table>
    <thead><tr>${headHtml}</tr></thead>
    <tbody>${bodyHtml}</tbody>
  </table>
</body>
</html>`);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}
