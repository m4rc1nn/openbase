import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import plMessages from "../messages/pl.json";
import { ProblemAlert } from "../src/components/openbase/problem-alert";
import { ApiProblemError } from "../src/lib/api/errors";
import { createTestWrapper } from "./test-utils";

describe("ProblemAlert", () => {
  it("renders localized Polish copy and all invalidParams field errors with collapsed technical details", () => {
    const error = new ApiProblemError({
      status: 400,
      type: "urn:problem-type:validation-error",
      title: "Validation Failed",
      detail: "The request body or parameters failed validation on 2 field(s).",
      correlationId: "corr-val-001",
      invalidParams: [
        { name: "email", reason: 'must match format "email"' },
        { name: "items.1.quantity", reason: "must be >= 1" },
      ],
    });

    render(<ProblemAlert error={error} showIcon />, {
      wrapper: createTestWrapper({ locale: "pl" }),
    });

    expect(
      screen.getByText(plMessages.errors.types["validation-error"].title),
    ).toBeTruthy();
    expect(screen.queryByText("Validation Failed")).toBeNull();
    expect(screen.getByText("Adres e-mail:")).toBeTruthy();
    expect(
      screen.getByText(plMessages.errors.validation.formatEmail),
    ).toBeTruthy();
    expect(screen.getByText("Pozycje — Pozycja 2 — Ilość:")).toBeTruthy();
    expect(
      screen.getByText("Wartość musi wynosić co najmniej 1."),
    ).toBeTruthy();

    const details = screen
      .getByText(plMessages.common.technicalDetails)
      .closest("details");
    expect(details?.hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByText(plMessages.common.technicalDetails));
    expect(screen.getByText(/corr-val-001/)).toBeTruthy();
  });

  it("hides raw server detail and stack traces while showing operation-aware dispatch guidance", () => {
    const error = new ApiProblemError({
      status: 504,
      type: "urn:problem-type:gateway-timeout",
      title: "Gateway Timeout",
      detail:
        "ETIMEDOUT Bearer secret-token-123\n    at dispatchShipment (/app/src/index.ts:10:2)",
    });

    render(<ProblemAlert error={error} operationKind="dispatch" />, {
      wrapper: createTestWrapper({ locale: "pl" }),
    });

    expect(
      screen.getByText(
        plMessages.errors.types["gateway-timeout"].dispatchDescription,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/secret-token-123/)).toBeNull();
    expect(screen.queryByText(/dispatchShipment/)).toBeNull();

    fireEvent.click(screen.getByText(plMessages.common.technicalDetails));
    expect(screen.queryByText(/secret-token-123/)).toBeNull();
    expect(screen.queryByText(/dispatchShipment/)).toBeNull();
    expect(screen.getByText(/\[redacted\]/)).toBeTruthy();
  });

  it("renders cleanly when correlationId is missing", () => {
    const error = new ApiProblemError({
      status: 404,
      type: "urn:problem-type:not-found",
      title: "Not Found",
    });

    render(<ProblemAlert error={error} operationKind="read" />, {
      wrapper: createTestWrapper({ locale: "pl" }),
    });

    expect(
      screen.getByText(plMessages.errors.types["not-found"].title),
    ).toBeTruthy();
    expect(screen.queryByText(/Kopiuj ID/)).toBeNull();
  });
});
