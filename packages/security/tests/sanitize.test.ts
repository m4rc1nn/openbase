import { describe, expect, it } from "vitest";
import { sanitizeErrorMessage } from "../src/index";

describe("sanitizeErrorMessage", () => {
  it("redacts Bearer tokens and secret key=value pairs", () => {
    const raw =
      "Request failed: Authorization Bearer eyJhbGciOiJIUzI1NiJ9.abc url=?access_token=sec1&refresh_token=sec2&client_secret=sec3&password=pw1&token=tk1";
    const result = sanitizeErrorMessage(raw);
    expect(result).toContain("Bearer [REDACTED]");
    expect(result).toContain("access_token=[REDACTED]");
    expect(result).toContain("refresh_token=[REDACTED]");
    expect(result).toContain("client_secret=[REDACTED]");
    expect(result).toContain("password=[REDACTED]");
    expect(result).toContain("token=[REDACTED]");
    expect(result).not.toContain("eyJhbGci");
    expect(result).not.toContain("sec1");
    expect(result).not.toContain("pw1");
  });

  it("returns fallback when message is blank and truncates long messages", () => {
    expect(sanitizeErrorMessage("   ", "Custom fallback.")).toBe(
      "Custom fallback.",
    );
    const longMsg = "x".repeat(600);
    const truncated = sanitizeErrorMessage(longMsg, "fallback", 100);
    expect(truncated.length).toBe(100);
    expect(truncated.endsWith("...")).toBe(true);
  });
});
