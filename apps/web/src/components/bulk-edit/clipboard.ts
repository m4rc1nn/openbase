/**
 * Parses clipboard text copied from Excel, Google Sheets, or a plain text editor
 * into an ordered list of single-column values for vertical multi-row paste.
 */
export function parseVerticalClipboard(raw: string): readonly string[] {
  if (!raw || (!raw.includes("\n") && !raw.includes("\r"))) {
    return [];
  }

  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rows: string[] = [];
  let cell = "";
  let inQuotes = false;
  let atCellStart = true;
  let skipRestOfRow = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? "";

    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          if (!skipRestOfRow) cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else if (!skipRestOfRow) {
        cell += ch;
      }
      continue;
    }

    if (atCellStart && ch === '"') {
      inQuotes = true;
      atCellStart = false;
      continue;
    }

    if (ch === "\t") {
      skipRestOfRow = true;
      atCellStart = false;
      continue;
    }

    if (ch === "\n") {
      rows.push(cell.trim());
      cell = "";
      atCellStart = true;
      skipRestOfRow = false;
      continue;
    }

    atCellStart = false;
    if (!skipRestOfRow) {
      cell += ch;
    }
  }

  // Push final row unless the clipboard ended with a single trailing newline.
  if (cell.length > 0 || skipRestOfRow) {
    rows.push(cell.trim());
  }

  return rows.length <= 1 ? [] : rows;
}
