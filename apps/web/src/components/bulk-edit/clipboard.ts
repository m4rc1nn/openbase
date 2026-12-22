/**
 * Parses clipboard text copied from Excel, Google Sheets, or a plain text editor
 * into an ordered list of single-column values for vertical multi-row paste.
 */
export function parseVerticalClipboard(raw: string): readonly string[] {
  if (!raw || (!raw.includes("\n") && !raw.includes("\r"))) {
    return [];
  }

  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");

  // Excel/Sheets append a single trailing newline when copying a column range.
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  if (lines.length <= 1) {
    return [];
  }

  return lines.map((line) => {
    const firstColumn = line.split("\t")[0] ?? "";
    const trimmed = firstColumn.trim();
    if (
      trimmed.length >= 2 &&
      trimmed.startsWith('"') &&
      trimmed.endsWith('"')
    ) {
      return trimmed.slice(1, -1).replace(/""/g, '"').trim();
    }
    return trimmed;
  });
}
