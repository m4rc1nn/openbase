import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it } from "vitest";
import { ThemeToggle } from "@/components/openbase/theme-toggle";
import { AppProviders } from "@/providers/app-providers";
import enMessages from "../messages/en.json";

describe("ThemeToggle with next-themes provider", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "";
  });

  it("renders accessible toggle and switches between dark override and system default", () => {
    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <AppProviders>
          <ThemeToggle />
        </AppProviders>
      </NextIntlClientProvider>,
    );

    const button = screen.getByRole("button", {
      name: /switch to dark theme/i,
    });
    expect(button).toBeDefined();

    fireEvent.click(button);

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(
      screen.getByRole("button", { name: /switch to light theme/i }),
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: /switch to light theme/i }),
    );

    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
