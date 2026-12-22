import { MAX_BULK_EDIT_PREVIEW_CHUNK } from "@openbase/contracts";

export function parseIdsParam(
  raw: string | null,
  max = MAX_BULK_EDIT_PREVIEW_CHUNK,
): readonly string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
      if (result.length >= max) {
        break;
      }
    }
  }
  return result;
}
