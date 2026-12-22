import { MAX_LOAD_ALL_ROWS } from "@openbase/contracts";

export const TABLE_PAGE_SIZE_OPTIONS = [50, 100, 250, 500] as const;

export type TablePageSizeNumber = (typeof TABLE_PAGE_SIZE_OPTIONS)[number];
export type TablePageSizeSetting = TablePageSizeNumber | "all";

export const DEFAULT_TABLE_PAGE_SIZE: TablePageSizeSetting = 50;

export function parsePageSizeParam(
  raw: string | null | undefined,
): TablePageSizeSetting {
  if (!raw) {
    return DEFAULT_TABLE_PAGE_SIZE;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "all") {
    return "all";
  }
  const parsed = Number.parseInt(normalized, 10);
  if (parsed === 50 || parsed === 100 || parsed === 250 || parsed === 500) {
    return parsed;
  }
  return DEFAULT_TABLE_PAGE_SIZE;
}

export function resolveQueryLimit(setting: TablePageSizeSetting): number {
  return setting === "all" ? 500 : setting;
}

export function serializePageSizeParam(
  setting: TablePageSizeSetting,
): string | null {
  return setting === DEFAULT_TABLE_PAGE_SIZE ? null : String(setting);
}

export { MAX_LOAD_ALL_ROWS };
