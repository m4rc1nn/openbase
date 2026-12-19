/**
 * Redacts bearer tokens and sensitive query/body secret fields from error
 * messages before persisting them to database columns or returning them to UI.
 */
export function sanitizeErrorMessage(
  raw: string,
  fallback = "Operation failed.",
  maxLength = 500,
): string {
  const cleaned = raw
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(
      /(access_token|refresh_token|client_secret|password|token)=[^&\s]+/gi,
      "$1=[REDACTED]",
    )
    .trim();
  if (cleaned.length === 0) {
    return fallback;
  }
  return cleaned.length > maxLength
    ? `${cleaned.slice(0, Math.max(0, maxLength - 3))}...`
    : cleaned;
}
