/**
 * Sanitizes external URLs (marketplace offer links, carrier tracking URLs, etc.)
 * to only permit `http:` and `https:` schemes, rejecting `javascript:`, `data:`, etc.
 */
export function toSafeExternalUrl(
  rawUrl: string | null | undefined,
): string | null {
  if (!rawUrl) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
