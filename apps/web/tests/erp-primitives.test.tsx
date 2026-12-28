import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import enMessages from "../messages/en.json";
import { StickyActionBar } from "@/components/openbase/sticky-action-bar";
import { UnderlineTabBar } from "@/components/openbase/underline-tab-bar";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatNumber,
  formatPercent,
  parseDecimalInput,
} from "@/lib/formatters";

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("locale formatters and decimal parser", () => {
  it("formats percentages with locale decimal separators", () => {
    expect(formatPercent(24.5, "pl")).toBe("24,5%");
    expect(formatPercent(24.5, "en")).toBe("24.5%");
    expect(formatPercent(Number.NaN, "pl")).toBe("-");
  });

  it("formats numbers using Intl.NumberFormat", () => {
    expect(formatNumber(1234.5, "en")).toBe("1,234.5");
    expect(formatNumber(12345, "pl")).toMatch(/12[\s\u00a0]345/);
  });

  it("parses Polish comma and dot decimals safely", () => {
    expect(parseDecimalInput("19,99")).toBe(19.99);
    expect(parseDecimalInput("19.99")).toBe(19.99);
    expect(parseDecimalInput(" 1 234,50 ")).toBe(1234.5);
    expect(parseDecimalInput("")).toBeNull();
    expect(parseDecimalInput("abc")).toBeNull();
    expect(parseDecimalInput("19,99,1")).toBeNull();
  });
});

describe("StickyActionBar", () => {
  it("renders summary, status notice, secondary and primary actions", () => {
    render(
      <StickyActionBar
        ariaLabel="Delivery actions"
        summary={<span>3 lines, 12 units</span>}
        statusNotice={<span>Unsaved changes</span>}
        secondaryActions={<button type="button">Save draft</button>}
        primaryActions={<button type="button">Receive</button>}
      />,
    );

    expect(
      screen.getByRole("region", { name: "Delivery actions" }),
    ).toBeTruthy();
    expect(screen.getByText("3 lines, 12 units")).toBeTruthy();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Receive" })).toBeTruthy();
  });
});

describe("UnderlineTabBar", () => {
  it("scrolls the active tab into view when scrollIntoView is supported", () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });

    render(
      <UnderlineTabBar
        ariaLabel="Order tabs"
        items={[
          { id: "a", label: "To ship", active: false, onSelect: vi.fn() },
          { id: "b", label: "All", active: true, onSelect: vi.fn() },
        ]}
      />,
    );

    expect(scrollIntoView).toHaveBeenCalledWith({
      inline: "nearest",
      block: "nearest",
      behavior: "smooth",
    });
  });
});

describe("Dialog sticky layout", () => {
  it("marks sticky layout on DialogContent and renders DialogBody", () => {
    renderWithIntl(
      <Dialog open onOpenChange={vi.fn()}>
        <DialogContent layout="sticky">
          <DialogHeader>
            <DialogTitle>Edit item</DialogTitle>
            <DialogDescription>Update fields below.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <p>Scrollable content</p>
          </DialogBody>
          <DialogFooter>
            <button type="button">Save</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("data-layout")).toBe("sticky");
    expect(screen.getByText("Scrollable content")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });
});
