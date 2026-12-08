/**
 * Escapes SQL LIKE/ILIKE pattern metacharacters (`\`, `%`, `_`) so user search
 * terms are matched literally rather than acting as wildcards.
 */
export function escapeLikePattern(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}
