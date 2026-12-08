import { FormatRegistry } from "@sinclair/typebox";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;
const URI_REGEX =
  /^(?!javascript:|data:|vbscript:)[a-zA-Z][a-zA-Z0-9+.-]*:[^\s]*$/i;

export function registerStandardFormats(): void {
  if (!FormatRegistry.Has("email")) {
    FormatRegistry.Set("email", (value) => EMAIL_REGEX.test(value));
  }
  if (!FormatRegistry.Has("uuid")) {
    FormatRegistry.Set("uuid", (value) => UUID_REGEX.test(value));
  }
  if (!FormatRegistry.Has("date")) {
    FormatRegistry.Set("date", (value) => DATE_REGEX.test(value));
  }
  if (!FormatRegistry.Has("date-time")) {
    FormatRegistry.Set("date-time", (value) => DATE_TIME_REGEX.test(value));
  }
  if (!FormatRegistry.Has("uri")) {
    FormatRegistry.Set("uri", (value) => URI_REGEX.test(value));
  }
}

registerStandardFormats();
