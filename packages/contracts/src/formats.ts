import { FormatRegistry, type Static, type TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;
const URI_REGEX =
  /^(?!javascript:|data:|vbscript:)[a-zA-Z][a-zA-Z0-9+.-]*:[^\s]*$/i;

function isValidDateString(value: string): boolean {
  if (!DATE_REGEX.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

export function registerStandardFormats(): void {
  if (!FormatRegistry.Has("email")) {
    FormatRegistry.Set("email", (value) => EMAIL_REGEX.test(value));
  }
  if (!FormatRegistry.Has("uuid")) {
    FormatRegistry.Set("uuid", (value) => UUID_REGEX.test(value));
  }
  if (!FormatRegistry.Has("date")) {
    FormatRegistry.Set("date", isValidDateString);
  }
  if (!FormatRegistry.Has("date-time")) {
    FormatRegistry.Set("date-time", (value) => DATE_TIME_REGEX.test(value));
  }
  if (!FormatRegistry.Has("uri")) {
    FormatRegistry.Set("uri", (value) => URI_REGEX.test(value));
  }
}

registerStandardFormats();

export function isContractValue<T extends TSchema>(
  schema: T,
  value: unknown,
): value is Static<T> {
  return Value.Check(schema, value);
}
